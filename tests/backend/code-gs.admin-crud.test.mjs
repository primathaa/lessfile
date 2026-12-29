import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGasEnv } from "./gas-harness.mjs";

function bootAdmin() {
  const env = createGasEnv();
  env.sandbox.setupInitialAdmin("owner@example.test", "OwnerPass123!", "Owner");
  const login = env.callApi("/auth/login", "POST", {
    email: "owner@example.test",
    password: "OwnerPass123!",
  });
  assert.equal(
    env.callApi("/outlets/colomadu/open", "POST", { close_time_override: "23:59" }, login.token).code,
    200
  );
  return { env, token: login.token };
}

describe("Phase 1 Backend — Admin CRUD, Settings, Password & Migration", () => {
  it("Products import validates all rows first and upserts by normalized 4-digit code", () => {
    const { env, token } = bootAdmin();
    const badImport = env.callApi(
      "/admin/products/import",
      "POST",
      {
        items: [
          { code: "47", name: "Burger", category: "CHICKEN BURGER BY LESSFILLE", price: 26000, stock: 10, status: "Aktif" },
          { code: "ABC", name: "Bad", category: "CAT", price: -5, stock: 1, status: "Aktif" },
        ],
      },
      token
    );
    assert.equal(badImport.code, 400);
    assert.equal(env.callApi("/admin/products", "GET", {}, token).items.length, 0);

    const ok1 = env.callApi(
      "/admin/products/import",
      "POST",
      {
        items: [
          { code: "47", name: "Brown Melt Burger", category: "CHICKEN BURGER BY LESSFILLE", price: 26000, stock: 10, status: "Aktif" },
          { code: "5", name: "Original", category: "LESSFILLE EKONOMIS", price: 20000, stock: 15, status: "Nonaktif" },
        ],
      },
      token
    );
    assert.equal(ok1.code, 200);
    assert.equal(ok1.imported, 2);
    assert.equal(ok1.updated, 0);

    // Public /products returns only Aktif + upgrade_eligible
    const pubProds = env.callApi("/products", "GET");
    assert.equal(pubProds.items.length, 1);
    assert.equal(pubProds.items[0].code, "0047");
    assert.equal(pubProds.items[0].upgrade_eligible, true);

    // Re-import updates existing code 0047
    const ok2 = env.callApi(
      "/admin/products/import",
      "POST",
      {
        items: [
          { code: "0047", name: "Brown Melt Burger v2", category: "CHICKEN BURGER BY LESSFILLE", price: 27000, stock: 20, status: "Aktif" },
        ],
      },
      token
    );
    assert.equal(ok2.code, 200);
    assert.equal(ok2.imported, 0);
    assert.equal(ok2.updated, 1);
  });

  it("Schedules compute duration_hours on server and reject end_time <= start_time", () => {
    const { env, token } = bootAdmin();
    const bad = env.callApi(
      "/schedules",
      "POST",
      { date: "2026-12-20", shift: "Pagi", start_time: "15:00", end_time: "09:00", staff: "Andi", branch: "Colomadu" },
      token
    );
    assert.equal(bad.code, 400);

    const created = env.callApi(
      "/schedules",
      "POST",
      { date: "2026-12-20", shift: "Pagi", start_time: "09:00", end_time: "15:30", staff: "Andi", branch: "Colomadu" },
      token
    );
    assert.equal(created.code, 200);
    assert.equal(created.item.duration_hours, 6.5);
  });

  it("Announcements enforce active voucher uniqueness (409) and Settings enforces public allowlist", () => {
    const { env, token } = bootAdmin();
    const a1 = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo 1",
        message: "Pesan 1",
        category: "promo",
        audience: "all",
        voucher_code: "HEMAT10",
        discount_type: "percent",
        discount_value: 10,
        min_order: 20000,
        active: true,
      },
      token
    );
    assert.equal(a1.code, 200);

    const dup = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo 2",
        message: "Pesan 2",
        category: "promo",
        audience: "all",
        voucher_code: "hemat10",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 20000,
        active: true,
      },
      token
    );
    assert.equal(dup.code, 409);

    const pubSet = env.callApi("/settings", "GET");
    assert.equal("store_name" in pubSet.settings, true);
    assert.equal("whatsapp_admin" in pubSet.settings, true);
    assert.equal("low_stock_threshold" in pubSet.settings, false);

    const admSet = env.callApi("/admin/settings", "GET", {}, token);
    assert.equal("low_stock_threshold" in admSet.settings, true);
  });

  it("Admin password change requires >=8 chars, revokes current session, and allows re-login with new password", () => {
    const { env, token } = bootAdmin();
    assert.equal(
      env.callApi("/auth/password", "PUT", { oldPassword: "OwnerPass123!", newPassword: "short" }, token).code,
      400
    );

    const chg = env.callApi(
      "/auth/password",
      "PUT",
      { oldPassword: "OwnerPass123!", newPassword: "NewOwnerPass9!" },
      token
    );
    assert.equal(chg.code, 200);
    assert.equal(chg.require_relogin, true);
    assert.equal(env.callApi("/auth/session", "GET", {}, token).code, 401);

    const relogin = env.callApi("/auth/login", "POST", {
      email: "owner@example.test",
      password: "NewOwnerPass9!",
    });
    assert.equal(relogin.code, 200);
  });

  it("Blocking a member immediately invalidates their active session", () => {
    const { env, token } = bootAdmin();
    const reg = env.registerMemberWithOtp({
      name: "Member Block",
      username: "mblock",
      email: "mblock@example.test",
      password: "PasswordB1!",
    });
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, reg.token).code, 200);

    const blk = env.callApi("/users/" + reg.user.id, "PUT", { status: "Blocked" }, token);
    assert.equal(blk.code, 200);
    const blockedProfile = env.callApi("/auth/user/profile", "GET", {}, reg.token);
    assert.ok(blockedProfile.code === 401 || blockedProfile.code === 403, "Blocked member session must be rejected");
  });

  it("migrateSchemas() idempotently adds additive columns to legacy Transactions sheet", () => {
    const env = createGasEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const legacyTx = ss.insertSheet("Transactions");
    legacyTx.appendRow(["id", "timestamp", "user_name", "user_email", "description", "category", "type", "amount", "status", "branch"]);
    legacyTx.appendRow(["TX-OLD", "2026-01-01T00:00:00Z", "Budi", "b@t.com", "Old", "Penjualan Menu", "IN", 25000, "Selesai", "Colomadu"]);

    env.sandbox.migrateSchemas();
    env.sandbox.migrateSchemas(); // idempotent second call
    const headers = legacyTx.getDataRange().getValues()[0];
    assert.ok(headers.includes("user_phone"));
    assert.ok(headers.includes("subtotal"));
    assert.ok(headers.includes("discount_idr"));
    assert.ok(headers.includes("voucher_code"));
    assert.ok(headers.includes("items_json"));
    assert.ok(headers.includes("stock_restored"));
    assert.equal(headers.filter((h) => h === "stock_restored").length, 1);
  });

  it("DELETE on Proses transaction restores stock; final transactions (Selesai/Batal/OUT) reject branch & description edits (409); writeAllRows shrinks tail cleanly without clearContents", () => {
    const { env, token } = bootAdmin();
    assert.equal(
      env.callApi(
        "/admin/products",
        "POST",
        {
          code: "0047",
          name: "Brown Melt Burger",
          category: "CHICKEN BURGER BY LESSFILLE",
          price: 26000,
          stock: 10,
          status: "Aktif",
        },
        token,
      ).code,
      200,
    );

    // Create customer order (Proses, stock 10 -> 7)
    const tx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 3 }],
      customer: { name: "Pembeli", phone: "081234561111", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(tx.code, 200);
    assert.equal(env.callApi("/admin/products", "GET", {}, token).items[0].stock, 7);

    // Owner deletes Proses transaction -> stock restored back to 10 AND trailing row cleared without clearContents()
    const del = env.callApi("/transactions/" + tx.item.id, "DELETE", {}, token);
    assert.equal(del.code, 200);
    assert.equal(env.callApi("/admin/products", "GET", {}, token).items[0].stock, 10);
    assert.equal(env.callApi("/transactions", "GET", {}, token).items.length, 0);
    assert.equal(env.sheets.get("Transactions")._getClearContentsCalls(), 0);

    // Create final OUT cash transaction (Selesai) -> edits to description/branch MUST be rejected with 409
    const outTx = env.callApi(
      "/admin/transactions",
      "POST",
      {
        type: "OUT",
        amount: 150000,
        category: "Operasional",
        description: "Beli minyak goreng",
        branch: "UNS / Kentingan",
        status: "Selesai",
      },
      token,
    );
    assert.equal(outTx.code, 200);
    assert.equal(
      env.callApi("/transactions/" + outTx.item.id, "PUT", { description: "Diubah diam-diam" }, token).code,
      409,
    );
    assert.equal(
      env.callApi("/transactions/" + outTx.item.id, "PUT", { branch: "Solo Baru" }, token).code,
      409,
    );
  });
});
