import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  parseBusinessText,
  parseMenuText,
  STUB_CUSTOMER_CSS,
  STUB_ADMIN_CSS,
} from "./stub-assets.mjs";
import { STUB_RUNTIME_JS } from "./stub-runtime.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "../../..");
const WASM_BYTES = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".otf": "font/otf",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

// ---- Sync Stub CLI Mode (--sync-stub) ----
function runSyncStub(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      "Usage: lessfile-sync [--ci] [--dest <dir>] [source_dir]\nSyncs Chicken LessFille Solo .txt data and material/*.webp assets.\n"
    );
    process.exit(0);
  }
  const ciMode = argv.includes("--ci");
  let destDir = process.cwd();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--ci" || a === "--sync-stub") continue;
    if (a === "--dest" && argv[i + 1]) {
      destDir = path.resolve(argv[++i]);
      continue;
    }
    positional.push(a);
  }

  const dataOut = path.join(destDir, "data");
  const matOut = path.join(destDir, "material");
  const sourceDir = positional[0] ? path.resolve(positional[0]) : path.resolve(destDir, "..");

  const sourceExists = fs.existsSync(sourceDir);
  const srcBusiness = sourceExists ? path.join(sourceDir, "Chicken LessFille Solo.txt") : "";
  const srcMenu = sourceExists ? path.join(sourceDir, "lessfilemenu.txt") : "";
  const hasSourceTxt =
    sourceExists && fs.existsSync(srcBusiness) && fs.existsSync(srcMenu);

  if (!hasSourceTxt) {
    if (ciMode) {
      const hasDest =
        fs.existsSync(path.join(dataOut, "Chicken LessFille Solo.txt")) &&
        fs.existsSync(path.join(dataOut, "lessfilemenu.txt")) &&
        fs.existsSync(matOut) &&
        fs.readdirSync(matOut).some((f) => f.endsWith(".webp"));
      if (hasDest) {
        process.stdout.write("CI mode: existing data/ and material/ verified.\n");
        process.exit(0);
      }
    }
    process.stderr.write(`Error: source directory missing required .txt assets: ${sourceDir}\n`);
    process.exit(1);
  }

  fs.mkdirSync(dataOut, { recursive: true });
  fs.mkdirSync(matOut, { recursive: true });
  fs.copyFileSync(srcBusiness, path.join(dataOut, "Chicken LessFille Solo.txt"));
  fs.copyFileSync(srcMenu, path.join(dataOut, "lessfilemenu.txt"));

  const srcMat = path.join(sourceDir, "material");
  if (fs.existsSync(srcMat)) {
    for (const entry of fs.readdirSync(srcMat, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".webp")) {
        fs.copyFileSync(path.join(srcMat, entry.name), path.join(matOut, entry.name));
      }
    }
  }
  process.stdout.write(`Synced assets from ${sourceDir} to ${destDir}\n`);
  process.exit(0);
}

// ---- Data Loading (SQLite + .txt fallback) ----
function tryLoadFromSqlite(dbPath) {
  try {
    if (!dbPath || !fs.existsSync(dbPath)) return null;
    const stat = fs.statSync(dbPath);
    if (!stat.isFile() || stat.size < 100) return null;
    const header = fs.readFileSync(dbPath, { length: 16 }).subarray(0, 15).toString("ascii");
    if (!header.startsWith("SQLite format 3")) return null;

    const q = (sql) => {
      const out = execFileSync("/usr/bin/sqlite3", ["-json", dbPath, sql], {
        encoding: "utf8",
        timeout: 3000,
      });
      return JSON.parse(out || "[]");
    };
    const bizRows = q("SELECT * FROM business LIMIT 1");
    const catRows = q("SELECT * FROM menu_categories ORDER BY sort_order, id");
    if (!bizRows.length || !catRows.length) return null;

    const b = bizRows[0];
    const pkgRows = q("SELECT * FROM business_packages WHERE business_id = " + Number(b.id) + " ORDER BY sort_order, id");
    const sauceRows = q("SELECT * FROM business_sauces WHERE business_id = " + Number(b.id) + " ORDER BY sort_order, id");
    const branchRows = q("SELECT * FROM branches WHERE business_id = " + Number(b.id) + " ORDER BY sort_order, branch_number");
    const itemRows = q("SELECT * FROM menu_items ORDER BY sort_order, id");
    const varRows = q("SELECT * FROM menu_variants ORDER BY sort_order, id");

    const parseJsonArr = (s, fb = []) => {
      try { return JSON.parse(s || "[]"); } catch { return fb; }
    };

    const business = {
      name: b.name,
      title: b.title,
      profile_history: b.profile_history,
      packages: pkgRows.map((p) => ({
        slug: p.slug,
        name: p.name,
        starting_price_note: p.starting_price_note || "",
        features: parseJsonArr(p.features_json, []),
      })),
      sauces: sauceRows.map((s) => ({ name: s.name, note: s.note || "" })),
      dining_experience: parseJsonArr(b.dining_experience, []),
      additional_notes: parseJsonArr(b.additional_notes, []),
      contact: {
        whatsapp: b.whatsapp || "",
        email: b.email || "",
        instagram: b.instagram || "",
        tiktok: b.tiktok || "",
        linktree: b.linktree || "",
      },
      summary: b.summary || "",
    };

    const branches = branchRows.map((r) => ({
      branch_number: Number(r.branch_number),
      name: r.name,
      area: r.area,
      address: r.address,
    }));

    const menu = catRows.map((c) => {
      const cItems = itemRows.filter((it) => it.category_id === c.id).map((it) => ({
        slug: it.slug,
        name: it.name,
        flavor_note: it.flavor_note || null,
        availability_note: it.availability_note || null,
        group_label: it.group_label || null,
        variants: varRows
          .filter((v) => v.menu_item_id === it.id)
          .map((v) => ({
            menu_code: v.menu_code,
            variant_name: v.variant_name,
            price_idr: Number(v.price_idr),
            is_available: Boolean(v.is_available),
            image: { url: `material/${v.menu_code}`, file_name: `${v.menu_code}.webp` },
          })),
      }));
      return {
        slug: c.slug,
        name: c.name,
        badge: c.badge || null,
        description: c.description || null,
        upgrade: c.upgrade_price_idr
          ? { price_idr: Number(c.upgrade_price_idr), description: c.upgrade_description || "" }
          : null,
        items: cItems,
      };
    });

    return { source: "sqlite", business, branches, menu };
  } catch {
    return null;
  }
}

