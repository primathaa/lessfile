import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createGasEnv } from "./gas-harness.mjs";

function wibIsoToEpochMs(ymd, hm) {
  return Date.parse(`${ymd}T${hm}:00+07:00`);
}

function setupPosEnv() {
  const env = createGasEnv();
  env.sandbox.setupInitialAdmin("owner@lessfille.test", "OwnerPass123!", "Owner POS");
  env.sandbox.createAdminAccount("staff@lessfille.test", "StaffPass123!", "Staff POS", "staff");

  const ownerLogin = env.callApi("/auth/login", "POST", {
    email: "owner@lessfille.test",
    password: "OwnerPass123!",
  });
  assert.equal(ownerLogin.code, 200);

  const staffLogin = env.callApi("/auth/login", "POST", {
    email: "staff@lessfille.test",
    password: "StaffPass123!",
  });
  assert.equal(staffLogin.code, 200);

  const prod = env.callApi(
    "/admin/products",
    "POST",
    {
      code: "0047",
      name: "Brown Melt Burger",
      category: "CHICKEN BURGER BY LESSFILLE",
      variant: "Regular",
      price: 26000,
      stock: 10,
      status: "Aktif",
    },
    ownerLogin.token
  );
  assert.equal(prod.code, 200);

  return {
    env,
    ownerToken: ownerLogin.token,
    staffToken: staffLogin.token,
  };
}

