import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createGasEnv } from "./gas-harness.mjs";
import { parseMenuToProductRows, serializeProductsCsv } from "../../scripts/generate-products-csv.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MENU_PATH = path.resolve(__dirname, "../../data/lessfilemenu.txt");

function setupReadyEnv() {
  const env = createGasEnv();
  env.sandbox.setupInitialAdmin("owner@example.test", "OwnerPass123!", "Pemilik Uji");
  const login = env.callApi("/auth/login", "POST", {
    email: "owner@example.test",
    password: "OwnerPass123!",
  });
  assert.equal(login.ok, true);
  assert.equal(login.code, 200);

  // Seed 2 products: Chicken Burger (upgrade eligible) & Ekonomis (non-eligible)
  const p1 = env.callApi(
    "/admin/products",
    "POST",
    {
      code: "0047",
      name: "Brown Melt Burger",
      category: "CHICKEN BURGER BY LESSFILLE",
      variant: "Regular",
      price: 26000,
      stock: 5,
      status: "Aktif",
    },
    login.token
  );
  assert.equal(p1.ok, true);

  const p2 = env.callApi(
    "/admin/products",
    "POST",
    {
      code: "0005",
      name: "Original",
      category: "LESSFILLE EKONOMIS",
      variant: "Regular",
      price: 20000,
      stock: 3,
      status: "Aktif",
    },
    login.token
  );
  assert.equal(p2.ok, true);

  // Open Colomadu outlet & default legacy test POST /transactions calls to valid open branch
  assert.equal(
    env.callApi("/outlets/colomadu/open", "POST", { close_time_override: "23:59" }, login.token).code,
    200
  );
  const rawCallApi = env.callApi;
  env.callApi = (endpoint, method = "GET", body = {}, token = "") => {
    if (
      endpoint === "/transactions" &&
      String(method || "GET").toUpperCase() === "POST" &&
      body &&
      typeof body === "object" &&
      body.customer &&
      typeof body.customer === "object"
    ) {
      const b = String(body.customer.branch || "").toLowerCase();
      const isValid = b.includes("colomadu") || b.includes("kartasura") || b.includes("baturan");
      if (!isValid) {
        return rawCallApi(
          endpoint,
          method,
          { ...body, customer: { ...body.customer, branch: "LessFille 1 – Colomadu" } },
          token
        );
      }
    }
    return rawCallApi(endpoint, method, body, token);
  };

  return { env, adminToken: login.token };
}

