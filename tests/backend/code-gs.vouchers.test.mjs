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

  // Open Colomadu outlet & default legacy voucher test orders to valid open branch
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
    const reg = env.registerMemberWithOtp({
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
    const regGuestPhone = env.registerMemberWithOtp({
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
    const regA = env.registerMemberWithOtp({
      name: "Member A",
      username: "membera",
      email: "membera@example.test",
      phone: "081100000001",
      password: "PasswordA1!",
    });
    const regB = env.registerMemberWithOtp({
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
    const regC = env.registerMemberWithOtp({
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

  it("Blocks phone prefix bypass (008/00062/+62/6208) including legacy non-canonical VoucherRedemptions rows", () => {
    const { env, adminToken } = setupVoucherEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    assert.equal(
      env.callApi(
        "/announcements",
        "POST",
        {
          title: "Anti Bypass Prefix",
          message: "Promo",
          category: "voucher",
          audience: "all",
          voucher_code: "NOPFX5K",
          discount_type: "fixed",
          discount_value: 5000,
          min_order: 15000,
          max_uses: 10,
          per_user_limit: 1,
          active: true,
        },
        adminToken,
      ).code,
      200,
    );

    // Redeem with canonical 08...
    const first = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "NOPFX5K",
      customer: { name: "Pelanggan Prefix", phone: "08123456789" },
    });
    assert.equal(first.code, 200);

    // Repeat with non-canonical prefix variants -> 409 alreadyUsed on both validate & checkout
    const variants = ["008123456789", "000628123456789", "+62 812-3456-789", "6208123456789", "0008123456789"];
    for (const v of variants) {
      const valRes = env.callApi("/vouchers/validate", "POST", {
        voucher_code: "NOPFX5K",
        subtotal: 30000,
        phone: v,
      });
      assert.equal(valRes.code, 409, `validate must reject ${v} with 409`);
      assert.equal(valRes.meta && valRes.meta.reason, "alreadyUsed");

      const txRes = env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "NOPFX5K",
        customer: { name: "Pelanggan Prefix", phone: v },
      });
      assert.equal(txRes.code, 409, `checkout must reject ${v} with 409`);
    }

    // Legacy VoucherRedemptions rows stored with non-canonical prefixes must ALSO be matched canonically
    const reds = env.sandbox.readRows(ss, "VoucherRedemptions");
    reds.unshift(
      {
        id: "VRD_LEGACY_1",
        voucher_code: "NOPFX5K",
        announcement_id: "",
        order_id: "TX_LEGACY_1",
        customer_key: "phone:0006281399998888",
        redeemed_at: new Date().toISOString(),
      },
      {
        id: "VRD_LEGACY_2",
        voucher_code: "NOPFX5K",
        announcement_id: "",
        order_id: "TX_LEGACY_2",
        customer_key: "0081377776666",
        redeemed_at: new Date().toISOString(),
      },
    );
    env.sandbox.writeAllRows(ss, "VoucherRedemptions", reds);

    const legacyVal1 = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "NOPFX5K",
      subtotal: 30000,
      phone: "081399998888",
    });
    assert.equal(legacyVal1.code, 409);
    assert.equal(legacyVal1.meta && legacyVal1.meta.reason, "alreadyUsed");

    const legacyTx2 = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "NOPFX5K",
      customer: { name: "Legacy 2", phone: "+62 813-7777-6666" },
    });
    assert.equal(legacyTx2.code, 409);
  });

  it("Blocks WELCOME5K reuse across legacy duplicate-phone accounts while allowing distinct-phone accounts", () => {
    const { env } = setupVoucherEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const pwdHash = env.sandbox.hashPassword("LegacyPass1!");
    const nowIso = new Date().toISOString();
    const expFuture = "2099-12-31";

    // Inject two legacy accounts sharing the same canonical phone + two separate WELCOME5K announcements/vouchers
    const users = env.sandbox.readRows(ss, "Users");
    users.unshift(
      {
        id: "USR_LEG_A",
        name: "Legacy Dup A",
        email: "legdupa@example.test",
        username: "legdupa",
        password_hash: pwdHash,
        phone: "081211112222",
        address: "",
        saved_addresses: "[]",
        branch: "",
        status: "Aktif",
        last_login: nowIso,
      },
      {
        id: "USR_LEG_B",
        name: "Legacy Dup B",
        email: "legdupb@example.test",
        username: "legdupb",
        password_hash: pwdHash,
        phone: "+62 812-1111-2222",
        address: "",
        saved_addresses: "[]",
        branch: "",
        status: "Aktif",
        last_login: nowIso,
      },
    );
    env.sandbox.writeAllRows(ss, "Users", users);

    const anns = env.sandbox.readRows(ss, "Announcements");
    const annA = {
      id: "ANN_LEG_W1",
      title: "Welcome Legacy A",
      message: "WELCOME5K A",
      category: "milestone",
      audience: "specific",
      target_emails: "legdupa@example.test",
      voucher_code: "WELCOME5K",
      discount_type: "fixed",
      discount_value: 5000,
      max_discount: 5000,
      min_order: 15000,
      max_uses: 1,
      used_count: 0,
      per_user_limit: 1,
      expires_at: expFuture,
      terms: "1x per pelanggan",
      voucher_status: "Aktif",
      active: true,
      created_at: nowIso,
      created_by: "system",
    };
    const annB = Object.assign({}, annA, {
      id: "ANN_LEG_W2",
      title: "Welcome Legacy B",
      message: "WELCOME5K B",
      target_emails: "legdupb@example.test",
    });
    anns.unshift(annA, annB);
    env.sandbox.writeAllRows(ss, "Announcements", anns);
    env.sandbox.syncVoucherRowFromAnnouncement(ss, annA, "");
    env.sandbox.syncVoucherRowFromAnnouncement(ss, annB, "");

    // Register a 3rd account with a DIFFERENT phone
    const regOther = env.registerMemberWithOtp({
      name: "Other Member",
      username: "othermem",
      email: "othermem@example.test",
      phone: "081299990000",
      password: "PasswordO1!",
    });
    assert.equal(regOther.code, 200);

    // Login as legacy account A and redeem WELCOME5K -> 200
    const loginA = env.callApi("/auth/user/login", "POST", {
      identifier: "legdupa@example.test",
      password: "LegacyPass1!",
    });
    assert.equal(loginA.code, 200);

    const txA = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Legacy Dup A", phone: "081211112222" },
      },
      loginA.token,
    );
    assert.equal(txA.code, 200);

    // Login as legacy account B (same phone, different announcement_id): MUST be blocked & hidden!
    const loginB = env.callApi("/auth/user/login", "POST", {
      identifier: "legdupb@example.test",
      password: "LegacyPass1!",
    });
    assert.equal(loginB.code, 200);

    const vListB = env.callApi("/vouchers", "GET", {}, loginB.token);
    assert.equal(vListB.code, 200);
    assert.equal(
      vListB.items.some((v) => v.code === "WELCOME5K"),
      false,
      "Legacy duplicate-phone account B must NOT see WELCOME5K in GET /vouchers",
    );

    const aListB = env.callApi("/announcements", "GET", {}, loginB.token);
    assert.equal(aListB.code, 200);
    assert.equal(
      aListB.items.some((a) => a.voucher_code === "WELCOME5K"),
      false,
      "Legacy duplicate-phone account B must NOT see WELCOME5K in GET /announcements",
    );

    const valB = env.callApi(
      "/vouchers/validate",
      "POST",
      { voucher_code: "WELCOME5K", subtotal: 30000 },
      loginB.token,
    );
    assert.equal(valB.code, 409);
    assert.equal(valB.meta && valB.meta.reason, "alreadyUsed");

    const txB = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Legacy Dup B", phone: "081277778888" },
      },
      loginB.token,
    );
    assert.equal(txB.code, 409);

    // 3rd account with a DIFFERENT phone can still redeem their own WELCOME5K -> 200
    const txOther = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Other Member", phone: "081299990000" },
      },
      regOther.token,
    );
    assert.equal(txOther.code, 200);
  });

  it("Includes memberSess.user.phone in voucher checks and records profile phone + checkout phone + email in redemptions", () => {
    const { env, adminToken } = setupVoucherEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    assert.equal(
      env.callApi(
        "/announcements",
        "POST",
        {
          title: "Promo Member Phone",
          message: "1x per pelanggan",
          category: "voucher",
          audience: "all",
          voucher_code: "MEMPHONE",
          discount_type: "fixed",
          discount_value: 5000,
          min_order: 15000,
          max_uses: 10,
          per_user_limit: 1,
          active: true,
        },
        adminToken,
      ).code,
      200,
    );

    // Case A: Guest redeems with phone P -> Member with profile phone P cannot see or reuse even without body.phone or with phone Q
    const phoneP = "081230001111";
    const phoneQ = "081230002222";
    const guestTx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "MEMPHONE",
      customer: { name: "Tamu P", phone: phoneP },
    });
    assert.equal(guestTx.code, 200);

    const regP = env.registerMemberWithOtp({
      name: "Member P",
      username: "memberp",
      email: "memberp@example.test",
      phone: phoneP,
      password: "PasswordP1!",
    });
    assert.equal(regP.code, 200);

    // GET /vouchers and GET /announcements without body.phone must hide MEMPHONE
    const vouchersForP = env.callApi("/vouchers", "GET", {}, regP.token);
    assert.equal(vouchersForP.code, 200);
    assert.equal(vouchersForP.items.some((v) => v.code === "MEMPHONE"), false);

    const annsForP = env.callApi("/announcements", "GET", {}, regP.token);
    assert.equal(annsForP.code, 200);
    assert.equal(annsForP.items.some((a) => a.voucher_code === "MEMPHONE"), false);

    // POST /vouchers/validate with member token (no phone, and with 2nd phone Q) -> 409 alreadyUsed
    const valPNoPhone = env.callApi(
      "/vouchers/validate",
      "POST",
      { voucher_code: "MEMPHONE", subtotal: 30000 },
      regP.token,
    );
    assert.equal(valPNoPhone.code, 409);
    assert.equal(valPNoPhone.meta && valPNoPhone.meta.reason, "alreadyUsed");

    const valPWithQ = env.callApi(
      "/vouchers/validate",
      "POST",
      { voucher_code: "MEMPHONE", subtotal: 30000, phone: phoneQ },
      regP.token,
    );
    assert.equal(valPWithQ.code, 409);
    assert.equal(valPWithQ.meta && valPWithQ.meta.reason, "alreadyUsed");

    // POST /transactions with member token and 2nd phone Q -> 409
    const txPWithQ = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "MEMPHONE",
        customer: { name: "Member P", phone: phoneQ },
      },
      regP.token,
    );
    assert.equal(txPWithQ.code, 409);

    // Case B: Fresh member M2 (profile phone P2) redeems using 2nd phone Q2 -> customer_key records P2, Q2, and email
    const phoneP2 = "081240001111";
    const phoneQ2 = "081240002222";
    const regM2 = env.registerMemberWithOtp({
      name: "Member Dua",
      username: "memberdua",
      email: "memberdua@example.test",
      phone: phoneP2,
      password: "PasswordD2!",
    });
    assert.equal(regM2.code, 200);

    const txM2 = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "MEMPHONE",
        customer: { name: "Member Dua", phone: "+62 812-4000-2222" },
      },
      regM2.token,
    );
    assert.equal(txM2.code, 200);

    const redRow = env.sandbox
      .readRows(ss, "VoucherRedemptions")
      .find((r) => r.order_id === txM2.item.id);
    assert.ok(redRow, "Redemption row must be recorded");
    const tokens = String(redRow.customer_key || "").split("|");
    assert.ok(tokens.includes("phone:" + phoneP2), "customer_key must include profile phone P2");
    assert.ok(tokens.includes("phone:" + phoneQ2), "customer_key must include checkout phone Q2");
    assert.ok(tokens.includes("email:memberdua@example.test"), "customer_key must include member email");

    // Subsequent attempts via P2 or Q2 as guest or member -> 409
    assert.equal(
      env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "MEMPHONE",
        customer: { name: "Guest P2", phone: phoneP2 },
      }).code,
      409,
    );
    assert.equal(
      env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "MEMPHONE",
        customer: { name: "Guest Q2", phone: phoneQ2 },
      }).code,
      409,
    );
    assert.equal(
      env.callApi(
        "/transactions",
        "POST",
        {
          items: [{ code: "0047", qty: 1 }],
          voucher_code: "MEMPHONE",
          customer: { name: "Member Dua", phone: "081240009999" },
        },
        regM2.token,
      ).code,
      409,
    );
  });

  it("Enforces shared anon rate-limit bucket on POST /vouchers/validate and prevents prefix or member phone bucket-splitting", () => {
    const { env } = setupVoucherEnv();

    // 1. Anonymous requests without token/phone/email across 15 DIFFERENT codes share one "anon" bucket
    for (let i = 0; i < 15; i++) {
      const r = env.callApi("/vouchers/validate", "POST", {
        voucher_code: "ANONCODE" + i,
        subtotal: 30000,
      });
      assert.notEqual(r.code, 429, `Anon request #${i + 1} must not be rate limited`);
    }
    const anon16 = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "BRANDNEWCODE16",
      subtotal: 30000,
    });
    assert.equal(anon16.code, 429, "16th anonymous request with a new code must return 429");

    // 2. Phone prefix variants for the same guest number share one bucket
    const phoneVariants = [
      "081288887777",
      "0081288887777",
      "0006281288887777",
      "+62 812-8888-7777",
      "62081288887777",
    ];
    for (let i = 0; i < 15; i++) {
      const r = env.callApi("/vouchers/validate", "POST", {
        voucher_code: "PFXCODE" + i,
        subtotal: 30000,
        phone: phoneVariants[i % phoneVariants.length],
      });
      assert.notEqual(r.code, 429, `Phone variant request #${i + 1} must not be rate limited`);
    }
    const pfx16 = env.callApi("/vouchers/validate", "POST", {
      voucher_code: "PFXCODE15",
      subtotal: 30000,
      phone: "00081288887777",
    });
    assert.equal(pfx16.code, 429, "16th request across prefix variants of same phone must return 429");

    // 3. Authenticated member cannot split rate limit bucket by rotating body.phone/body.email
    const regRl = env.registerMemberWithOtp({
      name: "Member RL",
      username: "memberrl",
      email: "memberrl@example.test",
      phone: "081266665555",
      password: "PasswordRL1!",
    });
    assert.equal(regRl.code, 200);

    for (let i = 0; i < 15; i++) {
      const r = env.callApi(
        "/vouchers/validate",
        "POST",
        {
          voucher_code: "MEMRL" + i,
          subtotal: 30000,
          phone: "08126666" + String(1000 + i),
          email: "fake" + i + "@example.test",
        },
        regRl.token,
      );
      assert.notEqual(r.code, 429, `Member request #${i + 1} must not be rate limited`);
    }
    const mem16 = env.callApi(
      "/vouchers/validate",
      "POST",
      {
        voucher_code: "MEMRL15",
        subtotal: 30000,
        phone: "081266669999",
      },
      regRl.token,
    );
    assert.equal(mem16.code, 429, "16th request by member rotating body.phone must return 429");
  });

  it("Reactivates exhausted announcement & voucher consistently when max_uses is raised via PUT /announcements/:id", () => {
    const { env, adminToken } = setupVoucherEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const futureExp = "2099-12-31 23:59";

    const created = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Reaktivasi",
        message: "Kuota terbatas",
        category: "voucher",
        audience: "all",
        voucher_code: "REACT5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 15000,
        max_uses: 1,
        per_user_limit: 1,
        expires_at: futureExp,
        active: true,
      },
      adminToken,
    );
    assert.equal(created.code, 200);
    const annId = created.item.id;

    // Exhaust quota (used_count=1, max_uses=1 -> Habis)
    const tx1 = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "REACT5K",
      customer: { name: "Buyer 1", phone: "081210000001" },
    });
    assert.equal(tx1.code, 200);

    let vRow = env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "REACT5K");
    let aRow = env.sandbox.readRows(ss, "Announcements").find((a) => a.id === annId);
    assert.equal(vRow.status, "Habis");
    assert.equal(aRow.voucher_status, "Habis");
    assert.equal(env.callApi("/vouchers", "GET").items.some((v) => v.code === "REACT5K"), false);

    // 1. active: false MUST NOT become Aktif (remains Nonaktif, used_count preserved)
    const putInactive = env.callApi(
      "/announcements/" + annId,
      "PUT",
      { max_uses: 3, active: false, expires_at: futureExp },
      adminToken,
    );
    assert.equal(putInactive.code, 200);
    assert.equal(putInactive.item.voucher_status, "Nonaktif");
    assert.equal(putInactive.item.used_count, 1);
    assert.equal(env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "REACT5K").status, "Nonaktif");
    assert.equal(env.sandbox.readRows(ss, "Announcements").find((a) => a.id === annId).voucher_status, "Nonaktif");

    // 2. Past expires_at MUST NOT become Aktif (becomes Kadaluarsa, used_count preserved)
    const putExpired = env.callApi(
      "/announcements/" + annId,
      "PUT",
      { max_uses: 3, active: true, expires_at: "2020-01-01" },
      adminToken,
    );
    assert.equal(putExpired.code, 200);
    assert.equal(putExpired.item.voucher_status, "Kadaluarsa");
    assert.equal(putExpired.item.used_count, 1);
    assert.equal(env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "REACT5K").status, "Kadaluarsa");
    assert.equal(env.sandbox.readRows(ss, "Announcements").find((a) => a.id === annId).voucher_status, "Kadaluarsa");

    // 3. max_uses <= used_count MUST NOT become Aktif (becomes Habis, used_count preserved)
    const putStillExhausted = env.callApi(
      "/announcements/" + annId,
      "PUT",
      { max_uses: 1, active: true, expires_at: futureExp },
      adminToken,
    );
    assert.equal(putStillExhausted.code, 200);
    assert.equal(putStillExhausted.item.voucher_status, "Habis");
    assert.equal(putStillExhausted.item.used_count, 1);
    assert.equal(env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "REACT5K").status, "Habis");
    assert.equal(env.sandbox.readRows(ss, "Announcements").find((a) => a.id === annId).voucher_status, "Habis");

    // 4. Valid reactivation: active: true, unexpired, max_uses=3 > used_count=1 -> BOTH sheets become Aktif, used_count stays 1
    const putReactivate = env.callApi(
      "/announcements/" + annId,
      "PUT",
      { max_uses: 3, active: true, expires_at: futureExp },
      adminToken,
    );
    assert.equal(putReactivate.code, 200);
    assert.equal(putReactivate.item.voucher_status, "Aktif");
    assert.equal(putReactivate.item.used_count, 1);
    assert.equal(putReactivate.item.max_uses, 3);

    vRow = env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "REACT5K");
    aRow = env.sandbox.readRows(ss, "Announcements").find((a) => a.id === annId);
    assert.equal(vRow.status, "Aktif");
    assert.equal(Number(vRow.used_count), 1);
    assert.equal(Number(vRow.max_uses), 3);
    assert.equal(aRow.voucher_status, "Aktif");
    assert.equal(Number(aRow.used_count), 1);
    assert.equal(Number(aRow.max_uses), 3);

    // Reappears in GET /vouchers and can be redeemed by 2 more distinct customers (total 3), then 4th fails 409
    assert.equal(env.callApi("/vouchers", "GET").items.some((v) => v.code === "REACT5K"), true);

    assert.equal(
      env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "REACT5K",
        customer: { name: "Buyer 2", phone: "081210000002" },
      }).code,
      200,
    );
    assert.equal(
      env.callApi("/transactions", "POST", {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "REACT5K",
        customer: { name: "Buyer 3", phone: "081210000003" },
      }).code,
      200,
    );
    const tx4 = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "REACT5K",
      customer: { name: "Buyer 4", phone: "081210000004" },
    });
    assert.equal(tx4.code, 409);
  });
});
