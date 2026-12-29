import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createGasEnv } from "./gas-harness.mjs";

function wibIsoToEpochMs(ymd, hm) {
  return Date.parse(`${ymd}T${hm}:00+07:00`);
}

function setupPosEnv() {
  const env = createGasEnv();
  // Pin deterministic midday/evening WIB clock so schedule & open-session tests never flake by CI wall-clock hour
  env.setClockMs(wibIsoToEpochMs("2026-12-28", "18:00"));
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

  it("extend-wait never shrinks deadline (max(now, deadline) + 3m) and rejects 409 OUTLET_NOT_OPEN without deducting stock/voucher when outlet closes or goes on holiday", () => {
    const { env, ownerToken } = setupPosEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    env.sandbox.setupInitialCashierPin("colomadu", "Kasir Colomadu", "1111");
    const loginCol = env.callApi("/cashier/login", "POST", { outlet_id: "colomadu", pin: "1111" });
    assert.equal(env.callApi("/outlets/colomadu/open", "POST", {}, loginCol.token).code, 200);

    // 1. Order created with 5m deadline; call extend-wait after only 30s (4m30s left!)
    //    New deadline MUST be oldDeadline + 3m (7m30s left), NOT now + 3m (which would have shrunk it!)
    const orderEarly = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 1 }],
      customer: { name: "Dina Early", phone: "081234561111", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(orderEarly.code, 200);
    const origDeadlineMs = Date.parse(orderEarly.item.confirm_deadline);

    env.advanceClockMs(30 * 1000);
    const extEarly = env.callApi("/orders/" + orderEarly.item.id + "/extend-wait", "POST", {
      contact: "081234561111",
    });
    assert.equal(extEarly.code, 200);
    const nextDeadlineMs = Date.parse(extEarly.item.confirm_deadline);
    assert.equal(
      nextDeadlineMs,
      origDeadlineMs + 180 * 1000,
      "Extend-wait before deadline must add 3m on top of existing deadline, never shrink it"
    );

    // 2. Order with voucher expires -> outlet closes/sets holiday -> extend-wait within 60s grace MUST return 409 OUTLET_NOT_OPEN with ZERO stock/voucher deduction
    const createdV = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Closed Extend",
        message: "Diskon 5K",
        category: "voucher",
        audience: "all",
        voucher_code: "CLOSE5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 20000,
        max_uses: 5,
        per_user_limit: 1,
        active: true,
      },
      ownerToken
    );
    assert.equal(createdV.code, 200);

    const orderClosed = env.callApi("/transactions", "POST", {
      items: [{ code: "0047", qty: 2 }],
      voucher_code: "CLOSE5K",
      customer: { name: "Budi Closed", phone: "081234562222", branch: "LessFille 1 – Colomadu" },
    });
    assert.equal(orderClosed.code, 200);
    // Confirm orderEarly first so stock numbers stay crystal clear (10 - 1 - 2 = 7)
    assert.equal(
      env.callApi("/cashier/orders/" + orderEarly.item.id + "/status", "PUT", { order_status: "confirmed" }, loginCol.token)
        .code,
      200
    );
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 7);

    // Advance 5m15s -> expire orderClosed via lookup -> stock returns 7 -> 9, voucher used_count returns 1 -> 0
    env.advanceClockMs(315 * 1000);
    const lookExp = env.callApi("/transactions/lookup", "POST", {
      id: orderClosed.item.id,
      contact: "081234562222",
    });
    assert.equal(lookExp.code, 200);
    assert.equal(lookExp.item.order_status, "expired");
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 9);
    assert.equal(env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "CLOSE5K").used_count, 0);

    // Outlet switches to holiday before customer clicks extend-wait
    assert.equal(
      env.callApi("/outlets/colomadu/holiday", "POST", { holiday_reason: "Mati Listrik" }, loginCol.token).code,
      200
    );

    const extHoliday = env.callApi("/orders/" + orderClosed.item.id + "/extend-wait", "POST", {
      contact: "081234562222",
    });
    assert.equal(extHoliday.code, 409);
    assert.equal(extHoliday.error_code, "OUTLET_NOT_OPEN");
    assert.equal(extHoliday.outlet_status, "holiday");
    // Stock and voucher MUST remain untouched (9 and 0)!
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 9);
    assert.equal(env.sandbox.readRows(ss, "Vouchers").find((v) => v.code === "CLOSE5K").used_count, 0);
    assert.equal(env.sandbox.readRows(ss, "VoucherRedemptions").length, 0);
  });

  it("executes lazy expiration on POST /transactions/lookup and GET /transactions/my when cashier tablet is offline, restoring stock & WELCOME5K and keeping 60s grace extend-wait compatible", () => {
    const { env, ownerToken } = setupPosEnv();
    const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    assert.equal(env.callApi("/outlets/colomadu/open", "POST", {}, ownerToken).code, 200);

    // Register member -> gets WELCOME5K
    const reg = env.registerMemberWithOtp({
      name: "Member Lazy",
      username: "memberlazy",
      email: "member.lazy@example.test",
      phone: "081234563333",
      password: "Password123!",
    });
    assert.equal(reg.code, 200);

    // Member places order1 using WELCOME5K (stock 10 -> 8, WELCOME5K redeemed)
    const order1 = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 2 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Member Lazy", phone: "081234563333", branch: "LessFille 1 – Colomadu" },
      },
      reg.token
    );
    assert.equal(order1.code, 200);
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 8);
    assert.equal(env.sandbox.readRows(ss, "VoucherRedemptions").length, 1);

    // Cashier NEVER polls! Advance 5m15s (within 60s grace) -> member calls GET /transactions/my
    env.advanceClockMs(315 * 1000);
    const myRes = env.callApi("/transactions/my", "GET", {}, reg.token);
    assert.equal(myRes.code, 200);
    assert.equal(myRes.items.length, 1);
    assert.equal(myRes.items[0].order_status, "expired");
    assert.equal(myRes.items[0].status, "Batal");
    // Stock restored (10) AND WELCOME5K redemption removed!
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 10);
    assert.equal(env.sandbox.readRows(ss, "VoucherRedemptions").length, 0);

    // Within 60s grace, member can STILL extend-wait -> revives order1 & re-deducts stock (8) + WELCOME5K!
    const extMember = env.callApi("/orders/" + order1.item.id + "/extend-wait", "POST", {}, reg.token);
    assert.equal(extMember.code, 200);
    assert.equal(extMember.item.order_status, "pending_confirmation");
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 8);
    assert.equal(env.sandbox.readRows(ss, "VoucherRedemptions").length, 1);

    // Now let extended order1 expire past grace (+4 minutes) -> call POST /transactions/lookup -> expires & unlocks WELCOME5K for re-order!
    env.advanceClockMs(240 * 1000);
    const lookRes = env.callApi("/transactions/lookup", "POST", {
      id: order1.item.id,
      contact: "081234563333",
    });
    assert.equal(lookRes.code, 200);
    assert.equal(lookRes.item.order_status, "expired");
    assert.equal(env.callApi("/admin/products", "GET", {}, ownerToken).items[0].stock, 10);
    assert.equal(env.sandbox.readRows(ss, "VoucherRedemptions").length, 0);

    // Member can immediately place a fresh order with WELCOME5K again!
    const reorder = env.callApi(
      "/transactions",
      "POST",
      {
        items: [{ code: "0047", qty: 1 }],
        voucher_code: "WELCOME5K",
        customer: { name: "Member Lazy", phone: "081234563333", branch: "LessFille 1 – Colomadu" },
      },
      reg.token
    );
    assert.equal(reorder.code, 200);
    assert.equal(reorder.item.discount_idr, 5000);
  });

  it("prevents +24h rollover bug on normal schedules while preserving overnight (10:00-03:00) and overtime override behavior", () => {
    const { env, ownerToken } = setupPosEnv();
    env.sandbox.setupInitialCashierPin("colomadu", "Kasir Colomadu", "1111");
    const loginCol = env.callApi("/cashier/login", "POST", { outlet_id: "colomadu", pin: "1111" });

    // 1. Unit checks on computeSessionOpenUntil for normal schedule 10:00-22:00
    const t2150 = wibIsoToEpochMs("2026-12-28", "21:50");
    const t2205 = wibIsoToEpochMs("2026-12-28", "22:05");
    assert.equal(
      Date.parse(env.sandbox.computeSessionOpenUntil("10:00", "22:00", t2150, null)),
      wibIsoToEpochMs("2026-12-28", "22:00")
    );
    // Past normal close (22:05) without override -> returns null (NEVER jumps +24h!)
    assert.equal(env.sandbox.computeSessionOpenUntil("10:00", "22:00", t2205, null), null);
    // Past normal close (22:05) WITH overtime override 01:00 -> rolls to next day 01:00 WIB
    assert.equal(
      Date.parse(env.sandbox.computeSessionOpenUntil("10:00", "22:00", t2205, "01:00")),
      wibIsoToEpochMs("2026-12-29", "01:00")
    );

    // 2. POST /outlets/colomadu/open at 22:05 WIB without override -> 400
    env.setClockMs(t2205);
    const openLateFail = env.callApi("/outlets/colomadu/open", "POST", {}, loginCol.token);
    assert.equal(openLateFail.code, 400);
    assert.match(openLateFail.error, /Jam tutup reguler hari ini sudah terlewati/i);

    // POST /outlets/colomadu/open at 22:05 WIB WITH override 01:00 -> 200 open until 01:00 tomorrow
    const openOvertime = env.callApi(
      "/outlets/colomadu/open",
      "POST",
      { close_time_override: "01:00" },
      loginCol.token
    );
    assert.equal(openOvertime.code, 200);
    assert.equal(openOvertime.outlet.effective_status, "open");
    assert.equal(Date.parse(openOvertime.outlet.session_open_until), wibIsoToEpochMs("2026-12-29", "01:00"));

    // 3. PUT /schedule while open on normal schedule: at 21:50 WIB, shorten close_time to 21:30 -> ends active session immediately (NOT tomorrow 21:30!)
    env.setClockMs(t2150);
    assert.equal(env.callApi("/outlets/colomadu/open", "POST", {}, loginCol.token).code, 200);
    const shortenNormal = env.callApi(
      "/outlets/colomadu/schedule",
      "PUT",
      { open_time: "10:00", close_time: "21:30" },
      loginCol.token
    );
    assert.equal(shortenNormal.code, 200);
    assert.equal(shortenNormal.outlet.effective_status, "closed");
    assert.equal(shortenNormal.outlet.session_open_until, "");

    // 4. Overnight schedule 10:00-03:00: open at 23:30 WIB -> open until 03:00 next day
    const t2330 = wibIsoToEpochMs("2026-12-28", "23:30");
    env.setClockMs(t2330);
    assert.equal(
      env.callApi("/outlets/colomadu/schedule", "PUT", { open_time: "10:00", close_time: "03:00" }, ownerToken).code,
      200
    );
    const openOvernight = env.callApi("/outlets/colomadu/open", "POST", {}, loginCol.token);
    assert.equal(openOvernight.code, 200);
    assert.equal(Date.parse(openOvernight.outlet.session_open_until), wibIsoToEpochMs("2026-12-29", "03:00"));

    // At 02:30 WIB (early morning phase < open_time 10:00), shortening close_time to 02:45 keeps open until 02:45 today
    const t0230 = wibIsoToEpochMs("2026-12-29", "02:30");
    env.setClockMs(t0230);
    const adjustStillOpen = env.callApi(
      "/outlets/colomadu/schedule",
      "PUT",
      { open_time: "10:00", close_time: "02:45" },
      loginCol.token
    );
    assert.equal(adjustStillOpen.code, 200);
    assert.equal(adjustStillOpen.outlet.effective_status, "open");
    assert.equal(Date.parse(adjustStillOpen.outlet.session_open_until), wibIsoToEpochMs("2026-12-29", "02:45"));

    // At 02:30 WIB, shortening close_time to 02:00 (already passed!) MUST end active session immediately!
    const shortenOvernight = env.callApi(
      "/outlets/colomadu/schedule",
      "PUT",
      { open_time: "10:00", close_time: "02:00" },
      loginCol.token
    );
    assert.equal(shortenOvernight.code, 200);
    assert.equal(shortenOvernight.outlet.effective_status, "closed");
    assert.equal(shortenOvernight.outlet.session_open_until, "");
  });

  it("prunes expired OTP ScriptProperties safely, blocks inactive-row PIN collisions (409), validates real holiday_date (400), protects member phone privacy in GET /vouchers & /announcements, and bumps versions on branch move & admin IN tx", () => {
    const { env, ownerToken } = setupPosEnv();
    const nowSec = Math.floor(env.sandbox.Date.now() / 1000);
    const todayYmd = env.sandbox.todayJakartaYmd(); // 2026-12-28

    // 1. Seed stale & active OTP properties + critical secrets, run pruneExpiredOtpProperties
    env.propsStore.set("OTP_DAILY_2026-12-25", "12"); // >1 day old -> MUST delete
    env.propsStore.set("OTP_DAILY_2026-12-27", "8"); // yesterday -> MUST keep
    env.propsStore.set("OTP_DAILY_" + todayYmd, "3"); // today -> MUST keep
    env.propsStore.set("OTP_DAILY_corrupt", "1"); // corrupt -> MUST delete
    env.propsStore.set("OTP_EM_expired1111111111111", JSON.stringify([nowSec - 90000])); // >24h -> MUST delete
    env.propsStore.set("OTP_EM_corrupt2222222222222", "not-json"); // corrupt -> MUST delete
    env.propsStore.set("OTP_EM_active33333333333333", JSON.stringify([nowSec - 3600])); // 1h ago -> MUST keep

    const tokenSecretBefore = env.propsStore.get("TOKEN_SECRET");
    const pruned = env.sandbox.pruneExpiredOtpProperties(nowSec, todayYmd);
    assert.equal(pruned, 4);
    assert.equal(env.propsStore.has("OTP_DAILY_2026-12-25"), false);
    assert.equal(env.propsStore.has("OTP_DAILY_corrupt"), false);
    assert.equal(env.propsStore.has("OTP_EM_expired1111111111111"), false);
    assert.equal(env.propsStore.has("OTP_EM_corrupt2222222222222"), false);
    assert.equal(env.propsStore.has("OTP_DAILY_2026-12-27"), true);
    assert.equal(env.propsStore.has("OTP_DAILY_" + todayYmd), true);
    assert.equal(env.propsStore.has("OTP_EM_active33333333333333"), true);
    assert.equal(env.propsStore.get("TOKEN_SECRET"), tokenSecretBefore);
    assert.equal(env.propsStore.get("SCHEMA_VERSION"), "7");

    // Also verify throttled automatic cleanup inside request-otp
    env.propsStore.set("OTP_DAILY_2026-12-20", "5");
    env.clearCache();
    const otpReq = env.callApi("/auth/user/register/request-otp", "POST", {
      name: "Prune Trigger",
      username: "prunetrigger",
      email: "prune.trigger@example.test",
      password: "Password123!",
    });
    assert.equal(otpReq.code, 200);
    assert.equal(env.propsStore.has("OTP_DAILY_2026-12-20"), false);

    // 2. Duplicate PIN against an INACTIVE row in the same outlet -> rejected 409!
    const pinA = env.callApi(
      "/admin/cashier-pins",
      "POST",
      { outlet_id: "colomadu", staff_name: "Staf Nonaktif", pin: "7788" },
      ownerToken
    );
    assert.equal(pinA.code, 200);
    assert.equal(
      env.callApi("/admin/cashier-pins/" + pinA.item.pin_id, "PUT", { is_active: false }, ownerToken).code,
      200
    );
    // Creating new PIN 7788 in colomadu MUST be rejected 409 even though pinA is inactive!
    const dupInactiveCreate = env.callApi(
      "/admin/cashier-pins",
      "POST",
      { outlet_id: "colomadu", staff_name: "Staf Baru", pin: "7788" },
      ownerToken
    );
    assert.equal(dupInactiveCreate.code, 409);
    assert.throws(
      () => env.sandbox.setupInitialCashierPin("colomadu", "Staf Editor", "7788"),
      /PIN sudah digunakan/
    );
    // Updating another PIN in colomadu to 7788 MUST also be rejected 409!
    const pinB = env.callApi(
      "/admin/cashier-pins",
      "POST",
      { outlet_id: "colomadu", staff_name: "Staf B", pin: "8899" },
      ownerToken
    );
    assert.equal(pinB.code, 200);
    assert.equal(
      env.callApi("/admin/cashier-pins/" + pinB.item.pin_id, "PUT", { pin: "7788" }, ownerToken).code,
      409
    );

    // 3. Real calendar validation on holiday_date: 2026-02-31 rejected 400; 2026-05-01 succeeds
    const badDate = env.callApi(
      "/outlets/colomadu/holiday",
      "POST",
      { holiday_reason: "Tes Tanggal Palsu", holiday_date: "2026-02-31" },
      ownerToken
    );
    assert.equal(badDate.code, 400);
    const okDate = env.callApi(
      "/outlets/colomadu/holiday",
      "POST",
      { holiday_reason: "Hari Buruh", holiday_date: "2026-05-01" },
      ownerToken
    );
    assert.equal(okDate.code, 200);

    // 4. Member phone privacy on GET /vouchers & GET /announcements without member token
    assert.equal(env.callApi("/outlets/colomadu/open", "POST", {}, ownerToken).code, 200);
    assert.equal(env.callApi("/outlets/kartasura/open", "POST", {}, ownerToken).code, 200);
    const pubV = env.callApi(
      "/announcements",
      "POST",
      {
        title: "Promo Privasi",
        message: "Diskon 5K publik",
        category: "voucher",
        audience: "all",
        voucher_code: "PRIV5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 20000,
        max_uses: 10,
        per_user_limit: 1,
        active: true,
      },
      ownerToken
    );
    assert.equal(pubV.code, 200);

    const regMem = env.registerMemberWithOtp({
      name: "Member Privat",
      username: "memberprivat",
      email: "member.privat@example.test",
      phone: "081234564444",
      password: "Password123!",
    });
    assert.equal(regMem.code, 200);
    // Member redeems PRIV5K
    assert.equal(
      env.callApi(
        "/transactions",
        "POST",
        {
          items: [{ code: "0047", qty: 1 }],
          voucher_code: "PRIV5K",
          customer: { name: "Member Privat", phone: "081234564444", branch: "LessFille 1 – Colomadu" },
        },
        regMem.token
      ).code,
      200
    );
    // Logged-in member does NOT see PRIV5K (already redeemed)
    assert.equal(
      env.callApi("/vouchers", "GET", {}, regMem.token).items.some((v) => v.code === "PRIV5K"),
      false
    );
    // Unauthenticated probe with member's phone MUST STILL see PRIV5K (never leaks member redemption status!)
    assert.equal(
      env.callApi("/vouchers", "GET", { phone: "081234564444" }).items.some((v) => v.code === "PRIV5K"),
      true
    );
    assert.equal(
      env.callApi("/announcements", "GET", { phone: "081234564444" }).items.some(
        (a) => a.voucher && a.voucher.code === "PRIV5K"
      ),
      true
    );

    // 5. Polling cache version sync on POST /admin/transactions (IN) and PUT /transactions/:id branch move
    env.sandbox.setupInitialCashierPin("kartasura", "Kasir Kar", "3344");
    const loginCol = env.callApi("/cashier/login", "POST", { outlet_id: "colomadu", pin: "8899" });
    const loginKar = env.callApi("/cashier/login", "POST", { outlet_id: "kartasura", pin: "3344" });
    assert.equal(loginCol.code, 200);
    assert.equal(loginKar.code, 200);

    const colPoll1 = env.callApi("/cashier/orders/poll", "POST", {}, loginCol.token);
    const karPoll1 = env.callApi("/cashier/orders/poll", "POST", {}, loginKar.token);

    // Admin creates IN transaction on Colomadu -> MUST bump Colomadu version
    const adminTx = env.callApi(
      "/admin/transactions",
      "POST",
      {
        type: "IN",
        amount: 26000,
        category: "Penjualan Menu",
        description: "Pesanan manual admin",
        status: "Proses",
        branch: "LessFille 1 – Colomadu",
      },
      ownerToken
    );
    assert.equal(adminTx.code, 200);
    const colPoll2 = env.callApi(
      "/cashier/orders/poll",
      "POST",
      { since_version: colPoll1.version },
      loginCol.token
    );
    assert.equal(colPoll2.unchanged, false);
    assert.notEqual(colPoll2.version, colPoll1.version);

    // Admin moves that Proses transaction from Colomadu -> Kartasura -> MUST bump BOTH Colomadu AND Kartasura versions!
    const moveRes = env.callApi(
      "/transactions/" + adminTx.item.id,
      "PUT",
      { branch: "LessFille 2 – Kartasura" },
      ownerToken
    );
    assert.equal(moveRes.code, 200);
    const colPoll3 = env.callApi(
      "/cashier/orders/poll",
      "POST",
      { since_version: colPoll2.version },
      loginCol.token
    );
    const karPoll2 = env.callApi(
      "/cashier/orders/poll",
      "POST",
      { since_version: karPoll1.version },
      loginKar.token
    );
    assert.equal(colPoll3.unchanged, false, "Old branch version must be bumped when admin moves order");
    assert.notEqual(colPoll3.version, colPoll2.version);
    assert.equal(karPoll2.unchanged, false, "New branch version must be bumped when admin moves order");
    assert.notEqual(karPoll2.version, karPoll1.version);
  });
});