function loadSiteData({ dataDir, dbPath }) {
  const fromDb = tryLoadFromSqlite(dbPath);
  if (fromDb) return fromDb;

  const candidates = [
    dataDir,
    path.join(PROJECT_ROOT, "data"),
    path.resolve(PROJECT_ROOT, ".."),
  ].filter(Boolean);

  for (const dir of candidates) {
    const bizPath = path.join(dir, "Chicken LessFille Solo.txt");
    const menuPath = path.join(dir, "lessfilemenu.txt");
    if (fs.existsSync(bizPath) && fs.existsSync(menuPath)) {
      const { business, branches } = parseBusinessText(fs.readFileSync(bizPath, "utf8"));
      const menu = parseMenuText(fs.readFileSync(menuPath, "utf8"));
      return { source: "files", business, branches, menu };
    }
  }
  return { source: "files", business: {}, branches: [], menu: [] };
}

function buildImageIndex(materialDir) {
  const index = new Map();
  const dir = materialDir && fs.existsSync(materialDir) ? materialDir : path.join(PROJECT_ROOT, "material");
  if (!fs.existsSync(dir)) return index;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (![".webp", ".png", ".jpg", ".jpeg"].includes(ext)) continue;
    const full = path.join(dir, entry.name);
    const stem = path.basename(entry.name, ext);
    index.set(entry.name.toLowerCase(), full);
    index.set(stem.toLowerCase(), full);
    if (/^\d+$/.test(stem)) {
      index.set(String(Number(stem)), full);
      index.set(stem.padStart(4, "0"), full);
    }
  }
  return index;
}

