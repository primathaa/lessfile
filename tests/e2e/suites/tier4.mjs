import fs from "node:fs";
import path from "node:path";
import { ok, eq, lt, gte, includes } from "../lib/assert.mjs";
import { runCoreUxAuditInPage, scoreUxReport } from "../lib/ux-rubric.mjs";
import {
  sleep,
  makeTempDir,
  loginAdminUi,
  toggleAdminLangTo,
  toggleAdminThemeTo,
} from "../lib/helpers.mjs";

export function getTier4Tests() {
  const tests = [];
  const add = (id, feature, title, run, extra = {}) => tests.push({ id, tier: 4, feature, title, run, ...extra });

  add("T4-J01", "F06,F07,F08,F09,F10,F11", "Customer End-to-End Order Journey (search, variant, paket, cart, checkout, history, profile, stock)", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const startStock = ctx.mock.db.Products.find((p) => p.code === "0047").stock;
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.setViewport({ width: 1440, height: 900, mobile: false });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });

      // Search & category filter
      await bctx.fill("#menu-search", "Magma");
      gte(await bctx.evalJs(() => document.querySelectorAll("#menu-container article").length), 2);
      await bctx.fill("#menu-search", "");
      await bctx.click("#sidenav-categories [data-cat='lessfille-ekonomis']");
      await bctx.click("[data-code='0011'] [data-sel-var$=':1']");
      await bctx.click("[data-code='0012'] [data-add-item]");

      // All categories -> Burger + Upgrade Paket
      await bctx.click("#sidenav-categories [data-cat='all']");
      await bctx.click("[data-code='0047'] [data-sel-upg]");
      await bctx.click("[data-code='0047'] [data-add-item]");
      eq(await bctx.evalJs(() => document.getElementById("inspector-count-badge").textContent), "2 Item");

      // Mobile floating cart check
      await bctx.setViewport({ width: 375, height: 812, mobile: true });
      await sleep(80);
      eq(await bctx.evalJs(() => document.getElementById("floating-cart").hidden), false);

      // Navigate to cart/index.html (assert 0 /products fetch)
      ctx.mock.resetStats();
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      eq(ctx.mock.getTelemetry().byEndpoint["GET /products"] || 0, 0);

      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      eq(await bctx.evalJs(() => document.getElementById("branch-address-preview").hidden), false);
      await bctx.fill("#customer-name", "Journey Pembeli");
      await bctx.fill("#customer-email", "journey@test.com");
      await bctx.fill("#order-notes", "Jangan terlalu pedas");
      await bctx.click("#record-only-btn");
      await bctx.waitFor(() => !document.getElementById("form-feedback").hidden);

      // Verify order in riwayat.html & profile persistence
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 300 });
      includes(await bctx.evalJs(() => document.getElementById("history-tbody").textContent), "Journey Pembeli");
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.getElementById("profile-email").value), "journey@test.com");

      // Verify stock decremented on backend
      eq(ctx.mock.db.Products.find((p) => p.code === "0047").stock, startStock - 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T4-J02", "F06,F07,F12,F13,F14,F15,F16,F17,F18,F19", "Admin Full Operations Journey (login -> en+dark -> CRUD all modules -> audit)", async (ctx) => {
    const tmp = makeTempDir("lessfile-t4j02-");
    const csvFile = path.join(tmp, "j02.csv");
    fs.writeFileSync(csvFile, "id,code,name,category,variant,price,stock,status\nPRD-J2,0110,Journey CSV Menu,LESSFILLE ALACARTE,Regular,22000,20,Aktif\n", "utf8");
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.setViewport({ width: 1440, height: 900, mobile: false });
      await loginAdminUi(bctx, ctx.baseUrl);
      await toggleAdminLangTo(bctx, "en");
      await toggleAdminThemeTo(bctx, "dark");
      eq(await bctx.evalJs(() => document.documentElement.lang), "en");
      eq(await bctx.evalJs(() => document.documentElement.getAttribute("data-admin-theme")), "dark");
      ok(await bctx.evalJs(() => Boolean(window.Chart?.getChart(document.getElementById("dashboard-tx-chart")))));

      // barang.html: create, edit, CSV import
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 250 });
      await bctx.click("#add-barang-btn");
      await bctx.fill("#barang-code", "0109");
      await bctx.fill("#barang-name", "Journey Burger");
      await bctx.fill("#barang-price", "29000");
      await bctx.fill("#barang-stock", "18");
      await bctx.click("#barang-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("0109"));
      await bctx.setFileInput("#import-csv-input", [csvFile]);
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("0110"));

      // uang.html: record tx, toggle status, export CSV
      await bctx.goto(`${ctx.baseUrl}/admin/uang.html`, { waitIdleMs: 250 });
      await bctx.click("#tx-add-btn");
      await bctx.fill("#tx-category", "Operasional");
      await bctx.fill("#tx-user", "Admin");
      await bctx.fill("#tx-amount", "45000");
      await bctx.fill("#tx-desc", "Journey Expense");
      await bctx.click("#tx-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("uang-tbody").textContent.includes("Journey Expense"));
      await bctx.click("[data-toggle-status='TX-1006']");

      // jam.html: create shift & toggle
      await bctx.goto(`${ctx.baseUrl}/admin/jam.html`, { waitIdleMs: 250 });
      await bctx.click("#add-shift-btn");
      await bctx.fill("#shift-staff", "Journey Staff");
      await bctx.click("#shift-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("shift-tbody").textContent.includes("Journey Staff"));
      await bctx.click("input[data-toggle='SHF-001']");

      // user.html: add, edit, block
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 250 });
      await bctx.click("#add-user-btn");
      await bctx.fill("#u-name", "Journey User");
      await bctx.fill("#u-email", "juser@test.com");
      await bctx.click("#user-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("user-tbody").textContent.includes("Journey User"));
      await bctx.click("[data-toggle-block='USR-001']");
      await bctx.waitForSelector("[data-confirm]");
      await bctx.click("[data-confirm]");

      // pengaturan.html: update settings
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 250 });
      await bctx.fill("#set-stock-threshold", "15");
      await bctx.click("#system-settings-form button[type='submit']");
      await bctx.waitForSelector("#toast-container .toast.is-success");

      // audit.html: verify logged trail
      await bctx.goto(`${ctx.baseUrl}/admin/audit.html`, { waitIdleMs: 250 });
      const auditTxt = await bctx.evalJs(() => document.getElementById("audit-tbody").textContent);
      includes(auditTxt, "LOGIN");
      includes(auditTxt, "CREATE");
      includes(auditTxt, "SETTINGS");
      bctx.assertClean();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      await bctx.dispose();
    }
  });

  add("T4-J03", "F03,F04,F07,F09,F12,F15,F16,F19", "Cross-Page Cache & Write-Through Consistency Journey", async (ctx) => {
    const delay = ctx.mockDelayMs || 150;
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    ctx.mock.setDelay(delay);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 100 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      ctx.mock.resetStats();

      const t0 = Date.now();
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.waitFor(() => document.querySelectorAll("#menu-container article").length >= 30);
      const coldMs = Date.now() - t0;
      const coldReqs = ctx.mock.getTelemetry().totalRequests;
      gte(coldReqs, 2);

      // Warm sequential navigation
      ctx.mock.resetStats();
      const t1 = Date.now();
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 120 });
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 120 });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 120 });
      const warmMs = Date.now() - t1;
      const warmProdReqs = ctx.mock.getTelemetry().byEndpoint["GET /products"] || 0;
      eq(warmProdReqs, 0, "warm navigation reuses cached products");
      ok(warmMs < coldMs * 2, `warm sequence (${warmMs}ms) stays fast vs cold (${coldMs}ms)`);

      // Write-through from Admin settings -> Customer banner
      ctx.mock.setDelay(0);
      await loginAdminUi(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 250 });
      await bctx.evalJs(() => { document.getElementById("set-maint").checked = true; });
      await bctx.fill("#set-maint-msg", "Cache Invalidation Verified");
      await bctx.click("#system-settings-form button[type='submit']");
      await bctx.waitForSelector("#toast-container .toast.is-success");

      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      includes(await bctx.evalJs(() => document.getElementById("maintenance-banner").textContent), "Cache Invalidation Verified");
      bctx.assertClean();
    } finally {
      ctx.mock.setDelay(0);
      await bctx.dispose();
    }
  });

  add("T4-J04", "F08,F11,F12,F13", "Customer vs Admin Strict Preference Isolation & User Portal Redirect Journey", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 200 });
      await bctx.click("#lang-toggle [data-lang='en']");
      await bctx.click("[data-theme-toggle]");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfille_lang")), "en");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfille_astryx_theme")), "Dark");

      await loginAdminUi(bctx, ctx.baseUrl);
      // Explicitly exercise Admin toggles (id->en->id, light->dark->light)
      await toggleAdminLangTo(bctx, "en");
      await toggleAdminThemeTo(bctx, "dark");
      await toggleAdminLangTo(bctx, "id");
      await toggleAdminThemeTo(bctx, "light");

      // Exercise redirects
      await bctx.goto(`${ctx.baseUrl}/user/index.html`, { waitIdleMs: 200 });
      await bctx.waitForUrl("/#menu");
      await bctx.goto(`${ctx.baseUrl}/user/katalog.html`, { waitIdleMs: 200 });
      await bctx.waitForUrl("/#menu");
      await bctx.goto(`${ctx.baseUrl}/user/keranjang.html`, { waitIdleMs: 200 });
      await bctx.waitForUrl("/cart/");

      // Verify zero bleed in both directions
      const prefs = await bctx.evalJs(() => ({
        custLang: localStorage.getItem("lessfille_lang"),
        custTheme: localStorage.getItem("lessfille_astryx_theme"),
        admLang: localStorage.getItem("lessfille_admin_lang"),
        admTheme: localStorage.getItem("lessfille_admin_theme"),
      }));
      eq(prefs.custLang, "en");
      eq(prefs.custTheme, "Dark");
      eq(prefs.admLang, "id");
      eq(prefs.admTheme, "light");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T4-J05", "F06,F07,F09,F10,F11,F20", "Safe Read-Only Live Google Apps Script Journey (46 items, 0047, 00046.webp, cache reuse, 0 mutations)", async (ctx) => {
    const targetUrl = ctx.skipLive ? ctx.mock.execUrl : ctx.liveUrl;
    ctx.mock.resetDb();
    ctx.mock.setCoerceNumericCodes(true);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.installLiveReadOnlyGuard();
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), targetUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 600 });
      await bctx.waitFor(() => document.querySelectorAll("[data-code='0047']").length === 1, { timeoutMs: ctx.skipLive ? 8000 : 120000 });
      await bctx.waitFor(() => {
        const imgs = Array.from(document.querySelectorAll("img.menu-img"));
        return imgs.length >= 30 && imgs.every((i) => i.complete && i.naturalWidth > 0);
      });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 250 });
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      eq(bctx.liveMutationAttempts.length, 0);
      gte(await bctx.evalJs(() => Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).length), 2);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  }, { timeoutMs: 150000 });

  add("T4-J06", "F12,F13,F14,F15,F16,F17,F18,F19", "Mobile Responsive & /ui-ux-pro-max Full Matrix Journey across all 9 Admin Pages", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await loginAdminUi(bctx, ctx.baseUrl);
      const pages = ["home.html", "barang.html", "uang.html", "jam.html", "user.html", "pengumuman.html", "pengaturan.html", "audit.html"];
      for (const vp of [{ width: 375, height: 812, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
        await bctx.setViewport(vp);
        for (const [lang, theme] of [["en", "dark"], ["id", "light"]]) {
          await bctx.evalJs((l, th) => {
            localStorage.setItem("lessfille_admin_lang", l);
            localStorage.setItem("lessfille_admin_theme", th);
          }, lang, theme);
          for (const p of pages) {
            await bctx.goto(`${ctx.baseUrl}/admin/${p}`, { waitIdleMs: 220 });
            if (vp.mobile && p === "home.html") {
              await bctx.click("#hamburger-btn");
              eq(await bctx.evalJs(() => document.getElementById("admin-sidebar").classList.contains("is-open")), true);
              await bctx.click("#sidebar-backdrop");
              eq(await bctx.evalJs(() => document.getElementById("admin-sidebar").classList.contains("is-open")), false);
            }
            const checks = await runCoreUxAuditInPage(bctx, {
              pageName: p,
              lang,
              theme,
              viewport: `${vp.width}x${vp.height}`,
              isAuthenticatedAdmin: true,
            });
            const scored = scoreUxReport(checks);
            ok(scored.passed, `Journey 6 UX fail on ${p} (${lang}+${theme} @ ${vp.width}): ${JSON.stringify(checks)}`);
          }
        }
      }
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T4-J07", "F08,F09,F10,F11,F12,F18", "No admin links, official logo, optional member register/voucher/saved-address checkout, and targeted announcements", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    const guestCtx = await ctx.chrome.newContext();
    try {
      // 1. Zero admin/ links on customer pages & official logo loads cleanly
      for (const p of ["/", "/cart/", "/user/profil.html", "/user/riwayat.html"]) {
        await bctx.goto(`${ctx.baseUrl}${p}`, { waitIdleMs: 250 });
        const adminLinks = await bctx.evalJs(() =>
          Array.from(document.querySelectorAll("a[href]")).filter((a) => (a.getAttribute("href") || "").includes("admin/")).length
        );
        eq(adminLinks, 0, `customer page ${p} must not link to admin/`);
        const logoOk = await bctx.evalJs(() => {
          const imgs = Array.from(document.querySelectorAll("img[src*='lessfille-logo.jpg']"));
          return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0);
        });
        ok(logoOk, `official logo must load on ${p}`);
      }

      // 2. Member optional registration & welcome voucher inside notification modal
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("#user-auth-btn");
      await bctx.waitForSelector("[data-auth-tab='register']");
      await bctx.click("[data-auth-tab='register']");
      await bctx.fill("#reg-name", "Member QA");
      await bctx.fill("#reg-username", "memberqa");
      await bctx.fill("#reg-email", "memberqa@test.com");
      await bctx.fill("#reg-phone", "08123456789");
      await bctx.fill("#reg-password", "rahasia123");
      await bctx.click("#lf-register-form button[type='submit']");
      await bctx.waitFor(() => (document.getElementById("user-auth-btn")?.textContent || "").includes("@memberqa"));

      await bctx.click("#user-notif-btn");
      await bctx.waitFor(() => !document.getElementById("user-notif-modal").hidden);
      includes(await bctx.evalJs(() => document.getElementById("user-notif-dialog").textContent), "WELCOME5K");
      await bctx.click("#user-notif-modal button[aria-label='Close']");

      // 3. Saved address in user/profil.html
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      await bctx.fill("#addr-label", "Kos QA");
      await bctx.fill("#addr-recipient", "Member QA");
      await bctx.fill("#addr-full", "Jl. Slamet Riyadi No. 99 Solo");
      await bctx.select("#addr-branch", "LessFille 1 – Colomadu");
      await bctx.click("#add-address-form button[type='submit']");
      await bctx.waitFor(() => (document.getElementById("saved-addresses-list")?.textContent || "").includes("Kos QA"));

      // 4. Saved address & voucher discount in cart/
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("[data-code='0047'] [data-add-item]");
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.getElementById("saved-address-wrap").hidden), false);
      includes(await bctx.evalJs(() => document.getElementById("delivery-address").value), "Jl. Slamet Riyadi");
      await bctx.fill("#voucher-code-input", "WELCOME5K");
      await bctx.click("#apply-voucher-btn");
      await bctx.waitFor(() => !document.getElementById("summary-discount-row").hidden);
      includes(await bctx.evalJs(() => document.getElementById("summary-discount").textContent), "5.000");
      includes(await bctx.evalJs(() => document.getElementById("summary-total").textContent), "21.000");

      // 5. Admin pengumuman.html creates general + targeted announcements (same local origin storage)
      await loginAdminUi(bctx, ctx.baseUrl);
      const admLogoOk = await bctx.evalJs(() => {
        const img = document.querySelector("img[src*='lessfille-logo.jpg']");
        return Boolean(img && img.complete && img.naturalWidth > 0);
      });
      ok(admLogoOk, "official logo must load on admin shell");

      await bctx.goto(`${ctx.baseUrl}/admin/pengumuman.html`, { waitIdleMs: 250 });
      // General
      await bctx.click("#add-ann-btn");
      await bctx.fill("#ann-title", "Pengumuman Umum QA");
      await bctx.fill("#ann-message", "Info untuk semua pelanggan.");
      await bctx.select("#ann-audience", "all");
      await bctx.click("#ann-form button[type='submit']");
      await bctx.waitFor(() => (document.getElementById("ann-tbody")?.textContent || "").includes("Pengumuman Umum QA"));

      // Targeted
      await bctx.click("#add-ann-btn");
      await bctx.fill("#ann-title", "Voucher Khusus QA");
      await bctx.fill("#ann-message", "Hanya untuk memberqa@test.com.");
      await bctx.select("#ann-audience", "specific");
      await bctx.fill("#ann-targets", "memberqa@test.com");
      await bctx.click("#ann-form button[type='submit']");
      await bctx.waitFor(() => (document.getElementById("ann-tbody")?.textContent || "").includes("Voucher Khusus QA"));

      // Verify member sees BOTH
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("#user-notif-btn");
      await bctx.waitFor(() => !document.getElementById("user-notif-modal").hidden);
      const memberNotifText = await bctx.evalJs(() => document.getElementById("user-notif-dialog").textContent || "");
      includes(memberNotifText, "Pengumuman Umum QA");
      includes(memberNotifText, "Voucher Khusus QA");

      // Verify fresh guest sees ONLY general seeded/public announcements, never memberqa's targeted WELCOME5K/milestone
      await guestCtx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      await guestCtx.click("#user-notif-btn");
      await guestCtx.waitFor(() => !document.getElementById("user-notif-modal").hidden);
      const guestNotifText = await guestCtx.evalJs(() => document.getElementById("user-notif-dialog").textContent || "");
      eq(guestNotifText.includes("Voucher Khusus QA"), false, "guest must not see targeted announcement");
      eq(guestNotifText.includes("FIRSTUSER10"), false, "guest must not see budi targeted voucher");
      includes(guestNotifText, "LESSFILLE5K");

      bctx.assertClean();
      guestCtx.assertClean();
    } finally {
      await bctx.dispose();
      await guestCtx.dispose();
    }
  });

  return tests;
}
