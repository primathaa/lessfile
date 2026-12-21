import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createGasEnv } from "./gas-harness.mjs";

function setupVoucherEnv() {
  const env = createGasEnv();
  env.sandbox.setupInitialAdmin("owner@example.test", "OwnerPass123!", "Pemilik Uji");
  const login = env.callApi("/auth/login", "POST", {
    email: "owner@example.test",
    password: "OwnerPass123!",
  });
  assert.equal(login.ok, true);

  const p1 = env.callApi(
    "/admin/products",
    "POST",
    {
      code: "0047",
      name: "Brown Melt Burger",
      category: "CHICKEN BURGER BY LESSFILLE",
      variant: "Regular",
      price: 30000,
      stock: 50,
      status: "Aktif",
    },
    login.token,
  );
  assert.equal(p1.ok, true);

  return { env, adminToken: login.token };
}

describe("Voucher Quota, Single-Use, Expiry & Redemptions Enforcement", () => {
  it("migrateSchemas creates Vouchers & VoucherRedemptions tabs and backfills safely", () => {
    const { env } = setupVoucherEnv();
    const res = env.sandbox.migrateSchemas();
    assert.equal(res.ok, true);
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    assert.ok(ss.getSheetByName("Vouchers"), "Vouchers sheet must exist");
    assert.ok(ss.getSheetByName("VoucherRedemptions"), "VoucherRedemptions sheet must exist");
  });

  it("enforces max_discount cap, min_order, and WIB expires_at in POST /vouchers/validate", () => {
    const { env, adminToken } = setupVoucherEnv();

    // Percent voucher with max_discount cap & min_order
    const createdPct = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Diskon 50% Maks 10K",
        message: "Promo spesial burger",
        category: "voucher",
        audience: "all",
        voucher_code: "HALF10K",
        discount_type: "percent",
        discount_value: 50,
        max_discount: 10000,
        min_order: 25000,
        max_uses: 5,
        per_user_limit: 1,
        expires_at: "2099-12-31 23:59",
        terms: "Berlaku untuk semua cabang\nMaksimal 1x per pelanggan",
        active: true,
      },
      adminToken,
    );
    assert.equal(createdPct.code, 200);
    assert.equal(createdPct.item.max_discount, 10000);
    assert.equal(createdPct.item.max_uses, 5);
    assert.equal(createdPct.item.per_user_limit, 1);

    // Below min_order -> 400
    const lowSub = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "HALF10K",
      subtotal: 20000,
      phone: "081234567890",
    });
    assert.equal(lowSub.ok, false);
    assert.equal(lowSub.code, 400);

    // Above min_order -> capped at 10000 instead of 50% of 60000 (30000)
    const okVal = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "HALF10K",
      subtotal: 60000,
      phone: "081234567890",
    });
    assert.equal(okVal.ok, true);
    assert.equal(okVal.code, 200);
    assert.equal(okVal.voucher_code, "HALF10K");
    assert.equal(okVal.discount_idr, 10000);

    // Expired voucher (WIB timestamp in the past)
    const createdExp = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Kemarin",
        message: "Sudah berakhir",
        category: "voucher",
        audience: "all",
        voucher_code: "OLD5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 0,
        max_uses: 10,
        per_user_limit: 1,
        expires_at: "2020-01-01 12:00",
        active: true,
      },
      adminToken,
    );
    assert.equal(createdExp.code, 200);

    const expVal = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "OLD5K",
      subtotal: 30000,
      phone: "081234567890",
    });
    assert.equal(expVal.ok, false);
    assert.equal(expVal.code, 400);

    // Storefront listing must exclude expired voucher
    const pubList = env.callApi("/vouchers", "GET");
    assert.equal(pubList.ok, true);
    const codes = pubList.items.map((v) => v.code);
    assert.ok(codes.includes("HALF10K"));
    assert.ok(!codes.includes("OLD5K"));
  });

  it("blocks unlimited reuse per customer (per_user_limit=1) and auto-deactivates at max_uses", () => {
    const { env, adminToken } = setupVoucherEnv();

    // Voucher with total quota max_uses = 2, per_user_limit = 1
    const created = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Voucher Terbatas 2 Orang",
        message: "Cepat klaim",
        category: "voucher",
        audience: "all",
        voucher_code: "LIM2",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 20000,
        max_uses: 2,
        per_user_limit: 1,
        expires_at: "2099-12-31 23:59",
        active: true,
      },
      adminToken,
    );
    assert.equal(created.code, 200);

    // Register a member to also verify member listing filtering
    const reg = env.callApi("/auth/user/register", "POST", {
      name: "Budi Member",
      username: "budimember",
      email: "budi@example.test",
      phone: "081111111111",
      password: "Password1!",
    });
    assert.equal(reg.code, 200);

    // Member sees LIM2 before checkout
    const beforeAnns = env.callApi("/announcements", "GET", {}, reg.token);
    assert.ok(beforeAnns.items.some((a) => a.voucher && a.voucher.code === "LIM2"));

    // 1st order by Budi succeeds
    const tx1 = env.callApi(
      "/transactions",
      "POST",
      {
        client_order_id: "CO-LIM2-1",
        voucher_code: "LIM2",
        items: [{ code: "0047", qty: 1, upgrade: false }],
        customer: {
          name: "Budi Member",
          phone: "081111111111",
          email: "budi@example.test",
          order_type: "Take-Away",
          branch: "UNS / Kentingan",
        },
      },
      reg.token,
    );
    assert.equal(tx1.code, 200);
    assert.equal(tx1.item.discount_idr, 5000);
    assert.equal(tx1.item.amount, 25000);

    // LIM2 must immediately vanish from Budi's GET /announcements and GET /vouchers
    const afterBudiAnns = env.callApi("/announcements", "GET", {}, reg.token);
    assert.ok(!afterBudiAnns.items.some((a) => a.voucher && a.voucher.code === "LIM2"));

    const afterBudiVouchers = env.callApi("/vouchers", "GET", {}, reg.token);
    assert.ok(!afterBudiVouchers.items.some((v) => v.code === "LIM2"));

    // 2nd order by same member (even with a different phone!) MUST fail with 409
    const tx1Again = env.callApi(
      "/transactions",
      "POST",
      {
        client_order_id: "CO-LIM2-1B",
        voucher_code: "LIM2",
        items: [{ code: "0047", qty: 1, upgrade: false }],
        customer: {
          name: "Budi Member",
          phone: "089999999999",
          email: "budi@example.test",
          order_type: "Take-Away",
          branch: "UNS / Kentingan",
        },
      },
      reg.token,
    );
    assert.equal(tx1Again.ok, false);
    assert.equal(tx1Again.code, 409);

    // Guest using Budi's phone (081111111111) MUST also fail with 409
    const txGuestSamePhone = env.callApi("/transactions", "POST", {
      client_order_id: "CO-LIM2-1C",
      voucher_code: "LIM2",
      items: [{ code: "0047", qty: 1, upgrade: false }],
      customer: {
        name: "Tamu",
        phone: "081111111111",
        order_type: "Take-Away",
        branch: "UNS / Kentingan",
      },
    });
    assert.equal(txGuestSamePhone.ok, false);
    assert.equal(txGuestSamePhone.code, 409);

    // 2nd distinct customer uses the last quota slot -> succeeds and marks voucher Habis
    const tx2 = env.callApi("/transactions", "POST", {
      client_order_id: "CO-LIM2-2",
      voucher_code: "LIM2",
      items: [{ code: "0047", qty: 1, upgrade: false }],
      customer: {
        name: "Siti Tamu",
        phone: "082222222222",
        order_type: "Take-Away",
        branch: "Solo Baru / Pabelan",
      },
    });
    assert.equal(tx2.code, 200);
    assert.equal(tx2.item.discount_idr, 5000);

    // 3rd customer MUST be rejected with 409 (quota exhausted)
    const tx3 = env.callApi("/transactions", "POST", {
      client_order_id: "CO-LIM2-3",
      voucher_code: "LIM2",
      items: [{ code: "0047", qty: 1, upgrade: false }],
      customer: {
        name: "Andi Tamu",
        phone: "083333333333",
        order_type: "Take-Away",
        branch: "Kota Barat / Manahan",
      },
    });
    assert.equal(tx3.ok, false);
    assert.equal(tx3.code, 409);

    // Public storefront endpoints must no longer show LIM2
    const pubVouchers = env.callApi("/vouchers", "GET");
    assert.ok(!pubVouchers.items.some((v) => v.code === "LIM2"));

    // Admin voucher endpoint shows used_count = 2, max_uses = 2, status = Habis
    const adminVouchers = env.callApi("/admin/vouchers", "GET", {}, adminToken);
    assert.equal(adminVouchers.code, 200);
    const limRow = adminVouchers.items.find((v) => v.code === "LIM2");
    assert.ok(limRow);
    assert.equal(limRow.used_count, 2);
    assert.equal(limRow.max_uses, 2);
    assert.equal(limRow.status, "Habis");

    // VoucherRedemptions sheet has exactly 2 records for LIM2
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const redemptions = env.sandbox
      .readRows(ss, "VoucherRedemptions")
      .filter((r) => r.voucher_code === "LIM2");
    assert.equal(redemptions.length, 2);
  });
});