describe("Phase 1 Backend Hardening — Checklist A", () => {
  it("A-10: No auto-seed admin on fresh spreadsheet; setupInitialAdmin works once and rejects second call", () => {
    const env = createGasEnv();
    const pub = env.callApi("/settings", "GET");
    assert.equal(pub.ok, true);
    // AdminAuth must remain empty
    const adminRows = env.sandbox.readRows(env.sandbox.SpreadsheetApp.getActiveSpreadsheet(), "AdminAuth");
    assert.equal(adminRows.length, 0);

    const created = env.sandbox.setupInitialAdmin("owner@example.test", "StrongPass99", "Owner");
    assert.equal(created.ok, true);
    assert.equal(created.role, "owner");

    assert.throws(() => {
      env.sandbox.setupInitialAdmin("other@example.test", "StrongPass99", "Other");
    });
  });

  it("A-01 & A-02: Forged lf_ admin token and lfu_ member token are rejected with 401", () => {
    const { env } = setupReadyEnv();
    const forgedAdmin = "lf_" + Buffer.from(`owner@example.test:${Date.now()}`).toString("base64").replace(/=+$/, "");
    for (const [ep, method, body] of [
      ["/admin/products", "GET", {}],
      ["/users", "GET", {}],
      ["/backup", "GET", {}],
      ["/settings", "PUT", { store_name: "Hacked" }],
    ]) {
      const res = env.callApi(ep, method, body, forgedAdmin);
      assert.equal(res.ok, false);
      assert.equal(res.code, 401, `${method} ${ep} must reject forged lf_ token`);
    }

    const forgedMember = "lfu_" + Buffer.from(`member@example.test:${Date.now()}`).toString("base64url");
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, forgedMember).code, 401);
    assert.equal(env.callApi("/transactions/my", "GET", {}, forgedMember).code, 401);
  });

  it("A-03 & A-08: POST /users removed (404); register enforces >=8 chars & uniqueness; PUT profile binds session email", () => {
    const { env } = setupReadyEnv();
    assert.equal(env.callApi("/users", "POST", { name: "Hacker", email: "x@example.test" }).code, 404);

    // Password < 8 rejected
    const shortPw = env.registerMemberWithOtp({
      name: "Member Satu",
      username: "member1",
      email: "m1@example.test",
      password: "short77",
    });
    assert.equal(shortPw.code, 400);

    const regA = env.registerMemberWithOtp({
      name: "Member Satu",
      username: "member1",
      email: "m1@example.test",
      password: "Password1!",
    });
    assert.equal(regA.code, 200);
    assert.ok(regA.token.startsWith("lfs_"));

    const regB = env.registerMemberWithOtp({
      name: "Member Dua",
      username: "member2",
      email: "m2@example.test",
      password: "Password2!",
    });
    assert.equal(regB.code, 200);

    // Duplicate email rejected with 409 without overwriting
    const dup = env.registerMemberWithOtp({
      name: "Impostor",
      username: "impostor",
      email: "m1@example.test",
      password: "NewPassword9!",
    });
    assert.equal(dup.code, 409);

    // PUT /auth/user/profile without token -> 401
    assert.equal(env.callApi("/auth/user/profile", "PUT", { name: "Anon" }).code, 401);

    // Member A attempts to modify Member B by passing email: m2@example.test
    const upd = env.callApi(
      "/auth/user/profile",
      "PUT",
      { email: "m2@example.test", name: "Member Satu Edited" },
      regA.token
    );
    assert.equal(upd.code, 200);
    assert.equal(upd.user.email, "m1@example.test");
    assert.equal(upd.user.name, "Member Satu Edited");

    // Verify Member B untouched
    const profB = env.callApi("/auth/user/profile", "GET", {}, regB.token);
    assert.equal(profB.user.name, "Member Dua");
  });

  it("A-04 & A-05: GET /transactions requires admin; /transactions/my scopes to member; lookup generic 404 + rate limit", () => {
    const { env, adminToken } = setupReadyEnv();
    assert.equal(env.callApi("/transactions", "GET").code, 401);

    const regA = env.registerMemberWithOtp({
      name: "Member A",
      username: "mema",
      email: "a@example.test",
      password: "PasswordA1",
    });
    const regB = env.registerMemberWithOtp({
      name: "Member B",
      username: "memb",
      email: "b@example.test",
      password: "PasswordB1",
    });

    const txA = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        customer: { name: "Member A", phone: "081234567890", email: "a@example.test" },
      },
      regA.token
    );
    assert.equal(txA.code, 200);

    const txB = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0005", qty: 1 }],
        customer: { name: "Member B", phone: "081299998888", email: "b@example.test" },
      },
      regB.token
    );
    assert.equal(txB.code, 200);

    const myA = env.callApi("/transactions/my", "GET", {}, regA.token);
    assert.equal(myA.code, 200);
    assert.equal(myA.items.length, 1);
    assert.equal(myA.items[0].id, txA.item.id);

    // Admin sees both
    const allAdmin = env.callApi("/transactions", "GET", {}, adminToken);
    assert.equal(allAdmin.code, 200);
    assert.equal(allAdmin.items.length, 2);

    // Lookup with right contact succeeds; wrong contact -> generic 404
    const hit = env.callApi("/transactions/lookup", "POST", { id: txA.item.id, contact: "081234567890" });
    assert.equal(hit.code, 200);
    assert.equal(hit.item.id, txA.item.id);

    const miss = env.callApi("/transactions/lookup", "POST", { id: txA.item.id, contact: "081111111111" });
    assert.equal(miss.code, 404);
    assert.equal(miss.error, "Pesanan tidak ditemukan");

    // Rate limit lookup after 10 attempts per contact
    for (let i = 0; i < 9; i++) {
      env.callApi("/transactions/lookup", "POST", { id: "TX-NOPE", contact: "081111111111" });
    }
    const rl = env.callApi("/transactions/lookup", "POST", { id: txA.item.id, contact: "081111111111" });
    assert.equal(rl.code, 429);
  });

  it("A-06: GET /announcements filters by server and strips target_emails & created_by", () => {
    const { env, adminToken } = setupReadyEnv();
    const regA = env.registerMemberWithOtp({
      name: "Alice",
      username: "alice",
      email: "alice@example.test",
      password: "PasswordA1",
    });
    const regB = env.registerMemberWithOtp({
      name: "Bob",
      username: "bob",
      email: "bob@example.test",
      password: "PasswordB1",
    });

    const pubAnn = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Umum",
        message: "Diskon 3K",
        category: "promo",
        audience: "all",
        voucher_code: "UMUM3K",
        discount_type: "fixed",
        discount_value: 3000,
        min_order: 10000,
        active: true,
      },
      adminToken
    );
    assert.equal(pubAnn.code, 200);

    // Unauthenticated sees only Promo Umum, no target_emails/created_by, no WELCOME5K
    const guestRes = env.callApi("/announcements", "GET");
    assert.equal(guestRes.code, 200);
    assert.equal(guestRes.items.length, 1);
    assert.equal(guestRes.items[0].voucher.code, "UMUM3K");
    assert.equal("target_emails" in guestRes.items[0], false);
    assert.equal("created_by" in guestRes.items[0], false);

    // Alice sees Promo Umum + her own WELCOME5K (not Bob's)
    const aliceRes = env.callApi("/announcements", "GET", {}, regA.token);
    assert.equal(aliceRes.items.length, 2);
    for (const a of aliceRes.items) {
      assert.equal("target_emails" in a, false);
      assert.equal("created_by" in a, false);
    }

    // Bob sees Promo Umum + Bob's WELCOME5K (not Alice's)
    const bobRes = env.callApi("/announcements", "GET", {}, regB.token);
    assert.equal(bobRes.items.length, 2);
    assert.ok(bobRes.items.some((a) => a.title.includes("@bob")));
    assert.ok(!bobRes.items.some((a) => a.title.includes("@alice")));
  });

  it("A-07: Zero password_hash leakage across all responses; /backup owner-only", () => {
    const { env, adminToken } = setupReadyEnv();
    const reg = env.registerMemberWithOtp({
      name: "User LeakCheck",
      username: "leakcheck",
      email: "leak@example.test",
      password: "PasswordL1",
    });

    // Add a staff admin directly to test owner-only RBAC
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const admins = env.sandbox.readRows(ss, "AdminAuth");
    admins.push({
      id: "ADM-002",
      email: "staff@example.test",
      name: "Staff Uji",
      password_hash: env.sandbox.hashPassword("StaffPass1!"),
      role: "staff",
      updated_at: new Date().toISOString(),
    });
    env.sandbox.writeAllRows(ss, "AdminAuth", admins);
    const staffLogin = env.callApi("/auth/login", "POST", {
      email: "staff@example.test",
      password: "StaffPass1!",
    });
    assert.equal(staffLogin.code, 200);
    assert.equal(env.callApi("/backup", "GET", {}, staffLogin.token).code, 403);

    const responses = [
      reg,
      env.callApi("/users", "GET", {}, adminToken),
      env.callApi("/users/" + reg.user.id, "PUT", { name: "Updated LeakCheck" }, adminToken),
      env.callApi("/auth/profile", "PUT", { name: "Pemilik Baru" }, adminToken),
      env.callApi("/backup", "GET", {}, adminToken),
    ];
    for (const r of responses) {
      assert.equal(r.code, 200);
      const raw = JSON.stringify(r);
      assert.equal(raw.includes("password_hash"), false, "Response leaked password_hash");
      assert.equal(raw.includes("sha256$"), false, "Response leaked salted hash");
      assert.equal(raw.includes("pbkdf2_sha256$"), false, "Response leaked PBKDF2 hash");
    }
  });

  it("A-09: Salted PBKDF2 hash format & transparent legacy 64-hex migration on login", () => {
    const { env } = setupReadyEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const admins = env.sandbox.readRows(ss, "AdminAuth");
    assert.ok(String(admins[0].password_hash).startsWith("pbkdf2_sha256$"));

    // Insert legacy unsalted SHA-256 admin
    const legacyHash = crypto.createHash("sha256").update("LegacyPass1!").digest("hex");
    admins.push({
      id: "ADM-LEG",
      email: "legacy@example.test",
      name: "Legacy Admin",
      password_hash: legacyHash,
      role: "staff",
      updated_at: new Date().toISOString(),
    });
    env.sandbox.writeAllRows(ss, "AdminAuth", admins);

    const login = env.callApi("/auth/login", "POST", {
      email: "legacy@example.test",
      password: "LegacyPass1!",
    });
    assert.equal(login.code, 200);

    const after = env.sandbox.readRows(ss, "AdminAuth").find((a) => a.email === "legacy@example.test");
    assert.ok(String(after.password_hash).startsWith("pbkdf2_sha256$"), "Legacy hash must be rehashed to PBKDF2 on login");
  });

  it("A-11 & A-12: Login rate-limit (5 fails -> 429), session TTL, logout audit before revoke", () => {
    const { env, adminToken } = setupReadyEnv();

    // 5 failed logins -> 6th blocked 429 even with correct password
    for (let i = 0; i < 5; i++) {
      const bad = env.callApi("/auth/login", "POST", { email: "owner@example.test", password: "WrongPassword" });
      assert.equal(bad.code, 401);
    }
    const blocked = env.callApi("/auth/login", "POST", { email: "owner@example.test", password: "OwnerPass123!" });
    assert.equal(blocked.code, 429);

    // Existing valid token works, then logout writes audit and revokes immediately
    assert.equal(env.callApi("/auth/session", "GET", {}, adminToken).code, 200);
    const out = env.callApi("/auth/logout", "POST", {}, adminToken);
    assert.equal(out.code, 200);
    assert.equal(env.callApi("/auth/session", "GET", {}, adminToken).code, 401);

    const auditRows = env.sandbox.readRows(env.sandbox.SpreadsheetApp.getActiveSpreadsheet(), "AuditLog");
    assert.equal(auditRows[0].action, "LOGOUT");
  });

  it("A-13, A-14, A-15: Server-authoritative checkout, code normalization, upgrade rules, vouchers, stock & idempotency", () => {
    const { env, adminToken } = setupReadyEnv();
    const reg = env.registerMemberWithOtp({
      name: "Pembeli",
      username: "pembeli",
      email: "buyer@example.test",
      password: "BuyerPass1!",
    });

    // Reject upgrade on non-eligible category (0005 Ekonomis)
    const badUpg = env.callApi("/transactions", "POST", {
      items: [{ code: "5", qty: 1, upgrade: true }],
      customer: { name: "Pembeli", phone: "081234567890" },
    });
    assert.equal(badUpg.code, 400);

    // Reject unknown code
    const badCode = env.callApi("/transactions", "POST", {
      items: [{ code: "9999", qty: 1 }],
      customer: { name: "Pembeli", phone: "081234567890" },
    });
    assert.equal(badCode.code, 400);

    // Reject personal voucher without member token
    const badVoucher = env.callApi("/transactions", "POST", {
      items: [{ code: "47", qty: 1 }],
      voucher_code: "WELCOME5K",
      customer: { name: "Tamu", phone: "081234567890" },
    });
    assert.equal(badVoucher.code, 403);

    // Tampered payload: amount=1, discount_idr=999999, type=OUT, status=Selesai, unpadded code "47" + upgrade + WELCOME5K
    const clientOrderId = "order-uuid-12345";
    const order = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "47", qty: 2, upgrade: true }],
        voucher_code: "WELCOME5K",
        amount: 1,
        discount_idr: 999999,
        type: "OUT",
        status: "Selesai",
        timestamp: "2000-01-01T00:00:00Z",
        customer: { name: "Pembeli", phone: "081234567890" },
        client_order_id: clientOrderId,
      },
      reg.token
    );
    assert.equal(order.code, 200);
    // (26000 + 4000) * 2 = 60000 - 5000 = 55000
    assert.equal(order.item.subtotal, 60000);
    assert.equal(order.item.discount_idr, 5000);
    assert.equal(order.item.amount, 55000);
    assert.equal(order.item.type, "IN");
    assert.equal(order.item.status, "Proses");
    assert.equal(order.item.items[0].code, "0047");

    // Idempotent retry returns same transaction without decrementing stock again
    const retry = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "47", qty: 2, upgrade: true }],
        voucher_code: "WELCOME5K",
        customer: { name: "Pembeli", phone: "081234567890" },
        client_order_id: clientOrderId,
      },
      reg.token
    );
    assert.equal(retry.code, 200);
    assert.equal(retry.item.id, order.item.id);

    const prods = env.callApi("/admin/products", "GET", {}, adminToken);
    const p47 = prods.items.find((p) => p.code === "0047");
    assert.equal(p47.stock, 3); // started at 5, decremented once by 2

    // Qty > stock -> 409 OUT_OF_STOCK
    const oos = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 4 }],
      customer: { name: "Pembeli", phone: "081234567890" },
    });
    assert.equal(oos.code, 409);
    assert.equal(oos.meta.code, "OUT_OF_STOCK");
  });

  it("A-16 & A-17: Lock contention returns 503; maintenance mode rejects checkout with 503", () => {
    const { env, adminToken } = setupReadyEnv();
    env.setLockFail(true);
    const busy = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Pembeli", phone: "081234567890" },
    });
    assert.equal(busy.code, 503);
    env.setLockFail(false);

    env.callApi("/settings", "PUT", { maintenance_mode: "true", maintenance_message: "Tutup sebentar" }, adminToken);
    const maint = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Pembeli", phone: "081234567890" },
    });
    assert.equal(maint.code, 503);
    assert.equal(maint.error, "Tutup sebentar");
  });

  it("A-18: Formula injection payloads are escaped with leading apostrophe on sheet writes", () => {
    const { env, adminToken } = setupReadyEnv();
    const res = env.callApi(
      "/announcements",
      "POST",
      {
        title: "=IMPORTDATA(\"http://evil.test\")",
        message: "+SUM(1,2)",
        category: "info",
        audience: "all",
        active: true,
      },
      adminToken
    );
    assert.equal(res.code, 200);
    const escapedTitle = env.rawWrittenCells.some(
      (c) => c.sheet === "Announcements" && c.value === "'=IMPORTDATA(\"http://evil.test\")"
    );
    const escapedMsg = env.rawWrittenCells.some((c) => c.sheet === "Announcements" && c.value === "'+SUM(1,2)");
    assert.equal(escapedTitle, true);
    assert.equal(escapedMsg, true);
  });

  it("A-19, A-20, A-25: Removed endpoints return 404; status transitions & stock restore once; generic 500 error", () => {
    const { env, adminToken } = setupReadyEnv();
    for (const ep of ["/sync/import", "/reset", "/sheets/init", "/audit", "/users"]) {
      const r = env.callApi(ep, "POST", { confirm: "RESET" }, adminToken);
      assert.equal(r.code, 404, `POST ${ep} must be removed (404)`);
    }

    // Order -> Batal restores stock once; final status cannot transition again
    const tx = env.callApi("/transactions", "POST", {
      items: [{ code: "0005", qty: 2 }],
      customer: { name: "Tamu", phone: "081234567890" },
    });
    assert.equal(tx.code, 200);
    assert.equal(env.callApi("/admin/products", "GET", {}, adminToken).items.find((p) => p.code === "0005").stock, 1);

    const cancel = env.callApi("/transactions/" + tx.item.id, "PUT", { status: "Batal" }, adminToken);
    assert.equal(cancel.code, 200);
    assert.equal(cancel.item.stock_restored, "true");
    assert.equal(env.callApi("/admin/products", "GET", {}, adminToken).items.find((p) => p.code === "0005").stock, 3);

    // Illegal transition Batal -> Selesai -> 409
    assert.equal(env.callApi("/transactions/" + tx.item.id, "PUT", { status: "Selesai" }, adminToken).code, 409);

    // Owner can delete transaction
    assert.equal(env.callApi("/transactions/" + tx.item.id, "DELETE", {}, adminToken).code, 200);

    // Generic 500 error without leaking internal details
    env.setThrowOnRead(true);
    const errRes = env.callApi("/products", "GET");
    assert.equal(errRes.code, 500);
    assert.equal(errRes.error, "Terjadi kesalahan pada server");
    assert.equal(JSON.stringify(errRes).includes("secret_sheet_id_123"), false);
    assert.equal(env.getLockCount(), 0);
  });

  it("P1-08: generate-products-csv.mjs parses 46 items across 5 categories with formula-safe CSV", () => {
    const menuText = fs.readFileSync(MENU_PATH, "utf8");
    const rows = parseMenuToProductRows(menuText, 50);
    assert.equal(rows.length, 46);
    const burger = rows.find((r) => r.code === "0047");
    assert.equal(burger.name, "Brown Melt Burger");
    assert.equal(burger.category, "CHICKEN BURGER BY LESSFILLE");
    assert.equal(burger.price, 26000);

    const csv = serializeProductsCsv([
      { code: "0099", name: "=EVIL()", category: "TEST", variant: "", price: 1000, stock: 1, status: "Aktif" },
    ]);
    assert.ok(csv.includes("'=EVIL()"));
  });

  it("Member lfs_ token rejected 401 on all admin endpoints; Staff RBAC rejected 403 on Owner-only routes", () => {
    const { env, adminToken } = setupReadyEnv();
    const reg = env.registerMemberWithOtp({
      name: "Member Biasa",
      username: "memberbiasa",
      email: "memberbiasa@example.test",
      password: "MemberPass1!",
    });
    assert.equal(reg.code, 200);

    for (const [ep, method, body] of [
      ["/admin/products", "GET", {}],
      ["/transactions", "GET", {}],
      ["/users", "GET", {}],
      ["/schedules", "GET", {}],
      ["/admin/vouchers", "GET", {}],
      ["/settings", "PUT", { store_name: "Evil" }],
    ]) {
      const r = env.callApi(ep, method, body, reg.token);
      assert.equal(r.code, 401, `Member token must be 401 on ${method} ${ep}`);
    }

    // Create a staff admin and verify RBAC 403 on owner-only endpoints
    env.sandbox.createAdminAccount("staff@example.test", "StaffPass123!", "Staf Kasir", "staff");
    const staffLogin = env.callApi("/auth/login", "POST", {
      email: "staff@example.test",
      password: "StaffPass123!",
    });
    assert.equal(staffLogin.code, 200);

    // Seed an announcement and transaction as owner
    const ann = env.callApi(
      "/announcements",
      "POST",
      { title: "Info", message: "Halo", category: "info", audience: "all", active: true },
      adminToken,
    );
    assert.equal(ann.code, 200);
    const tx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Tamu", phone: "081234567891" },
    });
    assert.equal(tx.code, 200);

    assert.equal(env.callApi("/settings", "PUT", { store_name: "StaffHack" }, staffLogin.token).code, 403);
    assert.equal(env.callApi("/transactions/" + tx.item.id, "DELETE", {}, staffLogin.token).code, 403);
    assert.equal(env.callApi("/users/" + reg.user.id, "PUT", { status: "Blocked" }, staffLogin.token).code, 403);
    assert.equal(
      env.callApi(
        "/announcements",
        "POST",
        { title: "X", message: "Y", category: "info", audience: "all", active: true },
        staffLogin.token,
      ).code,
      403,
    );
    assert.equal(
      env.callApi("/announcements/" + ann.item.id, "PUT", { title: "Edit" }, staffLogin.token).code,
      403,
    );
    assert.equal(env.callApi("/announcements/" + ann.item.id, "DELETE", {}, staffLogin.token).code, 403);
    assert.equal(env.callApi("/audit", "GET", {}, staffLogin.token).code, 403);
  });

  it("Session TTL expiry via advanceClockMs() invalidates admin (>7d) and member (>30d) tokens while surviving 24h cache expiry", () => {
    const { env, adminToken } = setupReadyEnv();
    const reg = env.registerMemberWithOtp({
      name: "TTL Member",
      username: "ttlmember",
      email: "ttl@example.test",
      password: "TtlPassword1!",
    });
    assert.equal(reg.code, 200);

    // Advance 24h (well past 6h CacheService TTL) -> both member & admin survive via Sessions sheet fallback & re-hydrate cache
    env.advanceClockMs(24 * 3600 * 1000);
    assert.equal(env.callApi("/auth/session", "GET", {}, adminToken).code, 200);
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, reg.token).code, 200);
    assert.equal(env.callApi("/transactions/my", "GET", {}, reg.token).code, 200);

    // Advance past 7d (total 7d + 10s) -> admin session expires (401), member (30d TTL) stays active (200)
    env.advanceClockMs((6 * 86400 + 10) * 1000);
    assert.equal(env.callApi("/auth/session", "GET", {}, adminToken).code, 401);
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, reg.token).code, 200);

    // Advance past 30d (total 30d + 20s) -> member session expires (401)
    env.advanceClockMs((23 * 86400 + 10) * 1000);
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, reg.token).code, 401);
  });

  it("Hybrid persistent Sessions: logout revokes cache+sheet, password change/reset invalidates old admin session after cache clear, blocked member gets 403, and /backup excludes Sessions", () => {
    const { env, adminToken } = setupReadyEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    // Register two members so we can test logout & Blocked separately
    const regLogout = env.registerMemberWithOtp({
      name: "Member Logout",
      username: "memlogout",
      email: "memlogout@example.test",
      password: "LogoutPass1!",
    });
    assert.equal(regLogout.code, 200);

    const regBlock = env.registerMemberWithOtp({
      name: "Member Block",
      username: "memblock",
      email: "memblock@example.test",
      password: "BlockPass1!",
    });
    assert.equal(regBlock.code, 200);

    // Backup must NEVER leak Sessions sheet or active jtis
    const bkp = env.callApi("/backup", "GET", {}, adminToken);
    assert.equal(bkp.code, 200);
    assert.equal(Object.prototype.hasOwnProperty.call(bkp.dump, "Sessions"), false);

    // c) POST /auth/logout immediately revokes member session in BOTH cache and Sessions sheet
    assert.equal(env.callApi("/auth/logout", "POST", {}, regLogout.token).code, 200);
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, regLogout.token).code, 401);
    env.clearCache();
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, regLogout.token).code, 401);
    const remainingLogoutRows = env.sandbox
      .readRows(ss, "Sessions")
      .filter((r) => r.email === "memlogout@example.test");
    assert.equal(remainingLogoutRows.length, 0);

    // e) Blocking a member rejects with 403 even while session row is active in Sessions sheet (both cached & post-cache-eviction)
    assert.equal(
      env.callApi("/users/" + regBlock.user.id, "PUT", { status: "Blocked" }, adminToken).code,
      200,
    );
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, regBlock.token).code, 403);
    env.clearCache();
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, regBlock.token).code, 403);

    // d) Admin password change revokes old session even after cache clear; resetAdminPassword also invalidates old session after cache clear
    const secondAdminLogin = env.callApi("/auth/login", "POST", {
      email: "owner@example.test",
      password: "OwnerPass123!",
    });
    assert.equal(secondAdminLogin.code, 200);

    const pwdChange = env.callApi(
      "/auth/password",
      "PUT",
      { oldPassword: "OwnerPass123!", newPassword: "NewOwnerPass456!" },
      adminToken,
    );
    assert.equal(pwdChange.code, 200);
    assert.equal(env.callApi("/auth/session", "GET", {}, adminToken).code, 401);
    assert.equal(env.callApi("/auth/session", "GET", {}, secondAdminLogin.token).code, 401);
    env.clearCache();
    assert.equal(env.callApi("/auth/session", "GET", {}, adminToken).code, 401);
    assert.equal(env.callApi("/auth/session", "GET", {}, secondAdminLogin.token).code, 401);

    // Login again with new password, then test resetAdminPassword() & admin logout
    const reLogin = env.callApi("/auth/login", "POST", {
      email: "owner@example.test",
      password: "NewOwnerPass456!",
    });
    assert.equal(reLogin.code, 200);
    env.sandbox.resetAdminPassword("owner@example.test", "ResetOwnerPass789!");
    env.clearCache();
    assert.equal(env.callApi("/auth/session", "GET", {}, reLogin.token).code, 401);

    // Admin logout revokes cache + Sessions sheet cleanly without nested lock failure
    const finalLogin = env.callApi("/auth/login", "POST", {
      email: "owner@example.test",
      password: "ResetOwnerPass789!",
    });
    assert.equal(finalLogin.code, 200);
    assert.equal(env.callApi("/auth/logout", "POST", {}, finalLogin.token).code, 200);
    assert.equal(env.callApi("/auth/session", "GET", {}, finalLogin.token).code, 401);
    env.clearCache();
    assert.equal(env.callApi("/auth/session", "GET", {}, finalLogin.token).code, 401);
    assert.equal(env.getLockCount(), 0);
  });

  it("Checkout validation: duplicate product lines stock sum, qty<=0/decimal, Nonaktif product, guest member-email spoofing (403), rate limit (429), public formula escape & lock release on throw", () => {
    const { env, adminToken } = setupReadyEnv();

    // Add an inactive product
    const inactiveProd = env.callApi(
      "/admin/products",
      "POST",
      {
        code: "0098",
        name: "Menu Nonaktif",
        category: "LESSFILLE ALACARTE",
        price: 15000,
        stock: 10,
        status: "Nonaktif",
      },
      adminToken,
    );
    assert.equal(inactiveProd.code, 200);

    // Register active & blocked members
    const activeMember = env.registerMemberWithOtp({
      name: "Member Aktif",
      username: "maktif",
      email: "maktif@example.test",
      password: "PasswordA1!",
    });
    assert.equal(activeMember.code, 200);

    const blockedMember = env.registerMemberWithOtp({
      name: "Member Blokir",
      username: "mblokir",
      email: "mblokir@example.test",
      password: "PasswordB1!",
    });
    assert.equal(blockedMember.code, 200);
    assert.equal(env.callApi("/users/" + blockedMember.user.id, "PUT", { status: "Blocked" }, adminToken).code, 200);

    // Duplicate code with different variants summing > stock (0047 stock is 5; 3 + 3 = 6 -> 409)
    const dupSum = env.callApi("/transactions", "POST", {
      items: [
        { code: "0047", qty: 3, upgrade: false },
        { code: "47", qty: 3, upgrade: true },
      ],
      customer: { name: "Tamu", phone: "081234560001" },
    });
    assert.equal(dupSum.code, 409);
    assert.equal(dupSum.meta.code, "OUT_OF_STOCK");

    // qty <= 0 and decimal qty -> 400
    assert.equal(
      env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 0 }],
        customer: { name: "Tamu", phone: "081234560002" },
      }).code,
      400,
    );
    assert.equal(
      env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 1.5 }],
        customer: { name: "Tamu", phone: "081234560002" },
      }).code,
      400,
    );

    // Inactive product -> 400
    assert.equal(
      env.callApi("/transactions", "POST", {
        items: [{ code: "0098", qty: 1 }],
        customer: { name: "Tamu", phone: "081234560002" },
      }).code,
      400,
    );

    // Guest checkout spoofing registered member email (both Aktif and Blocked) -> 403
    const spoofActive = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Penipu", phone: "081234560003", email: "maktif@example.test" },
    });
    assert.equal(spoofActive.code, 403);

    const spoofBlocked = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Penipu", phone: "081234560004", email: "mblokir@example.test" },
    });
    assert.equal(spoofBlocked.code, 403);

    // Public formula injection in POST /auth/user/register & POST /transactions + clean readback without literal "'"
    const formulaReg = env.registerMemberWithOtp({
      name: "=HYPERLINK(\"http://evil\")",
      username: "formulatest",
      email: "formula@example.test",
      address: "- Jl. Slamet Riyadi No 10",
      password: "PasswordF1!",
    });
    assert.equal(formulaReg.code, 200);
    assert.ok(
      env.rawWrittenCells.some((c) => c.sheet === "Users" && c.value === "'=HYPERLINK(\"http://evil\")"),
      "Users sheet must escape leading '=' with apostrophe",
    );
    assert.ok(
      env.rawWrittenCells.some((c) => c.sheet === "Users" && c.value === "'- Jl. Slamet Riyadi No 10"),
      "Users sheet must escape leading '-' with apostrophe",
    );
    // Reading back via profile must NOT leak leading escape apostrophe
    const formulaProf = env.callApi("/auth/user/profile", "GET", {}, formulaReg.token);
    assert.equal(formulaProf.code, 200);
    assert.equal(formulaProf.user.address, "- Jl. Slamet Riyadi No 10");

    const formulaTx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "@SUM(A1:A5)", phone: "081234560005", notes: "- Tanpa sambal" },
    });
    assert.equal(formulaTx.code, 200);
    assert.ok(
      env.rawWrittenCells.some((c) => c.sheet === "Transactions" && c.value === "'@SUM(A1:A5)"),
      "Transactions sheet must escape leading '@'",
    );
    const txAdminList = env.callApi("/transactions", "GET", {}, adminToken);
    const foundFormulaTx = txAdminList.items.find((t) => t.id === formulaTx.item.id);
    assert.equal(foundFormulaTx.user_name, "@SUM(A1:A5)");

    // Ensure writeAllRows NEVER called clearContents() on data sheets
    for (const sName of ["Products", "Transactions", "Users", "Announcements"]) {
      const sh = env.sheets.get(sName);
      assert.equal(sh._getClearContentsCalls(), 0, `${sName} must never call clearContents()`);
    }

    // Rate limit on POST /transactions per phone (8 allowed, 9th -> 429)
    for (let i = 0; i < 8; i++) {
      env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 99 }], // fails 409 stock, still counts toward phone order RL
        customer: { name: "Spammer", phone: "081999888777" },
      });
    }
    const rlOrder = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Spammer", phone: "081999888777" },
    });
    assert.equal(rlOrder.code, 429);

    // Rate limit on POST /auth/user/register per email (5 allowed, 6th -> 429)
    for (let i = 0; i < 5; i++) {
      env.callApi("/auth/user/register", "POST", {
        name: "Spam Reg",
        username: "spamreg" + i,
        email: "maktif@example.test", // existing email -> 409, still counts toward register RL
        password: "PasswordR1!",
      });
    }
    const rlReg = env.callApi("/auth/user/register", "POST", {
      name: "Spam Reg",
      username: "spamreg99",
      email: "maktif@example.test",
      password: "PasswordR1!",
    });
    assert.equal(rlReg.code, 429);

    // setThrowOnRead(true) during POST /transactions must return 500 AND release ScriptLock (getLockCount === 0)
    env.setThrowOnRead(true);
    const throwTx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Tamu", phone: "081234560099" },
    });
    assert.equal(throwTx.code, 500);
    assert.equal(env.getLockCount(), 0);
    env.setThrowOnRead(false);
  });

  it("normalizePhone() canonicalizes Indonesian mobile variants idempotently and rejects invalid inputs", () => {
    const env = createGasEnv();
    const norm = env.sandbox.normalizePhone;

    const validVariants = [
      "008123456789",
      "000628123456789",
      "+62 812-3456-789",
      "6208123456789",
      "08123456789",
      "8123456789",
      8123456789,
      "0008123456789",
      "62628123456789",
      "+62 (0)812 3456 789",
    ];
    for (const v of validVariants) {
      const out = norm(v);
      assert.equal(out, "08123456789", `Expected ${String(v)} -> 08123456789, got ${out}`);
      assert.equal(norm(out), out, `normalizePhone must be idempotent for ${out}`);
    }

    // Boundary lengths: 9 digits (08 + 7) and 15 digits (08 + 13)
    assert.equal(norm("081234567"), "081234567");
    assert.equal(norm("081234567890123"), "081234567890123");

    const invalidInputs = [
      "",
      "   ",
      null,
      undefined,
      "0000000000",
      "abc-def-ghi",
      "08123456", // 8 digits (too short)
      "0812345678901234", // 16 digits (too long)
      "02112345678", // landline, not mobile 08...
      "+622112345678", // landline with +62
      "07123456789", // non-08 prefix
    ];
    for (const bad of invalidInputs) {
      assert.equal(norm(bad), null, `Expected invalid input ${String(bad)} -> null`);
    }
  });

  it("Enforces unique canonical phone (409) on register, profile update, admin user create/update, including legacy formats", () => {
    const { env, adminToken } = setupReadyEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    // Register first member with canonical phone
    const reg1 = env.registerMemberWithOtp({
      name: "Member Satu",
      username: "memsatu",
      email: "memsatu@example.test",
      phone: "08123456789",
      password: "Password1!",
    });
    assert.equal(reg1.code, 200);
    assert.equal(reg1.user.phone, "08123456789");

    const usersBefore = env.sandbox.readRows(ss, "Users").length;
    const annsBefore = env.sandbox.readRows(ss, "Announcements").length;
    const vouchersBefore = env.sandbox.readRows(ss, "Vouchers").length;

    // Duplicate registration with different prefix variants -> 409 with zero side effects
    for (const dupPhone of ["+62 812-3456-789", "000628123456789", "008123456789", "6208123456789"]) {
      const regDup = env.registerMemberWithOtp({
        name: "Member Duplikat",
        username: "memdup" + dupPhone.replace(/\D/g, "").slice(-4),
        email: "dup_" + dupPhone.replace(/\D/g, "").slice(0, 6) + "@example.test",
        phone: dupPhone,
        password: "Password2!",
      });
      assert.equal(regDup.code, 409, `Duplicate phone ${dupPhone} must be rejected 409`);
      assert.equal(regDup.token, undefined, "Rejected registration must not issue session token");
    }
    assert.equal(env.sandbox.readRows(ss, "Users").length, usersBefore);
    assert.equal(env.sandbox.readRows(ss, "Announcements").length, annsBefore);
    assert.equal(env.sandbox.readRows(ss, "Vouchers").length, vouchersBefore);

    // Inject legacy user rows with raw numeric phone & old +62 format directly into Users sheet
    const legacyUsers = env.sandbox.readRows(ss, "Users");
    legacyUsers.push(
      {
        id: "USR_LEG_NUM",
        name: "Legacy Numeric",
        email: "legnum@example.test",
        username: "legnum",
        password_hash: "",
        phone: 81299887766,
        address: "",
        saved_addresses: "[]",
        branch: "",
        status: "Aktif",
        last_login: "",
      },
      {
        id: "USR_LEG_FMT",
        name: "Legacy Formatted",
        email: "legfmt@example.test",
        username: "legfmt",
        password_hash: "",
        phone: "+62 813-5555-666",
        address: "",
        saved_addresses: "[]",
        branch: "",
        status: "Aktif",
        last_login: "",
      },
    );
    env.sandbox.writeAllRows(ss, "Users", legacyUsers);

    const regVsNum = env.registerMemberWithOtp({
      name: "Clash Numeric",
      username: "clashnum",
      email: "clashnum@example.test",
      phone: "081299887766",
      password: "Password3!",
    });
    assert.equal(regVsNum.code, 409);

    const regVsFmt = env.registerMemberWithOtp({
      name: "Clash Formatted",
      username: "clashfmt",
      email: "clashfmt@example.test",
      phone: "008135555666",
      password: "Password4!",
    });
    assert.equal(regVsFmt.code, 409);

    // PUT /auth/user/profile rejects another user's phone (409, sheet unchanged)
    const profConflict = env.callApi(
      "/auth/user/profile",
      "PUT",
      { phone: "0006281299887766" },
      reg1.token,
    );
    assert.equal(profConflict.code, 409);
    const afterConflict = env.sandbox.readRows(ss, "Users").find((u) => u.email === "memsatu@example.test");
    assert.equal(afterConflict.phone, "08123456789");

    // PUT /auth/user/profile allows saving own phone in a different prefix format -> 200 canonical
    const profOwn = env.callApi(
      "/auth/user/profile",
      "PUT",
      { phone: "+62 812-3456-789" },
      reg1.token,
    );
    assert.equal(profOwn.code, 200);
    assert.equal(profOwn.user.phone, "08123456789");

    // PUT /auth/user/profile allows clearing phone to empty string -> 200
    const profClear = env.callApi("/auth/user/profile", "PUT", { phone: "" }, reg1.token);
    assert.equal(profClear.code, 200);
    assert.equal(profClear.user.phone, "");

    // POST /admin/users rejects duplicate phone (409) and allows multiple accounts with empty phone (200)
    const adminDup = env.callApi(
      "/admin/users",
      "POST",
      { name: "Admin Dup", email: "admindup@example.test", phone: "0081299887766" },
      adminToken,
    );
    assert.equal(adminDup.code, 409);

    const emptyA = env.callApi(
      "/admin/users",
      "POST",
      { name: "Empty Phone A", email: "emptya@example.test", phone: "" },
      adminToken,
    );
    const emptyB = env.callApi(
      "/admin/users",
      "POST",
      { name: "Empty Phone B", email: "emptyb@example.test", phone: "   " },
      adminToken,
    );
    assert.equal(emptyA.code, 200);
    assert.equal(emptyB.code, 200);

    // PUT /users/:id rejects duplicate phone (409), allows own phone variant (200), allows clearing (200)
    const putDup = env.callApi(
      "/users/" + emptyA.item.id,
      "PUT",
      { phone: "08135555666" },
      adminToken,
    );
    assert.equal(putDup.code, 409);

    const putAssign = env.callApi(
      "/users/" + emptyA.item.id,
      "PUT",
      { phone: "081566667777" },
      adminToken,
    );
    assert.equal(putAssign.code, 200);
    assert.equal(putAssign.item.phone, "081566667777");

    const putOwnVariant = env.callApi(
      "/users/" + emptyA.item.id,
      "PUT",
      { phone: "0006281566667777" },
      adminToken,
    );
    assert.equal(putOwnVariant.code, 200);
    assert.equal(putOwnVariant.item.phone, "081566667777");

    const putClear = env.callApi(
      "/users/" + emptyA.item.id,
      "PUT",
      { phone: "" },
      adminToken,
    );
    assert.equal(putClear.code, 200);
    assert.equal(putClear.item.phone, "");
  });

  it("Enforces online order quantity limits (MAX_ITEM_QTY=20, MAX_ORDER_TOTAL_QTY=30) with zero side effects", () => {
    const { env, adminToken } = setupReadyEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    // Raise stock to 50 for both products so limits are tested independently of stock exhaustion
    const seededProds = env.sandbox.readRows(ss, "Products");
    const prod47 = seededProds.find((p) => p.code === "0047");
    const prod05 = seededProds.find((p) => p.code === "0005");
    assert.equal(env.callApi("/admin/products/" + prod47.id, "PUT", { stock: 50 }, adminToken).code, 200);
    assert.equal(env.callApi("/admin/products/" + prod05.id, "PUT", { stock: 50 }, adminToken).code, 200);

    // Create a voucher to verify rejected orders do NOT consume voucher/redemptions
    assert.equal(
      env.callApi(
        "/announcements",
        "POST",
        {
          title: "Promo Limit",
          message: "Test",
          category: "voucher",
          audience: "all",
          voucher_code: "LIM5K",
          discount_type: "fixed",
          discount_value: 5000,
          min_order: 15000,
          max_uses: 5,
          per_user_limit: 1,
          active: true,
        },
        adminToken,
      ).code,
      200,
    );

    const txBefore = env.sandbox.readRows(ss, "Transactions").length;
    const redBefore = env.sandbox.readRows(ss, "VoucherRedemptions").length;

    // Single item qty 21 -> 400 with WhatsApp guidance
    const overItem = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 21 }],
      voucher_code: "LIM5K",
      customer: { name: "Pemborong A", phone: "081200001111" },
    });
    assert.equal(overItem.code, 400);
    assert.match(overItem.error, /whatsapp/i);

    // Duplicate lines summing 16 + 15 = 31 -> 400 with WhatsApp guidance
    const overDupTotal = env.callApi("/transactions", "POST", {
      items: [
        { code: "0047", qty: 16, upgrade: false },
        { code: "47", qty: 15, upgrade: true },
      ],
      voucher_code: "LIM5K",
      customer: { name: "Pemborong B", phone: "081200002222" },
    });
    assert.equal(overDupTotal.code, 400);
    assert.match(overDupTotal.error, /whatsapp/i);

    // Different products summing 16 + 15 = 31 -> 400
    const overMixedTotal = env.callApi("/transactions", "POST", {
      items: [
        { code: "0047", qty: 16 },
        { code: "0005", qty: 15 },
      ],
      customer: { name: "Pemborong C", phone: "081200003333" },
    });
    assert.equal(overMixedTotal.code, 400);
    assert.match(overMixedTotal.error, /whatsapp/i);

    // Zero side effects: stock untouched, no transaction, no voucher redemption, lock released
    const prodsAfterReject = env.sandbox.readRows(ss, "Products");
    assert.equal(Number(prodsAfterReject.find((p) => p.code === "0047").stock), 50);
    assert.equal(Number(prodsAfterReject.find((p) => p.code === "0005").stock), 50);
    assert.equal(env.sandbox.readRows(ss, "Transactions").length, txBefore);
    assert.equal(env.sandbox.readRows(ss, "VoucherRedemptions").length, redBefore);
    assert.equal(env.getLockCount(), 0);

    // Exact boundary: 20 per item and 30 total -> 200
    const exactOk = env.callApi("/transactions", "POST", {
      items: [
        { code: "0047", qty: 20 },
        { code: "0005", qty: 10 },
      ],
      voucher_code: "LIM5K",
      customer: { name: "Pemesan Pas", phone: "081200004444" },
    });
    assert.equal(exactOk.code, 200);
    const prodsAfterOk = env.sandbox.readRows(ss, "Products");
    assert.equal(Number(prodsAfterOk.find((p) => p.code === "0047").stock), 30);
    assert.equal(Number(prodsAfterOk.find((p) => p.code === "0005").stock), 40);
    assert.equal(env.getLockCount(), 0);
  });

  it("GET /backup exports all 10 sheets with consistent voucher data and dynamic audit log count", () => {
    const { env, adminToken } = setupReadyEnv();

    const ann = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Backup",
        message: "Cek sinkronisasi backup",
        category: "voucher",
        audience: "all",
        voucher_code: "BKP5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 15000,
        max_uses: 3,
        per_user_limit: 1,
        active: true,
      },
      adminToken,
    );
    assert.equal(ann.code, 200);

    // Redeem once so used_count=1 is reflected in both Vouchers & Announcements dump
    const tx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "BKP5K",
      customer: { name: "Pembeli Backup", phone: "081255551111" },
    });
    assert.equal(tx.code, 200);

    const backup = env.callApi("/backup", "GET", {}, adminToken);
    assert.equal(backup.code, 200);

    const expectedSheets = [
      "AdminAuth",
      "Products",
      "Transactions",
      "Schedules",
      "Users",
      "Announcements",
      "Vouchers",
      "VoucherRedemptions",
      "OutletOps",
      "Settings",
      "AuditLog",
    ];
    assert.equal(Object.keys(backup.dump).length, 11);
    assert.equal(backup.dump.Sessions, undefined, "Sessions must never be exported in /backup");
    assert.equal(backup.dump.CashierPins, undefined, "CashierPins must never be exported in /backup");
    for (const name of expectedSheets) {
      assert.ok(Array.isArray(backup.dump[name]), `Backup must contain sheet ${name}`);
    }

    const dumpedAnn = backup.dump.Announcements.find((a) => a.voucher_code === "BKP5K");
    const dumpedVoucher = backup.dump.Vouchers.find((v) => v.code === "BKP5K");
    assert.ok(dumpedAnn);
    assert.ok(dumpedVoucher);
    assert.equal(dumpedAnn.used_count, 1);
    assert.equal(dumpedVoucher.used_count, 1);
    assert.equal(dumpedAnn.voucher_status, dumpedVoucher.status);
    assert.equal(dumpedAnn.max_uses, dumpedVoucher.max_uses);

    // AuditLog latest entry must dynamically say "Export backup 11 sheet"
    const audit = env.callApi("/audit", "GET", {}, adminToken);
    assert.equal(audit.code, 200);
    const latestBackupAudit = audit.items.find((row) => row.action === "BACKUP");
    assert.ok(latestBackupAudit, "Backup audit log entry must exist");
    assert.equal(latestBackupAudit.details, "Export backup 11 sheet");
  });

  it("Tahap 2 Security: session 5-per-account cap, admin eviction immunity, zombie prevention, TOKEN_SECRET 500, split-item >20, guest phone privacy", () => {
    const { env, adminToken } = setupReadyEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    // 1. Register member & issue 6 additional logins -> 7 total, only 5 newest remain valid
    const reg = env.registerMemberWithOtp({
      name: "Multi Device",
      username: "multidev",
      email: "multidev@example.test",
      phone: "081255551111",
      password: "PasswordM1!",
    });
    assert.equal(reg.code, 200);
    const tokens = [reg.token];
    for (let i = 0; i < 6; i++) {
      const lg = env.callApi("/auth/user/login", "POST", {
        identifier: "multidev@example.test",
        password: "PasswordM1!",
      });
      assert.equal(lg.code, 200);
      tokens.push(lg.token);
    }
    // Oldest 2 tokens evicted & revoked
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, tokens[0]).code, 401);
    assert.equal(env.callApi("/auth/user/profile", "GET", {}, tokens[1]).code, 401);
    // Newest 5 tokens valid
    for (let i = 2; i < tokens.length; i++) {
      assert.equal(env.callApi("/auth/user/profile", "GET", {}, tokens[i]).code, 200);
    }

    // 2. Admin session eviction immunity when Sessions sheet exceeds MAX_SESSION_ROWS (500)
    const nowSec = Math.floor(env.sandbox.Date.now() / 1000);
    const currentSessions = env.sandbox.readRows(ss, "Sessions");
    for (let i = 0; i < 505; i++) {
      currentSessions.push({
        jti: "flood_jti_" + i,
        typ: "member",
        email: "flood" + i + "@example.test",
        role: "member",
        pwd_ver: "",
        iat: nowSec - i,
        exp: nowSec + 86400,
        revoked_at: "",
      });
    }
    env.sandbox.writeAllRows(ss, "Sessions", currentSessions);
    // Trigger one more member login -> trims total to 500, MUST preserve admin session
    const lgTrim = env.callApi("/auth/user/login", "POST", {
      identifier: "multidev@example.test",
      password: "PasswordM1!",
    });
    assert.equal(lgTrim.code, 200);
    env.clearCache();
    assert.equal(env.callApi("/auth/session", "GET", {}, adminToken).code, 200, "Admin session must never be evicted by member flood");

    // 3. Zombie session prevention via revoked_<jti> marker even if sheet row still exists
    const latestMemberTok = lgTrim.token;
    const jtiPart = latestMemberTok.slice(4).split(".")[0];
    const rowsBeforeLogout = env.sandbox.readRows(ss, "Sessions");
    const targetRow = rowsBeforeLogout.find((r) => r.jti === jtiPart);
    assert.ok(targetRow);
    const logoutRes = env.callApi("/auth/logout", "POST", {}, latestMemberTok);
    assert.equal(logoutRes.code, 200);
    // Simulate stale replica/race re-inserting sheet row while revoked_<jti> is cached
    const rowsAfterLogout = env.sandbox.readRows(ss, "Sessions");
    rowsAfterLogout.push(targetRow);
    env.sandbox.writeAllRows(ss, "Sessions", rowsAfterLogout);
    assert.equal(
      env.callApi("/auth/user/profile", "GET", {}, latestMemberTok).code,
      401,
      "revoked_<jti> marker must prevent zombie session re-hydration"
    );

    // 4. Split Regular + Upgrade for same product exceeding MAX_ITEM_QTY (20) -> 400
    const splitOrder = env.callApi("/transactions", "POST", {
      items: [
        { code: "0047", variant: "Regular", qty: 12 },
        { code: "0047", variant: "Upgrade", qty: 9 },
      ],
      customer: { name: "Split Buyer", phone: "081266661111" },
    });
    assert.equal(splitOrder.code, 400);

    // 5. Guest probing /vouchers/validate with a registered member's phone must NOT leak 409 alreadyUsed
    const createPubVoucher = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Publik Privacy",
        message: "Diskon 3000",
        category: "promo",
        audience: "all",
        voucher_code: "PRIV3K",
        discount_type: "fixed",
        discount_value: 3000,
        min_order: 15000,
        max_uses: 10,
        per_user_limit: 1,
        active: true,
      },
      adminToken,
    );
    assert.equal(createPubVoucher.code, 200);
    const memberOrder = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", variant: "Regular", qty: 1 }],
        customer: { name: "Multi Device", phone: "081255551111" },
        voucher_code: "PRIV3K",
      },
      tokens[tokens.length - 1],
    );
    assert.equal(memberOrder.code, 200);

    const guestProbe = env.callApi("/vouchers/validate", "POST", {
      code: "PRIV3K",
      subtotal: 25000,
      phone: "081255551111",
    });
    assert.equal(guestProbe.code, 200, "Guest sending registered member phone must not learn member voucher history");

    // 6. Missing TOKEN_SECRET returns 500 (not 401) on admin & member login
    const savedSecret = env.propsStore.get("TOKEN_SECRET");
    env.propsStore.delete("TOKEN_SECRET");
    const adminNoSec = env.callApi("/auth/login", "POST", {
      email: "owner@example.test",
      password: "OwnerPass123!",
    });
    assert.equal(adminNoSec.code, 500);
    const memberNoSec = env.callApi("/auth/user/login", "POST", {
      identifier: "multidev@example.test",
      password: "PasswordM1!",
    });
    assert.equal(memberNoSec.code, 500);
    env.propsStore.set("TOKEN_SECRET", savedSecret);

    // 7. Login success rate limit (>20 successful logins within 15m -> 429)
    let hit429 = false;
    for (let i = 0; i < 25; i++) {
      const r = env.callApi("/auth/login", "POST", {
        email: "owner@example.test",
        password: "OwnerPass123!",
      });
      if (r.code === 429) {
        hit429 = true;
        break;
      }
      assert.equal(r.code, 200);
    }
    assert.ok(hit429, "Repeated extreme successful logins must be rate-limited with 429");
  });

  it("Tahap 2 Email OTP Registration: request-otp, cooldown, 5x wrong destroy, 3/24h cap, 85 daily global cap, single-use & WELCOME5K", () => {
    const { env } = setupReadyEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    const payload = {
      name: "User OTP",
      username: "userotp",
      email: "userotp@example.test",
      phone: "081277770001",
      password: "OtpPassword1!",
    };

    // Register without OTP -> 400 (use separate email so register RL doesn't interfere with 5x wrong OTP test)
    const noOtp = env.callApi("/auth/user/register", "POST", {
      ...payload,
      email: "nootp@example.test",
      username: "nootpuser",
      phone: "081277770099",
    });
    assert.equal(noOtp.code, 400);

    // Request OTP -> 200, sends email, NEVER leaks OTP in HTTP response
    const req1 = env.callApi("/auth/user/register/request-otp", "POST", payload);
    assert.equal(req1.code, 200);
    assert.equal(req1.sent, true);
    assert.equal(req1.expires_in_sec, 600);
    assert.equal(req1.cooldown_sec, 60);
    assert.equal(req1.remaining_sends, 2);
    assert.equal(env.sentEmails.length, 1);
    const otp1 = env.extractOtpFromEmail(env.sentEmails[0]);
    assert.match(otp1, /^\d{6}$/);
    assert.ok(!JSON.stringify(req1).includes(otp1), "HTTP response must never expose OTP code");

    // Immediate resend within 60s -> 429 with retry_after_sec
    const cd = env.callApi("/auth/user/register/request-otp", "POST", payload);
    assert.equal(cd.code, 429);
    assert.ok(cd.meta && cd.meta.retry_after_sec > 0);
    assert.equal(env.sentEmails.length, 1);

    // 5x wrong OTP -> 1..4 return 400, 5th returns 429 & destroys OTP
    const wrongCode = otp1 === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) {
      const bad = env.callApi("/auth/user/register", "POST", { ...payload, otp_code: wrongCode });
      assert.equal(bad.code, 400);
    }
    const fifthBad = env.callApi("/auth/user/register", "POST", { ...payload, otp_code: wrongCode });
    assert.equal(fifthBad.code, 429);

    // Advance 6 minutes (clears 5m register RL & 60s cooldown), old OTP must be gone (400)
    env.advanceClockMs(6 * 60 * 1000);
    const afterDestroy = env.callApi("/auth/user/register", "POST", { ...payload, otp_code: otp1 });
    assert.equal(afterDestroy.code, 400);

    // Resend #2 & #3 succeed, #4 within 24h -> 429
    const req2 = env.callApi("/auth/user/register/request-otp", "POST", payload);
    assert.equal(req2.code, 200);
    assert.equal(req2.remaining_sends, 1);
    env.advanceClockMs(65 * 1000);

    const req3 = env.callApi("/auth/user/register/request-otp", "POST", payload);
    assert.equal(req3.code, 200);
    assert.equal(req3.remaining_sends, 0);
    const otp3 = env.extractOtpFromEmail(env.sentEmails[env.sentEmails.length - 1]);
    env.advanceClockMs(65 * 1000);

    const req4 = env.callApi("/auth/user/register/request-otp", "POST", payload);
    assert.equal(req4.code, 429);

    // Valid OTP #3 registers user, grants WELCOME5K, sets auth_provider="email"
    const okReg = env.callApi("/auth/user/register", "POST", { ...payload, otp_code: otp3 });
    assert.equal(okReg.code, 200);
    assert.equal(okReg.user.auth_provider, "email");
    assert.ok(okReg.token.startsWith("lfs_"));
    const anns = env.callApi("/announcements", "GET", {}, okReg.token);
    assert.ok(anns.items.some((a) => a.voucher && a.voucher.code === "WELCOME5K"));

    // Duplicate email rejected 409 BEFORE burning MailApp quota
    const sentBeforeDup = env.sentEmails.length;
    const dupReq = env.callApi("/auth/user/register/request-otp", "POST", payload);
    assert.equal(dupReq.code, 409);
    assert.equal(env.sentEmails.length, sentBeforeDup);

    // Daily global limit (85) -> 503 suggesting Google Login without calling MailApp
    const todayKey = "OTP_DAILY_" + env.sandbox.todayJakartaYmd();
    env.propsStore.set(todayKey, "85");
    const sentBeforeCap = env.sentEmails.length;
    const capRes = env.callApi("/auth/user/register/request-otp", "POST", {
      name: "Global Cap User",
      username: "globalcap",
      email: "globalcap@example.test",
      password: "CapPassword1!",
    });
    assert.equal(capRes.code, 503);
    assert.match(capRes.error, /Google/i);
    assert.equal(env.sentEmails.length, sentBeforeCap);

    // Verify Users sheet schema migrated to include auth_provider & google_sub
    const usersHeaders = ss.getSheetByName("Users")._getRawGrid()[0];
    assert.ok(usersHeaders.includes("auth_provider"));
    assert.ok(usersHeaders.includes("google_sub"));
  });

  it("Tahap 2 Google Login: server-side tokeninfo verification, auto-create without OTP, needs_phone, linking & Blocked 403", () => {
    const { env, adminToken } = setupReadyEnv();
    const CLIENT_ID = "1234567890-testclient.apps.googleusercontent.com";

    // Before GOOGLE_CLIENT_ID configured -> 503
    const unconf = env.callApi("/auth/user/google", "POST", { id_token: "tok_any" });
    assert.equal(unconf.code, 503);

    env.sandbox.setupGoogleClientId(CLIENT_ID);

    const nowSec = () => Math.floor(env.sandbox.Date.now() / 1000);
    const tokenMap = new Map();
    env.setUrlFetchHandler((url) => {
      const m = url.match(/id_token=([^&]+)/);
      const tok = m ? decodeURIComponent(m[1]) : "";
      if (!tokenMap.has(tok)) {
        return { code: 400, body: { error_description: "Invalid Value" } };
      }
      return { code: 200, body: tokenMap.get(tok)() };
    });

    // Wrong aud -> 401
    tokenMap.set("bad_aud", () => ({
      aud: "wrong-client.apps.googleusercontent.com",
      iss: "https://accounts.google.com",
      email: "guser@example.test",
      email_verified: "true",
      sub: "sub-001",
      name: "Google User",
      exp: String(nowSec() + 3600),
    }));
    assert.equal(env.callApi("/auth/user/google", "POST", { id_token: "bad_aud" }).code, 401);

    // Unverified email -> 401
    tokenMap.set("bad_ver", () => ({
      aud: CLIENT_ID,
      iss: "https://accounts.google.com",
      email: "guser@example.test",
      email_verified: "false",
      sub: "sub-001",
      name: "Google User",
      exp: String(nowSec() + 3600),
    }));
    assert.equal(env.callApi("/auth/user/google", "POST", { id_token: "bad_ver" }).code, 401);

    // Expired token -> 401
    tokenMap.set("bad_exp", () => ({
      aud: CLIENT_ID,
      iss: "https://accounts.google.com",
      email: "guser@example.test",
      email_verified: true,
      sub: "sub-001",
      name: "Google User",
      exp: String(nowSec() - 10),
    }));
    assert.equal(env.callApi("/auth/user/google", "POST", { id_token: "bad_exp" }).code, 401);

    // Valid new Google user -> creates account without OTP, grants WELCOME5K, needs_phone=true
    tokenMap.set("good_new", () => ({
      aud: CLIENT_ID,
      iss: "https://accounts.google.com",
      email: "guser@example.test",
      email_verified: "true",
      sub: "sub-001",
      name: "Google Baru",
      exp: String(nowSec() + 3600),
    }));
    const gNew = env.callApi("/auth/user/google", "POST", { id_token: "good_new", branch: "Colomadu" });
    assert.equal(gNew.code, 200);
    assert.equal(gNew.is_new_user, true);
    assert.equal(gNew.needs_phone, true);
    assert.equal(gNew.user.auth_provider, "google");
    assert.equal(gNew.user.email, "guser@example.test");
    assert.equal(gNew.user.google_sub, undefined, "google_sub must not leak in response");
    assert.equal(env.sentEmails.length, 0, "Google login must not consume MailApp OTP quota");

    const gAnns = env.callApi("/announcements", "GET", {}, gNew.token);
    assert.ok(gAnns.items.some((a) => a.voucher && a.voucher.code === "WELCOME5K"));

    // Manual password login on Google-only account -> safely rejected 401
    assert.equal(
      env.callApi("/auth/user/login", "POST", { identifier: "guser@example.test", password: "" }).code,
      401
    );
    assert.equal(
      env.callApi("/auth/user/login", "POST", { identifier: "guser@example.test", password: "SomePassword1!" }).code,
      401
    );

    // Add phone via profile, then repeat Google login -> is_new_user=false, needs_phone=false
    const addPhone = env.callApi("/auth/user/profile", "PUT", { phone: "081288887777" }, gNew.token);
    assert.equal(addPhone.code, 200);
    const gAgain = env.callApi("/auth/user/google", "POST", { id_token: "good_new" });
    assert.equal(gAgain.code, 200);
    assert.equal(gAgain.is_new_user, false);
    assert.equal(gAgain.needs_phone, false);

    // Existing email user logs in with Google -> links account as auth_provider="both"
    const regEmail = env.registerMemberWithOtp({
      name: "Email Then Google",
      username: "emailgoog",
      email: "both@example.test",
      password: "BothPassword1!",
    });
    assert.equal(regEmail.code, 200);
    tokenMap.set("good_both", () => ({
      aud: CLIENT_ID,
      iss: "accounts.google.com",
      email: "both@example.test",
      email_verified: true,
      sub: "sub-both",
      name: "Email Then Google",
      exp: String(nowSec() + 3600),
    }));
    const gBoth = env.callApi("/auth/user/google", "POST", { id_token: "good_both" });
    assert.equal(gBoth.code, 200);
    assert.equal(gBoth.is_new_user, false);
    assert.equal(gBoth.user.auth_provider, "both");

    // Blocked Google user -> 403
    const blk = env.callApi("/users/" + gNew.user.id, "PUT", { status: "Blocked" }, adminToken);
    assert.equal(blk.code, 200);
    const gBlocked = env.callApi("/auth/user/google", "POST", { id_token: "good_new" });
    assert.equal(gBlocked.code, 403);
  });
});