describe("Tahap 1 POS Backend — OutletOps, Overnight Schedules, Cashier PINs, Cached Polling & Order Lifecycle", () => {
  it("migrateSchemas() v7 creates OutletOps & CashierPins, seeds 3 branches idempotently, and extends Transactions/Sessions", () => {
    const { env } = setupPosEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    assert.equal(env.propsStore.get("SCHEMA_VERSION"), "7");

    const outletRows = env.sandbox.readRows(ss, "OutletOps");
    assert.equal(outletRows.length, 3);
    assert.deepEqual(
      Array.from(outletRows, (r) => r.outlet_id),
      ["colomadu", "kartasura", "baturan"]
    );

    // Customize Colomadu schedule then re-run migrateSchemas() -> must NOT overwrite
    outletRows[0].close_time = "03:00";
    env.sandbox.writeAllRows(ss, "OutletOps", outletRows);
    env.sandbox.migrateSchemas();
    const afterReMigrate = env.sandbox.readRows(ss, "OutletOps");
    assert.equal(afterReMigrate.length, 3);
    assert.equal(afterReMigrate[0].close_time, "03:00");

    const txHeaders = ss.getSheetByName("Transactions")._getRawGrid()[0];
    for (const col of [
      "order_status",
      "confirm_deadline",
      "confirm_extended_count",
      "confirmed_at",
      "confirmed_by",
      "cooking_at",
      "ready_at",
      "completed_at",
      "cancelled_at",
      "cancel_reason",
    ]) {
      assert.ok(txHeaders.includes(col), `Transactions header must include ${col}`);
    }

    const pinHeaders = ss.getSheetByName("CashierPins")._getRawGrid()[0];
    assert.ok(pinHeaders.includes("pin_hash"));
    assert.ok(pinHeaders.includes("pin_salt"));
  });

  it("evaluates normal (10:00-22:00) and overnight (10:00-03:00) WIB schedules accurately across midnight", () => {
    const { env } = setupPosEnv();

    // Normal schedule 10:00-22:00
    assert.equal(
      env.sandbox.isWithinOutletSchedule("10:00", "22:00", wibIsoToEpochMs("2026-12-28", "09:59")),
      false
    );
    assert.equal(
      env.sandbox.isWithinOutletSchedule("10:00", "22:00", wibIsoToEpochMs("2026-12-28", "10:00")),
      true
    );
    assert.equal(
      env.sandbox.isWithinOutletSchedule("10:00", "22:00", wibIsoToEpochMs("2026-12-28", "21:59")),
      true
    );
    assert.equal(
      env.sandbox.isWithinOutletSchedule("10:00", "22:00", wibIsoToEpochMs("2026-12-28", "22:00")),
      false
    );

    // Overnight schedule 10:00-03:00
    const t2330 = wibIsoToEpochMs("2026-12-28", "23:30");
    const t0130 = wibIsoToEpochMs("2026-12-29", "01:30");
    const t0305 = wibIsoToEpochMs("2026-12-29", "03:05");
    const t0955 = wibIsoToEpochMs("2026-12-29", "09:55");

    assert.equal(env.sandbox.isWithinOutletSchedule("10:00", "03:00", t2330), true);
    assert.equal(env.sandbox.isWithinOutletSchedule("10:00", "03:00", t0130), true);
    assert.equal(env.sandbox.isWithinOutletSchedule("10:00", "03:00", t0305), false);
    assert.equal(env.sandbox.isWithinOutletSchedule("10:00", "03:00", t0955), false);

    // Effective statuses: holiday > open > preparing > closed
    const row = {
      outlet_id: "colomadu",
      open_time: "10:00",
      close_time: "03:00",
      session_open_until: "",
      is_holiday: false,
      holiday_reason: "",
      holiday_date: "",
    };
    assert.equal(env.sandbox.computeOutletEffectiveStatus(row, t2330), "preparing");
    assert.equal(env.sandbox.computeOutletEffectiveStatus(row, t0130), "preparing");
    assert.equal(env.sandbox.computeOutletEffectiveStatus(row, t0305), "closed");

    // Cashier opens at 23:30 WIB -> session_open_until resolves to next day 03:00 WIB
    const openUntil = env.sandbox.computeSessionOpenUntil("10:00", "03:00", t2330, null);
    assert.equal(Date.parse(openUntil), wibIsoToEpochMs("2026-12-29", "03:00"));
    row.session_open_until = openUntil;
    assert.equal(env.sandbox.computeOutletEffectiveStatus(row, t2330), "open");
    assert.equal(env.sandbox.computeOutletEffectiveStatus(row, t0130), "open");
    // Auto-close failsafe at 03:05 WIB
    assert.equal(env.sandbox.computeOutletEffectiveStatus(row, t0305), "closed");

    // Holiday overrides everything
    row.is_holiday = true;
    row.holiday_reason = "Libur Lebaran";
    assert.equal(env.sandbox.computeOutletEffectiveStatus(row, t2330), "holiday");
  });

  it("enforces Cashier PIN hashing, rate limiting (5 fails -> 429), 16h session, RBAC, and cross-outlet 403 isolation", () => {
    const { env, ownerToken, staffToken } = setupPosEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

    // Staff admin forbidden from managing PINs
    assert.equal(env.callApi("/admin/cashier-pins", "GET", {}, staffToken).code, 403);
    assert.equal(
      env.callApi(
        "/admin/cashier-pins",
        "POST",
        { outlet_id: "colomadu", staff_name: "Kasir A", pin: "123456" },
        staffToken
      ).code,
      403
    );

    // Owner creates PIN for Colomadu & editor helper creates PIN for Kartasura
    const pinCol = env.callApi(
      "/admin/cashier-pins",
      "POST",
      { outlet_id: "colomadu", staff_name: "Siti Colomadu", pin: "246810" },
      ownerToken
    );
    assert.equal(pinCol.code, 200);
    assert.equal(pinCol.item.pin_hash, undefined, "API must never expose pin_hash");
    assert.equal(pinCol.item.pin_salt, undefined, "API must never expose pin_salt");

    const pinKar = env.sandbox.setupInitialCashierPin("kartasura", "Budi Kartasura", "1357");
    assert.equal(pinKar.ok, true);

    // Raw sheet must NEVER contain plaintext PINs
    const rawPins = env.sandbox.readRows(ss, "CashierPins");
    assert.ok(!JSON.stringify(rawPins).includes("246810"));
    assert.ok(!JSON.stringify(rawPins).includes("1357"));

    // 5 wrong PIN attempts -> 429 rate limit on 6th
    for (let i = 0; i < 5; i++) {
      const bad = env.callApi("/cashier/login", "POST", {
        outlet_id: "colomadu",
        pin: "999999",
        client_id: "pos-ipad-1",
      });
      assert.equal(bad.code, 401);
    }
    const blocked = env.callApi("/cashier/login", "POST", {
      outlet_id: "colomadu",
      pin: "246810",
      client_id: "pos-ipad-1",
    });
    assert.equal(blocked.code, 429);

    // Valid login from clean client succeeds with 16h TTL
    const loginCol = env.callApi("/cashier/login", "POST", {
      outlet_id: "colomadu",
      pin: "246810",
      client_id: "pos-ipad-2",
    });
    assert.equal(loginCol.code, 200);
    assert.equal(loginCol.session.role, "cashier");
    assert.equal(loginCol.session.outlet_id, "colomadu");
    assert.equal(loginCol.session.staff_name, "Siti Colomadu");

    // Cross-outlet control attempt by Colomadu cashier on Kartasura -> 403
    assert.equal(
      env.callApi("/outlets/kartasura/open", "POST", {}, loginCol.token).code,
      403
    );
    assert.equal(
      env.callApi(
        "/outlets/kartasura/holiday",
        "POST",
        { holiday_reason: "Coba tutup cabang lain" },
        loginCol.token
      ).code,
      403
    );
    assert.equal(
      env.callApi(
        "/outlets/kartasura/schedule",
        "PUT",
        { open_time: "09:00", close_time: "23:00" },
        loginCol.token
      ).code,
      403
    );

    // Survives 8h (past 6h CacheService TTL) via Sessions sheet fallback
    env.advanceClockMs(8 * 3600 * 1000);
    assert.equal(env.callApi("/cashier/me", "GET", {}, loginCol.token).code, 200);

    // Deactivating PIN immediately invalidates active cashier session
    const toggleOff = env.callApi(
      "/admin/cashier-pins/" + pinCol.item.pin_id,
      "PUT",
      { is_active: false },
      ownerToken
    );
    assert.equal(toggleOff.code, 200);
    assert.equal(env.callApi("/cashier/me", "GET", {}, loginCol.token).code, 401);

    // Re-activate, login, then verify 16h expiry (after 17h -> 401)
    env.callApi("/admin/cashier-pins/" + pinCol.item.pin_id, "PUT", { is_active: true }, ownerToken);
    const login2 = env.callApi("/cashier/login", "POST", {
      outlet_id: "colomadu",
      pin: "246810",
      client_id: "pos-ipad-3",
    });
    assert.equal(login2.code, 200);
    env.advanceClockMs(17 * 3600 * 1000);
    assert.equal(env.callApi("/cashier/me", "GET", {}, login2.token).code, 401);
  });

  it("blocks orders to non-open outlets with 409 OUTLET_NOT_OPEN + open_outlets, supports zero-sheet-read polling, anti-kitchen-drama expiry, and 1x customer wait extension", () => {
    const { env, ownerToken } = setupPosEnv();

    // Setup PINs & open Kartasura while keeping Colomadu holiday and Baturan closed/preparing
    env.sandbox.setupInitialCashierPin("colomadu", "Kasir Colomadu", "1111");
    env.sandbox.setupInitialCashierPin("kartasura", "Kasir Kartasura", "2222");

    const loginCol = env.callApi("/cashier/login", "POST", { outlet_id: "colomadu", pin: "1111" });
    const loginKar = env.callApi("/cashier/login", "POST", { outlet_id: "kartasura", pin: "2222" });
    assert.equal(loginCol.code, 200);
    assert.equal(loginKar.code, 200);

    // Update Colomadu to overnight 10:00-03:00, set holiday on Colomadu, open Kartasura
    assert.equal(
      env.callApi("/outlets/colomadu/schedule", "PUT", { open_time: "10:00", close_time: "03:00" }, loginCol.token)
        .code,
      200
    );
    assert.equal(
      env.callApi("/outlets/colomadu/holiday", "POST", { holiday_reason: "Renovasi Dapur" }, loginCol.token).code,
      200
    );
    assert.equal(env.callApi("/outlets/kartasura/open", "POST", {}, loginKar.token).code, 200);

    // Public status reflects holiday & open immediately (cache invalidated)
    const pubStatus = env.callApi("/outlets/status", "GET");
    assert.equal(pubStatus.code, 200);
    assert.equal(pubStatus.outlets.find((o) => o.outlet_id === "colomadu").effective_status, "holiday");
    assert.equal(pubStatus.outlets.find((o) => o.outlet_id === "kartasura").effective_status, "open");

    // Ordering to holiday Colomadu -> 409 OUTLET_NOT_OPEN listing Kartasura in open_outlets
    const rejectedOrder = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Pelanggan", phone: "081234567001", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(rejectedOrder.code, 409);
    assert.equal(rejectedOrder.error_code, "OUTLET_NOT_OPEN");
    assert.equal(rejectedOrder.outlet_status, "holiday");
    assert.equal(rejectedOrder.holiday_reason, "Renovasi Dapur");
    assert.equal(rejectedOrder.open_outlets.length, 1);
    assert.equal(rejectedOrder.open_outlets[0].outlet_id, "kartasura");

    // Open Colomadu -> clears holiday, now ordering succeeds with pending_confirmation + 5m deadline
    const openCol = env.callApi("/outlets/colomadu/open", "POST", {}, loginCol.token);
    assert.equal(openCol.code, 200);
    assert.equal(openCol.outlet.effective_status, "open");

    const order1 = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 2 }],
      customer: { name: "Dina", phone: "081234567002", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(order1.code, 200);
    assert.equal(order1.item.status, "Proses");
    assert.equal(order1.item.order_status, "pending_confirmation");
    assert.equal(order1.item.confirm_extended_count, 0);
    assert.ok(order1.item.confirm_deadline);

    // Poll #1 returns full pending order + version
    const poll1 = env.callApi("/cashier/orders/poll", "POST", {}, loginCol.token);
    assert.equal(poll1.code, 200);
    assert.equal(poll1.unchanged, false);
    assert.equal(poll1.pending_confirmation.length, 1);
    assert.equal(poll1.pending_confirmation[0].id, order1.item.id);

    // Poll #2 with same since_version before deadline -> ZERO Google Sheets reads (verified with setThrowOnRead(true)!)
    env.setThrowOnRead(true);
    const poll2 = env.callApi(
      "/cashier/orders/poll",
      "POST",
      { since_version: poll1.version },
      loginCol.token
    );
    env.setThrowOnRead(false);
    assert.equal(poll2.code, 200);
    assert.equal(poll2.unchanged, true);
    assert.equal(poll2.version, poll1.version);

    // Cross-outlet cashier (Kartasura) cannot update Colomadu order -> 403
    assert.equal(
      env.callApi(
        "/cashier/orders/" + order1.item.id + "/status",
        "PUT",
        { order_status: "confirmed" },
        loginKar.token
      ).code,
      403
    );

    // Complete full happy-path lifecycle: pending_confirmation -> confirmed -> cooking -> ready -> completed
    const c1 = env.callApi(
      "/cashier/orders/" + order1.item.id + "/status",
      "PUT",
      { order_status: "confirmed" },
      loginCol.token
    );
    assert.equal(c1.code, 200);
    assert.equal(c1.item.order_status, "confirmed");
    assert.equal(c1.item.confirmed_by, "Kasir Colomadu");
    assert.ok(c1.item.confirmed_at);

    // Confirmed order cannot be extended by customer -> 409 ORDER_NOT_EXTENDABLE
    const extConfirmed = env.callApi("/orders/" + order1.item.id + "/extend-wait", "POST", {
      contact: "081234567002",
    });
    assert.equal(extConfirmed.code, 409);
    assert.equal(extConfirmed.error_code, "ORDER_NOT_EXTENDABLE");

    // Illegal skip confirmed -> ready -> 409
    assert.equal(
      env.callApi(
        "/cashier/orders/" + order1.item.id + "/status",
        "PUT",
        { order_status: "ready" },
        loginCol.token
      ).code,
      409
    );

    const c2 = env.callApi(
      "/cashier/orders/" + order1.item.id + "/status",
      "PUT",
      { order_status: "cooking" },
      loginCol.token
    );
    assert.equal(c2.code, 200);
    assert.ok(c2.item.cooking_at);

    const c3 = env.callApi(
      "/cashier/orders/" + order1.item.id + "/status",
      "PUT",
      { order_status: "ready" },
      loginCol.token
    );
    assert.equal(c3.code, 200);
    assert.ok(c3.item.ready_at);

    const c4 = env.callApi(
      "/cashier/orders/" + order1.item.id + "/status",
      "PUT",
      { order_status: "completed" },
      loginCol.token
    );
    assert.equal(c4.code, 200);
    assert.equal(c4.item.order_status, "completed");
    assert.equal(c4.item.status, "Selesai");
    assert.ok(c4.item.completed_at);

    // Anti-kitchen-drama: create order2, advance 5m10s -> cashier confirm rejected 409 ORDER_EXPIRED & stock restored
    const stockBeforeO2 = env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock; // 8
    const order2 = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 2 }],
      customer: { name: "Raka", phone: "081234567003", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(order2.code, 200);
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, stockBeforeO2 - 2);

    // Advance 5 minutes 15 seconds (within 60s grace period after 5m deadline!)
    env.advanceClockMs(315 * 1000);
    const lateConfirm = env.callApi(
      "/cashier/orders/" + order2.item.id + "/status",
      "PUT",
      { order_status: "confirmed" },
      loginCol.token
    );
    assert.equal(lateConfirm.code, 409);
    assert.equal(lateConfirm.error_code, "ORDER_EXPIRED");
    assert.equal(lateConfirm.item.order_status, "expired");
    // Stock restored on expiry
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, stockBeforeO2);

    // Customer extends expired order2 WITHIN 60s grace period -> revives to pending_confirmation, re-deducts stock, +3m!
    // Wrong contact must return generic 404 (not 403) so endpoint cannot be used as an orderId/contact oracle
    const wrongContactExt = env.callApi("/orders/" + order2.item.id + "/extend-wait", "POST", {
      contact: "081999999999",
    });
    assert.equal(wrongContactExt.code, 404);
    assert.equal(wrongContactExt.error, "Pesanan tidak ditemukan");

    const ext1 = env.callApi("/orders/" + order2.item.id + "/extend-wait", "POST", {
      contact: "081234567003",
    });
    assert.equal(ext1.code, 200);
    assert.equal(ext1.item.order_status, "pending_confirmation");
    assert.equal(ext1.item.confirm_extended_count, 1);
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, stockBeforeO2 - 2);

    // Second extend attempt -> 409 EXTEND_LIMIT_REACHED
    const ext2 = env.callApi("/orders/" + order2.item.id + "/extend-wait", "POST", {
      contact: "081234567003",
    });
    assert.equal(ext2.code, 409);
    assert.equal(ext2.error_code, "EXTEND_LIMIT_REACHED");

    // Cancel requires cancel_reason (400 if empty), valid cancel restores stock
    assert.equal(
      env.callApi(
        "/cashier/orders/" + order2.item.id + "/status",
        "PUT",
        { order_status: "cancelled", cancel_reason: "" },
        loginCol.token
      ).code,
      400
    );
    const cancelOk = env.callApi(
      "/cashier/orders/" + order2.item.id + "/status",
      "PUT",
      { order_status: "cancelled", cancel_reason: "Stok saus habis" },
      loginCol.token
    );
    assert.equal(cancelOk.code, 200);
    assert.equal(cancelOk.item.order_status, "cancelled");
    assert.equal(cancelOk.item.status, "Batal");
    assert.equal(cancelOk.item.cancel_reason, "Stok saus habis");
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, stockBeforeO2);
  });

  it("blocks Cashier PIN brute-force across rotating client_id via per-outlet (15/15m) & global (30/1m) limits without resetting global counter on success", () => {
    const { env } = setupPosEnv();
    env.sandbox.setupInitialCashierPin("colomadu", "Kasir Colomadu", "246810");
    env.sandbox.setupInitialCashierPin("kartasura", "Kasir Kartasura", "135790");
    env.sandbox.setupInitialCashierPin("baturan", "Kasir Baturan", "556677");

    // Rotate random client_id on every attempt on Colomadu -> 15 failures succeed in returning 401, 16th MUST be 429
    for (let i = 0; i < 15; i++) {
      const res = env.callApi("/cashier/login", "POST", {
        outlet_id: "colomadu",
        pin: "000000",
        client_id: "attacker-device-" + i,
      });
      assert.equal(res.code, 401, `Attempt ${i + 1} should return 401`);
    }
    const blockedOutlet = env.callApi("/cashier/login", "POST", {
      outlet_id: "colomadu",
      pin: "246810", // even valid PIN is blocked once outlet fail limit is hit
      client_id: "brand-new-device-999",
    });
    assert.equal(blockedOutlet.code, 429);

    // Valid login on Kartasura succeeds, then trigger 14 failures on Kartasura + 1 failure on Baturan -> total global = 30
    const validKar = env.callApi("/cashier/login", "POST", {
      outlet_id: "kartasura",
      pin: "135790",
      client_id: "legit-kar-1",
    });
    assert.equal(validKar.code, 200);

    for (let i = 0; i < 14; i++) {
      const res = env.callApi("/cashier/login", "POST", {
        outlet_id: "kartasura",
        pin: "999999",
        client_id: "kar-attacker-" + i,
      });
      assert.equal(res.code, 401);
    }
    // Valid login on Baturan MUST NOT reset global counter (currently 15 + 14 = 29)
    const validBat = env.callApi("/cashier/login", "POST", {
      outlet_id: "baturan",
      pin: "556677",
      client_id: "legit-bat-1",
    });
    assert.equal(validBat.code, 200);

    // 30th global failure on Baturan -> 401, then 31st global attempt on Baturan -> 429!
    assert.equal(
      env.callApi("/cashier/login", "POST", {
        outlet_id: "baturan",
        pin: "111111",
        client_id: "bat-attacker-1",
      }).code,
      401
    );
    const blockedGlobal = env.callApi("/cashier/login", "POST", {
      outlet_id: "baturan",
      pin: "556677",
      client_id: "bat-fresh-client",
    });
    assert.equal(blockedGlobal.code, 429);
  });

  it("re-deducts BOTH stock and voucher quota/redemptions on expired extend-wait, and rejects 409 VOUCHER_NO_LONGER_AVAILABLE without deducting stock if voucher is exhausted", () => {
    const { env, ownerToken } = setupPosEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    env.sandbox.setupInitialCashierPin("colomadu", "Kasir Colomadu", "1111");
    const loginCol = env.callApi("/cashier/login", "POST", { outlet_id: "colomadu", pin: "1111" });
    assert.equal(env.callApi("/outlets/colomadu/open", "POST", {}, loginCol.token).code, 200);

    // Create single-use global voucher EXTEND5K (max_uses: 1, per_user_limit: 1)
    const createdVoucher = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Extend Test",
        message: "Diskon 5K sekali pakai",
        category: "voucher",
        audience: "all",
        voucher_code: "EXTEND5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 20000,
        max_uses: 1,
        per_user_limit: 1,
        active: true,
      },
      ownerToken
    );
    assert.equal(createdVoucher.code, 200);

    // Order A uses EXTEND5K -> stock 10 -> 8, voucher used_count=1 (Habis), 1 redemption row
    const orderA = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 2 }],
      voucher_code: "EXTEND5K",
      customer: { name: "Pelanggan A", phone: "081234560001", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(orderA.code, 200);
    assert.equal(orderA.item.discount_idr, 5000);
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 8);
    assert.equal(env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "EXTEND5K").used_count, 1);
    assert.equal(env.sandbox.readRows(ss, "VoucherRedemptions").length, 1);

    // Advance 5m15s (within 60s grace) -> trigger lazy expiration via poll
    env.advanceClockMs(315 * 1000);
    const pollExp = env.callApi("/cashier/orders/poll", "POST", {}, loginCol.token);
    assert.equal(pollExp.code, 200);
    // Stock restored (10), voucher used_count=0 (Aktif), redemptions=0
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 10);
    const vAfterExp = env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "EXTEND5K");
    assert.equal(vAfterExp.used_count, 0);
    assert.equal(vAfterExp.status, "Aktif");
    assert.equal(env.sandbox.readRows(ss, "VoucherRedemptions").length, 0);

    // Case 1: Customer A extends orderA within grace -> re-deducts stock (8), re-increments voucher (1 / Habis), re-writes VoucherRedemptions
    const extA = env.callApi("/orders/" + orderA.item.id + "/extend-wait", "POST", {
      contact: "081234560001",
    });
    assert.equal(extA.code, 200);
    assert.equal(extA.item.order_status, "pending_confirmation");
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 8);
    const vAfterExt = env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "EXTEND5K");
    assert.equal(vAfterExt.used_count, 1);
    assert.equal(vAfterExt.status, "Habis");
    const aAfterExt = env.sandbox.readRows(ss, "Announcements").find((a) => a.voucher_code === "EXTEND5K");
    assert.equal(aAfterExt.used_count, 1);
    assert.equal(aAfterExt.voucher_status, "Habis");
    const redemptionsAfterExt = env.sandbox.readRows(ss, "VoucherRedemptions");
    assert.equal(redemptionsAfterExt.length, 1);
    assert.equal(redemptionsAfterExt[0].order_id, orderA.item.id);

    // Attempt to reuse EXTEND5K on a new order MUST fail (409) — no voucher duplication!
    const dupOrder = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "EXTEND5K",
      customer: { name: "Pelanggan A", phone: "081234560001", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(dupOrder.code, 409);

    // Cashier confirms extended orderA so it does not auto-expire during Case 2's clock advance
    assert.equal(
      env.callApi("/cashier/orders/" + orderA.item.id + "/status", "PUT", { order_status: "confirmed" }, loginCol.token)
        .code,
      200
    );

    // Case 2: New voucher RACE5K (max_uses: 1) -> orderB expires -> orderC grabs RACE5K -> orderB extend-wait MUST fail 409 VOUCHER_NO_LONGER_AVAILABLE with ZERO stock deduction!
    const createdRace = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Race Test",
        message: "Diskon 5K terbatas",
        category: "voucher",
        audience: "all",
        voucher_code: "RACE5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 20000,
        max_uses: 1,
        per_user_limit: 1,
        active: true,
      },
      ownerToken
    );
    assert.equal(createdRace.code, 200);

    const orderB = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 2 }],
      voucher_code: "RACE5K",
      customer: { name: "Pelanggan B", phone: "081234560002", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(orderB.code, 200);
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 6);

    // Expire orderB -> stock back to 8, RACE5K back to 0/Aktif
    env.advanceClockMs(315 * 1000);
    env.callApi("/cashier/orders/poll", "POST", {}, loginCol.token);
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 8);

    // Pelanggan C claims RACE5K during Pelanggan B's 60s grace window (stock 8 -> 7, RACE5K -> Habis)
    const orderC = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      voucher_code: "RACE5K",
      customer: { name: "Pelanggan C", phone: "081234560003", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(orderC.code, 200);
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 7);

    // Pelanggan B tries to extend orderB -> MUST fail 409 VOUCHER_NO_LONGER_AVAILABLE and leave stock at 7!
    const extB = env.callApi("/orders/" + orderB.item.id + "/extend-wait", "POST", {
      contact: "081234560002",
    });
    assert.equal(extB.code, 409);
    assert.equal(extB.error_code, "VOUCHER_NO_LONGER_AVAILABLE");
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 7);
  });

  it("returns safe POS fields in /transactions/lookup, allows repeated guest polling without 429, and still blocks 10+ failed lookups", () => {
    const { env, ownerToken } = setupPosEnv();
    env.sandbox.setupInitialCashierPin("colomadu", "Kasir Colomadu", "1111");
    const loginCol = env.callApi("/cashier/login", "POST", { outlet_id: "colomadu", pin: "1111" });
    assert.equal(env.callApi("/outlets/colomadu/open", "POST", {}, loginCol.token).code, 200);

    const order = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: {
        name: "Tamu Lacak",
        phone: "081234569876",
        email: "tamu.lacak@example.test",
        branch: "LessFille 1 – Colomadu",
        address: "Jl. Rahasia No. 99 Solo",
      },
    });
    assert.equal(order.code, 200);

    // 15 consecutive valid polls (simulating ~2 minutes of 7s polling) MUST all return 200 with full POS fields & zero PII leaks
    for (let i = 0; i < 15; i++) {
      const res = env.callApi("/transactions/lookup", "POST", {
        id: order.item.id,
        contact: "081234569876",
      });
      assert.equal(res.code, 200, `Valid poll #${i + 1} must not be rate-limited`);
      assert.equal(res.item.order_status, "pending_confirmation");
      assert.ok(res.item.confirm_deadline, "confirm_deadline must be returned for guest countdown");
      assert.equal(res.item.confirm_extended_count, 0);
      assert.equal(res.item.confirmed_at, "");
      assert.equal(res.item.cooking_at, "");
      assert.equal(res.item.ready_at, "");
      assert.equal(res.item.completed_at, "");
      assert.equal(res.item.cancelled_at, "");
      assert.equal(res.item.cancel_reason, "");
      // Must NEVER leak PII (phone, email, address/description)
      assert.equal(res.item.user_phone, undefined);
      assert.equal(res.item.user_email, undefined);
      assert.equal(res.item.description, undefined);
      assert.ok(!JSON.stringify(res.item).includes("Jl. Rahasia"));
    }

    // Confirm order via cashier -> lookup reflects confirmed status & timestamp
    assert.equal(
      env.callApi("/cashier/orders/" + order.item.id + "/status", "PUT", { order_status: "confirmed" }, loginCol.token)
        .code,
      200
    );
    const afterConfirm = env.callApi("/transactions/lookup", "POST", {
      id: order.item.id,
      contact: "081234569876",
    });
    assert.equal(afterConfirm.code, 200);
    assert.equal(afterConfirm.item.order_status, "confirmed");
    assert.ok(afterConfirm.item.confirmed_at);

    // Failed lookups still strictly blocked after 10 failures (429 on 11th)
    for (let i = 0; i < 10; i++) {
      const bad = env.callApi("/transactions/lookup", "POST", {
        id: "TX-SALAH-" + i,
        contact: "081988887777",
      });
      assert.equal(bad.code, 404);
    }
    const blocked = env.callApi("/transactions/lookup", "POST", {
      id: order.item.id,
      contact: "081988887777",
    });
    assert.equal(blocked.code, 429);

    // Suppress unused variable warning check
    assert.ok(ownerToken);
  });

  it("enforces valid branch on POST /transactions (400), OTP pre-Users rate limits, extend-wait probing limit, duplicate PIN 409, DELETE version bump, and >20s fast-path POS cache", () => {
    const { env, ownerToken } = setupPosEnv();
    env.sandbox.setupInitialCashierPin("colomadu", "Kasir Colomadu", "1111");
    env.sandbox.setupInitialCashierPin("kartasura", "Kasir Kartasura", "1111"); // Same PIN in DIFFERENT branch is allowed

    // 1. Duplicate active PIN in SAME outlet rejected 409 in POST, PUT, and setupInitialCashierPin
    assert.throws(
      () => env.sandbox.setupInitialCashierPin("colomadu", "Kasir Kembar", "1111"),
      /PIN sudah digunakan/
    );
    const dupCreate = env.callApi(
      "/admin/cashier-pins",
      "POST",
      { outlet_id: "colomadu", staff_name: "Staf Baru", pin: "1111" },
      ownerToken
    );
    assert.equal(dupCreate.code, 409);

    const staff2 = env.callApi(
      "/admin/cashier-pins",
      "POST",
      { outlet_id: "colomadu", staff_name: "Staf Dua", pin: "2222" },
      ownerToken
    );
    assert.equal(staff2.code, 200);
    const dupPut = env.callApi(
      "/admin/cashier-pins/" + staff2.item.pin_id,
      "PUT",
      { pin: "1111" },
      ownerToken
    );
    assert.equal(dupPut.code, 409);

    // 2. POST /transactions rejects empty branch and bogus branch with 400 when OutletOps has branches
    const emptyBranch = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Bypass Attacker", phone: "081234561001", branch: "" },
    });
    assert.equal(emptyBranch.code, 400);
    assert.match(emptyBranch.error, /Cabang tujuan wajib dipilih dan valid/);

    const bogusBranch = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Bypass Attacker", phone: "081234561002", branch: "Cabang Fiktif" },
    });
    assert.equal(bogusBranch.code, 400);

    // 3. OTP request rate limit enforces global 10/min and per-email 5/5m BEFORE checking Users (anti-enumeration)
    const sameEmailPayload = {
      name: "Enum Probe",
      username: "enumprobe",
      email: "enum.probe@example.test",
      password: "Password123!",
    };
    for (let i = 0; i < 5; i++) {
      env.callApi("/auth/user/register/request-otp", "POST", sameEmailPayload);
    }
    // 6th call for same email MUST return 429 BEFORE checking Users (even if email/username already exists)
    const blockedEmailOtpReal = env.callApi("/auth/user/register/request-otp", "POST", sameEmailPayload);
    assert.equal(blockedEmailOtpReal.code, 429);

    // Trigger global OTP limit (10/min) with distinct emails (already 5 used above, add 5 more -> 11th returns 429 without MailApp)
    const sentBeforeBurst = env.sentEmails.length;
    for (let i = 0; i < 5; i++) {
      const r = env.callApi("/auth/user/register/request-otp", "POST", {
        name: "Burst " + i,
        username: "burstuser" + i,
        email: "burst" + i + "@example.test",
        password: "Password123!",
      });
      assert.equal(r.code, 200);
    }
    assert.equal(env.sentEmails.length, sentBeforeBurst + 5);
    const blockedGlobalOtp = env.callApi("/auth/user/register/request-otp", "POST", {
      name: "Burst Over",
      username: "burstover",
      email: "burst.over@example.test",
      password: "Password123!",
    });
    assert.equal(blockedGlobalOtp.code, 429);
    assert.equal(env.sentEmails.length, sentBeforeBurst + 5);

    // 4. Extend-wait probing rate limit (10 attempts -> 11th returns 429) & identical 404 for unknown order
    for (let i = 0; i < 10; i++) {
      const probe = env.callApi("/orders/TX-FAKE-" + i + "/extend-wait", "POST", {
        contact: "081900001111",
      });
      assert.equal(probe.code, 404);
      assert.equal(probe.error, "Pesanan tidak ditemukan");
    }
    const blockedExtend = env.callApi("/orders/TX-FAKE-99/extend-wait", "POST", {
      contact: "081900001111",
    });
    assert.equal(blockedExtend.code, 429);

    // 5. Fast-path /cashier/orders/poll stays unchanged:true with 0 sheet reads even after >20s (90s),
    //    computes real-time effective_status transitions from OUTLET_ROW_ cache, and invalidates on DELETE /transactions/:id
    const loginCol = env.callApi("/cashier/login", "POST", { outlet_id: "colomadu", pin: "1111" });
    assert.equal(loginCol.code, 200);
    const opened = env.callApi("/outlets/colomadu/open", "POST", {}, loginCol.token);
    assert.equal(opened.code, 200);

    const tx = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Dina Cache", phone: "081234565555", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(tx.code, 200);

    const p1 = env.callApi("/cashier/orders/poll", "POST", {}, loginCol.token);
    assert.equal(p1.code, 200);
    assert.equal(p1.unchanged, false);
    assert.equal(p1.pending_confirmation.length, 1);
    assert.equal(p1.outlet_status.effective_status, "open");

    // Advance 90 seconds (well past the old 20s PUBLIC_OUTLETS_CACHE_TTL_SEC, still before 5m confirm_deadline)
    env.advanceClockMs(90 * 1000);
    env.setThrowOnRead(true);
    const p2 = env.callApi("/cashier/orders/poll", "POST", { since_version: p1.version }, loginCol.token);
    env.setThrowOnRead(false);
    assert.equal(p2.code, 200);
    assert.equal(p2.unchanged, true, "Fast-path must remain unchanged:true with 0 sheet reads after >20s");
    assert.equal(p2.outlet_status.effective_status, "open");

    // Admin DELETE /transactions/:id MUST bump outlet polling version so cashier sees order removed immediately
    const delRes = env.callApi("/transactions/" + tx.item.id, "DELETE", {}, ownerToken);
    assert.equal(delRes.code, 200);
    const p3 = env.callApi("/cashier/orders/poll", "POST", { since_version: p1.version }, loginCol.token);
    assert.equal(p3.code, 200);
    assert.equal(p3.unchanged, false);
    assert.notEqual(p3.version, p1.version);
    assert.equal(p3.pending_confirmation.length, 0);

    // Advance past session_open_until (e.g. +5h45m, still within 6h OUTLET_VERSION_TTL_SEC!) -> fast-path computes effective_status !== "open" in memory with 0 sheet reads!
    const openUntilMs = Date.parse(opened.outlet.session_open_until);
    const nowBeforeJump = env.sandbox.Date.now();
    const jumpMs = Math.max(60 * 1000, openUntilMs - nowBeforeJump + 60 * 1000);
    if (jumpMs < 20000 * 1000) {
      env.advanceClockMs(jumpMs);
      env.setThrowOnRead(true);
      const p4 = env.callApi("/cashier/orders/poll", "POST", { since_version: p3.version }, loginCol.token);
      env.setThrowOnRead(false);
      assert.equal(p4.code, 200);
      assert.equal(p4.unchanged, true);
      assert.notEqual(p4.outlet_status.effective_status, "open");
    }
  });
});
