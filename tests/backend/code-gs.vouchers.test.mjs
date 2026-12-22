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

  it("WIB expiry boundary precision (1 min before passes, 1 min after fails, including native Date cell)", () => {
    const { env, adminToken } = setupVoucherEnv();
    // Create voucher expiring 2 minutes from current mock clock in Asia/Jakarta
    const targetMs = Date.now() + 2 * 60 * 1000;
    const expStr = env.sandbox.Utilities.formatDate(new Date(targetMs), "Asia/Jakarta", "yyyy-MM-dd HH:mm");

    const created = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Flash Promo",
        message: "Kilat 2 menit",
        category: "voucher",
        audience: "all",
        voucher_code: "FLASH5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 20000,
        max_uses: 10,
        per_user_limit: 1,
        expires_at: expStr,
        active: true,
      },
      adminToken,
    );
    assert.equal(created.code, 200);

    // 1 minute before deadline -> passes
    const before = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "FLASH5K",
      subtotal: 30000,
      phone: "081234560101",
    });
    assert.equal(before.code, 200);

    // Advance 3 minutes -> past deadline -> fails 400 on both validate and checkout
    env.advanceClockMs(3 * 60 * 1000);
    const afterVal = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "FLASH5K",
      subtotal: 30000,
      phone: "081234560101",
    });
    assert.equal(afterVal.code, 400);
    const afterTx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "FLASH5K",
      customer: { name: "Telat", phone: "081234560101" },
    });
    assert.equal(afterTx.code, 400);

    // Simulate Google Sheets returning expires_at as a native Date object in Vouchers & Announcements
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const pastDate = new Date(Date.now() - 60 * 1000);
    const vSheet = ss.getSheetByName("Vouchers");
    const vGrid = vSheet._getRawGrid();
    const vExpCol = vGrid[0].indexOf("expires_at");
    vGrid[1][vExpCol] = pastDate;
    const dateExpVal = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "FLASH5K",
      subtotal: 30000,
      phone: "081234560102",
    });
    assert.equal(dateExpVal.code, 400);
  });

  it("Direct POST /transactions voucher rules, WELCOME5K per-member isolation, Guest<->Member & phone prefix anti-bypass, specific 403 over 409, quota restore on Batal/Delete, and unlimited guard", () => {
    const { env, adminToken } = setupVoucherEnv();

    // Reject creating an unlimited voucher (max_uses=0 AND per_user_limit=0 -> 400)
    const unlim = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Unlimited Bad",
        message: "Should fail",
        category: "voucher",
        audience: "all",
        voucher_code: "UNLIM5K",
        discount_type: "fixed",
        discount_value: 5000,
        max_uses: 0,
        per_user_limit: 0,
        active: true,
      },
      adminToken,
    );
    assert.equal(unlim.code, 400);

    // Percent voucher with max_discount & min_order tested directly on POST /transactions
    const pctAnn = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Diskon 50% Cap 10K",
        message: "Promo",
        category: "voucher",
        audience: "all",
        voucher_code: "CAP10K",
        discount_type: "percent",
        discount_value: 50,
        max_discount: 10000,
        min_order: 40000,
        max_uses: 5,
        per_user_limit: 1,
        terms: "- Berlaku 1x\n- Minimal Rp 40.000",
        active: true,
      },
      adminToken,
    );
    assert.equal(pctAnn.code, 200);
    // Verify dash-prefixed terms read back cleanly without literal leading apostrophe
    const pubAnns = env.callApi("/announcements", "GET");
    const capPub = pubAnns.items.find((a) => a.voucher && a.voucher.code === "CAP10K");
    assert.equal(capPub.voucher.terms, "- Berlaku 1x\n- Minimal Rp 40.000");

    // Below min_order on checkout -> 400
    assert.equal(
      env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 1 }], // 30,000 < 40,000
        voucher_code: "CAP10K",
        customer: { name: "Tamu", phone: "081234567000" },
      }).code,
      400,
    );

    // Above min_order on checkout -> 2x30,000 = 60,000; 50% = 30,000 capped at 10,000 -> amount = 50,000
    const capTx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 2 }],
      voucher_code: "CAP10K",
      customer: { name: "Tamu", phone: "081234567000" },
    });
    assert.equal(capTx.code, 200);
    assert.equal(capTx.item.discount_idr, 10000);
    assert.equal(capTx.item.amount, 50000);

    // Phone prefix bypass attempts (+628..., 6208..., 00628...) MUST all be rejected 409!
    for (const phoneVariant of ["+6281234567000", "62081234567000", "006281234567000", "+62081234567000"]) {
      const bypass = env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 2 }],
        voucher_code: "CAP10K",
        customer: { name: "Tamu Bypass", phone: phoneVariant },
      });
      assert.equal(bypass.code, 409, `Phone variant ${phoneVariant} must be blocked as alreadyUsed`);
    }

    // Guest -> Member order with same phone also blocked 409!
    const regGuestPhone = env.callApi("/auth/user/register", "POST", {
      name: "Ex Tamu",
      username: "extamu",
      email: "extamu@example.test",
      phone: "081234567000",
      password: "PasswordE1!",
    });
    assert.equal(regGuestPhone.code, 200);
    assert.equal(
      env.callApi(
        "/transactions",
        "POST",
        {
          items: [{ code: "0047", qty: 2 }],
          voucher_code: "CAP10K",
          customer: { name: "Ex Tamu", phone: "+6281234567000" },
        },
        regGuestPhone.token,
      ).code,
      409,
    );

    // Two distinct members can each claim their own WELCOME5K; same member cannot claim twice;
    // guest/other member trying an exhausted specific voucher gets 403 (NOT 409)
    const regA = env.callApi("/auth/user/register", "POST", {
      name: "Member A",
      username: "membera",
      email: "membera@example.test",
      phone: "081100000001",
      password: "PasswordA1!",
    });
    const regB = env.callApi("/auth/user/register", "POST", {
      name: "Member B",
      username: "memberb",
      email: "memberb@example.test",
      phone: "081100000002",
      password: "PasswordB1!",
    });
    assert.equal(regA.code, 200);
    assert.equal(regB.code, 200);

    const wA = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Member A", phone: "081100000001" },
      },
      regA.token,
    );
    assert.equal(wA.code, 200);
    assert.equal(wA.item.discount_idr, 5000);

    // Member A second claim -> 409
    const wA2 = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Member A", phone: "081100000001" },
      },
      regA.token,
    );
    assert.equal(wA2.code, 409);

    // Guest probing WELCOME5K (even after Member A exhausted theirs) -> 403 (NOT 409)
    const guestProbeWelcome = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "WELCOME5K",
      subtotal: 30000,
      email: "membera@example.test",
    });
    assert.equal(guestProbeWelcome.code, 403);

    // Member B claims their own WELCOME5K -> 200
    const wB = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Member B", phone: "081100000002" },
      },
      regB.token,
    );
    assert.equal(wB.code, 200);
    assert.equal(wB.item.discount_idr, 5000);

    // Cancel Member A's order (Proses -> Batal) -> restores WELCOME5K quota & removes redemption so Member A can reuse!
    const cancelA = env.callApi("/transactions/" + wA.item.id, "PUT", { status: "Batal" }, adminToken);
    assert.equal(cancelA.code, 200);
    const wARetry = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Member A", phone: "081100000001" },
      },
      regA.token,
    );
    assert.equal(wARetry.code, 200);

    // Guest probing CAP10K with a registered member's email via /vouchers/validate ignores member email (no history leak)
    const regC = env.callApi("/auth/user/register", "POST", {
      name: "Member C",
      username: "memberc",
      email: "memberc@example.test",
      phone: "081100000003",
      password: "PasswordC1!",
    });
    assert.equal(regC.code, 200);
    assert.equal(
      env.callApi(
        "/transactions",
        "POST",
        {
          items: [{ code: "0047", qty: 2 }],
          voucher_code: "CAP10K",
          customer: { name: "Member C", phone: "081100000003" },
        },
        regC.token,
      ).code,
      200,
    );
    // Guest passes Member C's email without token -> ignored, does NOT reveal 409 alreadyUsed
    const probeC = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "CAP10K",
      subtotal: 50000,
      email: "memberc@example.test",
    });
    assert.equal(probeC.code, 200);

    // Editing announcement to a new voucher_code resets used_count to 0
    const editCode = env.callApi(
      "/announcements/" + pctAnn.item.id,
      "PUT",
      { voucher_code: "NEWCAP10K" },
      adminToken,
    );
    assert.equal(editCode.code, 200);
    assert.equal(editCode.item.used_count, 0);

    // Rate limit on POST /vouchers/validate (15 allowed, 16th -> 429)
    for (let i = 0; i < 15; i++) {
      env.callApi("/vouchers/validate", "POST", {
        voucher_code: "NOPE" + i,
        subtotal: 30000,
        phone: "081777666555",
      });
    }
    const rlVal = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "NEWCAP10K",
      subtotal: 50000,
      phone: "081777666555",
    });
    assert.equal(rlVal.code, 429);
  });
});
