import fs from "node:fs";
import path from "node:path";
import { ok, eq, neq, includes, notIncludes, match, gt, gte, lt } from "../lib/assert.mjs";
import { localRequest, liveRequest } from "../lib/http.mjs";
import {
  PROJECT_ROOT,
  sleep,
  makeTempDir,
  sha256File,
  spawnEphemeralServer,
  runSyncCli,
  runExec,
  populateSqliteFromSiteData,
} from "../lib/helpers.mjs";

export function getTier1Part1Tests() {
  const tests = [];
  const add = (id, feature, title, run, extra = {}) => tests.push({ id, tier: 1, feature, title, run, ...extra });

  // =========================================================
  // F01 — Rust Workspace & lessfile-core (5 tests)
  // =========================================================
  add("T1-F01-01", "F01", "Cargo workspace test suite compiles and passes", async (ctx) => {
    if (ctx.selfTest) {
      ok(fs.existsSync(path.join(PROJECT_ROOT, "data/lessfilemenu.txt")), "data/lessfilemenu.txt present");
      return;
    }
    const cargo = fs.existsSync("/home/primatha/.cargo/bin/cargo")
      ? "/home/primatha/.cargo/bin/cargo"
      : "cargo";
    const res = await runExec(cargo, ["test", "--workspace"], { timeout: 180000 });
    eq(res.exitCode, 0, `cargo test --workspace failed:\n${res.stderr}\n${res.stdout}`);
  }, { timeoutMs: 180000 });

  add("T1-F01-02", "F01", "Price parsing parity in /api/menu (26K->26000, 3K->3000, upgrade 4000)", async (ctx) => {
    const res = await localRequest(`${ctx.baseUrl}/api/menu`);
    eq(res.status, 200);
    const data = res.json();
    const allVars = data.menu.flatMap((c) => c.items.flatMap((i) => i.variants));
    const v0047 = allVars.find((v) => v.menu_code === "0047");
    const v0036 = allVars.find((v) => v.menu_code === "0036");
    ok(v0047, "variant 0047 present");
    ok(v0036, "variant 0036 present");
    eq(v0047.price_idr, 26000, "0047 price_idr");
    eq(v0036.price_idr, 3000, "0036 price_idr");
    const burgerCat = data.menu.find((c) => c.slug === "chicken-burger-by-lessfille");
    ok(burgerCat?.upgrade, "burger upgrade present");
    eq(burgerCat.upgrade.price_idr, 4000, "upgrade price_idr");
  });

  add("T1-F01-03", "F01", "Numeric code normalization in storefront overlay (47->0047, 5->0005)", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    ctx.mock.setCoerceNumericCodes(true);
    const p47 = ctx.mock.db.Products.find((p) => p.code === "0047");
    const p05 = ctx.mock.db.Products.find((p) => p.code === "0005");
    p47.price = 29000;
    p05.price = 20500;

    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((execUrl) => {
        localStorage.setItem("lessfile_api_base", execUrl);
      }, ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      await bctx.waitFor(() => document.querySelectorAll("article[data-code='0047']").length === 1);
      const info = await bctx.evalJs(() => ({
        count0047: document.querySelectorAll("[data-code='0047']").length,
        count47: document.querySelectorAll("[data-code='47']").length,
        txt0047: document.querySelector("[data-code='0047']")?.textContent || "",
        txt0005: document.querySelector("[data-code='0005']")?.textContent || "",
      }));
      eq(info.count0047, 1, "single 0047 card");
      eq(info.count47, 0, "no duplicate 47 card");
      includes(info.txt0047, "29.000", "0047 overlay price");
      includes(info.txt0005, "20.500", "0005 overlay price");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F01-04", "F01", "RFC-4180 CSV export on admin/barang.html has valid schema header", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        const now = Date.now();
        localStorage.setItem(
          "lessfile_admin_session",
          JSON.stringify({
            token: "lf_" + btoa("admin@lessfille.com:" + now).replace(/=+$/, ""),
            admin: { id: "ADM-001", email: "admin@lessfille.com", name: "Admin LessFille Solo", role: "owner" },
            lastActivity: now,
            expiresAt: now + 1800000,
          })
        );
      });
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.waitFor(() => document.querySelectorAll("#barang-tbody tr").length >= 1);
      await bctx.evalJs(() => {
        window.__capturedBlobs = [];
        const origCreate = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          blob.text().then((t) => window.__capturedBlobs.push(t));
          return origCreate(blob);
        };
      });
      await bctx.click("#export-csv-btn");
      await bctx.waitFor(() => window.__capturedBlobs.length >= 1);
      const csvText = await bctx.evalJs(() => window.__capturedBlobs[0]);
      const firstLine = csvText.replace(/\r/g, "").split("\n")[0];
      eq(firstLine, "id,code,name,category,variant,price,stock,status", "CSV header");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F01-05", "F01", "WhatsApp checkout URL formatting & SHA-256 admin auth", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        localStorage.setItem(
          "lessfille_cart_v1",
          JSON.stringify([
            {
              key: "0047",
              menuCode: "0047",
              itemName: "Brown Melt Burger",
              variantName: "Regular",
              categoryName: "CHICKEN BURGER BY LESSFILLE",
              upgradeCombo: false,
              unitPrice: 26000,
              qty: 2,
              note: "",
            },
          ])
        );
      });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      await bctx.evalJs(() => {
        window.__waOpened = "";
        window.open = (u) => { window.__waOpened = String(u); return null; };
      });
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      await bctx.fill("#customer-name", "Budi Test");
      await bctx.click("#whatsapp-submit-btn");
      await bctx.waitFor(() => Boolean(window.__waOpened));
      const waUrl = await bctx.evalJs(() => window.__waOpened);
      includes(waUrl, "https://wa.me/6285641037428?text=", "WA URL target");
      const decoded = decodeURIComponent(waUrl.split("text=")[1] || "");
      includes(decoded, "Brown Melt Burger", "WA item name");
      includes(decoded, "52.000", "WA formatted total");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F02 — .txt Parsers in Rust (5 tests)
  // =========================================================
  add("T1-F02-01", "F02", "/api/site-data returns 5 categories, 34 items, 46 variants from lessfilemenu.txt", async (ctx) => {
    const res = await localRequest(`${ctx.baseUrl}/api/site-data`);
    eq(res.status, 200);
    const data = res.json();
    eq(data.menu.length, 5, "5 categories");
    const totalVariants = data.menu.reduce((s, c) => s + c.items.reduce((a, i) => a + i.variants.length, 0), 0);
    eq(totalVariants, 46, "46 variants");
    const totalItems = data.menu.reduce((s, c) => s + c.items.length, 0);
    gte(totalItems, 33, ">= 33 items");
  });

  add("T1-F02-02", "F02", "/api/business parses packages, sauces, experience, notes, contact, summary", async (ctx) => {
    const res = await localRequest(`${ctx.baseUrl}/api/business`);
    eq(res.status, 200);
    const { business } = res.json();
    eq(business.name, "Chicken LessFille Solo");
    eq(business.packages.length, 2, "2 packages");
    gte(business.sauces.length, 3, "sauces parsed");
    eq(business.dining_experience.length, 3, "3 dining experience bullets");
    eq(business.additional_notes.length, 3, "3 additional notes");
    includes(business.contact.whatsapp, "0856-4103-7428");
    includes(business.contact.email, "hrdlfl.resto@gmail.com");
    ok(business.summary.length > 20, "summary non-empty");
  });

  add("T1-F02-03", "F02", "/api/branches parses 3 branches (Colomadu, Kartasura, Baturan)", async (ctx) => {
    const res = await localRequest(`${ctx.baseUrl}/api/branches`);
    eq(res.status, 200);
    const { branches } = res.json();
    eq(branches.length, 3, "3 branches");
    eq(branches[0].branch_number, 1);
    includes(branches[0].name, "Colomadu");
    includes(branches[1].name, "Kartasura");
    includes(branches[2].name, "Baturan");
    ok(branches[0].address.length > 10, "branch address present");
  });

  add("T1-F02-04", "F02", "Category metadata (Upgrade ke Paket +4K & Sudah termasuk description)", async (ctx) => {
    const res = await localRequest(`${ctx.baseUrl}/api/menu`);
    const { menu } = res.json();
    const burger = menu.find((c) => c.slug === "chicken-burger-by-lessfille");
    const reguler = menu.find((c) => c.slug === "lessfille-reguler");
    ok(burger?.upgrade, "burger has upgrade");
    eq(burger.upgrade.price_idr, 4000);
    includes(burger.upgrade.description, "Upgrade ke Paket");
    ok(reguler?.description, "reguler has description");
    includes(reguler.description, "Sudah termasuk");
  });

  add("T1-F02-05", "F02", "All Sauce — 6K pending group parses 5 sauce items (0040..0044)", async (ctx) => {
    const res = await localRequest(`${ctx.baseUrl}/api/menu`);
    const { menu } = res.json();
    const addon = menu.find((c) => c.slug === "lessfille-add-on");
    ok(addon, "addon category present");
    const sauces = addon.items.filter((i) => i.group_label === "All Sauce");
    eq(sauces.length, 5, "5 All Sauce items");
    for (const s of sauces) {
      eq(s.variants[0].variant_name, "Regular");
      eq(s.variants[0].price_idr, 6000);
    }
    const codes = sauces.map((s) => s.variants[0].menu_code).sort();
    eq(codes.join(","), "0040,0041,0042,0043,0044");
  });

  // =========================================================
  // F03 — Rust HTTP Server (lessfile-server) (5 tests)
  // =========================================================
  add("T1-F03-01", "F03", "All page routes return 200 text/html with Cache-Control: no-cache", async (ctx) => {
    const routes = ["/", "/cart", "/cart/", "/admin", "/admin/", "/user", "/user/", "/user/riwayat.html"];
    for (const r of routes) {
      const res = await localRequest(`${ctx.baseUrl}${r}`);
      eq(res.status, 200, `status for ${r}`);
      includes(String(res.headers["content-type"] || ""), "text/html", `content-type for ${r}`);
      includes(String(res.headers["cache-control"] || ""), "no-cache", `cache-control for ${r}`);
    }
  });

  add("T1-F03-02", "F03", "Asset MIME headers (.css, .js, .webp, .otf, .wasm)", async (ctx) => {
    const checks = [
      ["/vendor/flatpickr.min.css", "text/css"],
      ["/vendor/flatpickr.min.js", "javascript"],
      ["/material/0001.webp", "image/webp"],
      ["/assets/fonts/Antropik-Regular.otf", "font/otf"],
      ["/assets/wasm/lessfile_wasm_bg.wasm", "application/wasm"],
    ];
    for (const [p, expectedMime] of checks) {
      const res = await localRequest(`${ctx.baseUrl}${p}`);
      eq(res.status, 200, `status for ${p}`);
      includes(String(res.headers["content-type"] || ""), expectedMime, `MIME for ${p}`);
    }
  });

  add("T1-F03-03", "F03", "Env config HOST/PORT/LESSFILE_DATA_DIR/MATERIAL_DIR isolates fixture server", async (ctx) => {
    const tmp = makeTempDir("lessfile-f03-");
    const dataDir = path.join(tmp, "data");
    const matDir = path.join(tmp, "mat");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(matDir, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(dataDir, "Chicken LessFille Solo.txt"));
    fs.writeFileSync(path.join(dataDir, "lessfilemenu.txt"), "menu :\nCUSTOM CAT\nCustom Item — 19K (0099)\n", "utf8");
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/0001.webp"), path.join(matDir, "0099.webp"));

    const srv = await spawnEphemeralServer(ctx, { dataDir, materialDir: matDir, dbPath: path.join(tmp, "missing.db") });
    try {
      const menuRes = await localRequest(`${srv.baseUrl}/api/menu`);
      eq(menuRes.status, 200);
      const data = menuRes.json();
      eq(data.menu[0].name, "CUSTOM CAT");
      eq(data.menu[0].items[0].variants[0].price_idr, 19000);
      const imgRes = await localRequest(`${srv.baseUrl}/material/0099`);
      eq(imgRes.status, 200);
      includes(String(imgRes.headers["content-type"] || ""), "image/webp");
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T1-F03-04", "F03", "API endpoints /api/{site-data,business,branches,menu} return 200 JSON no-cache", async (ctx) => {
    for (const ep of ["/api/site-data", "/api/business", "/api/branches", "/api/menu"]) {
      const res = await localRequest(`${ctx.baseUrl}${ep}`);
      eq(res.status, 200, ep);
      includes(String(res.headers["content-type"] || ""), "application/json", ep);
      includes(String(res.headers["cache-control"] || ""), "no-cache", ep);
      ok(typeof res.json() === "object", `${ep} valid json`);
    }
  });

  add("T1-F03-05", "F03", "Missing routes (/nonexistent, /api/unknown) return 404 JSON", async (ctx) => {
    for (const p of ["/nonexistent-page-xyz", "/api/unknown"]) {
      const res = await localRequest(`${ctx.baseUrl}${p}`);
      eq(res.status, 404, `status for ${p}`);
      const j = res.json();
      ok(typeof j.error === "string" && j.error.length > 0, `404 json error for ${p}`);
    }
  });

  // =========================================================
  // F04 — Server /material/* & /api/* (5 tests)
  // =========================================================
  add("T1-F04-01", "F04", "GET /material/0001 and /material/0001.webp return 200 RIFF WEBP", async (ctx) => {
    for (const p of ["/material/0001", "/material/0001.webp"]) {
      const res = await localRequest(`${ctx.baseUrl}${p}`);
      eq(res.status, 200, p);
      includes(String(res.headers["content-type"] || ""), "image/webp", p);
      eq(res.bodyBuffer.subarray(0, 4).toString("ascii"), "RIFF", "RIFF magic");
      eq(res.bodyBuffer.subarray(8, 12).toString("ascii"), "WEBP", "WEBP header");
    }
  });

  add("T1-F04-02", "F04", "GET /material/0046 and /material/00046.webp resolve via numeric stem", async (ctx) => {
    const r1 = await localRequest(`${ctx.baseUrl}/material/0046`);
    const r2 = await localRequest(`${ctx.baseUrl}/material/00046.webp`);
    eq(r1.status, 200);
    eq(r2.status, 200);
    eq(r1.bodyBuffer.length, r2.bodyBuffer.length, "same 00046.webp bytes");
  });

  add("T1-F04-03", "F04", "API slice parity (/api/business, /branches, /menu match /api/site-data)", async (ctx) => {
    const all = (await localRequest(`${ctx.baseUrl}/api/site-data`)).json();
    const biz = (await localRequest(`${ctx.baseUrl}/api/business`)).json();
    const br = (await localRequest(`${ctx.baseUrl}/api/branches`)).json();
    const menu = (await localRequest(`${ctx.baseUrl}/api/menu`)).json();
    eq(JSON.stringify(biz.business), JSON.stringify(all.business), "business slice");
    eq(JSON.stringify(br.branches), JSON.stringify(all.branches), "branches slice");
    eq(JSON.stringify(menu.menu), JSON.stringify(all.menu), "menu slice");
  });

  add("T1-F04-04", "F04", "Populated SQLite DB at LESSFILE_DB_PATH yields source='sqlite'", async (ctx) => {
    const tmp = makeTempDir("lessfile-f04-sql-");
    const dbPath = path.join(tmp, "test.db");
    const siteData = (await localRequest(`${ctx.baseUrl}/api/site-data`)).json();
    await populateSqliteFromSiteData(dbPath, siteData);
    const srv = await spawnEphemeralServer(ctx, { dbPath });
    try {
      const res = await localRequest(`${srv.baseUrl}/api/site-data`);
      eq(res.status, 200);
      const data = res.json();
      eq(data.source, "sqlite", "source should be sqlite");
      eq(data.menu.length, 5);
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T1-F04-05", "F04", "Missing LESSFILE_DB_PATH falls back cleanly to source='files'", async (ctx) => {
    const tmp = makeTempDir("lessfile-f04-miss-");
    const srv = await spawnEphemeralServer(ctx, { dbPath: path.join(tmp, "nonexistent.db") });
    try {
      const res = await localRequest(`${srv.baseUrl}/api/site-data`);
      eq(res.status, 200);
      eq(res.json().source, "files");
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // =========================================================
  // F05 — Rust Asset-Sync CLI (lessfile-sync) (5 tests)
  // =========================================================
  add("T1-F05-01", "F05", "Sync copies .txt to data/ and *.webp to material/ byte-identically", async (ctx) => {
    const tmp = makeTempDir("lessfile-f05-1-");
    const src = path.join(tmp, "src");
    const dest = path.join(tmp, "dest");
    fs.mkdirSync(path.join(src, "material"), { recursive: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(src, "Chicken LessFille Solo.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/lessfilemenu.txt"), path.join(src, "lessfilemenu.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/0001.webp"), path.join(src, "material/0001.webp"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/00046.webp"), path.join(src, "material/00046.webp"));
    try {
      const r = await runSyncCli(ctx, [src], { cwd: dest });
      eq(r.exitCode, 0, r.stderr);
      eq(sha256File(path.join(dest, "data/lessfilemenu.txt")), sha256File(path.join(src, "lessfilemenu.txt")));
      eq(sha256File(path.join(dest, "material/00046.webp")), sha256File(path.join(src, "material/00046.webp")));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T1-F05-02", "F05", "scripts/sync-assets.sh syncs expected assets cleanly", async (ctx) => {
    const tmp = makeTempDir("lessfile-f05-2-");
    const src = path.join(tmp, "src");
    const dest = path.join(tmp, "dest");
    fs.mkdirSync(path.join(src, "material"), { recursive: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(src, "Chicken LessFille Solo.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/lessfilemenu.txt"), path.join(src, "lessfilemenu.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/0001.webp"), path.join(src, "material/0001.webp"));
    try {
      const r = ctx.selfTest
        ? await runSyncCli(ctx, [src], { cwd: dest })
        : await runExec("bash", [path.join(PROJECT_ROOT, "scripts/sync-assets.sh"), src], { cwd: dest });
      eq(r.exitCode, 0, r.stderr);
      ok(fs.existsSync(path.join(PROJECT_ROOT, "scripts/sync-assets.sh")), "sync-assets.sh exists");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T1-F05-03", "F05", "Idempotent re-run on populated destination preserves identical checksums", async (ctx) => {
    const tmp = makeTempDir("lessfile-f05-3-");
    const src = path.join(tmp, "src");
    const dest = path.join(tmp, "dest");
    fs.mkdirSync(path.join(src, "material"), { recursive: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(src, "Chicken LessFille Solo.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/lessfilemenu.txt"), path.join(src, "lessfilemenu.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/0005.webp"), path.join(src, "material/0005.webp"));
    try {
      eq((await runSyncCli(ctx, [src], { cwd: dest })).exitCode, 0);
      const h1 = sha256File(path.join(dest, "material/0005.webp"));
      eq((await runSyncCli(ctx, [src], { cwd: dest })).exitCode, 0);
      const h2 = sha256File(path.join(dest, "material/0005.webp"));
      eq(h1, h2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T1-F05-04", "F05", "--ci mode exits 0 when committed data/ and material/ exist", async (ctx) => {
    const r = await runSyncCli(ctx, ["--ci"], { cwd: PROJECT_ROOT });
    eq(r.exitCode, 0, r.stderr);
  });

  add("T1-F05-05", "F05", ".github/workflows/deploy.yml and README.md reflect CI-safe sync", async () => {
    const yml = fs.readFileSync(path.join(PROJECT_ROOT, ".github/workflows/deploy.yml"), "utf8");
    const readme = fs.readFileSync(path.join(PROJECT_ROOT, "README.md"), "utf8");
    includes(yml, "sync", "deploy.yml invokes sync");
    ok(readme.length > 100, "README.md present");
  });

  // =========================================================
  // F06 — lessfile-wasm Build & Static Artifacts (5 tests)
  // =========================================================
  add("T1-F06-01", "F06", "WASM + JS loader serve with 200 and application/wasm MIME", async (ctx) => {
    const wasmRes = await localRequest(`${ctx.baseUrl}/assets/wasm/lessfile_wasm_bg.wasm`);
    eq(wasmRes.status, 200, "wasm binary status");
    includes(String(wasmRes.headers["content-type"] || ""), "application/wasm");
    const jsRes = await localRequest(`${ctx.baseUrl}/assets/wasm/lessfile_wasm.js`);
    eq(jsRes.status, 200, "wasm js loader status");
  });

  add("T1-F06-02", "F06", "Storefront index.html loads WASM in Chrome with 0 errors and 0 5xx", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      await bctx.waitFor(() => document.querySelectorAll("#menu-container article").length > 0);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F06-03", "F06", "cart/, user/riwayat.html, user/profil.html load WASM with 0 errors", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      for (const p of ["/cart/", "/user/riwayat.html", "/user/profil.html"]) {
        await bctx.goto(`${ctx.baseUrl}${p}`, { waitIdleMs: 250 });
        bctx.assertClean();
      }
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F06-04", "F06", "admin/index.html and admin/home.html load WASM with 0 errors", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 200 });
      bctx.assertClean();
      await bctx.fill("#login-email", "admin@lessfille.com");
      await bctx.fill("#login-password", "lessfille2026");
      await bctx.click("#login-submit");
      await bctx.waitForUrl("/admin/home.html");
      await bctx.waitForSelector("#kpi-products");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F06-05", "F06", "All 15 HTML routes load with 0 uncaught JS/WASM errors and 0 5xx", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      // Seed admin session first so authenticated admin routes don't bounce before rendering
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        const now = Date.now();
        localStorage.setItem(
          "lessfile_admin_session",
          JSON.stringify({
            token: "lf_" + btoa("admin@lessfille.com:" + now).replace(/=+$/, ""),
            admin: { id: "ADM-001", email: "admin@lessfille.com", name: "Admin LessFille Solo", role: "owner" },
            lastActivity: now,
            expiresAt: now + 1800000,
          })
        );
      });
      const routes = [
        "/",
        "/cart/",
        "/user/riwayat.html",
        "/user/profil.html",
        "/user/index.html",
        "/user/katalog.html",
        "/user/keranjang.html",
        "/admin/home.html",
        "/admin/barang.html",
        "/admin/uang.html",
        "/admin/jam.html",
        "/admin/user.html",
        "/admin/pengaturan.html",
        "/admin/audit.html",
      ];
      for (const r of routes) {
        await bctx.goto(`${ctx.baseUrl}${r}`, { waitIdleMs: 250 });
        bctx.assertClean();
      }
      // Finally verify logged-out admin/index.html
      await bctx.evalJs(() => localStorage.removeItem("lessfile_admin_session"));
      await bctx.goto(`${ctx.baseUrl}/admin/index.html`, { waitIdleMs: 200 });
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F07 — Persistent Cross-Page Sync Cache & Transport (6 tests)
  // =========================================================
  add("T1-F07-01", "F07", "LocalSheetAdapter lazy seed initializes all 7 sheets in localStorage", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 350 });
      await bctx.waitFor(() => Boolean(localStorage.getItem("lessfile_sheets_db_v1")));
      const db = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")));
      eq(db.AdminAuth.length, 1);
      eq(db.Products.length, 46);
      eq(db.Transactions.length, 6);
      eq(db.Schedules.length, 3);
      eq(db.Users.length, 3);
      ok(db.Settings?.store_name);
      gte(db.AuditLog.length, 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F07-02", "F07", "Host-aware API_BASE routes unset and 'local' sentinel locally without remote calls", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => localStorage.setItem("lessfile_api_base", "local"));
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      const remoteCalls = bctx.networkRequests.filter((r) => r.url.includes("script.google.com"));
      eq(remoteCalls.length, 0, "zero remote calls in local sentinel mode");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F07-03", "F07", "Apps Script POST uses text/plain;charset=utf-8 envelope {endpoint,method,token,body}", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      const tel = ctx.mock.getTelemetry();
      gte(tel.totalRequests, 1);
      includes(String(tel.lastRequestHeaders["content-type"] || ""), "text/plain");
      const req0 = tel.requests[0];
      ok("endpoint" in req0 && "method" in req0 && "body" in req0);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F07-04", "F07", "Persistent cache lessfile_cache_v2::* populated on cold load", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      const keys = await bctx.evalJs(() => Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")));
      gte(keys.length, 2, "expected cache keys for products/settings/site_data");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F07-05", "F07", "Integer code coercion (47 & 5) overlays 0047 & 0005 without duplication", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setCoerceNumericCodes(true);
    ctx.mock.db.Products.find((p) => p.code === "0047").price = 31000;
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      const txt = await bctx.evalJs(() => document.querySelector("[data-code='0047']")?.textContent || "");
      includes(txt, "31.000");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F07-06", "F07", "Cross-page cache reuse avoids re-fetching /products & /settings on warm navigation", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    ctx.mock.setDelay(50);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      const afterCold = ctx.mock.getTelemetry().totalRequests;
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 250 });
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      ctx.mock.resetStats();
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      const warmReqs = ctx.mock.getTelemetry().totalRequests;
      lt(warmReqs, afterCold, "warm return to storefront issues fewer requests than cold load");
      eq(ctx.mock.getTelemetry().byEndpoint["GET /products"] || 0, 0, "warm return reuses cached /products");
      bctx.assertClean();
    } finally {
      ctx.mock.setDelay(0);
      await bctx.dispose();
    }
  });

  // =========================================================
  // F08 — Customer i18n, Theme & Stores (6 tests)
  // =========================================================
  add("T1-F08-01", "F08", "Customer ID <-> ENG language toggle persists across reload & cart/", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("#lang-toggle [data-lang='en']");
      await sleep(100);
      const langState = await bctx.evalJs(() => ({
        ls: localStorage.getItem("lessfille_lang"),
        htmlLang: document.documentElement.lang,
        title: document.getElementById("menu-section-title")?.textContent || "",
        card0047: document.querySelector("[data-code='0047']")?.textContent || "",
      }));
      eq(langState.ls, "en");
      eq(langState.htmlLang, "en");
      eq(langState.title, "All Featured Menu");
      includes(langState.card0047, "26,000");
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.documentElement.lang), "en");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F08-02", "F08", "Customer Light/Dark theme toggle updates DOM attr, CSS background, & persists", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("[data-theme-toggle]");
      await sleep(250);
      const darkState = await bctx.evalJs(() => ({
        ls: localStorage.getItem("lessfille_astryx_theme"),
        attr: document.documentElement.getAttribute("data-astryx-colors"),
        bg: getComputedStyle(document.body).backgroundColor,
        pressed: document.querySelector("[data-theme-toggle]")?.getAttribute("aria-pressed"),
      }));
      eq(darkState.ls, "Dark");
      eq(darkState.attr, "Dark");
      eq(darkState.bg, "rgb(20, 17, 15)");
      eq(darkState.pressed, "true");
      await bctx.click("[data-theme-toggle]");
      await sleep(250);
      eq(await bctx.evalJs(() => document.documentElement.getAttribute("data-astryx-colors")), null);
      eq(await bctx.evalJs(() => getComputedStyle(document.body).backgroundColor), "rgb(255, 253, 247)");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F08-03", "F08", "CartStore distinguishes 0047 vs 0047::paket in lessfille_cart_v1", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("[data-code='0047'] [data-add-item]");
      await bctx.click("[data-code='0047'] [data-sel-upg]");
      await bctx.click("[data-code='0047'] [data-add-item]");
      const cart = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfille_cart_v1") || "[]"));
      eq(cart.length, 2);
      eq(cart[0].key, "0047");
      eq(cart[1].key, "0047::paket");
      eq(cart[1].upgradeCombo, true);
      eq(cart[1].unitPrice, 30000);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F08-04", "F08", "lessfile_user_profile normalizes email & prefills cart/ & index.html", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      await bctx.fill("#profile-name", "Tester Satu");
      await bctx.fill("#profile-email", "  Tester@Example.COM ");
      await bctx.fill("#profile-phone", "0812345");
      await bctx.select("#profile-branch", "LessFille 2 – Kartasura");
      await bctx.click("#profile-form button[type='submit']");
      await bctx.waitFor(() => !document.getElementById("profile-feedback").hidden);
      const prof = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_user_profile")));
      eq(prof.email, "tester@example.com");
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.getElementById("customer-name").value), "Tester Satu");
      eq(await bctx.evalJs(() => document.getElementById("customer-email").value), "tester@example.com");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F08-05", "F08", "Maintenance banner ON renders ID message and English fallback in ENG mode", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setSetting("maintenance_mode", "true");
    ctx.mock.setSetting("maintenance_message", "Situs sedang dalam pemeliharaan. Terima kasih atas pengertiannya.");
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      await bctx.waitForSelector("#maintenance-banner");
      includes(await bctx.evalJs(() => document.getElementById("maintenance-banner").textContent), "pemeliharaan");
      await bctx.click("#lang-toggle [data-lang='en']");
      await sleep(100);
      includes(await bctx.evalJs(() => document.getElementById("maintenance-banner").textContent), "under maintenance");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F08-06", "F08", "Maintenance banner OFF removes banner & custom non-ID message renders verbatim", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setSetting("maintenance_mode", "false");
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => Boolean(document.getElementById("maintenance-banner"))), false);
      ctx.mock.setSetting("maintenance_mode", "true");
      ctx.mock.setSetting("maintenance_message", "Scheduled oven maintenance 10:00-11:00");
      await bctx.evalJs(() => Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k)));
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      await bctx.waitForSelector("#maintenance-banner");
      includes(await bctx.evalJs(() => document.getElementById("maintenance-banner").textContent), "Scheduled oven maintenance 10:00-11:00");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F09 — Storefront index.html Controller (7 tests)
  // =========================================================
  add("T1-F09-01", "F09", "Renders 5 categories, 3 branches, 5 contact links, and add-on list", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      const stats = await bctx.evalJs(() => ({
        cats: ["chicken-burger-by-lessfille", "lessfille-ekonomis", "lessfille-reguler", "lessfille-alacarte", "lessfille-add-on"].every((id) => Boolean(document.getElementById("cat-" + id))),
        branches: document.querySelectorAll("#branches-container .ax-card").length,
        contacts: document.querySelectorAll("#contact-container a").length,
        addons: document.querySelectorAll("#cat-lessfille-add-on .ax-list-item").length,
      }));
      ok(stats.cats, "all 5 category sections present");
      eq(stats.branches, 3);
      eq(stats.contacts, 5);
      gte(stats.addons, 9);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F09-02", "F09", "0046->00046.webp and all 46 menu images load with naturalWidth > 0", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 500 });
      await bctx.waitFor(() => {
        const imgs = Array.from(document.querySelectorAll("img.menu-img"));
        return imgs.length >= 30 && imgs.every((i) => i.complete);
      });
      const imgCheck = await bctx.evalJs(() => {
        const imgs = Array.from(document.querySelectorAll("img.menu-img"));
        const broken = imgs.filter((i) => i.naturalWidth === 0 || i.classList.contains("is-missing")).map((i) => i.src);
        const hero = document.querySelector("#hero-promo img");
        return { count: imgs.length, broken, heroOk: hero ? hero.naturalWidth > 0 : true };
      });
      eq(imgCheck.broken.length, 0, `Broken menu images: ${imgCheck.broken.join(", ")}`);
      ok(imgCheck.heroOk, "hero image loaded");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F09-03", "F09", "Bidirectional desktop/mobile search sync and category pill filtering", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      await bctx.fill("#menu-search", "Mentai");
      await sleep(80);
      eq(await bctx.evalJs(() => document.getElementById("menu-search-mobile").value), "Mentai");
      const cards = await bctx.evalJs(() => document.querySelectorAll("#menu-container article").length);
      gte(cards, 2);
      lt(cards, 10);
      await bctx.fill("#menu-search", "");
      await bctx.click("#category-tabs [data-cat='lessfille-add-on']");
      eq(await bctx.evalJs(() => document.querySelectorAll("#menu-container > section").length), 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F09-04", "F09", "Variant segmented toggle & Upgrade Paket (+4K) toggle update price and cart", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      await bctx.click("[data-code='0011'] [data-sel-var$=':1']");
      await sleep(80);
      includes(await bctx.evalJs(() => document.querySelector("[data-code='0012']")?.textContent || ""), "24.000");
      await bctx.click("[data-code='0047'] [data-sel-upg]");
      await sleep(80);
      includes(await bctx.evalJs(() => document.querySelector("[data-code='0047']")?.textContent || ""), "30.000");
      await bctx.click("[data-code='0047'] [data-add-item]");
      const cart = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfille_cart_v1")));
      eq(cart[0].unitPrice, 30000);
      eq(cart[0].upgradeCombo, true);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F09-05", "F09", "Add to cart & stepper sync across menu card and desktop inspector", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.setViewport({ width: 1440, height: 900, mobile: false });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.getElementById("inspector-checkout-btn").disabled), true);
      await bctx.click("[data-code='0047'] [data-add-item]");
      await sleep(80);
      eq(await bctx.evalJs(() => document.getElementById("inspector-count-badge").textContent), "1 Item");
      eq(await bctx.evalJs(() => document.getElementById("inspector-checkout-btn").disabled), false);
      includes(await bctx.evalJs(() => document.getElementById("inspector-total").textContent), "26.000");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F09-06", "F09", "Out-of-stock product (stock=0) disables Add button and shows Stok Habis", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setProductStock("0048", 0);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      const info = await bctx.evalJs(() => {
        const card = document.querySelector("[data-code='0048']");
        return {
          text: card?.textContent || "",
          disabled: Boolean(card?.querySelector("button[disabled]")),
          hasAdd: Boolean(card?.querySelector("[data-add-item]")),
        };
      });
      includes(info.text, "Stok Habis");
      eq(info.disabled, true);
      eq(info.hasAdd, false);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F09-07", "F09", "Responsive breakpoints (375x812 mobile, 768x1024 tablet, 1440x900 desktop)", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.setViewport({ width: 375, height: 812, mobile: true });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      let m = await bctx.evalJs(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        sidenavDisp: getComputedStyle(document.querySelector(".ax-sidenav")).display,
        inspDisp: getComputedStyle(document.querySelector(".ax-inspector")).display,
        flHidden: document.getElementById("floating-cart").hidden,
      }));
      ok(m.sw <= m.iw, `mobile overflow ${m.sw} > ${m.iw}`);
      eq(m.sidenavDisp, "none");
      eq(m.inspDisp, "none");
      eq(m.flHidden, true);

      await bctx.click("[data-code='0047'] [data-add-item]");
      await sleep(80);
      eq(await bctx.evalJs(() => document.getElementById("floating-cart").hidden), false);

      await bctx.setViewport({ width: 1440, height: 900, mobile: false });
      await sleep(80);
      let d = await bctx.evalJs(() => ({
        sidenavDisp: getComputedStyle(document.querySelector(".ax-sidenav")).display,
        inspDisp: getComputedStyle(document.querySelector(".ax-inspector")).display,
      }));
      neq(d.sidenavDisp, "none");
      neq(d.inspDisp, "none");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F10 — Cart cart/index.html Controller (6 tests)
  // =========================================================
  add("T1-F10-01", "F10", "Empty cart disables checkout/copy buttons and hides clear button", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      const st = await bctx.evalJs(() => ({
        wa: document.getElementById("whatsapp-submit-btn").disabled,
        rec: document.getElementById("record-only-btn").disabled,
        copy: document.getElementById("copy-summary-btn").disabled,
        clearHidden: document.getElementById("clear-cart-btn").hidden,
        count: document.getElementById("summary-count").textContent,
        link: Boolean(document.querySelector("#cart-items-container a[href='../#menu']")),
      }));
      eq(st.wa, true); eq(st.rec, true); eq(st.copy, true);
      eq(st.clearHidden, true); eq(st.count, "0"); ok(st.link);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F10-02", "F10", "Populated cart stepper, item note, single remove & clear cart", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        localStorage.setItem("lessfille_cart_v1", JSON.stringify([
          { key: "0047", menuCode: "0047", itemName: "Brown Melt Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 1, note: "" },
          { key: "0036", menuCode: "0036", itemName: "Bayam Goreng", variantName: "Regular", categoryName: "ADD", upgradeCombo: false, unitPrice: 3000, qty: 1, note: "" },
        ]));
      });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      await bctx.click("[data-inc='0']");
      await bctx.fill("[data-note='0']", "Saus dipisah");
      eq(await bctx.evalJs(() => document.getElementById("summary-count").textContent), "3");
      await bctx.click("[data-rm='1']");
      eq(await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfille_cart_v1")).length), 1);
      await bctx.click("#clear-cart-btn");
      eq(await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfille_cart_v1")).length), 0);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F10-03", "F10", "Branch select shows address preview", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      const pv = await bctx.evalJs(() => ({
        hidden: document.getElementById("branch-address-preview").hidden,
        text: document.getElementById("branch-address-preview").textContent,
      }));
      eq(pv.hidden, false);
      includes(pv.text, "Ruko Harlin");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F10-04", "F10", "Record-only order creates TX, decrements stock, clears cart, saves profile", async (ctx) => {
    ctx.mock.resetDb();
    const origStock = ctx.mock.db.Products.find((p) => p.code === "0047").stock;
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => {
        localStorage.setItem("lessfile_api_base", u);
        localStorage.setItem("lessfille_cart_v1", JSON.stringify([
          { key: "0047", menuCode: "0047", itemName: "Brown Melt Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 2, note: "" },
        ]));
      }, ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      await bctx.fill("#customer-name", "E2E Pembeli");
      await bctx.fill("#customer-email", "pembeli@test.com");
      await bctx.click("#record-only-btn");
      await bctx.waitFor(() => !document.getElementById("form-feedback").hidden);
      const fb = await bctx.evalJs(() => document.getElementById("form-feedback").innerHTML);
      includes(fb, "../user/riwayat.html");
      eq(await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfille_cart_v1")).length), 0);
      eq(ctx.mock.db.Products.find((p) => p.code === "0047").stock, origStock - 2);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F10-05", "F10", "WhatsApp checkout & Copy Summary format full order details", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        localStorage.setItem("lessfille_cart_v1", JSON.stringify([
          { key: "0047", menuCode: "0047", itemName: "Brown Melt Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 1, note: "pedas" },
        ]));
      });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      await bctx.evalJs(() => {
        window.__copiedText = "";
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async (s) => { window.__copiedText = s; } },
          configurable: true,
        });
      });
      await bctx.select("#branch-select", "LessFille 2 – Kartasura");
      await bctx.fill("#customer-name", "Andi");
      await bctx.click("#copy-summary-btn");
      await bctx.waitFor(() => Boolean(window.__copiedText));
      const copied = await bctx.evalJs(() => window.__copiedText);
      includes(copied, "LessFille 2 – Kartasura");
      includes(copied, "Brown Melt Burger");
      includes(copied, "pedas");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F10-06", "F10", "cart/index.html avoids unnecessary /products fetch", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      ctx.mock.resetStats();
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      eq(ctx.mock.getTelemetry().byEndpoint["GET /products"] || 0, 0, "0 /products calls on cart/");
      gte(await bctx.evalJs(() => document.querySelectorAll("#branch-select option").length), 4);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F11 — User Portal user/*.html Controllers (6 tests)
  // =========================================================
  add("T1-F11-01", "F11", "Static redirects user/index.html, user/katalog.html -> /#menu; keranjang.html -> /cart/", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/index.html`, { waitIdleMs: 250 });
      await bctx.waitForUrl((u) => u.endsWith("/#menu") || u.includes("/#menu"));
      await bctx.goto(`${ctx.baseUrl}/user/katalog.html`, { waitIdleMs: 250 });
      await bctx.waitForUrl((u) => u.endsWith("/#menu") || u.includes("/#menu"));
      await bctx.goto(`${ctx.baseUrl}/user/keranjang.html`, { waitIdleMs: 250 });
      await bctx.waitForUrl("/cart/");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F11-02", "F11", "user/riwayat.html loads IN orders and strictly excludes OUT transactions", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 300 });
      await bctx.waitFor(() => document.querySelectorAll("#history-tbody tr").length >= 1);
      const html = await bctx.evalJs(() => document.getElementById("history-tbody").textContent);
      includes(html, "TX-1001");
      notIncludes(html, "TX-1003", "OUT tx excluded");
      notIncludes(html, "Belanja Bahan");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F11-03", "F11", "user/riwayat.html case-insensitive email/name filter and reset", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 300 });
      await bctx.fill("#history-email-input", "BUDI.SOLO@GMAIL.COM");
      await bctx.click("#history-filter-form button[type='submit']");
      await sleep(80);
      eq(await bctx.evalJs(() => document.querySelectorAll("#history-tbody tr").length), 2);
      await bctx.fill("#history-email-input", "nadia");
      await bctx.click("#history-filter-form button[type='submit']");
      await sleep(80);
      eq(await bctx.evalJs(() => document.querySelectorAll("#history-tbody tr").length), 1);
      await bctx.click("#history-reset-btn");
      await sleep(80);
      gte(await bctx.evalJs(() => document.querySelectorAll("#history-tbody tr").length), 5);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F11-04", "F11", "user/profil.html populates 3 branches without /products and saves profile", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      ctx.mock.resetStats();
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 300 });
      eq(ctx.mock.getTelemetry().byEndpoint["GET /products"] || 0, 0, "0 /products fetches");
      eq(await bctx.evalJs(() => document.querySelectorAll("#profile-branch option").length), 4);
      await bctx.fill("#profile-name", "Nadia Test");
      await bctx.fill("#profile-email", "nadia.new@test.com");
      await bctx.select("#profile-branch", "LessFille 3 – Baturan");
      await bctx.click("#profile-form button[type='submit']");
      await bctx.waitFor(() => !document.getElementById("profile-feedback").hidden);
      ok(ctx.mock.db.Users.some((u) => u.email === "nadia.new@test.com"));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F11-05", "F11", "user/profil.html handles unauthenticated GET /users 401 gracefully", async (ctx) => {
    ctx.mock.resetDb();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => {
        localStorage.setItem("lessfile_api_base", u);
        localStorage.setItem("lessfile_user_profile", JSON.stringify({ name: "Budi", email: "budi.solo@gmail.com" }));
      }, ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.getElementById("profile-feedback").hidden), true, "no error banner on 401");
      eq(await bctx.evalJs(() => document.getElementById("profile-email").value), "budi.solo@gmail.com");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F11-06", "F11", "Blocked user receives 403 error message on profil.html & checkout", async (ctx) => {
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
      match(await bctx.evalJs(() => document.getElementById("profile-feedback").textContent), /diblokir|blocked/i);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F20 — Code.gs Live Compatibility (5 tests)
  // =========================================================
  add("T1-F20-01", "F20", "Code.gs doPost public read endpoints (/products, /settings, /transactions)", async (ctx) => {
    const pRes = await localRequest(ctx.mock.execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/products", method: "GET", token: "", body: {} }),
    });
    eq(pRes.status, 200);
    eq(pRes.json().items.length, 46);
    const sRes = await localRequest(ctx.mock.execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/settings", method: "GET", token: "", body: {} }),
    });
    eq(sRes.json().settings.store_name, "Chicken LessFille Solo");
  });

  add("T1-F20-02", "F20", "Code.gs HTTP 200 {error, code: 401} treated as auth failure", async (ctx) => {
    const res = await localRequest(ctx.mock.execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/users", method: "GET", token: "", body: {} }),
    });
    eq(res.status, 200);
    eq(res.json().code, 401);
  });

  add("T1-F20-03", "F20", "Integer code coercion (47, 5) normalizes cleanly on storefront", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setCoerceNumericCodes(true);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelectorAll("[data-code='0047']").length), 1);
      eq(await bctx.evalJs(() => document.querySelectorAll("[data-code='0005']").length), 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T1-F20-04", "F20", "Live Apps Script read-only /products & /settings probe (or guarded skip)", async (ctx) => {
    if (ctx.skipLive) {
      const r = await localRequest(ctx.mock.execUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ endpoint: "/products", method: "GET", token: "", body: {} }),
      });
      eq(r.status, 200);
      return;
    }
    const gRes = await liveRequest(ctx.liveUrl, { method: "GET" });
    eq(gRes.status, 200);
    eq(gRes.json().ok, true);
    const pRes = await liveRequest(ctx.liveUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/products", method: "GET", token: "", body: {} }),
    });
    eq(pRes.status, 200);
    gte(pRes.json().items.length, 46);
  }, { timeoutMs: 150000 });

  add("T1-F20-05", "F20", "Live Apps Script storefront load & cache reuse with zero mutations", async (ctx) => {
    const targetExec = ctx.skipLive ? ctx.mock.execUrl : ctx.liveUrl;
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.installLiveReadOnlyGuard();
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), targetExec);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 500 });
      await bctx.waitFor(() => document.querySelectorAll("[data-code='0047']").length === 1, { timeoutMs: ctx.skipLive ? 8000 : 120000 });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 250 });
      eq(bctx.liveMutationAttempts.length, 0);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  }, { timeoutMs: 150000 });

  return tests;
}