// ---- HTML Page Templates ----
function customerLayout({ title, pageType, bodyHtml, prefix = "" }) {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="stylesheet" href="/__selftest__/customer.css" />
</head>
<body data-page="${pageType}">
  <header class="ax-header">
    <div>
      <strong id="brand-name-header">LessFille Solo</strong>
      <nav style="display:inline-flex;gap:10px;margin-left:12px">
        <a href="/">Menu</a>
        <a href="/cart/">Cart</a>
        <a href="/user/riwayat.html">Riwayat</a>
        <a href="/user/profil.html">Profil</a>
        <a href="/admin/">Admin</a>
      </nav>
    </div>
    <div style="display:flex;gap:8px;align-items:center">
      <div id="lang-toggle" class="ax-segmented" role="group" aria-label="Pilih bahasa">
        <button type="button" class="ax-segmented-btn is-active" data-lang="id" aria-pressed="true">ID</button>
        <button type="button" class="ax-segmented-btn" data-lang="en" aria-pressed="false">ENG</button>
      </div>
      <button type="button" class="ax-segmented-btn" data-theme-toggle aria-pressed="false">Light Mode</button>
    </div>
  </header>
  ${bodyHtml}
  <footer><small id="brand-name-footer">LessFille Solo</small></footer>
  <script type="module" src="/__selftest__/runtime.js"></script>
</body>
</html>`;
}

function adminShellPage({ title, pageType, activeHref, pageTitleKey, contentHtml }) {
  const navItems = [
    ["./home.html", "navHome", "Dashboard"],
    ["./barang.html", "navBarang", "Barang"],
    ["./uang.html", "navUang", "Uang"],
    ["./jam.html", "navJam", "Jam"],
    ["./user.html", "navUser", "User"],
    ["./pengaturan.html", "navPengaturan", "Pengaturan"],
    ["./audit.html", "navAudit", "Audit Log"],
  ];
  const linksHtml = navItems
    .map(([href, key, label]) => {
      const act = href === activeHref;
      return `<a href="${href}" class="sidebar-link ${act ? "is-active" : ""}" ${act ? 'aria-current="page"' : ""} data-i18n-admin="${key}">${label}</a>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="id" data-admin-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="stylesheet" href="/vendor/flatpickr.min.css" />
  <link rel="stylesheet" href="/__selftest__/admin.css" />
</head>
<body data-page="${pageType}">
  <div id="admin-maint-banner" style="background:#78350F;color:#FFFFFF;padding:8px 16px;text-align:center;font-weight:600" hidden>Maintenance Mode</div>
  <div id="sidebar-backdrop" class="sidebar-backdrop"></div>
  <div class="admin-shell">
    <aside id="admin-sidebar" class="admin-sidebar" aria-label="Sidebar Navigasi">
      <div><strong>LessFille Solo</strong> <span data-i18n-admin="brandSub">Panel Admin</span></div>
      <nav class="sidebar-nav">${linksHtml}</nav>
      <div style="display:flex;flex-direction:column;gap:8px">
        <a href="../" class="btn" data-i18n-admin="backStore">Kembali ke Storefront</a>
        <button type="button" id="sidebar-logout-btn" class="btn btn-danger" data-i18n-admin="logout">Keluar dari Sesi</button>
      </div>
    </aside>
    <div class="admin-main">
      <header id="admin-topbar" class="admin-topbar">
        <div class="topbar-left">
          <button type="button" id="hamburger-btn" class="hamburger-btn" aria-label="Buka menu navigasi" aria-expanded="false" aria-controls="admin-sidebar">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 6h18v2H3V6m0 5h18v2H3v-2m0 5h18v2H3v-2Z"/></svg>
          </button>
          <div class="topbar-title-group">
            <div class="topbar-breadcrumb">Admin</div>
            <h1 class="topbar-title" data-i18n-admin="${pageTitleKey}">Admin</h1>
          </div>
        </div>
        <div class="topbar-right">
          <span class="conn-pill"><span class="conn-dot"></span><span id="conn-mode-text">Local</span></span>
          <button type="button" data-admin-lang-toggle aria-label="Ubah bahasa ke Inggris">ID</button>
          <button type="button" data-admin-theme-toggle aria-pressed="false" aria-label="Ubah tema terang atau gelap">Terang</button>
          <button type="button" id="notif-bell-btn" class="notif-btn" aria-label="Notifikasi">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2m6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4a1.5 1.5 0 0 0-3 0v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2Z"/></svg>
            <span id="notif-count-badge" class="badge badge-warn" hidden>0</span>
          </button>
          <div class="admin-chip"><span class="admin-avatar">AL</span><span class="admin-chip-name">Admin</span></div>
        </div>
      </header>
      <main class="admin-content">${contentHtml}</main>
    </div>
  </div>
  <div id="toast-container" class="toast-container" aria-live="polite"></div>
  <script src="/vendor/chart.umd.min.js"></script>
  <script src="/vendor/flatpickr.min.js"></script>
  <script type="module" src="/__selftest__/runtime.js"></script>
</body>
</html>`;
}

function getPageHtml(pathname) {
  if (pathname === "/" || pathname === "/index.html") {
    return customerLayout({
      title: "Chicken LessFille Solo — Menu & Ordering",
      pageType: "customer-home",
      bodyHtml: `
        <section id="hero-promo" class="ax-card" style="margin:16px">
          <img src="/material/0047" alt="Hero promo" style="width:120px;height:80px;object-fit:cover" />
          <h1 id="hero-title">Chicken LessFille Solo</h1>
          <p id="hero-lead">Ayam boneless porsi jumbo</p>
        </section>
        <div id="highlights-strip" class="grid" style="margin:16px">
          <div class="ax-card">Halal</div><div class="ax-card">Boneless</div><div class="ax-card">Free Refill</div>
        </div>
        <div id="reguler-guarantee-banner" class="ax-card" style="margin:16px"><p id="reguler-guarantee-text">Jaminan Puas Paket Reguler</p></div>
        <div style="margin:16px"><input id="menu-search-mobile" class="ax-input" placeholder="Cari menu..." aria-label="Cari menu mobile" /></div>
        <div id="category-tabs" role="tablist" style="margin:16px;display:flex;gap:8px;flex-wrap:wrap"></div>
        <div class="ax-appshell">
          <aside class="ax-sidenav">
            <strong id="brand-name-sidenav">LessFille Solo</strong>
            <input id="menu-search" class="ax-input" placeholder="Cari menu..." aria-label="Cari menu" style="margin:8px 0" />
            <div id="sidenav-categories"></div>
            <div id="sidenav-branches-summary">3 Cabang Solo Raya</div>
          </aside>
          <main id="menu">
            <h2 id="menu-section-title">Semua Menu Pilihan</h2>
            <p id="menu-section-subtitle">46 varian menu tersedia</p>
            <div id="menu-container"></div>
            <section id="about"><div id="business-container"></div></section>
            <section id="branches"><h3>Cabang</h3><div id="branches-container" class="grid"></div></section>
            <section id="contact"><h3>Kontak</h3><div id="contact-container"></div></section>
          </main>
          <aside class="ax-inspector">
            <h3>Keranjang <span id="inspector-count-badge" class="ax-badge">0 Item</span></h3>
            <div id="inspector-order-type"><button type="button" data-order-mode="takeAway">Take-Away</button> <button type="button" data-order-mode="dineIn">Dine-In</button></div>
            <div id="inspector-items"></div>
            <label for="inspector-branch">Cabang</label>
            <select id="inspector-branch" class="ax-input"></select>
            <label for="inspector-customer-name">Nama</label>
            <input id="inspector-customer-name" class="ax-input" placeholder="Nama Anda" />
            <div><span id="inspector-subtotal-label">Subtotal</span>: <strong id="inspector-subtotal">Rp 0</strong></div>
            <div>Total: <strong id="inspector-total">Rp 0</strong></div>
            <div id="inspector-feedback" hidden></div>
            <button type="button" id="inspector-checkout-btn" class="ax-btn-primary" disabled>Checkout</button>
          </aside>
        </div>
        <div id="floating-cart" hidden>
          <span id="floating-cart-badge"></span>
          <span id="floating-cart-count">0 items</span>
          <span id="floating-cart-total">Rp 0</span>
          <a href="/cart/" style="color:#fff">Pesan</a>
        </div>
        <nav id="mobile-bottom-nav" class="ax-bnav-wrap">
          <a href="#menu" data-bnav-target="menu">Menu</a>
          <a href="#hero-promo" data-bnav-target="hero-promo">Promo</a>
          <a href="/cart/" data-bnav-target="cart">Cart <span id="bottom-nav-cart-badge" hidden>0</span></a>
          <a href="#branches" data-bnav-target="branches">Cabang</a>
          <a href="#about" data-bnav-target="about">Profil</a>
        </nav>`,
    });
  }
  if (pathname === "/cart" || pathname === "/cart/" || pathname === "/cart/index.html") {
    return customerLayout({
      title: "Keranjang Pesanan — Chicken LessFille Solo",
      pageType: "customer-cart",
      bodyHtml: `
        <main id="cart-root" style="max-width:900px;margin:16px auto;padding:16px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <h1>Keranjang Pesanan</h1>
            <button type="button" id="clear-cart-btn" class="ax-btn-primary" hidden>Kosongkan</button>
          </div>
          <div id="cart-items-container" style="display:flex;flex-direction:column;gap:12px;margin:12px 0"></div>
          <section id="checkout-card" class="ax-card">
            <form id="checkout-form" style="display:flex;flex-direction:column;gap:10px">
              <label for="branch-select">Pilih Cabang</label>
              <select id="branch-select" class="ax-input"></select>
              <div id="branch-address-preview" hidden></div>
              <label for="customer-name">Nama Pelanggan</label>
              <input id="customer-name" class="ax-input" />
              <label for="customer-email">Email</label>
              <input id="customer-email" type="email" class="ax-input" />
              <div>
                <label><input type="radio" name="orderType" value="takeAway" checked /> Take-Away</label>
                <label><input type="radio" name="orderType" value="dineIn" /> Dine-In</label>
              </div>
              <div>
                <label><input type="radio" name="paymentMethod" value="paymentCash" checked /> Cash</label>
                <label><input type="radio" name="paymentMethod" value="paymentEmoney" /> E-Money</label>
              </div>
              <label for="order-notes">Catatan</label>
              <textarea id="order-notes" class="ax-input"></textarea>
              <div>Total Item: <strong id="summary-count">0</strong> · Subtotal: <strong id="summary-subtotal">Rp 0</strong> · Total: <strong id="summary-total">Rp 0</strong></div>
              <div id="form-feedback" hidden></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="submit" id="whatsapp-submit-btn" class="ax-btn-primary">Checkout WhatsApp</button>
                <button type="button" id="record-only-btn" class="ax-btn-primary">Catat Pesanan</button>
                <button type="button" id="copy-summary-btn" class="ax-btn-primary">Salin Ringkasan</button>
              </div>
            </form>
          </section>
        </main>
        <nav class="ax-bnav-wrap"><a href="../#menu">Menu</a><a href="../user/riwayat.html">Riwayat</a></nav>`,
    });
  }
  if (pathname === "/user" || pathname === "/user/" || pathname === "/user/index.html") {
    return `<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0; url=../#menu" /><title>Redirect</title><script>window.location.replace("../#menu");</script></head><body><a href="../#menu">Menu</a> <a href="./riwayat.html">Riwayat</a> <a href="./profil.html">Profil</a></body></html>`;
  }
  if (pathname === "/user/katalog.html") {
    return `<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0; url=../#menu" /><title>Redirect</title><script>window.location.replace("../#menu");</script></head><body><a href="../#menu">Menu</a> <a href="../cart/">Cart</a></body></html>`;
  }
  if (pathname === "/user/keranjang.html") {
    return `<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0; url=../cart/" /><title>Redirect</title><script>window.location.replace("../cart/");</script></head><body><a href="../cart/">Cart</a> <a href="./riwayat.html">Riwayat</a></body></html>`;
  }
  if (pathname === "/user/riwayat.html") {
    return customerLayout({
      title: "Riwayat Pesanan — Chicken LessFille Solo",
      pageType: "customer-riwayat",
      bodyHtml: `
        <main style="max-width:960px;margin:16px auto;padding:16px">
          <h1>Riwayat Pesanan</h1>
          <form id="history-filter-form" style="display:flex;gap:8px;margin:12px 0">
            <label for="history-email-input" class="sr-only">Filter email</label>
            <input id="history-email-input" class="ax-input" placeholder="Email atau nama..." />
            <button type="submit" class="ax-btn-primary">Filter</button>
            <button type="button" id="history-reset-btn" class="ax-btn-primary">Semua Pesanan</button>
          </form>
          <div id="history-table-wrap"><table class="ax-table"><thead><tr><th>ID</th><th>Tanggal</th><th>Detail</th><th>Cabang</th><th>Total</th><th>Status</th></tr></thead><tbody id="history-tbody"></tbody></table></div>
          <div id="history-empty" class="ax-card" hidden><p>Belum ada riwayat pesanan.</p><a href="../#menu">Lihat Menu</a></div>
        </main>`,
    });
  }
  if (pathname === "/user/profil.html") {
    return customerLayout({
      title: "Profil Pelanggan — Chicken LessFille Solo",
      pageType: "customer-profil",
      bodyHtml: `
        <main style="max-width:640px;margin:16px auto;padding:16px">
          <h1>Profil Saya</h1>
          <form id="profile-form" class="ax-card" style="display:flex;flex-direction:column;gap:10px">
            <label for="profile-name">Nama Lengkap</label><input id="profile-name" class="ax-input" />
            <label for="profile-email">Email</label><input id="profile-email" type="email" class="ax-input" />
            <label for="profile-phone">No HP / WA</label><input id="profile-phone" class="ax-input" />
            <label for="profile-branch">Cabang Favorit</label><select id="profile-branch" class="ax-input"></select>
            <label for="profile-address">Alamat</label><textarea id="profile-address" class="ax-input"></textarea>
            <div id="profile-feedback" hidden></div>
            <button type="submit" class="ax-btn-primary">Simpan Profil</button>
          </form>
        </main>`,
    });
  }
  if (pathname === "/admin" || pathname === "/admin/" || pathname === "/admin/index.html") {
    return `<!DOCTYPE html>
<html lang="id" data-admin-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Login Admin — LessFille Solo</title>
  <link rel="stylesheet" href="/__selftest__/admin.css" />
</head>
<body data-page="admin-login">
  <main class="login-page">
    <div class="login-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <h1 data-i18n-admin="loginTitle" style="margin:0;font-size:20px">Masuk ke Dashboard</h1>
        <div style="display:flex;gap:6px">
          <button type="button" data-admin-lang-toggle aria-label="Ubah bahasa ke Inggris">ID</button>
          <button type="button" data-admin-theme-toggle aria-pressed="false" aria-label="Ubah tema">Terang</button>
        </div>
      </div>
      <form id="login-form" style="display:flex;flex-direction:column;gap:10px" novalidate>
        <label for="login-email" data-i18n-admin="emailLbl">Email</label>
        <input id="login-email" type="email" class="form-control" autocomplete="username" />
        <label for="login-password" data-i18n-admin="pwdLbl">Password</label>
        <div style="display:flex;gap:6px">
          <input id="login-password" type="password" class="form-control" style="flex:1" autocomplete="current-password" />
          <button type="button" id="toggle-password-btn" class="btn" aria-label="Tampilkan atau sembunyikan password">Lihat</button>
        </div>
        <div id="login-error" class="login-error" role="alert" hidden></div>
        <button type="submit" id="login-submit" class="btn btn-primary" data-i18n-admin="loginBtn">Masuk</button>
      </form>
      <div style="margin-top:12px"><a href="../" data-i18n-admin="backStore">Kembali ke Storefront</a></div>
    </div>
  </main>
  <div id="toast-container" class="toast-container" aria-live="polite"></div>
  <script type="module" src="/__selftest__/runtime.js"></script>
</body>
</html>`;
  }
  if (pathname === "/admin/home.html") {
    return adminShellPage({
      title: "Dashboard — LessFille Admin",
      pageType: "admin-home",
      activeHref: "./home.html",
      pageTitleKey: "pageTitle_home",
      contentHtml: `
        <div class="toolbar">
          <button type="button" id="refresh-dashboard-btn" class="btn btn-primary">Refresh</button>
          <a href="./barang.html" class="btn" data-i18n-admin="navBarang">Barang</a>
          <a href="./uang.html" class="btn" data-i18n-admin="navUang">Uang</a>
          <a href="./jam.html" class="btn" data-i18n-admin="navJam">Jam</a>
          <a href="./pengaturan.html" class="btn" data-i18n-admin="navPengaturan">Pengaturan</a>
          <a href="./audit.html" class="btn" data-i18n-admin="navAudit">Audit Log</a>
        </div>
        <section class="kpi-grid">
          <div class="card"><div class="kpi-label" data-i18n-admin="kpiProdLbl">Total Produk</div><div id="kpi-products" class="kpi-value">0</div><div id="kpi-products-sub"></div></div>
          <div class="card"><div class="kpi-label" data-i18n-admin="kpiTxLbl">Pendapatan Masuk</div><div id="kpi-transactions" class="kpi-value">Rp 0</div><div id="kpi-transactions-sub"></div></div>
          <div class="card"><div class="kpi-label" data-i18n-admin="kpiHoursLbl">Jam Shift Hari Ini</div><div id="kpi-hours" class="kpi-value">0 Jam</div><div id="kpi-hours-sub"></div></div>
          <div class="card"><div class="kpi-label" data-i18n-admin="kpiUsersLbl">User Aktif</div><div id="kpi-users" class="kpi-value">0</div><div id="kpi-users-sub"></div></div>
        </section>
        <section class="card"><div style="height:260px"><canvas id="dashboard-tx-chart"></canvas></div></section>
        <section class="card table-wrap">
          <table class="table"><thead><tr><th>ID</th><th>Waktu</th><th>User</th><th>Deskripsi</th><th>Tipe</th><th>Nominal</th><th>Status</th></tr></thead><tbody id="recent-tx-body"></tbody></table>
        </section>`,
    });
  }
  if (pathname === "/admin/barang.html") {
    return adminShellPage({
      title: "Barang — LessFille Admin",
      pageType: "admin-barang",
      activeHref: "./barang.html",
      pageTitleKey: "pageTitle_barang",
      contentHtml: `
        <div class="card">
          <div class="toolbar">
            <label for="search-barang" class="sr-only">Cari barang</label>
            <input id="search-barang" class="form-control" placeholder="Cari kode atau nama..." />
            <label for="filter-category" class="sr-only">Filter kategori</label>
            <select id="filter-category" class="form-control"><option value="">Semua Kategori</option></select>
            <label for="filter-status" class="sr-only">Filter status</label>
            <select id="filter-status" class="form-control"><option value="" data-i18n-admin="allStat">Semua Status</option><option value="Aktif">Aktif</option><option value="Nonaktif">Nonaktif</option></select>
            <label for="import-csv-input" class="btn">Import CSV<input id="import-csv-input" type="file" accept=".csv" hidden /></label>
            <button type="button" id="export-csv-btn" class="btn">Export CSV</button>
            <button type="button" id="add-barang-btn" class="btn btn-primary" data-i18n-admin="addProd">Tambah Barang</button>
          </div>
          <div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Kode</th><th>Nama</th><th>Kategori</th><th>Varian</th><th>Harga</th><th>Stok</th><th>Status</th><th>Aksi</th></tr></thead><tbody id="barang-tbody"></tbody></table></div>
          <div id="barang-pagination" style="display:flex;gap:8px;align-items:center;margin-top:12px">
            <button type="button" id="prev-page" class="btn">Prev</button>
            <span id="barang-page-info">1 / 1</span>
            <button type="button" id="next-page" class="btn">Next</button>
          </div>
        </div>
        <div id="barang-modal-backdrop" class="modal-backdrop">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="barang-modal-title">
            <div style="display:flex;justify-content:space-between;align-items:center"><h2 id="barang-modal-title" style="margin:0">Form Barang</h2><button type="button" id="close-barang-modal" class="btn" data-close-modal aria-label="Tutup modal">×</button></div>
            <form id="barang-form" style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
              <input id="barang-id" type="hidden" />
              <label for="barang-code">Kode</label><input id="barang-code" class="form-control" required />
              <label for="barang-name">Nama</label><input id="barang-name" class="form-control" required />
              <label for="barang-category">Kategori</label><select id="barang-category" class="form-control"><option value="CHICKEN BURGER BY LESSFILLE">CHICKEN BURGER BY LESSFILLE</option><option value="LESSFILLE EKONOMIS">LESSFILLE EKONOMIS</option><option value="LESSFILLE REGULER">LESSFILLE REGULER</option><option value="LESSFILLE ALACARTE">LESSFILLE ALACARTE</option><option value="LESSFILLE ADD-ON">LESSFILLE ADD-ON</option></select>
              <label for="barang-variant">Varian</label><input id="barang-variant" class="form-control" value="Regular" />
              <label for="barang-price">Harga</label><input id="barang-price" type="number" class="form-control" required />
              <label for="barang-stock">Stok</label><input id="barang-stock" type="number" class="form-control" required />
              <label for="barang-status">Status</label><select id="barang-status" class="form-control"><option value="Aktif">Aktif</option><option value="Nonaktif">Nonaktif</option></select>
              <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" id="cancel-barang-modal" class="btn" data-close-modal>Batal</button><button type="submit" class="btn btn-primary">Simpan</button></div>
            </form>
          </div>
        </div>`,
    });
  }
  if (pathname === "/admin/uang.html") {
    return adminShellPage({
      title: "Uang — LessFille Admin",
      pageType: "admin-uang",
      activeHref: "./uang.html",
      pageTitleKey: "pageTitle_uang",
      contentHtml: `
        <section class="kpi-grid">
          <div class="card"><div class="kpi-label">Saldo</div><div id="uang-balance" class="kpi-value">Rp 0</div></div>
          <div class="card"><div class="kpi-label">Pemasukan</div><div id="uang-in" class="kpi-value">Rp 0</div><div id="uang-in-sub"></div></div>
          <div class="card"><div class="kpi-label">Pengeluaran</div><div id="uang-out" class="kpi-value">Rp 0</div><div id="uang-out-sub"></div></div>
        </section>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px">
          <div class="card" style="height:240px"><canvas id="uang-pie-chart"></canvas></div>
          <div class="card" style="height:240px"><canvas id="uang-bar-chart"></canvas></div>
        </div>
        <div class="card">
          <div class="toolbar">
            <label for="tx-search" class="sr-only">Cari transaksi</label><input id="tx-search" class="form-control" placeholder="Cari transaksi..." />
            <label for="tx-type-filter" class="sr-only">Filter tipe</label><select id="tx-type-filter" class="form-control"><option value="" data-i18n-admin="allType">Semua Tipe</option><option value="IN">IN</option><option value="OUT">OUT</option></select>
            <label for="tx-date-start" class="sr-only">Tanggal mulai</label><input id="tx-date-start" type="date" class="form-control" />
            <label for="tx-date-end" class="sr-only">Tanggal akhir</label><input id="tx-date-end" type="date" class="form-control" />
            <button type="button" id="tx-export-btn" class="btn">Export CSV</button>
            <button type="button" id="tx-add-btn" class="btn btn-primary" data-i18n-admin="addTx">Catat Transaksi</button>
          </div>
          <div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Tanggal</th><th>User</th><th>Deskripsi</th><th>Kategori</th><th>Tipe</th><th>Nominal</th><th>Saldo</th><th>Status</th><th>Aksi</th></tr></thead><tbody id="uang-tbody"></tbody></table></div>
          <div id="uang-pagination" style="display:flex;gap:8px;margin-top:12px"><button type="button" id="uang-prev" class="btn">Prev</button><button type="button" id="uang-next" class="btn">Next</button></div>
        </div>
        <div id="tx-modal-backdrop" class="modal-backdrop">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="tx-modal-title">
            <div style="display:flex;justify-content:space-between;align-items:center"><h2 id="tx-modal-title" style="margin:0">Form Transaksi</h2><button type="button" id="close-tx-modal" class="btn" data-close-modal aria-label="Tutup modal">×</button></div>
            <form id="tx-form" style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
              <label for="tx-type">Tipe</label><select id="tx-type" class="form-control"><option value="IN">IN</option><option value="OUT">OUT</option></select>
              <label for="tx-category">Kategori</label><input id="tx-category" class="form-control" required />
              <label for="tx-user">User / Pihak</label><input id="tx-user" class="form-control" required />
              <label for="tx-amount">Nominal</label><input id="tx-amount" type="number" class="form-control" required />
              <label for="tx-desc">Deskripsi</label><input id="tx-desc" class="form-control" required />
              <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" id="cancel-tx-modal" class="btn" data-close-modal>Batal</button><button type="submit" class="btn btn-primary">Simpan</button></div>
            </form>
          </div>
        </div>`,
    });
  }
  if (pathname === "/admin/jam.html") {
    return adminShellPage({
      title: "Jam — LessFille Admin",
      pageType: "admin-jam",
      activeHref: "./jam.html",
      pageTitleKey: "pageTitle_jam",
      contentHtml: `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <button type="button" id="cal-prev" class="btn" aria-label="Bulan sebelumnya">&lt;</button>
            <h2 id="mini-cal-month" style="margin:0">2026-12</h2>
            <button type="button" id="cal-next" class="btn" aria-label="Bulan berikutnya">&gt;</button>
          </div>
          <div id="mini-cal-grid" class="mini-cal-grid"></div>
          <div style="margin-top:8px;display:flex;gap:8px;align-items:center"><span id="cal-filter-label"></span><button type="button" id="cal-clear-filter" class="btn">Clear Date</button></div>
        </div>
        <div class="card">
          <div class="toolbar">
            <label for="shift-date-filter" class="sr-only">Filter tanggal</label><input id="shift-date-filter" class="form-control" placeholder="YYYY-MM-DD" />
            <label for="shift-branch-filter" class="sr-only">Filter cabang</label><select id="shift-branch-filter" class="form-control"><option value="" data-i18n-admin="allBranch">Semua Cabang</option><option value="LessFille 1 – Colomadu">LessFille 1 – Colomadu</option><option value="LessFille 2 – Kartasura">LessFille 2 – Kartasura</option><option value="LessFille 3 – Baturan">LessFille 3 – Baturan</option></select>
            <button type="button" id="add-shift-btn" class="btn btn-primary" data-i18n-admin="addShift">Tambah Shift</button>
          </div>
          <div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Tanggal</th><th>Shift</th><th>Jam</th><th>Durasi</th><th>Staff</th><th>Cabang</th><th>Aksi</th></tr></thead><tbody id="shift-tbody"></tbody></table></div>
        </div>
        <div id="shift-modal-backdrop" class="modal-backdrop">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="shift-modal-title">
            <div style="display:flex;justify-content:space-between;align-items:center"><h2 id="shift-modal-title" style="margin:0">Form Shift</h2><button type="button" id="close-shift-modal" class="btn" data-close-modal aria-label="Tutup modal">×</button></div>
            <form id="shift-form" style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
              <input id="shift-id" type="hidden" />
              <label for="shift-date">Tanggal</label><input id="shift-date" class="form-control" required />
              <label for="shift-name">Shift</label><select id="shift-name" class="form-control"><option value="Pagi">Pagi</option><option value="Siang">Siang</option><option value="Malam">Malam</option></select>
              <label for="shift-start">Mulai</label><input id="shift-start" class="form-control" value="09:00" />
              <label for="shift-end">Selesai</label><input id="shift-end" class="form-control" value="17:00" />
              <label for="shift-duration">Durasi (Jam)</label><input id="shift-duration" type="number" min="1" max="24" class="form-control" value="8" required />
              <label for="shift-branch">Cabang</label><select id="shift-branch" class="form-control"><option value="LessFille 1 – Colomadu">LessFille 1 – Colomadu</option><option value="LessFille 2 – Kartasura">LessFille 2 – Kartasura</option><option value="LessFille 3 – Baturan">LessFille 3 – Baturan</option></select>
              <label for="shift-staff">Staff</label><input id="shift-staff" class="form-control" required />
              <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" id="cancel-shift-modal" class="btn" data-close-modal>Batal</button><button type="submit" class="btn btn-primary">Simpan</button></div>
            </form>
          </div>
        </div>`,
    });
  }
  if (pathname === "/admin/user.html") {
    return adminShellPage({
      title: "User — LessFille Admin",
      pageType: "admin-user",
      activeHref: "./user.html",
      pageTitleKey: "pageTitle_user",
      contentHtml: `
        <div class="card">
          <div class="toolbar">
            <label for="user-search" class="sr-only">Cari user</label><input id="user-search" class="form-control" placeholder="Cari nama atau email..." />
            <label for="user-status-filter" class="sr-only">Filter status</label><select id="user-status-filter" class="form-control"><option value="" data-i18n-admin="allStat">Semua Status</option><option value="Aktif">Aktif</option><option value="Blocked">Blocked</option></select>
            <button type="button" id="add-user-btn" class="btn btn-primary" data-i18n-admin="addUser">Tambah User</button>
          </div>
          <div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>Nama</th><th>Email</th><th>Telepon</th><th>Alamat</th><th>Cabang</th><th>Status</th><th>Aksi</th></tr></thead><tbody id="user-tbody"></tbody></table></div>
          <div id="user-pagination" style="display:flex;gap:8px;margin-top:12px"><button type="button" id="u-prev" class="btn">Prev</button><button type="button" id="u-next" class="btn">Next</button></div>
        </div>
        <div id="user-modal-backdrop" class="modal-backdrop">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="user-modal-title">
            <div style="display:flex;justify-content:space-between;align-items:center"><h2 id="user-modal-title" style="margin:0">Form User</h2><button type="button" id="close-user-modal" class="btn" data-close-modal aria-label="Tutup modal">×</button></div>
            <form id="user-form" style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
              <input id="u-id" type="hidden" />
              <label for="u-name">Nama</label><input id="u-name" class="form-control" required />
              <label for="u-email">Email</label><input id="u-email" type="email" class="form-control" required />
              <label for="u-phone">Telepon</label><input id="u-phone" class="form-control" />
              <label for="u-address">Alamat</label><input id="u-address" class="form-control" />
              <label for="u-branch">Cabang</label><select id="u-branch" class="form-control"><option value="LessFille 1 – Colomadu">LessFille 1 – Colomadu</option><option value="LessFille 2 – Kartasura">LessFille 2 – Kartasura</option><option value="LessFille 3 – Baturan">LessFille 3 – Baturan</option></select>
              <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" id="cancel-user-modal" class="btn" data-close-modal>Batal</button><button type="submit" class="btn btn-primary">Simpan</button></div>
            </form>
          </div>
        </div>`,
    });
  }
  if (pathname === "/admin/pengaturan.html") {
    return adminShellPage({
      title: "Pengaturan — LessFille Admin",
      pageType: "admin-pengaturan",
      activeHref: "./pengaturan.html",
      pageTitleKey: "pageTitle_pengaturan",
      contentHtml: `
        <section class="card">
          <h2 data-i18n-admin="profCardTitle">Profil Admin</h2>
          <form id="profile-form" style="display:flex;flex-direction:column;gap:8px">
            <label for="admin-name" data-i18n-admin="adminNameLbl">Nama Admin</label><input id="admin-name" class="form-control" />
            <label for="admin-email" data-i18n-admin="adminEmailLbl">Email Admin</label><input id="admin-email" type="email" class="form-control" />
            <button type="submit" class="btn btn-primary" data-i18n-admin="saveProf">Simpan Profil</button>
          </form>
        </section>
        <section class="card">
          <h2 data-i18n-admin="pwdCardTitle">Ubah Password</h2>
          <form id="password-form" style="display:flex;flex-direction:column;gap:8px">
            <label for="pwd-old" data-i18n-admin="oldPwdLbl">Password Lama</label><input id="pwd-old" type="password" class="form-control" />
            <label for="pwd-new" data-i18n-admin="newPwdLbl">Password Baru</label><input id="pwd-new" type="password" minlength="6" class="form-control" />
            <label for="pwd-confirm" data-i18n-admin="confPwdLbl">Konfirmasi Password</label><input id="pwd-confirm" type="password" minlength="6" class="form-control" />
            <button type="submit" class="btn btn-primary" data-i18n-admin="updPwd">Perbarui Password</button>
          </form>
        </section>
        <section class="card">
          <h2><span data-i18n-admin="apiCardTitle">Koneksi Google Sheets API</span> <span id="conn-mode-badge" class="badge badge-info">Local</span></h2>
          <label for="api-base-url">API Base URL</label><input id="api-base-url" class="form-control" />
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <button type="button" id="save-api-btn" class="btn btn-primary" data-i18n-admin="saveApiBtn">Simpan &amp; Tes</button>
            <button type="button" id="sync-remote-btn" class="btn" data-i18n-admin="syncRemoteBtn">Sync ke Remote</button>
            <button type="button" id="reset-api-btn" class="btn" data-i18n-admin="resetApiBtn">Reset ke Lokal</button>
          </div>
        </section>
        <section class="card">
          <h2 data-i18n-admin="sysSetTitle">Pengaturan Sistem</h2>
          <form id="system-settings-form" style="display:flex;flex-direction:column;gap:8px">
            <label><input id="set-maint" type="checkbox" class="toggle-input" /> <span data-i18n-admin="maintModeLbl">Mode Pemeliharaan</span></label>
            <label for="set-maint-msg" data-i18n-admin="maintMsgLbl">Pesan Pemeliharaan</label><input id="set-maint-msg" class="form-control" />
            <label><input id="set-notif-tx" type="checkbox" class="toggle-input" /> <span data-i18n-admin="notifTxLbl">Notif Transaksi</span></label>
            <label><input id="set-notif-stock" type="checkbox" class="toggle-input" /> <span data-i18n-admin="notifStockLbl">Notif Stok Rendah</span></label>
            <label><input id="set-notif-shift" type="checkbox" class="toggle-input" /> <span data-i18n-admin="notifShiftLbl">Notif Shift</span></label>
            <label for="set-stock-threshold" data-i18n-admin="stockThreshLbl">Ambang Batas Stok Rendah</label><input id="set-stock-threshold" type="number" min="1" class="form-control" value="10" />
            <button type="submit" class="btn btn-primary" data-i18n-admin="saveSysBtn">Simpan Pengaturan</button>
          </form>
        </section>
        <section class="card">
          <h2 data-i18n-admin="backupCardTitle">Backup &amp; Reset</h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <button type="button" id="backup-export-btn" class="btn" data-i18n-admin="exportBackupBtn">Export 5 CSV Backup</button>
            <label><input id="reset-check" type="checkbox" /> <span data-i18n-admin="resetCheckLbl">Konfirmasi Reset</span></label>
            <label for="reset-word" class="sr-only">Ketik RESET</label><input id="reset-word" class="form-control" placeholder="RESET" />
            <button type="button" id="reset-data-btn" class="btn btn-danger" data-i18n-admin="resetDataBtn">Reset Data</button>
            <button type="button" id="settings-logout-btn" class="btn" data-i18n-admin="logout">Keluar dari Sesi</button>
          </div>
        </section>`,
    });
  }
  if (pathname === "/admin/audit.html") {
    return adminShellPage({
      title: "Audit Log — LessFille Admin",
      pageType: "admin-audit",
      activeHref: "./audit.html",
      pageTitleKey: "pageTitle_audit",
      contentHtml: `
        <div class="card">
          <div class="toolbar">
            <label for="audit-admin-filter" class="sr-only">Filter admin</label><input id="audit-admin-filter" class="form-control" placeholder="Filter admin atau target..." />
            <label for="audit-action-filter" class="sr-only">Filter aksi</label>
            <select id="audit-action-filter" class="form-control">
              <option value="">Semua Aksi</option><option value="LOGIN">LOGIN</option><option value="LOGOUT">LOGOUT</option><option value="CREATE">CREATE</option><option value="UPDATE">UPDATE</option><option value="DELETE">DELETE</option><option value="SETTINGS">SETTINGS</option><option value="RESET">RESET</option><option value="INIT">INIT</option>
            </select>
          </div>
          <div class="table-wrap"><table class="table"><thead><tr><th>Timestamp</th><th>Admin</th><th>Aksi</th><th>Target</th><th>Status</th><th>Detail</th></tr></thead><tbody id="audit-tbody"></tbody></table></div>
          <div id="audit-pagination" style="display:flex;gap:8px;margin-top:12px"><button type="button" id="aud-prev" class="btn">Prev</button><button type="button" id="aud-next" class="btn">Next</button></div>
        </div>`,
    });
  }
  if (pathname === "/__selftest__/bad-ux") {
    return `<!DOCTYPE html><html lang="id" data-admin-theme="light"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bad UX</title></head><body><h1 style="background:#ffffff;color:#e5e7eb">Low Contrast Text 🚨</h1><div style="width:1800px">Overflow</div><button></button></body></html>`;
  }
  if (pathname === "/__selftest__/uncaught-error") {
    return `<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Err</title></head><body><script>console.error("selftest-console-error"); throw new Error("selftest-uncaught-exception");</script></body></html>`;
  }
  return null;
}

