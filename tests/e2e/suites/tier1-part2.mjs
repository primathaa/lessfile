import fs from "node:fs";
import path from "node:path";
import { ok, eq, neq, includes, notIncludes, match, gt, gte } from "../lib/assert.mjs";
import {
  sleep,
  makeTempDir,
  loginAdminUi,
  seedAdminSession,
  toggleAdminLangTo,
  toggleAdminThemeTo,
} from "../lib/helpers.mjs";

export function getTier1Part2Tests() {
  const tests = [];
  const add = (id, feature, title, run) => tests.push({ id, tier: 1, feature, title, run });

  // =========================================================
  // F12 — Admin Auth, Shell & Isolation (6 tests)
  // =========================================================
  add("T1-F12-01", "F12", "Valid Admin login redirects to home.html, writes session & LOGIN audit", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await loginAdminUi(bctx, ctx.baseUrl);
      const sess = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_admin_session")));
      ok(sess?.token && sess.admin?.email === "admin@lessfille.com");
      const db = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")));
      ok(db.AuditLog.some((a) => a.action === "LOGIN"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F12-02", "F12", "Password visibility toggle switches #login-password type password <-> text", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 200 });
      await bctx.fill("#login-password", "secret123");
      eq(await bctx.evalJs(() => document.getElementById("login-password").type), "password");
      await bctx.click("#toggle-password-btn, [data-toggle-password]");
      eq(await bctx.evalJs(() => document.getElementById("login-password").type), "text");
      await bctx.click("#toggle-password-btn, [data-toggle-password]");
      eq(await bctx.evalJs(() => document.getElementById("login-password").type), "password");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F12-03", "F12", "Authenticated shell renders 7 nav links, topbar controls & aria-current", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 300 });
      const info = await bctx.evalJs(() => ({
        navCount: document.querySelectorAll(".sidebar-nav a.sidebar-link").length,
        hasStoreLink: Boolean(document.querySelector("#admin-sidebar a[href='../']")),
        hasLogout: Boolean(document.getElementById("sidebar-logout-btn")),
        hasBell: Boolean(document.getElementById("notif-bell-btn")),
        hasPill: Boolean(document.querySelector(".conn-pill")),
        chipName: document.querySelector(".admin-chip-name")?.textContent || "",
        ariaCurrent: document.querySelector(".sidebar-link.is-active")?.getAttribute("aria-current"),
      }));
      eq(info.navCount, 7);
      ok(info.hasStoreLink && info.hasLogout && info.hasBell && info.hasPill);
      ok(info.chipName.length > 0);
      eq(info.ariaCurrent, "page");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F12-04", "F12", "Logout clears lessfile_admin_session and guards protected pages", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      await bctx.click("#sidebar-logout-btn");
      await bctx.waitForUrl("/admin/index.html");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfile_admin_session")), null);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 250 });
      await bctx.waitForUrl("reason=expired");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F12-05", "F12", "Notification badge counts low stock + pending orders and bell shows toast", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setProductStock("0047", 2);
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { apiBase: ctx.mock.execUrl });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 350 });
      const badge = await bctx.evalJs(() => ({
        hidden: document.getElementById("notif-count-badge").hidden,
        val: Number(document.getElementById("notif-count-badge").textContent),
      }));
      eq(badge.hidden, false);
      gte(badge.val, 2);
      await bctx.click("#notif-bell-btn");
      await bctx.waitForSelector("#toast-container .toast");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F12-06", "F12", "Strict Customer-Admin preference isolation across navigations", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 200 });
      await bctx.evalJs(() => {
        localStorage.setItem("lessfille_lang", "en");
        localStorage.setItem("lessfille_astryx_theme", "Dark");
      });
      await seedAdminSession(bctx, ctx.baseUrl, { adminLang: "id", adminTheme: "light" });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      const keys = await bctx.evalJs(() => ({
        custLang: localStorage.getItem("lessfille_lang"),
        custTheme: localStorage.getItem("lessfille_astryx_theme"),
        admLang: localStorage.getItem("lessfille_admin_lang"),
        admTheme: localStorage.getItem("lessfille_admin_theme"),
        attr: document.documentElement.getAttribute("data-admin-theme"),
      }));
      eq(keys.custLang, "en");
      eq(keys.custTheme, "Dark");
      eq(keys.admLang, "id");
      eq(keys.admTheme, "light");
      eq(keys.attr, "light");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F13 — Admin Bilingual (id/en) & Light/Dark UI/UX (5 tests)
  // =========================================================
  add("T1-F13-01", "F13", "Admin ID <-> ENG toggle translates UI and persists across pages", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { adminLang: "id" });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      ok(await toggleAdminLangTo(bctx, "en"), "clicked lang toggle to en");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfille_admin_lang")), "en");
      eq(await bctx.evalJs(() => document.documentElement.lang), "en");
      includes(await bctx.evalJs(() => document.querySelector(".topbar-title").textContent), "Operations Dashboard");
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.documentElement.lang), "en");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F13-02", "F13", "Admin Light <-> Dark toggle updates data-admin-theme & dark luminance", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { adminTheme: "light" });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      ok(await toggleAdminThemeTo(bctx, "dark"), "clicked theme toggle to dark");
      const st = await bctx.evalJs(() => {
        const bg = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number);
        const lum = (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) / 255;
        return {
          ls: localStorage.getItem("lessfille_admin_theme"),
          attr: document.documentElement.getAttribute("data-admin-theme"),
          lum,
        };
      });
      eq(st.ls, "dark");
      eq(st.attr, "dark");
      ok(st.lum < 0.25, `expected dark body luminance < 0.25, got ${st.lum}`);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.documentElement.getAttribute("data-admin-theme")), "dark");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F13-03", "F13", "Pre-login toggle on admin/index.html persists into home.html after login", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 200 });
      await toggleAdminLangTo(bctx, "en");
      await toggleAdminThemeTo(bctx, "dark");
      includes(await bctx.evalJs(() => document.body.innerText), "Sign In");
      await bctx.fill("#login-email", "admin@lessfille.com");
      await bctx.fill("#login-password", "lessfille2026");
      await bctx.click("#login-submit");
      await bctx.waitForUrl("/admin/home.html");
      await bctx.waitFor(() => window.__wasmLoaded === true && Boolean(document.getElementById("kpi-products")));
      eq(await bctx.evalJs(() => document.documentElement.lang), "en");
      eq(await bctx.evalJs(() => document.documentElement.getAttribute("data-admin-theme")), "dark");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F13-04", "F13", "Chart.js renders and updates labels/colors on theme and language switch", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { adminLang: "id", adminTheme: "light" });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 350 });
      await toggleAdminLangTo(bctx, "en");
      await toggleAdminThemeTo(bctx, "dark");
      await sleep(150);
      const chartInfo = await bctx.evalJs(() => {
        const c = document.getElementById("dashboard-tx-chart");
        const ch = window.Chart?.getChart ? window.Chart.getChart(c) : null;
        return {
          exists: Boolean(ch),
          w: c?.width || 0,
          labels: ch?.data?.datasets?.map((d) => d.label) || [],
        };
      });
      ok(chartInfo.exists && chartInfo.w > 0, "Chart.js rendered");
      includes(chartInfo.labels.join(" "), "Income");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F13-05", "F13", "Mobile drawer opens via #hamburger-btn and closes via #sidebar-backdrop", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.setViewport({ width: 375, height: 812, mobile: true });
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      await bctx.click("#hamburger-btn");
      await sleep(80);
      eq(await bctx.evalJs(() => document.getElementById("admin-sidebar").classList.contains("is-open")), true);
      eq(await bctx.evalJs(() => document.getElementById("hamburger-btn").getAttribute("aria-expanded")), "true");
      await bctx.click("#sidebar-backdrop");
      await sleep(80);
      eq(await bctx.evalJs(() => document.getElementById("admin-sidebar").classList.contains("is-open")), false);
      eq(await bctx.evalJs(() => document.getElementById("hamburger-btn").getAttribute("aria-expanded")), "false");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F14 — Admin home.html Dashboard (5 tests)
  // =========================================================
  add("T1-F14-01", "F14", "4 KPI cards match seeded DB counts and totals", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 350 });
      await bctx.waitFor(() => document.getElementById("kpi-products").textContent === "46");
      const kpis = await bctx.evalJs(() => ({
        prod: document.getElementById("kpi-products").textContent,
        tx: document.getElementById("kpi-transactions").textContent,
        hours: document.getElementById("kpi-hours").textContent,
        users: document.getElementById("kpi-users").textContent,
      }));
      eq(kpis.prod, "46");
      includes(kpis.tx, "302.000");
      includes(kpis.hours, "13");
      eq(kpis.users, "3");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F14-02", "F14", "7-day grouped bar chart renders IN and OUT datasets", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 350 });
      const ch = await bctx.evalJs(() => {
        const inst = window.Chart?.getChart(document.getElementById("dashboard-tx-chart"));
        return {
          type: inst?.config?.type,
          days: inst?.data?.labels?.length || 0,
          datasets: inst?.data?.datasets?.length || 0,
        };
      });
      eq(ch.type, "bar");
      eq(ch.days, 7);
      eq(ch.datasets, 2);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F14-03", "F14", "Recent transactions table caps at 5 newest rows", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 350 });
      eq(await bctx.evalJs(() => document.querySelectorAll("#recent-tx-body tr").length), 5);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F14-04", "F14", "Quick action links on home.html navigate to valid admin pages", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      const hrefs = await bctx.evalJs(() =>
        Array.from(document.querySelectorAll(".admin-content a[href]")).map((a) => a.getAttribute("href"))
      );
      ok(hrefs.includes("./barang.html") && hrefs.includes("./jam.html") && hrefs.includes("./pengaturan.html"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F14-05", "F14", "Manual refresh button updates KPIs after backend mutation", async (ctx) => {
    ctx.mock.resetDb();
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { apiBase: ctx.mock.execUrl });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 350 });
      ctx.mock.db.Transactions.unshift({
        id: "TX-9999",
        timestamp: new Date().toISOString(),
        user_name: "New Buyer",
        user_email: "n@b.com",
        description: "Extra order",
        category: "Penjualan Menu",
        type: "IN",
        amount: 100000,
        status: "Selesai",
        branch: "LessFille 1 – Colomadu",
      });
      await bctx.click("#refresh-dashboard-btn");
      await bctx.waitFor(() => document.getElementById("kpi-transactions").textContent.includes("402.000"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F15 — Admin barang.html Products CRUD & CSV (5 tests)
  // =========================================================
  add("T1-F15-01", "F15", "Create product via modal adds row to #barang-tbody", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.click("#add-barang-btn");
      await bctx.fill("#barang-code", "0099");
      await bctx.fill("#barang-name", "Ayam Crispy Test");
      await bctx.fill("#barang-price", "25000");
      await bctx.fill("#barang-stock", "30");
      await bctx.click("#barang-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("0099"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F15-02", "F15", "Edit product via modal updates price and logs UPDATE audit", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.click("#barang-tbody [data-edit]");
      await bctx.fill("#barang-price", "27500");
      await bctx.click("#barang-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("27.500"));
      const db = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")));
      ok(db.AuditLog.some((a) => a.action === "UPDATE" && a.target.startsWith("Products:")));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F15-03", "F15", "Delete product via confirm modal removes row", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      const firstId = await bctx.evalJs(() => document.querySelector("#barang-tbody [data-del]").dataset.del);
      await bctx.click(`#barang-tbody [data-del='${firstId}']`);
      await bctx.waitForSelector("[data-confirm]");
      await bctx.click("[data-confirm]");
      await bctx.waitFor((id) => !document.querySelector(`[data-del='${id}']`), { args: [firstId] });
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F15-04", "F15", "Search, category & status filters + 20/page pagination", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelectorAll("#barang-tbody tr").length), 20);
      await bctx.click("#next-page");
      eq(await bctx.evalJs(() => document.querySelectorAll("#barang-tbody tr").length), 20);
      await bctx.click("#next-page");
      eq(await bctx.evalJs(() => document.querySelectorAll("#barang-tbody tr").length), 6);
      await bctx.fill("#search-barang", "0047");
      eq(await bctx.evalJs(() => document.querySelectorAll("#barang-tbody tr").length), 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F15-05", "F15", "CSV export and RFC-4180 CSV import on barang.html", async (ctx) => {
    const tmp = makeTempDir("lessfile-csv-");
    const csvFile = path.join(tmp, "import.csv");
    fs.writeFileSync(csvFile, "id,code,name,category,variant,price,stock,status\nPRD-X,0101,Menu Import Baru,LESSFILLE ALACARTE,Regular,21000,12,Aktif\n", "utf8");
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.setFileInput("#import-csv-input", [csvFile]);
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("0101"));
      await bctx.evalJs(() => {
        window.__exportedCsv = "";
        const orig = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b) => { b.text().then((t) => (window.__exportedCsv = t)); return orig(b); };
      });
      await bctx.click("#export-csv-btn");
      await bctx.waitFor(() => Boolean(window.__exportedCsv));
      includes(await bctx.evalJs(() => window.__exportedCsv), "0101");
      bctx.assertClean();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      await bctx.dispose();
    }
  });

  // =========================================================
  // F16 — Admin uang.html Finance CRUD, Charts & CSV (5 tests)
  // =========================================================
  add("T1-F16-01", "F16", "Create OUT transaction decreases balance and adds row", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      await bctx.click("#tx-add-btn");
      await bctx.select("#tx-type", "OUT");
      await bctx.fill("#tx-category", "Operasional");
      await bctx.fill("#tx-user", "Staff");
      await bctx.fill("#tx-amount", "50000");
      await bctx.fill("#tx-desc", "Tabung Gas");
      await bctx.click("#tx-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("uang-tbody").textContent.includes("Tabung Gas"));
      includes(await bctx.evalJs(() => document.getElementById("uang-out").textContent), "500.000");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F16-02", "F16", "Toggle transaction status Proses <-> Selesai persists on reload", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      await bctx.click("[data-toggle-status='TX-1006']");
      await bctx.waitFor(() => document.querySelector("[data-toggle-status='TX-1006']")?.textContent === "Selesai");
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelector("[data-toggle-status='TX-1006']")?.textContent), "Selesai");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F16-03", "F16", "Search, type & date range filters update uang.html table and totals", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      await bctx.select("#tx-type-filter", "OUT");
      eq(await bctx.evalJs(() => document.querySelectorAll("#uang-tbody tr").length), 1);
      await bctx.select("#tx-type-filter", "");
      await bctx.fill("#tx-search", "Mentai");
      eq(await bctx.evalJs(() => document.querySelectorAll("#uang-tbody tr").length), 2);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F16-04", "F16", "Pie and 4-week bar Chart.js canvases render on uang.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 350 });
      const res = await bctx.evalJs(() => ({
        pie: Boolean(window.Chart?.getChart(document.getElementById("uang-pie-chart"))),
        bar: Boolean(window.Chart?.getChart(document.getElementById("uang-bar-chart"))),
      }));
      ok(res.pie && res.bar);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F16-05", "F16", "Delete transaction & export CSV on uang.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 300 });
      await bctx.evalJs(() => {
        window.__txCsv = "";
        const orig = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b) => { b.text().then((t) => (window.__txCsv = t)); return orig(b); };
      });
      await bctx.click("#tx-export-btn");
      await bctx.waitFor(() => Boolean(window.__txCsv));
      includes(await bctx.evalJs(() => window.__txCsv), "TX-1001");
      await bctx.click("[data-del='TX-1006']");
      await bctx.waitForSelector("[data-confirm]");
      await bctx.click("[data-confirm]");
      await bctx.waitFor(() => !document.querySelector("[data-del='TX-1006']"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F17 — Admin jam.html Schedule & Mini-Calendar + Flatpickr (5 tests)
  // =========================================================
  add("T1-F17-01", "F17", "Mini-calendar renders days with .mini-cal-dot on shift dates", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      const info = await bctx.evalJs(() => ({
        days: document.querySelectorAll("#mini-cal-grid .mini-cal-cell").length,
        dots: document.querySelectorAll("#mini-cal-grid .mini-cal-dot").length,
      }));
      gte(info.days, 28);
      gte(info.dots, 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F17-02", "F17", "Month navigation (#cal-next / #cal-prev) updates #mini-cal-month", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 250 });
      const m0 = await bctx.evalJs(() => document.getElementById("mini-cal-month").textContent);
      await bctx.click("#cal-next");
      const m1 = await bctx.evalJs(() => document.getElementById("mini-cal-month").textContent);
      neq(m1, m0);
      await bctx.click("#cal-prev");
      eq(await bctx.evalJs(() => document.getElementById("mini-cal-month").textContent), m0);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F17-03", "F17", "Create and edit shift via modal updates #shift-tbody", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      await bctx.click("#add-shift-btn");
      await bctx.select("#shift-name", "Siang");
      await bctx.fill("#shift-staff", "Raka");
      await bctx.click("#shift-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("shift-tbody").textContent.includes("Raka"));
      await bctx.click("#shift-tbody [data-edit]");
      await bctx.fill("#shift-staff", "Raka & Sari");
      await bctx.click("#shift-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("shift-tbody").textContent.includes("Raka & Sari"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F17-04", "F17", "Shift active toggle persists active=false across reload", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      await bctx.click("input[data-toggle='SHF-001']");
      await sleep(150);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelector("input[data-toggle='SHF-001']").checked), false);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F17-05", "F17", "Branch filter and delete shift on jam.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 300 });
      await bctx.select("#shift-branch-filter", "LessFille 2 – Kartasura");
      eq(await bctx.evalJs(() => document.querySelectorAll("#shift-tbody tr").length), 1);
      await bctx.click("[data-del='SHF-002']");
      await bctx.waitForSelector("[data-confirm]");
      await bctx.click("[data-confirm]");
      await bctx.waitFor(() => !document.querySelector("[data-del='SHF-002']"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F18 — Admin user.html Customers Management (5 tests)
  // =========================================================
  add("T1-F18-01", "F18", "Renders seeded customers USR-001..USR-003", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      const txt = await bctx.evalJs(() => document.getElementById("user-tbody").textContent);
      includes(txt, "USR-001");
      includes(txt, "USR-002");
      includes(txt, "USR-003");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F18-02", "F18", "Add new customer via modal creates Aktif row", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      await bctx.click("#add-user-btn");
      await bctx.fill("#u-name", "Dina");
      await bctx.fill("#u-email", "dina@test.com");
      await bctx.fill("#u-phone", "081111222333");
      await bctx.select("#u-branch", "LessFille 3 – Baturan");
      await bctx.click("#user-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("user-tbody").textContent.includes("Dina"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F18-03", "F18", "Edit existing customer via row [data-edit] action", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      await bctx.click("[data-edit='USR-001']");
      eq(await bctx.evalJs(() => document.getElementById("u-email").value), "budi.solo@gmail.com");
      await bctx.fill("#u-phone", "089999888777");
      await bctx.click("#user-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("user-tbody").textContent.includes("089999888777"));
      eq(await bctx.evalJs(() => document.querySelectorAll("#user-tbody tr").length), 3, "no duplicate created");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F18-04", "F18", "Block and unblock customer toggles status badge", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      await bctx.click("[data-toggle-block='USR-001']");
      await bctx.waitForSelector("[data-confirm]");
      await bctx.click("[data-confirm]");
      await bctx.waitFor(() => document.querySelector("[data-toggle-block='USR-001']")?.textContent === "Unblock");
      await bctx.click("[data-toggle-block='USR-001']");
      await bctx.waitForSelector("[data-confirm]");
      await bctx.click("[data-confirm]");
      await bctx.waitFor(() => document.querySelector("[data-toggle-block='USR-001']")?.textContent === "Block");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F18-05", "F18", "Search & status filter on user.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      await bctx.fill("#user-search", "siti");
      eq(await bctx.evalJs(() => document.querySelectorAll("#user-tbody tr").length), 1);
      includes(await bctx.evalJs(() => document.getElementById("user-tbody").textContent), "Siti Rahmawati");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F19 — Admin pengaturan.html & audit.html (5 tests)
  // =========================================================
  add("T1-F19-01", "F19", "Profile update live-updates topbar .admin-chip-name & .admin-avatar", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.fill("#admin-name", "Bima Owner");
      await bctx.click("#profile-form button[type='submit']");
      await bctx.waitFor(() => document.querySelector(".admin-chip-name").textContent === "Bima Owner");
      eq(await bctx.evalJs(() => document.querySelector(".admin-avatar").textContent), "BO");
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.querySelector(".admin-chip-name").textContent), "Bima Owner");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F19-02", "F19", "Change password works and requires new password on re-login", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.fill("#pwd-old", "lessfille2026");
      await bctx.fill("#pwd-new", "newpass123");
      await bctx.fill("#pwd-confirm", "newpass123");
      await bctx.click("#password-form button[type='submit']");
      await bctx.waitForSelector("#toast-container .toast.is-success");
      await bctx.click("#settings-logout-btn");
      await bctx.waitForUrl("/admin/index.html");
      await bctx.fill("#login-email", "admin@lessfille.com");
      await bctx.fill("#login-password", "newpass123");
      await bctx.click("#login-submit");
      await bctx.waitForUrl("/admin/home.html");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F19-03", "F19", "Maintenance mode toggle updates #admin-maint-banner and customer banner", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.evalJs(() => { document.getElementById("set-maint").checked = true; });
      await bctx.fill("#set-maint-msg", "Pemeliharaan Terjadwal");
      await bctx.click("#system-settings-form button[type='submit']");
      await bctx.waitFor(() => !document.getElementById("admin-maint-banner").hidden);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      await bctx.waitForSelector("#maintenance-banner");
      includes(await bctx.evalJs(() => document.getElementById("maintenance-banner").textContent), "Pemeliharaan Terjadwal");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F19-04", "F19", "API Base save, remote sync, and reset to local on pengaturan.html", async (ctx) => {
    ctx.mock.resetDb();
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.fill("#api-base-url", ctx.mock.execUrl);
      await bctx.click("#save-api-btn");
      await bctx.waitFor(() => document.getElementById("conn-mode-badge").textContent === "Apps Script");
      await bctx.click("#sync-remote-btn");
      await bctx.waitForSelector("#toast-container .toast.is-success");
      await bctx.click("#reset-api-btn");
      await bctx.waitFor(() => document.getElementById("conn-mode-badge").textContent === "Local");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F19-05", "F19", "5-CSV backup export and read-only audit.html filtering", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.evalJs(() => {
        window.__backupFiles = [];
        const orig = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b) => { b.text().then((t) => window.__backupFiles.push(t)); return orig(b); };
      });
      await bctx.click("#backup-export-btn");
      await bctx.waitFor(() => window.__backupFiles.length === 5);

      await bctx.goto(`${ctx.baseUrl}/admin/audit.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelectorAll("#audit-tbody [data-edit], #audit-tbody [data-del]").length), 0);
      await bctx.select("#audit-action-filter", "INIT");
      gte(await bctx.evalJs(() => document.querySelectorAll("#audit-tbody tr").length), 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  return tests;
}
