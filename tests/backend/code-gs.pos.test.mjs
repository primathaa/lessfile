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
    const wrongContactExt = env.callApi("/orders/" + order2.item.id + "/extend-wait", "POST", {
      contact: "081999999999",
    });
    assert.equal(wrongContactExt.code, 403);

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
});
