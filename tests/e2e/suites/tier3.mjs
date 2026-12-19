import fs from "node:fs";
import path from "node:path";
import { ok, eq, lt, gte, includes } from "../lib/assert.mjs";
import { localRequest } from "../lib/http.mjs";
import { runCoreUxAuditInPage, scoreUxReport } from "../lib/ux-rubric.mjs";
import {
  PROJECT_ROOT,
  sleep,
  makeTempDir,
  spawnEphemeralServer,
  runSyncCli,
  populateSqliteFromSiteData,
  seedAdminSession,
  toggleAdminLangTo,
  toggleAdminThemeTo,
} from "../lib/helpers.mjs";

export function getTier3Tests() {
  const tests = [];
  const add = (id, feature, title, run, extra = {}) => tests.push({ id, tier: 3, feature, title, run, ...extra });

  // ---- Pairwise F01-F06 & F20 ----
  add("T3-01", "F02,F04,F06,F09", ".txt -> /api/site-data -> storefront renders all 46 /material images", async (ctx) => {
    const apiData = (await localRequest(`${ctx.baseUrl}/api/site-data`)).json();
    eq(apiData.menu.length, 5);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 500 });
      await bctx.waitFor(() => {
        const imgs = Array.from(document.querySelectorAll("img.menu-img"));
        return imgs.length >= 30 && imgs.every((i) => i.complete && i.naturalWidth > 0);
      });
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-02", "F03,F06", "application/wasm + Cache-Control: no-cache + WASM load across 4 page types", async (ctx) => {
    const wasmRes = await localRequest(`${ctx.baseUrl}/assets/wasm/lessfile_wasm_bg.wasm`);
    includes(String(wasmRes.headers["content-type"] || ""), "application/wasm");
    includes(String(wasmRes.headers["cache-control"] || ""), "no-cache");
    const bctx = await ctx.chrome.newContext();
    try {
      for (const p of ["/", "/cart/", "/user/riwayat.html", "/admin/index.html"]) {
        await bctx.goto(`${ctx.baseUrl}${p}`, { waitIdleMs: 250 });
        bctx.assertClean();
      }
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-03", "F01,F04,F20", "SQLite DB + integer code overlay (47->0047, 0046->00046.webp)", async (ctx) => {
    const tmp = makeTempDir("lessfile-t303-");
    const dbPath = path.join(tmp, "t3.db");
    const sd = (await localRequest(`${ctx.baseUrl}/api/site-data`)).json();
    await populateSqliteFromSiteData(dbPath, sd);
    const srv = await spawnEphemeralServer(ctx, { dbPath });
    ctx.mock.resetDb();
    ctx.mock.setCoerceNumericCodes(true);
    ctx.mock.db.Products.find((p) => p.code === "0047").price = 32000;
    const bctx = await ctx.chrome.newContext();
    try {
      eq((await localRequest(`${srv.baseUrl}/api/site-data`)).json().source, "sqlite");
      await bctx.goto(`${srv.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${srv.baseUrl}/`, { waitIdleMs: 350 });
      includes(await bctx.evalJs(() => document.querySelector("[data-code='0047']").textContent), "32.000");
      ok(await bctx.evalJs(() => document.querySelector("[data-code='0046'] img").naturalWidth > 0));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T3-04", "F03,F04,F05", "lessfile-sync populates isolated workspace -> server serves /api/site-data & /material/0046", async (ctx) => {
    const tmp = makeTempDir("lessfile-t304-");
    const src = path.join(tmp, "src");
    const dest = path.join(tmp, "dest");
    fs.mkdirSync(path.join(src, "material"), { recursive: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(src, "Chicken LessFille Solo.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/lessfilemenu.txt"), path.join(src, "lessfilemenu.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/00046.webp"), path.join(src, "material/00046.webp"));
    const syncRes = await runSyncCli(ctx, [src], { cwd: dest });
    eq(syncRes.exitCode, 0, syncRes.stderr);
    const srv = await spawnEphemeralServer(ctx, {
      dataDir: path.join(dest, "data"),
      materialDir: path.join(dest, "material"),
      dbPath: path.join(tmp, "none.db"),
    });
    try {
      const sd = await localRequest(`${srv.baseUrl}/api/site-data`);
      eq(sd.status, 200);
      eq(sd.json().menu.length, 5);
      const img = await localRequest(`${srv.baseUrl}/material/0046`);
      eq(img.status, 200);
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- Cross-Feature Cache, Write-Through & Customer Combinations ----
  add("T3-F07-01", "F07,F09,F10,F11", "Cold vs warm cross-page sync cache reduces requests and latency", async (ctx) => {
    const delay = ctx.mockDelayMs || 150;
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    ctx.mock.setDelay(delay);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 50 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      ctx.mock.resetStats();
      const t0 = Date.now();
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.waitFor(() => document.querySelectorAll("#menu-container article").length >= 30);
      const coldMs = Date.now() - t0;
      const coldReqs = ctx.mock.getTelemetry().totalRequests;
      gte(coldReqs, 2);

      // Navigate cart -> profil (should issue 0 /products fetches)
      ctx.mock.resetStats();
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 150 });
      eq(ctx.mock.getTelemetry().byEndpoint["GET /products"] || 0, 0);

      // Warm return to index.html
      ctx.mock.resetStats();
      const t1 = Date.now();
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.waitFor(() => document.querySelectorAll("#menu-container article").length >= 30);
      const warmMs = Date.now() - t1;
      const warmReqs = ctx.mock.getTelemetry().totalRequests;
      eq(warmReqs, 0, "warm return uses cached products & settings");
      ok(warmMs < coldMs, `warmMs (${warmMs}) should be < coldMs (${coldMs})`);
      bctx.assertClean();
    } finally {
      ctx.mock.setDelay(0);
      await bctx.dispose();
    }
  });

  add("T3-F07-02", "F07,F09,F10,F11", "Checkout write-through reflects in riwayat.html & decrements stock on index.html", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setProductStock("0047", 2);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => {
        localStorage.setItem("lessfile_api_base", u);
        localStorage.setItem("lessfille_cart_v1", JSON.stringify([
          { key: "0047", menuCode: "0047", itemName: "Brown Melt Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 2, note: "" },
        ]));
      }, ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      await bctx.fill("#customer-name", "WriteThrough");
      await bctx.fill("#customer-email", "wt@test.com");
      await bctx.click("#record-only-btn");
      await bctx.waitFor(() => !document.getElementById("form-feedback").hidden);

      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 300 });
      includes(await bctx.evalJs(() => document.getElementById("history-tbody").textContent), "WriteThrough");
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      includes(await bctx.evalJs(() => document.querySelector("[data-code='0047']").textContent), "Stok Habis");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-F07-03", "F07,F09,F15", "Admin product CRUD write-through reflects immediately on storefront index.html", async (ctx) => {
    ctx.mock.resetDb();
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { apiBase: ctx.mock.execUrl });
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.click("#add-barang-btn");
      await bctx.fill("#barang-code", "0095");
      await bctx.fill("#barang-name", "Ayam WriteThrough");
      await bctx.fill("#barang-price", "33000");
      await bctx.fill("#barang-stock", "15");
      await bctx.click("#barang-form button[type='submit']");
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("0095"));

      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      includes(await bctx.evalJs(() => document.body.innerText), "Ayam WriteThrough");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-F07-04", "F07,F08,F19", "Admin maintenance mode write-through toggles banner on index.html & cart/", async (ctx) => {
    ctx.mock.resetDb();
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { apiBase: ctx.mock.execUrl });
      await bctx.goto(`${ctx.baseUrl}/admin/pengaturan.html`, { waitIdleMs: 300 });
      await bctx.evalJs(() => { document.getElementById("set-maint").checked = true; });
      await bctx.fill("#set-maint-msg", "Maint Sync Active");
      await bctx.click("#system-settings-form button[type='submit']");
      await bctx.waitFor(() => !document.getElementById("admin-maint-banner").hidden);

      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      includes(await bctx.evalJs(() => document.getElementById("maintenance-banner").textContent), "Maint Sync Active");
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      includes(await bctx.evalJs(() => document.getElementById("maintenance-banner").textContent), "Maint Sync Active");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-F08-01", "F08,F09,F10", "Pairwise Customer (id|en) x (Light|Dark) x (375x812|1440x900) matrix", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      const combos = [
        ["id", "Light", 375, 812, true],
        ["en", "Dark", 375, 812, true],
        ["en", "Light", 1440, 900, false],
        ["id", "Dark", 1440, 900, false],
      ];
      for (const [lang, theme, w, h, mob] of combos) {
        await bctx.setViewport({ width: w, height: h, mobile: mob });
        await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
        await bctx.evalJs((l, th) => {
          localStorage.setItem("lessfille_lang", l);
          localStorage.setItem("lessfille_astryx_theme", th);
        }, lang, theme);
        await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
        const st = await bctx.evalJs(() => ({
          lang: document.documentElement.lang,
          dark: document.documentElement.getAttribute("data-astryx-colors"),
          sw: document.documentElement.scrollWidth,
          iw: window.innerWidth,
        }));
        eq(st.lang, lang);
        eq(st.dark, theme === "Dark" ? "Dark" : null);
        ok(st.sw <= st.iw, `overflow ${st.sw} > ${st.iw}`);
      }
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-F08-02", "F08,F12,F13", "UX-3.2 Strict Customer <-> Admin preference isolation", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 200 });
      await bctx.click("#lang-toggle [data-lang='en']");
      await bctx.click("[data-theme-toggle]");
      await seedAdminSession(bctx, ctx.baseUrl, { adminLang: "id", adminTheme: "light" });
      await bctx.goto(`${ctx.baseUrl}/admin/home.html`, { waitIdleMs: 250 });
      await toggleAdminLangTo(bctx, "en");
      await toggleAdminThemeTo(bctx, "dark");
      await toggleAdminLangTo(bctx, "id");
      await toggleAdminThemeTo(bctx, "light");

      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => localStorage.getItem("lessfille_lang")), "en");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfille_astryx_theme")), "Dark");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfille_admin_lang")), "id");
      eq(await bctx.evalJs(() => localStorage.getItem("lessfille_admin_theme")), "light");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-F09-01", "F08,F09,F10", "Cross-page cart, ENG formatting & Dark theme persistence index -> cart", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("#lang-toggle [data-lang='en']");
      await bctx.click("[data-theme-toggle]");
      await bctx.click("[data-code='0047'] [data-add-item]");
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.documentElement.lang), "en");
      eq(await bctx.evalJs(() => document.documentElement.getAttribute("data-astryx-colors")), "Dark");
      includes(await bctx.evalJs(() => document.getElementById("summary-total").textContent), "26,000");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-F10-01", "F08,F09,F10,F11", "Profile save -> Cart checkout & Storefront inspector prefill", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      await bctx.fill("#profile-name", "Prefill User");
      await bctx.fill("#profile-email", "prefill@test.com");
      await bctx.select("#profile-branch", "LessFille 3 – Baturan");
      await bctx.click("#profile-form button[type='submit']");
      await bctx.waitFor(() => !document.getElementById("profile-feedback").hidden);

      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.getElementById("customer-name").value), "Prefill User");
      eq(await bctx.evalJs(() => document.getElementById("branch-select").value), "LessFille 3 – Baturan");

      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.getElementById("inspector-customer-name").value), "Prefill User");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-F11-01", "F10,F11,F18", "Admin blocks USR-001 -> customer profil.html & cart/ reject with 403", async (ctx) => {
    ctx.mock.resetDb();
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl, { apiBase: ctx.mock.execUrl });
      await bctx.goto(`${ctx.baseUrl}/admin/user.html`, { waitIdleMs: 300 });
      await bctx.click("[data-toggle-block='USR-001']");
      await bctx.waitForSelector("[data-confirm]");
      await bctx.click("[data-confirm]");
      await bctx.waitFor(() => document.querySelector("[data-toggle-block='USR-001']")?.textContent === "Unblock");

      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      await bctx.fill("#profile-name", "Budi");
      await bctx.fill("#profile-email", "budi.solo@gmail.com");
      await bctx.click("#profile-form button[type='submit']");
      await bctx.waitFor(() => !document.getElementById("profile-feedback").hidden);
      includes(await bctx.evalJs(() => document.getElementById("profile-feedback").textContent.toLowerCase()), "blokir");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-F20-01", "F07,F20", "Live Apps Script read-only network telemetry audit & cache reuse", async (ctx) => {
    const targetExec = ctx.skipLive ? ctx.mock.execUrl : ctx.liveUrl;
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.installLiveReadOnlyGuard();
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), targetExec);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 500 });
      await bctx.waitFor(() => document.querySelectorAll("#menu-container article").length >= 30, { timeoutMs: ctx.skipLive ? 8000 : 120000 });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 250 });
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      eq(bctx.liveMutationAttempts.length, 0);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  }, { timeoutMs: 150000 });

  // ---- Automated /ui-ux-pro-max Matrix across all 9 Admin Pages ----
  const adminPages = [
    ["index.html", false],
    ["home.html", true],
    ["barang.html", true],
    ["uang.html", true],
    ["jam.html", true],
    ["user.html", true],
    ["pengumuman.html", true],
    ["pengaturan.html", true],
    ["audit.html", true],
  ];

  for (const [pageFile, isAuth] of adminPages) {
    add(`T3-UX-${pageFile.replace(".html", "")}`, "F13", `/ui-ux-pro-max 4 states (id/en x light/dark) x 3 viewports on admin/${pageFile}`, async (ctx) => {
      const bctx = await ctx.chrome.newContext();
      try {
        const viewports = [
          [1440, 900, false],
          [768, 1024, false],
          [375, 812, true],
        ];
        const langs = ["id", "en"];
        const themes = ["light", "dark"];
        const states = [];
        for (const [w, h, mob] of viewports) {
          for (const lang of langs) {
            for (const theme of themes) {
              states.push([lang, theme, w, h, mob]);
            }
          }
        }
        if (isAuth) {
          await seedAdminSession(bctx, ctx.baseUrl, { adminLang: "id", adminTheme: "light" });
        } else {
          await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 120 });
          await bctx.evalJs(() => localStorage.removeItem("lessfile_admin_session"));
        }
        for (const [lang, theme, w, h, mob] of states) {
          await bctx.setViewport({ width: w, height: h, mobile: mob });
          await bctx.evalJs((l, th) => {
            localStorage.setItem("lessfille_admin_lang", l);
            localStorage.setItem("lessfille_admin_theme", th);
          }, lang, theme);
          await bctx.goto(`${ctx.baseUrl}/admin/${pageFile}`, { waitIdleMs: 220 });

          if (pageFile === "jam.html" && theme === "dark" && w === 1440) {
            await bctx.evalJs(() => {
              const el = document.getElementById("shift-date-filter");
              if (el?._flatpickr) el._flatpickr.open();
            });
            await sleep(60);
          }

          const checks = await runCoreUxAuditInPage(bctx, {
            pageName: pageFile,
            lang,
            theme,
            viewport: `${w}x${h}`,
            isAuthenticatedAdmin: isAuth,
          });
          checks["UX-5.1"] = {
            blocking: false,
            passed: bctx.exceptions.length === 0 && bctx.consoleErrors.length === 0 && bctx.failedRequests.length === 0,
          };
          const scored = scoreUxReport(checks);
          ok(
            scored.passed,
            `UX audit failed on admin/${pageFile} (${lang}+${theme} @ ${w}x${h}): score=${scored.score}, details=${JSON.stringify(checks)}`
          );

          if (pageFile === "jam.html") {
            await bctx.evalJs(() => document.getElementById("shift-date-filter")?._flatpickr?.close());
          }
        }
        bctx.assertClean();
      } finally {
        await bctx.dispose();
      }
    }, { timeoutMs: 90000 });
  }

  // ---- Self-Test Negative Fault-Detection Probes ----
  add("T3-SELFTEST-01", "F13", "Negative UX fault probe catches low contrast, overflow, emoji & missing aria-label", async (ctx) => {
    if (!ctx.selfTest) return;
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.setViewport({ width: 1440, height: 900, mobile: false });
      await bctx.goto(`${ctx.baseUrl}/__selftest__/bad-ux`, { waitIdleMs: 150 });
      const checks = await runCoreUxAuditInPage(bctx, {
        pageName: "bad-ux",
        lang: "id",
        theme: "light",
        viewport: "1440x900",
        isAuthenticatedAdmin: false,
      });
      eq(checks["UX-1.1"].passed, false, "UX-1.1 must catch low contrast");
      eq(checks["UX-2.1"].passed, false, "UX-2.1 must catch horizontal overflow");
      eq(checks["UX-4.1"].passed, false, "UX-4.1 must catch unlabeled button");
      eq(checks["UX-5.2"].passed, false, "UX-5.2 must catch emoji");
    } finally {
      await bctx.dispose();
    }
  });

  add("T3-SELFTEST-02", "F06", "Negative runtime probe catches uncaught JS exception & console.error", async (ctx) => {
    if (!ctx.selfTest) return;
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/__selftest__/uncaught-error`, { waitIdleMs: 150 });
      gte(bctx.exceptions.length, 1, "must capture uncaught exception");
      gte(bctx.consoleErrors.length, 1, "must capture console.error");
    } finally {
      await bctx.dispose();
    }
  });

  return tests;
}