export async function startStubServer({
  host = process.env.HOST || "127.0.0.1",
  port = process.env.PORT !== undefined ? Number(process.env.PORT) : 0,
  dataDir = process.env.LESSFILE_DATA_DIR || "",
  materialDir = process.env.LESSFILE_MATERIAL_DIR || "",
  dbPath = process.env.LESSFILE_DB_PATH || "",
} = {}) {
  if (Number.isNaN(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${process.env.PORT}`);
  }
  const siteData = loadSiteData({ dataDir, dbPath });
  const imgIndex = buildImageIndex(materialDir);

  const server = http.createServer((req, res) => {
    const baseHeaders = {
      "Cache-Control": "no-cache",
    };
    if (req.method !== "GET") {
      res.writeHead(501, { ...baseHeaders, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not implemented" }));
      return;
    }

    const rawUrl = req.url || "/";
    const rawPathOnly = rawUrl.split("?")[0];

    // Block raw traversal payloads before URL normalization
    if (
      rawPathOnly.includes("..") ||
      /%2e%2e/i.test(rawPathOnly) ||
      rawPathOnly.includes("\\")
    ) {
      res.writeHead(404, { ...baseHeaders, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawPathOnly);
    } catch {
      res.writeHead(404, { ...baseHeaders, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    // API endpoints
    if (decodedPath === "/api/site-data") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(siteData));
      return;
    }
    if (decodedPath === "/api/business") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ source: siteData.source, business: siteData.business }));
      return;
    }
    if (decodedPath === "/api/branches") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ source: siteData.source, branches: siteData.branches }));
      return;
    }
    if (decodedPath === "/api/menu") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ source: siteData.source, menu: siteData.menu }));
      return;
    }

    // /material/* endpoint
    if (decodedPath === "/material" || decodedPath === "/material/") {
      res.writeHead(404, { ...baseHeaders, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Image not found" }));
      return;
    }
    if (decodedPath.startsWith("/material/")) {
      const rest = decodedPath.slice("/material/".length);
      if (!rest || rest.includes("/")) {
        res.writeHead(404, { ...baseHeaders, "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Image not found" }));
        return;
      }
      const key = rest.toLowerCase();
      const stem = key.replace(/\.[a-z0-9]+$/, "");
      const candidate =
        imgIndex.get(key) ||
        imgIndex.get(stem) ||
        (/^\d+$/.test(stem) ? imgIndex.get(String(Number(stem))) || imgIndex.get(stem.padStart(4, "0")) : null);
      if (candidate && fs.existsSync(candidate)) {
        const ext = path.extname(candidate).toLowerCase();
        res.writeHead(200, { ...baseHeaders, "Content-Type": MIME_MAP[ext] || "image/webp" });
        fs.createReadStream(candidate).pipe(res);
        return;
      }
      res.writeHead(404, { ...baseHeaders, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Image not found" }));
      return;
    }

    // Self-test runtime & WASM artifacts
    if (decodedPath === "/assets/wasm/lessfile_wasm_bg.wasm") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "application/wasm" });
      res.end(WASM_BYTES);
      return;
    }
    if (decodedPath === "/assets/wasm/lessfile_wasm.js") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "application/javascript; charset=utf-8" });
      res.end("export default async function init() { return {}; }\n");
      return;
    }
    if (decodedPath === "/__selftest__/runtime.js") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "application/javascript; charset=utf-8" });
      res.end(STUB_RUNTIME_JS);
      return;
    }
    if (decodedPath === "/__selftest__/customer.css") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "text/css; charset=utf-8" });
      res.end(STUB_CUSTOMER_CSS);
      return;
    }
    if (decodedPath === "/__selftest__/admin.css") {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "text/css; charset=utf-8" });
      res.end(STUB_ADMIN_CSS);
      return;
    }

    // HTML fixture pages
    const pageHtml = getPageHtml(decodedPath);
    if (pageHtml !== null) {
      res.writeHead(200, { ...baseHeaders, "Content-Type": "text/html; charset=utf-8" });
      res.end(pageHtml);
      return;
    }

    // Static file lookup inside PROJECT_ROOT (for vendor/, assets/fonts/, data/*.txt, etc.)
    const rel = decodedPath.replace(/^\/+/, "");
    const resolved = path.resolve(PROJECT_ROOT, rel);
    if (!resolved.startsWith(PROJECT_ROOT + path.sep) || !fs.existsSync(resolved)) {
      res.writeHead(404, { ...baseHeaders, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      res.writeHead(404, { ...baseHeaders, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { ...baseHeaders, "Content-Type": MIME_MAP[ext] || "application/octet-stream" });
    fs.createReadStream(resolved).pipe(res);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const addr = server.address();
  return {
    server,
    port: addr.port,
    baseUrl: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${addr.port}`,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// CLI execution when spawned directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes("--sync-stub")) {
    runSyncStub(argv);
  } else {
    startStubServer()
      .then((srv) => {
        process.stdout.write(`LISTENING ${srv.baseUrl}\n`);
        process.on("SIGTERM", () => srv.close().then(() => process.exit(0)));
        process.on("SIGINT", () => srv.close().then(() => process.exit(0)));
      })
      .catch((err) => {
        process.stderr.write(`${err.message}\n`);
        process.exit(1);
      });
  }
}
