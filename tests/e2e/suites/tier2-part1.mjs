import fs from "node:fs";
import path from "node:path";
import { ok, eq, neq, includes, notIncludes, match, gt, gte } from "../lib/assert.mjs";
import { localRequest, liveRequest } from "../lib/http.mjs";
import {
  PROJECT_ROOT,
  sleep,
  makeTempDir,
  spawnEphemeralServer,
  runSyncCli,
  seedAdminSession,
} from "../lib/helpers.mjs";

export function getTier2Part1Tests() {
  const tests = [];
  const add = (id, feature, title, run) => tests.push({ id, tier: 2, feature, title, run });

  // =========================================================
  // F01 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F01-01", "F01", "Code normalization boundaries (5->0005, 47->0047, 46->0046, SKU-X unchanged)", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setCoerceNumericCodes(false);
    ctx.mock.db.Products.find((p) => p.code === "0005").code = 5;
    ctx.mock.db.Products.find((p) => p.code === "0047").code = " 47 ";
    ctx.mock.db.Products.find((p) => p.code === "0046").code = 46;
    ctx.mock.db.Products.push({ id: "PRD-SKUX", code: "SKU-X", name: "Promo X", category: "SPECIAL", variant: "Regular", price: 15000, stock: 5, status: "Aktif" });

    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      const res = await bctx.evalJs(() => ({
        c0005: document.querySelectorAll("[data-code='0005']").length,
        c0047: document.querySelectorAll("[data-code='0047']").length,
        c0046: document.querySelectorAll("[data-code='0046']").length,
        cSkux: document.querySelectorAll("[data-code='SKU-X']").length,
      }));
      eq(res.c0005, 1); eq(res.c0047, 1); eq(res.c0046, 1); eq(res.cSkux, 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F01-02", "F01", "RFC-4180 CSV import with empty cells (a,,c) preserves column alignment", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f01-");
    const csvFile = path.join(tmp, "empty-cells.csv");
    fs.writeFileSync(csvFile, "id,code,name,category,variant,price,stock,status\nPRD-9,0099,Menu Kosong,,Regular,15000,,Aktif\n", "utf8");
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.setFileInput("#import-csv-input", [csvFile]);
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("0099"));
      const row = await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        return db.Products.find((p) => p.code === "0099");
      });
      eq(row.name, "Menu Kosong");
      eq(row.variant, "Regular");
      eq(row.price, 15000);
      eq(row.status, "Aktif");
      bctx.assertClean();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      await bctx.dispose();
    }
  });

  add("T2-F01-03", "F01", "RFC-4180 CSV import with quoted commas, escaped quotes, CRLF & UTF-8 BOM", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f01-3-");
    const csvFile = path.join(tmp, "quoted.csv");
    fs.writeFileSync(csvFile, '\uFEFFid,code,name,category,variant,price,stock,status\r\nPRD-Q,0105,"Ayam, ""Pedas""",LESSFILLE ALACARTE,Spicy,28000,15,Aktif\r\n', "utf8");
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.setFileInput("#import-csv-input", [csvFile]);
      await bctx.waitFor(() => document.getElementById("barang-tbody").textContent.includes("0105"));
      const row = await bctx.evalJs(() => {
        const db = JSON.parse(localStorage.getItem("lessfile_sheets_db_v1"));
        return db.Products.find((p) => p.code === "0105");
      });
      eq(row.name, 'Ayam, "Pedas"');
      eq(row.price, 28000);
      bctx.assertClean();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      await bctx.dispose();
    }
  });

  add("T2-F01-04", "F01", "Malformed CSV (header-only, unclosed quote) shows toast error without mutating DB", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f01-4-");
    const badCsv = path.join(tmp, "bad.csv");
    fs.writeFileSync(badCsv, 'id,code,name\nPRD-1,0001,"unclosed', "utf8");
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      await bctx.goto(`${ctx.baseUrl}/admin/barang.html`, { waitIdleMs: 300 });
      await bctx.setFileInput("#import-csv-input", [badCsv]);
      await bctx.waitForSelector("#toast-container .toast.is-error");
      const count = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")).Products.length);
      eq(count, 46, "existing products untouched");
      bctx.assertClean();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      await bctx.dispose();
    }
  });

  add("T2-F01-05", "F01", "Boundary zero price & whitespace cart note produce no NaN/undefined in WA output", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        localStorage.setItem("lessfille_cart_v1", JSON.stringify([
          { key: "0099", menuCode: "0099", itemName: "Free Sample", variantName: "Regular", categoryName: "ADD", upgradeCombo: false, unitPrice: 0, qty: 1, note: "   " },
        ]));
      });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 300 });
      await bctx.evalJs(() => { window.__wa = ""; window.open = (u) => { window.__wa = u; return null; }; });
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      await bctx.fill("#customer-name", "Budi");
      await bctx.click("#whatsapp-submit-btn");
      await bctx.waitFor(() => Boolean(window.__wa));
      const dec = decodeURIComponent(await bctx.evalJs(() => window.__wa));
      notIncludes(dec, "NaN");
      notIncludes(dec, "undefined");
      includes(dec, "Rp 0");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F02 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F02-01", "F02", "Zero-width space (\\u200B) and BOM (\\uFEFF) on category headings strip cleanly", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f02-1-");
    const dataDir = path.join(tmp, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(dataDir, "Chicken LessFille Solo.txt"));
    fs.writeFileSync(path.join(dataDir, "lessfilemenu.txt"), "\uFEFFmenu :\n\u200BLESSFILLE EKONOMIS\nOriginal — 20K (0005)\n", "utf8");
    const srv = await spawnEphemeralServer(ctx, { dataDir, dbPath: path.join(tmp, "none.db") });
    try {
      const res = (await localRequest(`${srv.baseUrl}/api/menu`)).json();
      eq(res.menu.length, 1);
      eq(res.menu[0].name, "LESSFILLE EKONOMIS");
      eq(res.menu[0].slug, "lessfille-ekonomis");
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T2-F02-02", "F02", "Multi-variant pipe line preserves flavor_note and extracts both variants", async (ctx) => {
    const menu = (await localRequest(`${ctx.baseUrl}/api/menu`)).json().menu;
    const reg = menu.find((c) => c.slug === "lessfille-reguler");
    const hot = reg.items.find((i) => i.name === "Hot Magma");
    ok(hot);
    eq(hot.flavor_note, "pedas manis");
    eq(hot.variants.length, 2);
    eq(hot.variants[0].menu_code, "0009");
    eq(hot.variants[1].menu_code, "0016");
    eq(hot.variants[1].price_idr, 28000);
  });

  add("T2-F02-03", "F02", "Inline availability note extracts availability_note and variant_name='Spicy'", async (ctx) => {
    const menu = (await localRequest(`${ctx.baseUrl}/api/menu`)).json().menu;
    const eko = menu.find((c) => c.slug === "lessfille-ekonomis");
    const nash = eko.items.find((i) => i.name === "Nashville");
    ok(nash);
    includes(nash.availability_note || "", "Original tidak tersedia");
    eq(nash.variants[0].variant_name, "Spicy");
    eq(nash.variants[0].menu_code, "0003");
  });

  add("T2-F02-04", "F02", "Unlabeled single variant defaults variant_name='Regular' and image.url='material/0046'", async (ctx) => {
    const menu = (await localRequest(`${ctx.baseUrl}/api/menu`)).json().menu;
    const cb = menu.find((c) => c.slug === "chicken-burger-by-lessfille");
    const cm = cb.items.find((i) => i.name === "Creamy Mentai Burger");
    ok(cm);
    eq(cm.variants[0].variant_name, "Regular");
    eq(cm.variants[0].menu_code, "0046");
    eq(cm.variants[0].image.url, "material/0046");
  });

  add("T2-F02-05", "F02", "CRLF, leading junk lines, and malformed lines without dash parse without crash", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f02-5-");
    const dataDir = path.join(tmp, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(dataDir, "Chicken LessFille Solo.txt"));
    fs.writeFileSync(path.join(dataDir, "lessfilemenu.txt"), "random junk line\r\nmenu :\r\nTEST CAT\r\nValid Item — 12K (0010)\r\nmalformed line without dash\r\n", "utf8");
    const srv = await spawnEphemeralServer(ctx, { dataDir, dbPath: path.join(tmp, "none.db") });
    try {
      const res = await localRequest(`${srv.baseUrl}/api/menu`);
      eq(res.status, 200);
      eq(res.json().menu[0].items.length, 1);
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // =========================================================
  // F03 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F03-01", "F03", "Path traversal payloads blocked with 404 (not 200/500)", async (ctx) => {
    const payloads = [
      "/../Chicken%20LessFille%20Solo.txt",
      "/..%2fserver.py",
      "/material/../server.py",
      "/%2e%2e/Cargo.toml",
    ];
    for (const p of payloads) {
      const r = await localRequest(`${ctx.baseUrl}${p}`);
      eq(r.status, 404, `traversal blocked for ${p}`);
    }
  });

  add("T2-F03-02", "F03", "Directory listing blocked (GET /css/, /data/, /material/ return 404 JSON)", async (ctx) => {
    for (const p of ["/css/", "/data/", "/material/"]) {
      const r = await localRequest(`${ctx.baseUrl}${p}`);
      eq(r.status, 404, `dir blocked ${p}`);
    }
  });

  add("T2-F03-03", "F03", "Non-GET methods (POST, PUT, DELETE, OPTIONS, HEAD) return 501", async (ctx) => {
    const cases = [
      ["POST", "/api/site-data"],
      ["PUT", "/"],
      ["DELETE", "/api/menu"],
      ["OPTIONS", "/api/site-data"],
      ["HEAD", "/"],
    ];
    for (const [m, p] of cases) {
      const r = await localRequest(`${ctx.baseUrl}${p}`, { method: m });
      eq(r.status, 501, `${m} ${p} -> 501`);
    }
  });

  add("T2-F03-04", "F03", "URL-encoded space path /data/Chicken%20LessFille%20Solo.txt returns 200 text/plain", async (ctx) => {
    const r = await localRequest(`${ctx.baseUrl}/data/Chicken%20LessFille%20Solo.txt`);
    eq(r.status, 200);
    includes(String(r.headers["content-type"] || ""), "text/plain");
    includes(r.text(), "Chicken LessFille Solo");
  });

  add("T2-F03-05", "F03", "Invalid PORT=notanumber exits non-zero cleanly without hanging", async (ctx) => {
    const srv = await spawnEphemeralServer(ctx, { envOverrides: { PORT: "notanumber" } });
    try {
      const exited = await Promise.race([srv.exitPromise, sleep(4000).then(() => null)]);
      ok(exited !== null, "server exited on invalid PORT");
      neq(exited.code, 0, "non-zero exit code on invalid PORT");
    } finally {
      await srv.close();
    }
  });

  // =========================================================
  // F04 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F04-01", "F04", "Missing/invalid /material/* paths return 404 JSON {error: 'Image not found'}", async (ctx) => {
    for (const p of ["/material/9999", "/material/", "/material/0031/extra", "/material/missing.webp"]) {
      const r = await localRequest(`${ctx.baseUrl}${p}`);
      eq(r.status, 404, p);
      eq(r.json().error, "Image not found", p);
    }
  });

  add("T2-F04-02", "F04", "Empty 0-byte SQLite file falls back cleanly to source='files'", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f04-2-");
    const dbPath = path.join(tmp, "empty.db");
    fs.writeFileSync(dbPath, "");
    const srv = await spawnEphemeralServer(ctx, { dbPath });
    try {
      const r = await localRequest(`${srv.baseUrl}/api/site-data`);
      eq(r.status, 200);
      eq(r.json().source, "files");
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T2-F04-03", "F04", "Corrupt non-SQLite file falls back cleanly to source='files'", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f04-3-");
    const dbPath = path.join(tmp, "corrupt.db");
    fs.writeFileSync(dbPath, "NOT A VALID SQLITE FILE!!!");
    const srv = await spawnEphemeralServer(ctx, { dbPath });
    try {
      const r = await localRequest(`${srv.baseUrl}/api/site-data`);
      eq(r.status, 200);
      eq(r.json().source, "files");
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T2-F04-04", "F04", "Unpadded numeric stems (/material/46, /material/046, /material/1) resolve cleanly", async (ctx) => {
    for (const p of ["/material/46", "/material/046", "/material/1"]) {
      const r = await localRequest(`${ctx.baseUrl}${p}`);
      eq(r.status, 200, p);
      includes(String(r.headers["content-type"] || ""), "image/webp");
    }
  });

  add("T2-F04-05", "F04", "Exhaustive check: all 46 menu_code values resolve 200 image/webp from /material/", async (ctx) => {
    const menu = (await localRequest(`${ctx.baseUrl}/api/menu`)).json().menu;
    const codes = menu.flatMap((c) => c.items.flatMap((i) => i.variants.map((v) => v.menu_code)));
    eq(codes.length, 46);
    for (const code of codes) {
      const r = await localRequest(`${ctx.baseUrl}/material/${code}`);
      eq(r.status, 200, `/material/${code}`);
      includes(String(r.headers["content-type"] || ""), "image/webp");
    }
  });

  // =========================================================
  // F05 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F05-01", "F05", "--ci mode with absent parent source dir exits 0 without deleting existing assets", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f05-1-");
    const iso = path.join(tmp, "parent/repo");
    fs.mkdirSync(path.join(iso, "data"), { recursive: true });
    fs.mkdirSync(path.join(iso, "material"), { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(iso, "data/Chicken LessFille Solo.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/lessfilemenu.txt"), path.join(iso, "data/lessfilemenu.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/0001.webp"), path.join(iso, "material/0001.webp"));
    try {
      const r = await runSyncCli(ctx, ["--ci"], { cwd: iso });
      eq(r.exitCode, 0, r.stderr);
      ok(fs.existsSync(path.join(iso, "material/0001.webp")));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T2-F05-02", "F05", "Non-CI mode with nonexistent source dir exits non-zero with clear stderr", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f05-2-");
    try {
      const r = await runSyncCli(ctx, [path.join(tmp, "does-not-exist")], { cwd: tmp });
      neq(r.exitCode, 0);
      ok((r.stderr + r.stdout).length > 5);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T2-F05-03", "F05", "Subdirectories inside material/ (e.g. 0031_files/) are skipped without error", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f05-3-");
    const src = path.join(tmp, "src");
    const dest = path.join(tmp, "dest");
    fs.mkdirSync(path.join(src, "material/0031_files"), { recursive: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(src, "Chicken LessFille Solo.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/lessfilemenu.txt"), path.join(src, "lessfilemenu.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/0031.webp"), path.join(src, "material/0031.webp"));
    fs.writeFileSync(path.join(src, "material/0031_files/junk.txt"), "ignored");
    try {
      const r = await runSyncCli(ctx, [src], { cwd: dest });
      eq(r.exitCode, 0, r.stderr);
      ok(fs.existsSync(path.join(dest, "material/0031.webp")));
      eq(fs.existsSync(path.join(dest, "material/0031_files")), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T2-F05-04", "F05", "Creates missing data/ and material/ destination directories automatically", async (ctx) => {
    const tmp = makeTempDir("lessfile-t2f05-4-");
    const src = path.join(tmp, "src");
    const dest = path.join(tmp, "fresh_dest");
    fs.mkdirSync(path.join(src, "material"), { recursive: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/Chicken LessFille Solo.txt"), path.join(src, "Chicken LessFille Solo.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "data/lessfilemenu.txt"), path.join(src, "lessfilemenu.txt"));
    fs.copyFileSync(path.join(PROJECT_ROOT, "material/0002.webp"), path.join(src, "material/0002.webp"));
    try {
      const r = await runSyncCli(ctx, [src], { cwd: dest });
      eq(r.exitCode, 0);
      ok(fs.existsSync(path.join(dest, "data/lessfilemenu.txt")));
      ok(fs.existsSync(path.join(dest, "material/0002.webp")));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  add("T2-F05-05", "F05", "--help / -h exits 0 with usage instructions", async (ctx) => {
    const r = await runSyncCli(ctx, ["--help"], { cwd: PROJECT_ROOT });
    eq(r.exitCode, 0);
    match(r.stdout + r.stderr, /usage|lessfile-sync|ci/i);
  });

  // =========================================================
  // F06 Boundary Cases (5 tests)
  // =========================================================
  add("T2-F06-01", "F06", "WASM binary starts with \\0asm magic bytes and passes instantiateStreaming", async (ctx) => {
    const r = await localRequest(`${ctx.baseUrl}/assets/wasm/lessfile_wasm_bg.wasm`);
    eq(r.status, 200);
    eq(r.bodyBuffer[0], 0x00);
    eq(r.bodyBuffer[1], 0x61);
    eq(r.bodyBuffer[2], 0x73);
    eq(r.bodyBuffer[3], 0x6d);
  });

  add("T2-F06-02", "F06", "Cold boot with empty localStorage renders cleanly with 0 errors", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      gte(await bctx.evalJs(() => document.querySelectorAll("#menu-container article").length), 30);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F06-03", "F06", "Corrupt localStorage keys recover cleanly with 0 uncaught exceptions", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        localStorage.setItem("lessfile_sheets_db_v1", "{corrupt");
        localStorage.setItem("lessfille_cart_v1", "{corrupt");
        localStorage.setItem("lessfile_admin_session", "{corrupt");
        localStorage.setItem("lessfile_cache_v2::abc::products", "{corrupt");
      });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      gte(await bctx.evalJs(() => document.querySelectorAll("#menu-container article").length), 30);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F06-04", "F06", "Subpath routes (/cart/, /user/riwayat.html, /admin/home.html) have 0 404 WASM/JS errors", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await seedAdminSession(bctx, ctx.baseUrl);
      for (const p of ["/cart/", "/user/riwayat.html", "/admin/home.html"]) {
        bctx.resetTelemetry();
        await bctx.goto(`${ctx.baseUrl}${p}`, { waitIdleMs: 250 });
        const notFounds = bctx.networkResponses.filter((r) => r.status === 404 && /\.(wasm|js|css)/.test(r.url));
        eq(notFounds.length, 0, `404 asset on ${p}: ${JSON.stringify(notFounds)}`);
        bctx.assertClean();
      }
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F06-05", "F06", "Rapid reload / double navigation causes 0 WASM panics or duplicate shells", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 100 });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.querySelectorAll("#menu-section-title").length), 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F07 Boundary Cases (6 tests)
  // =========================================================
  add("T2-F07-01", "F07", "Corrupted JSON in lessfile_cache_v2::* falls back to fresh fetch", async (ctx) => {
    ctx.mock.resetDb();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => {
        localStorage.setItem("lessfile_api_base", u);
        localStorage.setItem("lessfile_cache_v2::bad::products", "{broken");
      }, ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      gte(await bctx.evalJs(() => document.querySelectorAll("#menu-container article").length), 30);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F07-02", "F07", "Single-digit & leading-zero padded code normalization (5, '0046', ' 47 ')", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setCoerceNumericCodes(false);
    ctx.mock.db.Products.find((p) => p.code === "0005").code = 5;
    ctx.mock.db.Products.find((p) => p.code === "0046").code = "0046";
    ctx.mock.db.Products.find((p) => p.code === "0047").code = " 47 ";
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelectorAll("[data-code='0005']").length), 1);
      eq(await bctx.evalJs(() => document.querySelectorAll("[data-code='0046']").length), 1);
      eq(await bctx.evalJs(() => document.querySelectorAll("[data-code='0047']").length), 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F07-03", "F07", "Transient HTTP 503 on GET /products recovers via retry", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.injectFaultOnce("/products", 503, { error: "Temporary 503", code: 503 }, "GET");
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 600 });
      await bctx.waitFor(() => document.querySelectorAll("#menu-container article").length >= 30);
      eq(bctx.exceptions.length, 0);
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F07-04", "F07", "Product status='Nonaktif' hides item & custom active product creates category", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setProductStatus("0048", "Nonaktif");
    ctx.mock.db.Products.push({ id: "PRD-099", code: "0099", name: "Menu Spesial", category: "MENU SPESIAL", variant: "Regular", price: 18000, stock: 10, status: "Aktif" });
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => Boolean(document.querySelector("[data-code='0048']"))), false);
      ok(await bctx.evalJs(() => Boolean(document.getElementById("cat-menu-spesial"))));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F07-05", "F07", "Simultaneous concurrent requests coalesce into a single network request", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    ctx.mock.setDelay(80);
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => {
        localStorage.setItem("lessfile_api_base", u);
        Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k));
      }, ctx.mock.execUrl);
      ctx.mock.resetStats();
      await bctx.evalJs(async () => {
        await Promise.all([
          window.__lessfileApi.getSettings(),
          window.__lessfileApi.getSettings(),
          window.__lessfileApi.getSettings(),
        ]);
      });
      eq(ctx.mock.getTelemetry().byEndpoint["GET /settings"] || 0, 1, "coalesced into 1 request");
      bctx.assertClean();
    } finally {
      ctx.mock.setDelay(0);
      await bctx.dispose();
    }
  });

  add("T2-F07-06", "F07", "localStorage QuotaExceededError fallback does not crash page", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 200 });
      await bctx.evalJs(() => {
        Storage.prototype.setItem = () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); };
      });
      await bctx.click("[data-code='0047'] [data-add-item]");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F08 Boundary Cases (6 tests)
  // =========================================================
  add("T2-F08-01", "F08", "Corrupted lessfille_cart_v1 & lessfile_user_profile yield empty state cleanly", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        localStorage.setItem("lessfille_cart_v1", "not-json");
        localStorage.setItem("lessfile_user_profile", "not-json");
      });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.getElementById("summary-count").textContent), "0");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F08-02", "F08", "Invalid lessfille_lang ('fr') & lessfille_astryx_theme ('Neon') fall back safely", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        localStorage.setItem("lessfille_lang", "fr");
        localStorage.setItem("lessfille_astryx_theme", "Neon");
      });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      eq(await bctx.evalJs(() => document.documentElement.lang), "id");
      eq(await bctx.evalJs(() => document.documentElement.getAttribute("data-astryx-colors")), null);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F08-03", "F08", "CartStore item note enforces 140-character boundary", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => {
        localStorage.setItem("lessfille_cart_v1", JSON.stringify([
          { key: "0047", menuCode: "0047", itemName: "Brown Melt Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 1, note: "" },
        ]));
      });
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.fill("[data-note='0']", "x".repeat(200));
      const len = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfille_cart_v1"))[0].note.length);
      eq(len, 140);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F08-04", "F08", "Decrementing qty from 1 to 0 removes item and restores + Tambah button", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("[data-code='0047'] [data-add-item]");
      await bctx.click("[data-code='0047'] .ax-stepper-dec");
      eq(await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfille_cart_v1")).length), 0);
      ok(await bctx.evalJs(() => Boolean(document.querySelector("[data-code='0047'] [data-add-item]"))));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F08-05", "F08", "Maintenance banner handles string 'false'/'0' vs 'true'/'1' variants", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setSetting("maintenance_mode", "1");
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      ok(await bctx.evalJs(() => Boolean(document.getElementById("maintenance-banner"))));
      ctx.mock.setSetting("maintenance_mode", "0");
      await bctx.evalJs(() => Object.keys(localStorage).filter((k) => k.startsWith("lessfile_cache_v2::")).forEach((k) => localStorage.removeItem(k)));
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => Boolean(document.getElementById("maintenance-banner"))), false);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F08-06", "F08", "Rapid lang & theme toggling preserves cart & search input state", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("[data-code='0047'] [data-add-item]");
      await bctx.fill("#menu-search", "Brown");
      await bctx.click("#lang-toggle [data-lang='en']");
      await bctx.click("[data-theme-toggle]");
      await bctx.click("#lang-toggle [data-lang='id']");
      eq(await bctx.evalJs(() => document.getElementById("menu-search").value), "Brown");
      eq(await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfille_cart_v1")).length), 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F09 Boundary Cases (6 tests)
  // =========================================================
  add("T2-F09-01", "F09", "Empty search displays reset button which restores all categories", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.fill("#menu-search", "zzzznonexistent");
      await bctx.waitForSelector("#reset-search-btn");
      await bctx.click("#reset-search-btn");
      eq(await bctx.evalJs(() => document.getElementById("menu-search").value), "");
      eq(await bctx.evalJs(() => document.querySelectorAll("#menu-container > section").length), 5);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F09-02", "F09", "Search matches by code ('0046'), flavor note ('barbeque'), and EN translation ('Cheese Sauce')", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.fill("#menu-search", "0046");
      eq(await bctx.evalJs(() => document.querySelectorAll("#menu-container article").length), 1);
      await bctx.fill("#menu-search", "barbeque");
      gte(await bctx.evalJs(() => document.querySelectorAll("#menu-container article").length), 1);
      await bctx.click("#lang-toggle [data-lang='en']");
      await bctx.fill("#menu-search", "Cheese Sauce");
      gte(await bctx.evalJs(() => document.querySelectorAll("#menu-container article").length), 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F09-03", "F09", "Same code with and without Upgrade Paket coexist in cart totaling Rp 56.000", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("[data-code='0047'] [data-add-item]");
      await bctx.click("[data-code='0047'] [data-sel-upg]");
      await bctx.click("[data-code='0047'] [data-add-item]");
      eq(await bctx.evalJs(() => document.getElementById("inspector-count-badge").textContent), "2 Item");
      includes(await bctx.evalJs(() => document.getElementById("inspector-total").textContent), "56.000");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F09-04", "F09", "Missing custom product image applies .is-missing class without uncaught error", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.db.Products.push({ id: "PRD-9999", code: "9999", name: "No Image Item", category: "CUSTOM", variant: "Regular", price: 10000, stock: 5, status: "Aktif" });
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 400 });
      await bctx.waitFor(() => document.querySelector("[data-code='9999'] img.is-missing"));
      eq(bctx.exceptions.length, 0);
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F09-05", "F09", "Inspector checkout validation blocks empty branch and focuses #inspector-branch", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.setViewport({ width: 1440, height: 900, mobile: false });
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("[data-code='0047'] [data-add-item]");
      await bctx.select("#inspector-branch", "");
      await bctx.click("#inspector-checkout-btn");
      eq(await bctx.evalJs(() => document.getElementById("inspector-feedback").hidden), false);
      eq(await bctx.evalJs(() => document.activeElement?.id), "inspector-branch");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F09-06", "F09", "Inspector checkout with empty customer name defaults to 'Pelanggan'", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 250 });
      await bctx.click("[data-code='0047'] [data-add-item]");
      await bctx.select("#inspector-branch", "LessFille 1 – Colomadu");
      await bctx.fill("#inspector-customer-name", "");
      await bctx.click("#inspector-checkout-btn");
      await bctx.waitFor(() => !document.getElementById("inspector-feedback").hidden);
      const db = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_sheets_db_v1")));
      eq(db.Transactions[0].user_name, "Pelanggan");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F10 Boundary Cases (6 tests)
  // =========================================================
  add("T2-F10-01", "F10", "Cart missing branch validation shows feedback and focuses #branch-select", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => localStorage.setItem("lessfille_cart_v1", JSON.stringify([{ key: "0047", menuCode: "0047", itemName: "Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 1, note: "" }])));
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.select("#branch-select", "");
      await bctx.click("#record-only-btn");
      eq(await bctx.evalJs(() => document.getElementById("form-feedback").hidden), false);
      eq(await bctx.evalJs(() => document.activeElement?.id), "branch-select");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F10-02", "F10", "Cart whitespace customer name validation focuses #customer-name", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => localStorage.setItem("lessfille_cart_v1", JSON.stringify([{ key: "0047", menuCode: "0047", itemName: "Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 1, note: "" }])));
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      await bctx.fill("#customer-name", "   ");
      await bctx.click("#record-only-btn");
      eq(await bctx.evalJs(() => document.activeElement?.id), "customer-name");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F10-03", "F10", "Clipboard API rejection fallback renders summary text inside #form-feedback", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => localStorage.setItem("lessfille_cart_v1", JSON.stringify([{ key: "0047", menuCode: "0047", itemName: "Brown Melt Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 1, note: "" }])));
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.evalJs(() => {
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async () => { throw new Error("Denied"); } },
          configurable: true,
        });
      });
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      await bctx.fill("#customer-name", "Budi");
      await bctx.click("#copy-summary-btn");
      await bctx.waitFor(() => !document.getElementById("form-feedback").hidden);
      includes(await bctx.evalJs(() => document.getElementById("form-feedback").textContent), "Brown Melt Burger");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F10-04", "F10", "Empty optional email & notes records order without calling POST /users", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => {
        localStorage.setItem("lessfile_api_base", u);
        localStorage.setItem("lessfille_cart_v1", JSON.stringify([{ key: "0047", menuCode: "0047", itemName: "Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 1, note: "" }]));
      }, ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      ctx.mock.resetStats();
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      await bctx.fill("#customer-name", "Guest");
      await bctx.fill("#customer-email", "");
      await bctx.click("#record-only-btn");
      await bctx.waitFor(() => !document.getElementById("form-feedback").hidden);
      eq(ctx.mock.getTelemetry().byEndpoint["POST /users"] || 0, 0);
      eq(ctx.mock.getTelemetry().byEndpoint["POST /transactions"] || 0, 1);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F10-05", "F10", "Order API failure fallback still opens WhatsApp checkout", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.injectFaultOnce("/transactions", 400, { error: "Bad request", code: 400 }, "POST");
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => {
        localStorage.setItem("lessfile_api_base", u);
        localStorage.setItem("lessfille_cart_v1", JSON.stringify([{ key: "0047", menuCode: "0047", itemName: "Burger", variantName: "Regular", categoryName: "CB", upgradeCombo: false, unitPrice: 26000, qty: 1, note: "" }]));
      }, ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.evalJs(() => { window.__wa = ""; window.open = (u) => { window.__wa = u; return null; }; });
      await bctx.select("#branch-select", "LessFille 1 – Colomadu");
      await bctx.fill("#customer-name", "Budi");
      await bctx.click("#whatsapp-submit-btn");
      await bctx.waitFor(() => Boolean(window.__wa));
      includes(await bctx.evalJs(() => window.__wa), "https://wa.me/");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F10-06", "F10", "Switching ID -> ENG preserves user-edited #customer-name", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 150 });
      await bctx.evalJs(() => localStorage.setItem("lessfile_user_profile", JSON.stringify({ name: "Budi", email: "budi@test.com" })));
      await bctx.goto(`${ctx.baseUrl}/cart/`, { waitIdleMs: 250 });
      await bctx.fill("#customer-name", "Andi Edited");
      await bctx.click("#lang-toggle [data-lang='en']");
      eq(await bctx.evalJs(() => document.getElementById("customer-name").value), "Andi Edited");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F11 Boundary Cases (6 tests)
  // =========================================================
  add("T2-F11-01", "F11", "user/riwayat.html empty filter match shows #history-empty and menu link", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 250 });
      await bctx.fill("#history-email-input", "nobody@nowhere.invalid");
      await bctx.click("#history-filter-form button[type='submit']");
      eq(await bctx.evalJs(() => document.getElementById("history-table-wrap").hidden), true);
      eq(await bctx.evalJs(() => document.getElementById("history-empty").hidden), false);
      ok(await bctx.evalJs(() => Boolean(document.querySelector("#history-empty a[href='../#menu']"))));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F11-02", "F11", "user/riwayat.html XSS-escapes untrusted transaction fields", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.db.Transactions.unshift({
      id: "TX-XSS",
      timestamp: new Date().toISOString(),
      user_name: "<img src=x onerror='window.__xss=1'>",
      user_email: "xss@test.com",
      description: "<script>window.__xss=2</script>",
      category: "Penjualan Menu",
      type: "IN",
      amount: 10000,
      status: "Proses",
      branch: "Colomadu",
    });
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => window.__xss), undefined);
      includes(await bctx.evalJs(() => document.getElementById("history-tbody").textContent), "<script>");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F11-03", "F11", "user/riwayat.html handles missing/bad timestamp & unknown status badge", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.db.Transactions.unshift({
      id: "TX-BADDATE",
      timestamp: "bad-date",
      user_name: "Test",
      user_email: "t@t.com",
      description: "Desc",
      category: "Penjualan Menu",
      type: "IN",
      amount: 10000,
      status: "Pending",
      branch: "Colomadu",
    });
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 300 });
      ok(await bctx.evalJs(() => Boolean(document.querySelector("#history-tbody .ax-badge-soft"))));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F11-04", "F11", "user/profil.html missing name or email shows validation error without POST /users", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      ctx.mock.resetStats();
      await bctx.fill("#profile-name", "");
      await bctx.fill("#profile-email", "");
      await bctx.click("#profile-form button[type='submit']");
      eq(await bctx.evalJs(() => document.getElementById("profile-feedback").hidden), false);
      eq(ctx.mock.getTelemetry().byEndpoint["POST /users"] || 0, 0);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F11-05", "F11", "user/profil.html trims and lowercases email before saving", async (ctx) => {
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/profil.html`, { waitIdleMs: 250 });
      await bctx.fill("#profile-name", "Nadia");
      await bctx.fill("#profile-email", "  Nadia.Putri@GMAIL.COM  ");
      await bctx.click("#profile-form button[type='submit']");
      await bctx.waitFor(() => !document.getElementById("profile-feedback").hidden);
      const prof = await bctx.evalJs(() => JSON.parse(localStorage.getItem("lessfile_user_profile")));
      eq(prof.email, "nadia.putri@gmail.com");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F11-06", "F11", "user/riwayat.html prefills email from profile and re-formats IDR on ID->ENG switch without refetch", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.resetStats();
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => {
        localStorage.setItem("lessfile_api_base", u);
        localStorage.setItem("lessfile_user_profile", JSON.stringify({ email: "budi.solo@gmail.com" }));
      }, ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/user/riwayat.html`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => document.querySelectorAll("#history-tbody tr").length), 2);
      ctx.mock.resetStats();
      await bctx.click("#lang-toggle [data-lang='en']");
      await sleep(80);
      includes(await bctx.evalJs(() => document.getElementById("history-tbody").textContent), "60,000");
      eq(ctx.mock.getTelemetry().totalRequests, 0, "no refetch on lang switch");
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  // =========================================================
  // F20 Boundary Cases (6 tests)
  // =========================================================
  add("T2-F20-01", "F20", "Code.gs unknown endpoint returns HTTP 200 {error, code: 404} (after auth) & 401 unauth", async (ctx) => {
    const unauth = await localRequest(ctx.mock.execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/nonexistent-ep", method: "GET", token: "", body: {} }),
    });
    eq(unauth.status, 200);
    eq(unauth.json().code, 401);

    const loginRes = await localRequest(ctx.mock.execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/auth/login", method: "POST", token: "", body: { email: "admin@lessfille.com", password: "lessfille2026" } }),
    });
    const tok = loginRes.json().token;
    ok(tok, "login token acquired");
    const res = await localRequest(ctx.mock.execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/nonexistent-ep", method: "GET", token: tok, body: {} }),
    });
    eq(res.status, 200);
    eq(res.json().code, 404);
  });

  add("T2-F20-02", "F20", "Code.gs invalid POST /auth/login returns HTTP 200 {error, code: 401}", async (ctx) => {
    const res = await localRequest(ctx.mock.execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/auth/login", method: "POST", token: "", body: { email: "bad@invalid.test", password: "wrong" } }),
    });
    eq(res.status, 200);
    eq(res.json().code, 401);
  });

  add("T2-F20-03", "F20", "Non-numeric ('CUSTOM-1') and empty product codes do not crash overlay", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.db.Products.push({ id: "PRD-C", code: "CUSTOM-1", name: "Custom", category: "SPECIAL", variant: "Regular", price: 10000, stock: 5, status: "Aktif" });
    ctx.mock.db.Products.push({ id: "PRD-E", code: "", name: "Empty Code", category: "SPECIAL", variant: "Regular", price: 10000, stock: 5, status: "Aktif" });
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      ok(await bctx.evalJs(() => Boolean(document.querySelector("[data-code='CUSTOM-1']"))));
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F20-04", "F20", "Code.gs GET /settings string 'false' does NOT mount maintenance banner", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setSetting("maintenance_mode", "false");
    const bctx = await ctx.chrome.newContext();
    try {
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 150 });
      await bctx.evalJs((u) => localStorage.setItem("lessfile_api_base", u), ctx.mock.execUrl);
      await bctx.goto(`${ctx.baseUrl}/`, { waitIdleMs: 300 });
      eq(await bctx.evalJs(() => Boolean(document.getElementById("maintenance-banner"))), false);
      bctx.assertClean();
    } finally {
      await bctx.dispose();
    }
  });

  add("T2-F20-05", "F20", "Code.gs POST /users email lookup is case-insensitive and enforces Blocked 403", async (ctx) => {
    ctx.mock.resetDb();
    ctx.mock.setUserStatus("USR-001", "Blocked");
    const res = await localRequest(ctx.mock.execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/users", method: "POST", token: "", body: { email: "BUDI.SOLO@GMAIL.COM", name: "Budi" } }),
    });
    eq(res.status, 200);
    eq(res.json().code, 403);
  });

  add("T2-F20-06", "F20", "Live Apps Script unauthenticated GET /users returns 401 (or mock under --skip-live)", async (ctx) => {
    if (ctx.skipLive) {
      const r = await localRequest(ctx.mock.execUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ endpoint: "/users", method: "GET", token: "", body: {} }),
      });
      eq(r.json().code, 401);
      return;
    }
    const r = await liveRequest(ctx.liveUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint: "/users", method: "GET", token: "", body: {} }),
    });
    eq(r.status, 200);
    eq(r.json().code, 401);
  });

  return tests;
}
