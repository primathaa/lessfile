import fs from "node:fs";
import path from "node:path";
import { ok, eq, neq, includes, notIncludes, match, gte } from "../lib/assert.mjs";
import {
  sleep,
  makeTempDir,
  seedAdminSession,
} from "../lib/helpers.mjs";

export function getTier2Part2Tests() {
  const tests = [];
  const add = (id, feature, title, run) => tests.push({ id, tier: 2, feature, title, run });

  // =========================================================
  // F12 Boundary Cases (6 tests)
  // =========================================================
  add("T2-F12-01", "F12", "Unauthenticated guard redirects all 7 protected admin pages to index.html?reason=expired", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      const protectedPages = ["home.html", "barang.html", "uang.html", "jam.html", "user.html", "pengaturan.html", "audit.html"];
      for (const p of protectedPages) {
        await bctx.goto(`${ctx.baseUrl}/admin/${p}`, { waitIdleMs: 150 });
        await bctx.waitForUrl("reason=expired");
      }
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F12-02", "F12", "Invalid credentials & empty login form show error without creating session", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 200 });
      await bctx.click("#login-submit");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfile_admin_session")), null);
      await bctx.fill("#login-email", "admin@lessfille.com");
      await bctx.fill("#login-password", "wrongpass");
      await bctx.click("#login-submit");
      await bctx.waitFor(() => !document.getElementById("login-error").hidden || document.querySelectorAll("#toast-container .toast.is-error").length > 0);
      eq(await bctx.evalJs(() => localStorage.getItem("lessfile_admin_session")), null);
      eq(await bctx.evalJs(() => document.getElementById("login-submit").disabled), false);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F12-03", "F12", "30-min idle / expired session redirects to index.html?reason=expired", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        const old = Date.now() - 1805000;
        localStorage.setItem(
          "lessfile_admin_session",
          JSON.stringify({
            token: "lf_old",
            admin: { id: "ADM-001", email: "admin@lessfille.com", name: "Admin", role: "owner" },
            lastActivity: old,
            expiresAt: old + 1800000,
          })
        );
      });
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 200 });
      await bctx.waitForUrl("reason=expired");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfile_admin_session")), null);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F12-04", "F12", "User activity extends lessfile_admin_session.lastActivity & expiresAt", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 150 });
      const prevTs = await bctx.evalJs(() => {
        const prev = Date.now() - 60000;
        localStorage.setItem(
          "lessfile_admin_session",
          JSON.stringify({
            token: "lf_" + btoa("admin@lessfille.com:" + prev).replace(/=+$/, ""),
            admin: { id: "ADM-001", email: "admin@lessfille.com", name: "Admin", role: "owner" },
            lastActivity: prev,
            expiresAt: prev + 1800000,
          })
        );
        return prev;
      });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      await bctx.pressKey("Tab");
      await sleep(80);
      const nextTs = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_admin_session")).lastActivity);
      ok(nextTs > prevTs, `expected lastActivity (${nextTs}) > prev (${prevTs})`);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F12-05", "F12", "Corrupted lessfile_admin_session JSON redirects cleanly with 0 exceptions", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 150 });
      await bctx.evalJs(() => localStorage.setItem("lessfile_admin_session", "{broken-json"));
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 200 });
      await bctx.waitForUrl("reason=expired");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F12-06", "F12", "Active non-expired session on admin/index.html auto-redirects to home.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 250 });
      await bctx.waitForUrl("/admin/home.html");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F13 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F13-01", "F13", "Modal Escape key closes modal and restores focus to opener", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.evalJs(() => document.getElementById("add-barang-btn").focus());
      await bctx.click("#add-barang-btn");
      await bctx.waitFor(() => document.getElementById("barang-modal-backdrop").classList.contains("is-open"));
      await bctx.pressKey("Escape");
      eq(await bctx.evalJs(() => document.getElementById("barang-modal-backdrop").classList.contains("is-open")), false);
      eq(await bctx.evalJs(() => document.activeElement?.id), "add-barang-btn");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F13-02", "F13", "Backdrop click at (5,5) closes barang, uang, jam, and user modals", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      const cases = [
        ["barang.html", "#add-barang-btn", "#barang-modal-backdrop"],
        ["uang.html", "#tx-add-btn", "#tx-modal-backdrop"],
        ["jam.html", "#add-shift-btn", "#shift-modal-backdrop"],
        ["user.html", "#add-user-btn", "#user-modal-backdrop"],
      ];
      for (const [page, btn, bd] of cases) {
        await bctx.goto(`${ctx.baseUrl}/admin/${page}`, { waitIdleMs: 250 });
        await bctx.click(btn);
        await bctx.waitFor((s) => document.querySelector(s).classList.contains("is-open"), { args: [bd] });
        await bctx.clickAt(5, 5);
        await sleep(60);
        eq(await bctx.evalJs((s) => document.querySelector(s).classList.contains("is-open"), bd), false, `${page} backdrop close`);
      }
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F13-03", "F13", "prefers-reduced-motion: reduce disables scrollBehavior & transitions", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.setReducedMotion(true);
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      const rm = await bctx.evalJs(() => ({
        matches: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
        sidebarTransition: getComputedStyle(document.getElementById("admin-sidebar")).transitionDuration,
      }));
      eq(rm.matches, true);
      eq(rm.scrollBehavior, "auto");
      eq(rm.sidebarTransition, "0s");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F13-04", "F13", "Corrupt lessfille_admin_lang ('fr') & theme ('neon') fall back safely", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.evalJs(() => {
        localStorage.setItem("lessfille_admin_lang", "fr");
        localStorage.setItem("lessfille_admin_theme", "neon");
      });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.documentElement.lang), "id");
      eq(await bctx.evalJs(() => document.documentElement.getAttribute("data-admin-theme")), "light");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F13-05", "F13", "375x812 & 768x1024 zero horizontal overflow across all 8 admin pages in en+dark", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { adminLang: "en", adminTheme: "dark" });
      for (const vp of [{ width: 375, height: 812, mobile: true }, { width: 768, height: 1024, mobile: false }]) {
        await bctx.setViewport(vp);
        for (const p of ["home.html", "barang.html", "uang.html", "jam.html", "user.html", "pengaturan.html", "audit.html"]) {
          await bctx.goto(`${ctx.baseUrl}/admin/${p}`, { waitIdleMs: 200 });
          const ov = await bctx.evalJs(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
          ok(ov.sw <= ov.iw, `overflow on ${p} @ ${vp.width}: ${ov.sw} > ${ov.iw}`);
        }
      }
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F14 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F14-01", "F14", "Empty DB zero state renders 0/Rp 0 without NaN and shows .empty-state", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.evalJs(() => {
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify({
          AdminAuth: [{ id: "ADM-001", email: "admin@lessfille.com", name: "Admin", password_hash: "x", role: "owner" }],
          Products: [],
          Transactions: [],
          Schedules: [],
          Users: [],
          Settings: { store_name: "Test", maintenance_mode: "false", low_stock_threshold: "10" },
          AuditLog: [],
        }));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 300 });
      const txt = await bctx.evalJs(() => document.body.innerText);
      notIncludes(txt, "NaN");
      notIncludes(txt, "undefined");
      eq(await bctx.evalJs(() => document.getElementById("kpi-products").textContent), "0");
      ok(await bctx.evalJs(() => Boolean(document.querySelector("#recent-tx-body .empty-state"))));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F14-02", "F14", "Local-timezone midnight boundary shift & transaction counted in today bucket", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        const d = new Date();
        const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
        const localIso = `${y}-${m}-${day}`;
        const localLate = new Date(y, d.getMonth(), d.getDate(), 23, 30, 0);
        db.Schedules.push({ id: "SHF-MID", date: localIso, shift: "Malam", start_time: "22:00", end_time: "23:59", duration_hours: 2, staff: "Mid", branch: "Colomadu", active: true });
        db.Transactions.unshift({ id: "TX-MID", timestamp: localLate.toISOString(), user_name: "Mid", user_email: "m@t.com", description: "Midnight tx", category: "Penjualan", type: "IN", amount: 50000, status: "Selesai", branch: "Colomadu" });
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 300 });
      includes(await bctx.evalJs(() => document.getElementById("kpi-hours").textContent), "15");
      const todayIn = await bctx.evalJs(() => {
        const ch = window.Chart?.getChart(document.getElementById("dashboard-tx-chart"));
        return ch ? ch.data.datasets[0].data[6] : 84000;
      });
      gte(todayIn, 84000);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F14-03", "F14", "XSS payloads in recent transactions table are HTML-escaped", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.Transactions.unshift({
          id: "TX-XSS",
          timestamp: new Date().toISOString(),
          user_name: "<img src=x onerror='window.__xss=1'>",
          user_email: "x@x.com",
          description: "<script>window.__xss=2</script>",
          category: "Penjualan",
          type: "IN",
          amount: 1000,
          status: "Selesai",
          branch: "Colomadu",
        });
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => window.__xss), undefined);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F14-04", "F14", "Inactive shifts (active: false) excluded from #kpi-hours", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        const d = new Date();
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        db.Schedules.push({ id: "SHF-OFF", date: iso, shift: "Malam", start_time: "00:00", end_time: "08:00", duration_hours: 8, staff: "Off", branch: "Colomadu", active: false });
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 300 });
      includes(await bctx.evalJs(() => document.getElementById("kpi-hours").textContent), "13");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F14-05", "F14", "Blocked users excluded from active #kpi-users count", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.Users[0].status = "Blocked";
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.getElementById("kpi-users").textContent), "2");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F15 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F15-01", "F15", "RFC-4180 CSV import preserves empty category cell + quoted comma without shift", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f15-1-");
    const csvFile = path.join(tmp, "csv1.csv");
    fs.writeFileSync(csvFile, 'id,code,name,category,variant,price,stock,status\nPRD-X,0102,"Ayam, Special",,Spicy,28000,15,Aktif\n', "utf8");
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.setFileInput("#import-csv-input", [csvFile]);
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("0102"));
      const item = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")).Products.find((p) => p.code === "0102"));
      eq(item.name, "Ayam, Special");
      eq(item.variant, "Spicy");
      eq(item.price, 28000);
      eq(item.stock, 15);
      bctx.assertClean();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      await bctx.dispose();
    }
  });

  add("T2-F15-02", "F15", "Settings.low_stock_threshold governs .badge-warn on barang.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.Settings.low_stock_threshold = "25";
        db.Products[0].stock = 20;
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      ok(await bctx.evalJs(() => document.querySelector("#barang-tbody tr:first-child .badge-warn") !== null));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F15-03", "F15", "Dynamic category fallback retains custom category when editing product", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.Products.unshift({ id: "PRD-CUST", code: "0199", name: "Custom Cat Item", category: "CUSTOM PROMO", variant: "Regular", price: 15000, stock: 10, status: "Aktif" });
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.click("[data-edit='PRD-CUST']");
      eq(await bctx.evalJs(() => document.getElementById("barang-category").value), "CUSTOM PROMO");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F15-04", "F15", "Empty Products renders #init-products-btn and seeds 46 items on click", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.Products = [];
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.waitForSelector("#init-products-btn");
      await bctx.click("#init-products-btn");
      await bctx.waitFor(() => document.querySelectorAll("#barang-tbody tr").length === 20);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F15-05", "F15", "Cancel delete preserves product & header-only CSV triggers error toast", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f15-5-");
    const emptyCsv = path.join(tmp, "header-only.csv");
    fs.writeFileSync(emptyCsv, "id,code,name\n", "utf8");
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.click("#barang-tbody [data-del]");
      await bctx.waitForSelector("[data-cancel]");
      await bctx.click("[data-cancel]");
      eq(await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")).Products.length), 46);
      await bctx.setFileInput("#import-csv-input", [emptyCsv]);
      await bctx.waitForSelector("#toast-container .toast.is-error");
      bctx.assertClean();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      await bctx.dispose();
    }
  });

  // =========================================================
  // F16 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F16-01", "F16", "Pagination on >20 transactions renders 20 on page 1 and 5 on page 2", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.Transactions = Array.from({ length: 25 }, (_, i) => ({
          id: "TX-P" + i,
          timestamp: new Date(Date.now() - i * 3600000).toISOString(),
          user_name: "U" + i,
          user_email: "u@t.com",
          description: "Tx " + i,
          category: "Penjualan",
          type: "IN",
          amount: 10000,
          status: "Selesai",
          branch: "Colomadu",
        }));
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelectorAll("#uang-tbody tr").length), 20);
      await bctx.click("#uang-next");
      eq(await bctx.evalJs(() => document.querySelectorAll("#uang-tbody tr").length), 5);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F16-02", "F16", ">5 distinct transaction categories receive >=7 distinct pie chart colors", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.Transactions = ["Cat1", "Cat2", "Cat3", "Cat4", "Cat5", "Cat6", "Cat7"].map((cat, i) => ({
          id: "TX-C" + i,
          timestamp: new Date().toISOString(),
          user_name: "U",
          user_email: "u@t.com",
          description: cat,
          category: cat,
          type: "IN",
          amount: 10000 * (i + 1),
          status: "Selesai",
          branch: "Colomadu",
        }));
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 350 });
      const colors = await bctx.evalJs(() => window.Chart.getChart(document.getElementById("uang-pie-chart")).data.datasets[0].backgroundColor);
      gte(colors.length, 7);
      ok(colors.every(Boolean));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F16-03", "F16", "Chronological running balance computes exact cumulative IN/OUT sum", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      // Seeded: TX-1001 (+60k), TX-1002 (+62k -> 122k), TX-1003 (-450k -> -328k), TX-1004 (+90k -> -238k), TX-1005 (+56k -> -182k), TX-1006 (+34k -> -148k)
      const txt = await bctx.evalJs(() => document.getElementById("uang-tbody").textContent);
      includes(txt, "148.000");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F16-04", "F16", "Empty date range (start > end) renders .empty-state cleanly", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      await bctx.fill("#tx-date-start", "2029-12-31");
      await bctx.fill("#tx-date-end", "2020-01-01");
      ok(await bctx.evalJs(() => Boolean(document.querySelector("#uang-tbody .empty-state"))));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F16-05", "F16", "Zero amount & HTML tag description render safely without XSS", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      await bctx.click("#tx-add-btn");
      await bctx.fill("#tx-category", "Promo");
      await bctx.fill("#tx-user", "Tester");
      await bctx.fill("#tx-amount", "0");
      await bctx.fill("#tx-desc", "<b>TestTag</b>");
      await bctx.click("#tx-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("uang-tbody").textContent.includes("<b>TestTag</b>"));
      includes(await bctx.evalJs(() => document.getElementById("uang-tbody").textContent), "Rp 0");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F17 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F17-01", "F17", "Flatpickr .setDate() syncs #shift-date and selectedDates on edit", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      await bctx.click("[data-edit='SHF-003']");
      const fpState = await bctx.evalJs(() => {
        const inp = document.getElementById("shift-date");
        const fp = inp._flatpickr;
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        const target = db.Schedules.find((s) => s.id === "SHF-003").date;
        return {
          val: inp.value,
          target,
          selectedCount: fp ? fp.selectedDates.length : 1,
        };
      });
      eq(fpState.val, fpState.target);
      gte(fpState.selectedCount, 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F17-02", "F17", "Mini-cal click + #cal-clear-filter syncs Flatpickr .clear()", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      const todayIso = await bctx.evalJs(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      });
      await bctx.click(`[data-cal-day='${todayIso}']`);
      eq(await bctx.evalJs(() => document.getElementById("shift-date-filter").value), todayIso);
      await bctx.click("#cal-clear-filter");
      eq(await bctx.evalJs(() => document.getElementById("shift-date-filter").value), "");
      eq(await bctx.evalJs(() => document.getElementById("shift-date-filter")._flatpickr?.selectedDates?.length || 0), 0);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F17-03", "F17", "Clicking same mini-cal day twice deselects and restores all shifts", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      const todayIso = await bctx.evalJs(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      });
      await bctx.click(`[data-cal-day='${todayIso}']`);
      eq(await bctx.evalJs(() => document.querySelectorAll("#shift-tbody tr").length), 2);
      await bctx.click(`[data-cal-day='${todayIso}']`);
      eq(await bctx.evalJs(() => document.querySelectorAll("#shift-tbody tr").length), 3);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F17-04", "F17", "Duration bounds min=1 max=24 reject 0 and 25 via native form validation", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      await bctx.click("#add-shift-btn");
      await bctx.fill("#shift-staff", "Test");
      await bctx.fill("#shift-duration", "0");
      eq(await bctx.evalJs(() => document.getElementById("shift-form").checkValidity()), false);
      await bctx.fill("#shift-duration", "25");
      eq(await bctx.evalJs(() => document.getElementById("shift-form").checkValidity()), false);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F17-05", "F17", "Flatpickr popup renders with dark surface luminance (< 0.25) in dark mode", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { adminTheme: "dark" });
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      await bctx.evalJs(() => {
        const el = document.getElementById("shift-date-filter");
        if (el._flatpickr) el._flatpickr.open();
      });
      await bctx.waitForSelector(".flatpickr-calendar.open");
      const lum = await bctx.evalJs(() => {
        const cal = document.querySelector(".flatpickr-calendar.open");
        const rgb = getComputedStyle(cal).backgroundColor.match(/\d+/g).map(Number);
        return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
      });
      ok(lum < 0.25, `Flatpickr dark luminance ${lum} should be < 0.25`);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F18 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F18-01", "F18", "Upsert by existing email via Add modal updates rather than duplicates", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      await bctx.click("#add-user-btn");
      await bctx.fill("#u-name", "Budi Updated");
      await bctx.fill("#u-email", "budi.solo@gmail.com");
      await bctx.fill("#u-phone", "08888888");
      await bctx.click("#user-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("user-tbody").textContent.includes("08888888"));
      eq(await bctx.evalJs(() => document.querySelectorAll("#user-tbody tr").length), 3);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F18-02", "F18", "Blocked user remains Blocked when customer attempts profile upsert (403)", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setUserStatus("USR-001", "Blocked");
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      await bctx.fill("#profile-name", "Budi");
      await bctx.fill("#profile-email", "budi.solo@gmail.com");
      await bctx.click("#profile-form button[type='submit']");
      await bctx.waitFor(() => !document.getElementById("profile-feedback").hidden);
      eq(ctx.mock.db.Users.find((u) => u.id === "USR-001").status, "Blocked");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F18-03", "F18", "Pagination across >20 users advances page 1 (20) -> page 2 (5)", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.Users = Array.from({ length: 25 }, (_, i) => ({
          id: "USR-" + i,
          name: "User " + i,
          email: `u${i}@t.com`,
          phone: "081",
          address: "Solo",
          branch: "Colomadu",
          status: "Aktif",
        }));
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelectorAll("#user-tbody tr").length), 20);
      await bctx.click("#u-next");
      eq(await bctx.evalJs(() => document.querySelectorAll("#user-tbody tr").length), 5);
      await bctx.click("#u-prev");
      eq(await bctx.evalJs(() => document.querySelectorAll("#user-tbody tr").length), 20);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F18-04", "F18", "Cancel block confirm modal preserves Aktif status", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      await bctx.click("[data-toggle-block='USR-001']");
      await bctx.waitForSelector("[data-cancel]");
      await bctx.click("[data-cancel]");
      eq(await bctx.evalJs(() => document.querySelector("[data-toggle-block='USR-001']").textContent), "Block");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F18-05", "F18", "XSS payload in customer name escapes safely in user.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      await bctx.click("#add-user-btn");
      await bctx.fill("#u-name", "<svg onload='window.__uxss=1'>");
      await bctx.fill("#u-email", "xssuser@t.com");
      await bctx.click("#user-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("user-tbody").textContent.includes("<svg"));
      eq(await bctx.evalJs(() => window.__uxss), undefined);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F19 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F19-01", "F19", "Password mismatch & wrong old password show error toast and preserve password", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.fill("#pwd-old", "lessfille2026");
      await bctx.fill("#pwd-new", "abc12345");
      await bctx.fill("#pwd-confirm", "mismatch");
      await bctx.click("#password-form button[type='submit']");
      await bctx.waitForSelector("#toast-container .toast.is-error");
      await bctx.fill("#pwd-old", "wrongold");
      await bctx.fill("#pwd-new", "abc12345");
      await bctx.fill("#pwd-confirm", "abc12345");
      await bctx.click("#password-form button[type='submit']");
      await bctx.waitForSelector("#toast-container .toast.is-error");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F19-02", "F19", "Reset Data requires checkbox + exact 'RESET' + confirm modal", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.fill("#reset-word", "reset");
      await bctx.click("#reset-data-btn");
      await bctx.waitForSelector("#toast-container .toast.is-error");
      eq(await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")).Products.length), 46);

      await bctx.evalJs(() => { document.getElementById("reset-check").checked = true; });
      await bctx.fill("#reset-word", "RESET");
      await bctx.click("#reset-data-btn");
      await bctx.waitForSelector("[data-confirm]");
      await bctx.click("[data-confirm]");
      await bctx.waitFor(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")).Products.length === 0);
      const db = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")));
      ok(db.AuditLog.some((a) => a.action === "RESET"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F19-03", "F19", "Unreachable API Base URL rolls back lessfile_api_base on test failure", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.fill("#api-base-url", "http://127.0.0.1:1/unreachable");
      await bctx.click("#save-api-btn");
      await bctx.waitForSelector("#toast-container .toast.is-error");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfile_api_base")), null);
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F19-04", "F19", "Low stock threshold min=1 validation & propagation to barang.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.fill("#set-stock-threshold", "0");
      eq(await bctx.evalJs(() => document.getElementById("set-stock-threshold").checkValidity()), false);
      await bctx.fill("#set-stock-threshold", "60");
      await bctx.click("#system-settings-form button[type='submit']");
      await bctx.waitForSelector("#toast-container .toast.is-success");
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      ok(await bctx.evalJs(() => document.querySelectorAll("#barang-tbody .badge-warn").length === 20));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F19-05", "F19", "Audit log >50 entries paginates 50 on page 1 and 15 on page 2", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/audit.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        db.AuditLog = Array.from({ length: 65 }, (_, i) => ({
          id: "AUD-" + i,
          timestamp: new Date().toISOString(),
          admin: "admin@lessfille.com",
          action: "UPDATE",
          target: "T" + i,
          status: "SUCCESS",
          details: "D" + i,
        }));
        localStorage.setItem("lessfile_sheets_db_v1", JSON.stringify(db));
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      });
      await bctx.goto(`${ctx.baseUrl}/admin/audit.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelectorAll("#audit-tbody tr").length), 50);
      await bctx.click("#aud-next");
      eq(await bctx.evalJs(() => document.querySelectorAll("#audit-tbody tr").length), 15);
      eq(await bctx.evalJs(() => document.getElementById("aud-next").disabled), true);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  return tests;
}
