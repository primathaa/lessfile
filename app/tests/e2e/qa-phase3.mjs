import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createGasEnv } from '../../../tests/backend/gas-harness.mjs';

const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const appRoot = resolve(__dirname, '../..');
const repoRoot = resolve(appRoot, '..');
const distDir = join(appRoot, 'dist');
const evidenceDir = join(appRoot, 'qa-evidence');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const VIEWPORTS = [
  { width: 320, height: 740 },
  { width: 360, height: 740 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
  { width: 960, height: 900 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];

function parseCsvRowsSimple(csvText) {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  const items = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = [];
    let cur = '';
    let inQ = false;
    for (let c = 0; c < lines[i].length; c++) {
      const ch = lines[i][c];
      if (inQ) {
        if (ch === '"' && lines[i][c + 1] === '"') {
          cur += '"';
          c++;
        } else if (ch === '"') {
          inQ = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === ',') {
        cols.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = (cols[idx] ?? '').replace(/^'+/, '');
    });
    items.push({
      code: obj.code,
      name: obj.name,
      category: obj.category,
      variant: obj.variant,
      price: Number.parseInt(obj.price, 10),
      stock: Number.parseInt(obj.stock || '50', 10),
      status: obj.status || 'Aktif',
    });
  }
  return items;
}

async function startQaServer(gasEnv, apiCallLog) {
  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(parsedUrl.pathname);

    if (pathname === '/lessfile/__gas_exec' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          apiCallLog.push({
            at: Date.now(),
            endpoint: parsed.endpoint,
            method: parsed.method,
            hasToken: Boolean(parsed.token),
          });
        } catch {
          // Ignore malformed log parse
        }
        const out = gasEnv.sandbox.doPost({ postData: { contents: body } });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(out.getContent());
      });
      return;
    }

    if (!pathname.startsWith('/lessfile')) {
      res.writeHead(302, { Location: '/lessfile/' });
      res.end();
      return;
    }

    let relPath = pathname.slice('/lessfile'.length);
    if (!relPath || relPath === '/') relPath = '/index.html';
    if (relPath === '/admin' || relPath === '/admin/') relPath = '/admin/index.html';
    if (relPath === '/kasir' || relPath === '/kasir/') relPath = '/kasir/index.html';

    const safeRel = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const candidate = join(distDir, safeRel);

    if (existsSync(candidate) && statSync(candidate).isFile()) {
      const ext = extname(candidate).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      });
      res.end(readFileSync(candidate));
      return;
    }

    const indexCandidate = join(candidate, 'index.html');
    if (existsSync(indexCandidate) && statSync(indexCandidate).isFile()) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(readFileSync(indexCandidate));
      return;
    }

    const notFoundHtml = join(distDir, '404.html');
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(readFileSync(notFoundHtml));
  });

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  return { server, port: server.address().port };
}

async function auditCurrentPageAcrossViewports(page, routeName, reportRows) {
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(35);

    const metrics = await page.evaluate(() => {
      const docW = document.documentElement.scrollWidth;
      const bodyW = document.body.scrollWidth;
      const winW = window.innerWidth;

      const h1Count = document.querySelectorAll('h1').length;

      const unlabeledIconBtns = [];
      for (const btn of document.querySelectorAll('button')) {
        const r = btn.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const text = (btn.textContent || '').trim();
        const aria = btn.getAttribute('aria-label') || btn.getAttribute('aria-labelledby');
        if (!text && !aria) {
          unlabeledIconBtns.push(btn.outerHTML.slice(0, 80));
        }
      }

      const undersizedTouch = [];
      if (winW <= 430) {
        for (const el of document.querySelectorAll('button:not([disabled]), a[href]')) {
          if (el.classList.contains('ax-skip-link')) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          // Inline text links inside paragraphs are exempt if not standalone controls, check buttons & nav links
          const isInlineAnchor =
            el.tagName === 'A' && style.display === 'inline' && !el.closest('nav, header');
          if (isInlineAnchor) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.height < 39.5 || r.width < 39.5) {
            undersizedTouch.push({
              tag: el.tagName,
              label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30),
              w: Math.round(r.width * 10) / 10,
              h: Math.round(r.height * 10) / 10,
            });
          }
        }
      }

      const smallInputs = [];
      if (winW <= 768) {
        for (const el of document.querySelectorAll(
          'input:not([type="checkbox"]):not([type="file"]), select, textarea',
        )) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const fs = Number.parseFloat(window.getComputedStyle(el).fontSize);
          if (fs < 16) smallInputs.push({ tag: el.tagName, fs });
        }
      }

      return {
        docW,
        bodyW,
        winW,
        h1Count,
        unlabeledIconBtns,
        undersizedTouch,
        smallInputs,
      };
    });

    assert.ok(
      metrics.docW <= metrics.winW && metrics.bodyW <= metrics.winW,
      `[D-01] Page overflow on ${routeName} @ ${vp.width}x${vp.height}: docW=${metrics.docW}, bodyW=${metrics.bodyW}`,
    );
    assert.equal(
      metrics.h1Count,
      1,
      `[E-09] Expected exactly 1 H1 on ${routeName} @ ${vp.width}px, got ${metrics.h1Count}`,
    );
    assert.equal(
      metrics.unlabeledIconBtns.length,
      0,
      `[E-09] Unlabeled icon buttons on ${routeName}: ${JSON.stringify(metrics.unlabeledIconBtns)}`,
    );
    assert.equal(
      metrics.smallInputs.length,
      0,
      `[D-10] Inputs < 16px on ${routeName} @ ${vp.width}px: ${JSON.stringify(metrics.smallInputs)}`,
    );
    assert.equal(
      metrics.undersizedTouch.length,
      0,
      `[D-09] Touch targets < 40x40 on ${routeName} @ ${vp.width}px: ${JSON.stringify(metrics.undersizedTouch)}`,
    );

    reportRows.push({
      route: routeName,
      viewport: `${vp.width}x${vp.height}`,
      overflowPx: Math.max(0, metrics.docW - metrics.winW, metrics.bodyW - metrics.winW),
      h1Count: metrics.h1Count,
      pass: true,
    });
  }
}

async function main() {
  mkdirSync(evidenceDir, { recursive: true });
  mkdirSync(join(evidenceDir, 'screenshots'), { recursive: true });

  console.log('[Phase 3 QA] 1. Building production candidate with same-origin GAS v2 bridge...');
  execFileSync('npm', ['run', 'build'], {
    cwd: appRoot,
    env: {
      ...process.env,
      VITE_API_URL: '/lessfile/__gas_exec',
    },
    stdio: 'inherit',
  });

  const gas = createGasEnv();
  const apiCallLog = [];

  const ownerEmail = `owner.${crypto.randomBytes(4).toString('hex')}@qa.local`;
  const ownerPwd = `Own_${crypto.randomBytes(8).toString('hex')}!8`;
  const newOwnerPwd = `OwnNew_${crypto.randomBytes(8).toString('hex')}!9`;
  const staffEmail = `staff.${crypto.randomBytes(4).toString('hex')}@qa.local`;
  const staffPwd = `Stf_${crypto.randomBytes(8).toString('hex')}!8`;

  gas.sandbox.setupInitialAdmin(ownerEmail, ownerPwd, 'Owner QA');
  gas.sandbox.createAdminAccount(staffEmail, staffPwd, 'Staff QA', 'staff');

  const ownerLogin = gas.callApi('/auth/login', 'POST', {
    email: ownerEmail,
    password: ownerPwd,
  });
  assert.equal(ownerLogin.ok, true);

  const csvOut = execFileSync(
    'node',
    [join(repoRoot, 'scripts/generate-products-csv.mjs')],
    { encoding: 'utf-8' },
  );
  const products46 = parseCsvRowsSimple(csvOut);
  // Set stock of #0048 Magma Burger to 1 to test out-of-stock & stock-exhaustion protection
  const item48 = products46.find((p) => p.code === '0048');
  item48.stock = 1;
  gas.callApi('/admin/products/import', 'POST', { items: products46 }, ownerLogin.token);

  // Create announcement containing XSS test strings + public voucher
  const xssPayload = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';
  const annRes = gas.callApi(
    '/announcements',
    'POST',
    {
      title: `Promo Aman ${xssPayload}`,
      message: `Gunakan kode QA5K untuk diskon Rp 5.000 ${xssPayload}`,
      category: 'voucher',
      audience: 'all',
      voucher_code: 'QA5K',
      discount_type: 'fixed',
      discount_value: 5000,
      min_order: 20000,
      expires_at: '2099-12-31',
      active: true,
    },
    ownerLogin.token,
  );
  assert.equal(annRes.ok, true);

  // Open all default outlets in QA harness (using close_time_override so QA passes 24/7 regardless of WIB hour)
  for (const outletId of ['colomadu', 'kartasura', 'baturan']) {
    const openRes = gas.callApi(
      `/outlets/${outletId}/open`,
      'POST',
      { close_time_override: '23:59' },
      ownerLogin.token,
    );
    assert.equal(openRes.ok, true);
  }

  const { server, port } = await startQaServer(gas, apiCallLog);
  const baseUrl = `http://127.0.0.1:${port}/lessfile`;

  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server'],
  });

  const cspViolations = [];
  const pageErrors = [];
  const asset404s = [];
  const viewportAuditRows = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    page.on('console', (msg) => {
      const text = msg.text();
      if (
        msg.type() === 'error' &&
        text.includes('Content Security Policy') &&
        !text.includes("'frame-ancestors' is ignored when delivered via a <meta>")
      ) {
        cspViolations.push(text);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      // Ignore intentional 404 from SPA deep-link fallback HTML routes; track static assets
      const url = res.url();
      if (
        res.status() === 404 &&
        /\.(webp|jpg|jpeg|png|woff2|css|js|txt|json)(\?|$)/i.test(url)
      ) {
        asset404s.push(url);
      }
    });

    // A-21: Seed legacy keys before boot & verify theme-init.js + cleanupLegacyStorage wipe them
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__seeded_legacy')) {
        window.localStorage.setItem('lessfile_sheets_db_v1', '{"secret":1}');
        window.localStorage.setItem('lessfile_admin_session', 'lf_forged');
        window.localStorage.setItem('lessfile_user_session', 'lfu_forged');
        window.localStorage.setItem('lessfile_api_base', 'https://evil.invalid');
        window.localStorage.setItem('lessfile_cache_v2::products', 'stale');
        window.sessionStorage.setItem('__seeded_legacy', '1');
      }
    });

    console.log('[Phase 3 QA] 2. Auditing Guest Storefront Routes across 9 Viewports + XSS/Voucher/Theme...');
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });

    const remainingLegacyKeys = await page.evaluate(() => [
      window.localStorage.getItem('lessfile_sheets_db_v1'),
      window.localStorage.getItem('lessfile_admin_session'),
      window.localStorage.getItem('lessfile_user_session'),
      window.localStorage.getItem('lessfile_api_base'),
      window.localStorage.getItem('lessfile_cache_v2::products'),
    ]);
    assert.deepEqual(remainingLegacyKeys, [null, null, null, null, null], '[A-21] Legacy keys wiped');

    // Open Notifications Drawer -> verify XSS payload rendered literally & Escape closes Sheet (A-23, E-08)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('button[aria-label="Pengumuman dan voucher"]').last().click();
    await page.waitForSelector('text=QA5K');
    const xssExecuted = await page.evaluate(() => window.__xss);
    assert.equal(xssExecuted, undefined, '[A-23] XSS payload must never execute');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(60);

    // B-13: Toggle ID -> EN and Dark mode -> reload -> verify persistence
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.waitForSelector('text=Choose Your Favorites');
    await page.locator('button[aria-label*="theme"]').last().click();
    let darkAttr = await page.evaluate(() =>
      document.documentElement.getAttribute('data-astryx-colors'),
    );
    assert.equal(darkAttr, 'Dark', '[B-13] Dark theme attribute set on <html>');
    await page.reload({ waitUntil: 'networkidle' });
    darkAttr = await page.evaluate(() =>
      document.documentElement.getAttribute('data-astryx-colors'),
    );
    assert.equal(darkAttr, 'Dark', '[B-13] Dark theme persisted across reload');
    // Switch back to ID & Light for consistent Indonesian label selectors
    await page.getByRole('button', { name: 'ID', exact: true }).click();
    await page.locator('button[aria-label*="tema"]').last().click();
    await page.waitForTimeout(300);

    // Screenshot storefront desktop & mobile
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(evidenceDir, 'screenshots/storefront-1280.png') });
    await page.setViewportSize({ width: 320, height: 740 });
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(evidenceDir, 'screenshots/storefront-320.png') });

    // Audit guest routes across all 9 viewports: /, /cart, /lacak-pesanan, /akun/masuk, /akun/daftar
    for (const guestRoute of ['/', '/cart', '/lacak-pesanan', '/akun/masuk', '/akun/daftar']) {
      await page.goto(`${baseUrl}${guestRoute}`, { waitUntil: 'networkidle' });
      await auditCurrentPageAcrossViewports(page, guestRoute, viewportAuditRows);
    }

    // B-14: Verify legacy storefront routes redirect cleanly
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${baseUrl}/cart/index.html`, { waitUntil: 'networkidle' });
    assert.ok(page.url().endsWith('/lessfile/cart'), '[B-14] /cart/index.html -> /cart');

    // Cross-route Desktop Sidebar Category Navigation (/lacak-pesanan -> LESSFILLE EKONOMIS)
    await page.goto(`${baseUrl}/lacak-pesanan`, { waitUntil: 'networkidle' });
    await page.locator('aside nav button', { hasText: 'LESSFILLE EKONOMIS' }).click();
    await page.waitForSelector('#catalog-section');
    assert.ok(
      page.url().includes('category=LESSFILLE%20EKONOMIS'),
      `Expected ?category=LESSFILLE%20EKONOMIS in URL, got ${page.url()}`,
    );
    const activeEkonomisSidebar = await page
      .locator('aside nav button', { hasText: 'LESSFILLE EKONOMIS' })
      .getAttribute('data-active');
    assert.equal(activeEkonomisSidebar, 'true', 'LESSFILLE EKONOMIS sidebar item must be active');
    const activeEkonomisPill = await page
      .locator('.ax-pill-rail button[aria-pressed]', { hasText: 'LESSFILLE EKONOMIS' })
      .getAttribute('aria-pressed');
    assert.equal(activeEkonomisPill, 'true', 'LESSFILLE EKONOMIS pill must be pressed');

    // Desktop & Mobile Cabang active state + #cabang hash sync + scrollspy return to Menu
    await page.goto(`${baseUrl}/lacak-pesanan`, { waitUntil: 'networkidle' });
    await page.locator('aside nav button', { hasText: 'Cabang' }).click();
    await page.waitForSelector('#branches-section');
    assert.ok(page.url().endsWith('#cabang'), `Expected #cabang hash, got ${page.url()}`);
    assert.equal(
      await page.locator('aside nav button', { hasText: 'Cabang' }).getAttribute('data-active'),
      'true',
      'Desktop Cabang nav must be active',
    );

    // Tablet (768px) 5-tab Cabang active state + #cabang hash sync + scrollspy return to Menu (proves Tablet untouched!)
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const tabletNav = page.locator('nav[aria-label="Tablet Navigation"]');
    assert.equal(
      await tabletNav.locator('a', { hasText: 'Menu' }).getAttribute('data-active'),
      'true',
      'Tablet Menu nav must be active at top',
    );
    await tabletNav.locator('button', { hasText: 'Cabang' }).click();
    await page.waitForTimeout(120);
    assert.ok(page.url().endsWith('#cabang'), `Tablet Cabang click must set #cabang, got ${page.url()}`);
    assert.equal(
      await tabletNav.locator('button', { hasText: 'Cabang' }).getAttribute('data-active'),
      'true',
      'Tablet Cabang nav must be active after clicking Cabang',
    );
    await page.waitForTimeout(1100);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    assert.equal(
      await tabletNav.locator('a', { hasText: 'Menu' }).getAttribute('data-active'),
      'true',
      'Scrollspy must return active state to Menu when scrolling back up on Tablet',
    );
    assert.ok(!page.url().endsWith('#cabang'), 'Scrollspy must clear #cabang hash at top');
    // Verify mobile-only 2x2 category grid is strictly hidden on Tablet (>= 768px)
    assert.equal(
      await page.locator('section[aria-label="Kategori Populer"]').isVisible(),
      false,
      'Mobile 2x2 visual category grid must remain hidden at 768px Tablet',
    );

    // Mobile (< 768px) Native UI checks: 4-tab sliding capsule nav, 2x2 visual category grid, horizontal list cards, detail sheet
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const mobileNav = page.locator('nav[aria-label="Mobile Navigation"]');
    const slidingPill = mobileNav.locator('[data-testid="mobile-nav-sliding-pill"]');
    assert.equal(await mobileNav.locator('a').count(), 4, 'Mobile bottom nav must have exactly 4 tabs');
    assert.equal(
      await mobileNav.locator('a', { hasText: 'Beranda' }).getAttribute('data-active'),
      'true',
      'Mobile Beranda tab must be active at top',
    );
    await page.waitForTimeout(100);
    assert.equal(
      await slidingPill.getAttribute('data-active-index'),
      '0',
      'Sliding pill must sit at index 0 for Beranda',
    );
    assert.equal(
      await page.locator('section[aria-label="Kategori Populer"]').isVisible(),
      true,
      'Mobile 2x2 visual category grid must be visible at 390px',
    );
    await mobileNav.locator('a', { hasText: 'Menu' }).click();
    await page.waitForTimeout(380);
    assert.equal(
      await mobileNav.locator('a', { hasText: 'Menu' }).getAttribute('data-active'),
      'true',
      'Mobile Menu tab must become active when tapping Menu',
    );
    assert.equal(
      await slidingPill.getAttribute('data-active-index'),
      '1',
      'Sliding pill must physically slide to index 1 for Menu',
    );
    const pillTransformAtMenu = await slidingPill.evaluate(
      (el) => window.getComputedStyle(el).transform,
    );
    assert.ok(
      pillTransformAtMenu && pillTransformAtMenu !== 'none',
      `Sliding pill must apply GPU transform translate3d when at index 1, got ${pillTransformAtMenu}`,
    );

    // Capture Mobile Dark Mode screenshot (with sliding pill active on Menu) & restore Light mode
    await page.locator('header.md\\:hidden button[aria-label*="tema"]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(evidenceDir, 'screenshots/mobile-home-dark-390.png') });
    await page.locator('header.md\\:hidden button[aria-label*="tema"]').click();
    await page.waitForTimeout(250);

    // Tap first horizontal mobile menu card -> opens full-bleed detail sheet with Upgrade Paket toggle
    const firstMobileMenuBtn = page
      .locator('#catalog-section [role="listitem"] button[aria-label^="Lihat detail"]')
      .first();
    await firstMobileMenuBtn.click();
    const detailDialog = page.locator('[role="dialog"]');
    await detailDialog.waitFor({ state: 'visible' });
    await detailDialog.getByRole('switch').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(evidenceDir, 'screenshots/mobile-detail-sheet-390.png') });
    await detailDialog.locator('button[aria-label="Kembali"]').click();
    await page.waitForTimeout(320);
    await page.locator('#catalog-section').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(evidenceDir, 'screenshots/mobile-catalog-390.png') });
    await page.setViewportSize({ width: 1280, height: 800 });

    // B-05, B-07: Add item #0048 (stock 1) + #0047 (26K), test voucher sync across Inspector/Drawer/Sheet/Cart
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const burgerCards = page.locator('#catalog-section article');
    await burgerCards.nth(0).locator('button', { hasText: 'Tambah' }).click(); // #0047 26K
    await burgerCards.nth(1).locator('button', { hasText: 'Tambah' }).click(); // #0048 23K (stock 1)

    // Apply voucher QA5K inside 1280px Right Cart Inspector
    const inspector = page.locator('aside[aria-label="Keranjang Pesanan"]');
    await inspector.locator('input').fill('QA5K');
    await inspector.locator('button', { hasText: 'Terapkan' }).click();
    await inspector.getByText('-Rp 5.000').first().waitFor({ state: 'visible' });

    // Resize to 1024px -> open Tablet Cart Drawer -> verify QA5K & -Rp 5.000 synced!
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.locator('button', { hasText: 'Keranjang (2)' }).click();
    await page.locator('[role="dialog"]').getByText('-Rp 5.000').first().waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');

    // Resize to 390px -> open Mobile Floating Cart Bar -> verify QA5K & -Rp 5.000 synced!
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('button', { hasText: 'Lihat Keranjang' }).click();
    await page.locator('[role="dialog"]').getByText('-Rp 5.000').first().waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');

    // Simulate concurrent exhaustion of #0048 on server BEFORE customer submits /cart -> verify 409 blocks WhatsApp (B-07)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${baseUrl}/cart`, { waitUntil: 'networkidle' });
    const item48Row = gas
      .callApi('/admin/products', 'GET', {}, ownerLogin.token)
      .items.find((p) => p.code === '0048');
    gas.callApi(
      `/admin/products/${item48Row.id}`,
      'PUT',
      { stock: 0 },
      ownerLogin.token,
    );

    await page.evaluate(() => {
      window.__waOpens = 0;
      window.open = () => {
        window.__waOpens += 1;
        return null;
      };
    });
    await page.locator('select').first().selectOption({ index: 1 });
    await page.locator('input[autocomplete="name"]').fill(`Rina ${xssPayload}`);
    await page.locator('input[autocomplete="tel"]').fill('081311112222');
    await page.locator('button[type="submit"]').click();
    await page.waitForSelector('[role="alert"]');
    assert.equal(
      await page.evaluate(() => window.__waOpens),
      0,
      '[B-07] 409 Out-of-stock must NOT open WhatsApp',
    );

    // Restore stock & submit checkout -> succeeds & opens WhatsApp once
    gas.callApi(
      `/admin/products/${item48Row.id}`,
      'PUT',
      { stock: 10 },
      ownerLogin.token,
    );
    await page.locator('button[type="submit"]').click();
    await page.waitForSelector('text=Pesanan Berhasil Dicatat!');
    assert.equal(await page.evaluate(() => window.__waOpens), 1, '[B-06] Checkout opens WA');

    console.log('[Phase 3 QA] 3. Auditing Member Portal Routes across 9 Viewports + Personal Voucher Isolation...');
    // Register Member A via 2-step OTP UI -> verify OTP step + personal voucher isolation (B-12)
    await page.goto(`${baseUrl}/akun/daftar`, { waitUntil: 'networkidle' });
    await page.locator('input[autocomplete="name"]').fill('Member Satu');
    await page.locator('input[autocomplete="username"]').fill('membersatu');
    await page.locator('input[autocomplete="email"]').fill('satu@qa.local');
    await page.locator('input[autocomplete="tel"]').fill('081322223333');
    await page.locator('input[autocomplete="new-password"]').fill('MemberPass1!');
    await page.locator('button[type="submit"]').click();
    await page.locator('input[autocomplete="one-time-code"]').waitFor({ state: 'visible' });
    const qaOtp = gas.extractOtpFromEmail(gas.sentEmails[gas.sentEmails.length - 1]);
    assert.match(qaOtp, /^\d{6}$/, '[Tahap 2] OTP email sent and contains 6-digit code');
    await page.locator('input[autocomplete="one-time-code"]').fill(qaOtp);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL('**/lessfile/akun');

    // Audit authenticated member routes across all viewports: /akun, /akun/alamat, /akun/riwayat
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/akun`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(evidenceDir, 'screenshots/mobile-profile-390.png') });
    for (const memberRoute of ['/akun', '/akun/alamat', '/akun/riwayat']) {
      await page.goto(`${baseUrl}${memberRoute}`, { waitUntil: 'networkidle' });
      await auditCurrentPageAcrossViewports(page, memberRoute, viewportAuditRows);
    }

    // Create personal voucher VIPONLY for satu@qa.local; verify guest/member2 does NOT see VIPONLY
    gas.callApi(
      '/announcements',
      'POST',
      {
        title: 'Khusus Member Satu',
        message: 'Voucher VIPONLY',
        category: 'voucher',
        audience: 'specific',
        target_emails: 'satu@qa.local',
        voucher_code: 'VIPONLY',
        discount_type: 'fixed',
        discount_value: 7000,
        min_order: 10000,
        expires_at: '2099-12-31',
        active: true,
      },
      ownerLogin.token,
    );
    const guestAnns = gas.callApi('/announcements', 'GET');
    assert.equal(
      guestAnns.items.some((a) => a.voucher && a.voucher.code === 'VIPONLY'),
      false,
      '[A-06/B-12] Personal voucher hidden from guest/other users',
    );

    console.log('[Phase 3 QA] 4. Auditing Admin Login + All 8 Admin Modules across 9 Viewports...');
    // First audit /admin (signed-out LoginSplit) across all 9 viewports!
    await page.goto(`${baseUrl}/admin/`, { waitUntil: 'networkidle' });
    await auditCurrentPageAcrossViewports(page, '/admin', viewportAuditRows);
    await page.setViewportSize({ width: 320, height: 740 });
    await page.screenshot({ path: join(evidenceDir, 'screenshots/admin-login-320.png') });

    // Sign in as Owner
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('input[type="email"]').fill(ownerEmail);
    await page.locator('input[type="password"]').fill(ownerPwd);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL('**/lessfile/admin/dashboard', { timeout: 10000 });
    await page.waitForSelector('canvas');
    await page.screenshot({ path: join(evidenceDir, 'screenshots/admin-dashboard-1280.png') });

    // Legacy admin redirect check: /admin/home.html -> /admin/dashboard
    await page.goto(`${baseUrl}/admin/home.html`, { waitUntil: 'networkidle' });
    assert.ok(page.url().endsWith('/lessfile/admin/dashboard'), '[B-14] /admin/home.html redirect');

    // Audit all 8 authenticated Admin routes across all 9 viewports (8 * 9 = 72 checks!)
    const adminRoutes = [
      '/admin/dashboard',
      '/admin/barang',
      '/admin/uang',
      '/admin/jam',
      '/admin/user',
      '/admin/pengumuman',
      '/admin/pengaturan',
      '/admin/audit',
    ];
    for (const admRoute of adminRoutes) {
      await page.goto(`${baseUrl}${admRoute}`, { waitUntil: 'networkidle' });
      await auditCurrentPageAcrossViewports(page, admRoute, viewportAuditRows);
    }

    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(`${baseUrl}/admin/jam`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: join(evidenceDir, 'screenshots/admin-jam-320.png') });

    console.log('[Phase 3 QA] 5. Verifying Admin Visibility Pause, Password Relogin, Logout Order & 401 No-Fallback...');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${baseUrl}/admin/dashboard`, { waitUntil: 'networkidle' });

    // C-04 / F-06: Simulate hidden tab and fast-forward interval callback check
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const logLenBeforeHiddenWait = apiCallLog.length;
    await page.waitForTimeout(1200);
    assert.equal(
      apiCallLog.length,
      logLenBeforeHiddenWait,
      '[C-04] Zero background requests while document.visibilityState is hidden',
    );
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
    });

    // C-13: Change Owner Password -> forced relogin -> old password fails -> new password succeeds!
    await page.goto(`${baseUrl}/admin/pengaturan`, { waitUntil: 'networkidle' });
    const pwdInputs = page.locator('input[type="password"]');
    await pwdInputs.nth(0).fill(ownerPwd);
    await pwdInputs.nth(1).fill(newOwnerPwd);
    await pwdInputs.nth(2).fill(newOwnerPwd);
    await page.locator('button', { hasText: 'Perbarui Password' }).click();
    await page.waitForURL('**/lessfile/admin?reason=password_changed');

    // Login with new password
    await page.locator('input[type="email"]').fill(ownerEmail);
    await page.locator('input[type="password"]').fill(newOwnerPwd);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL('**/lessfile/admin/dashboard', { timeout: 10000 });

    // A-22: Manual logout sends POST /auth/logout with token BEFORE clearing sessionStorage
    const beforeLogoutIdx = apiCallLog.length;
    await page.locator('aside button', { hasText: 'Keluar' }).click();
    await page.waitForURL('**/lessfile/admin');
    const logoutCalls = apiCallLog
      .slice(beforeLogoutIdx)
      .filter((c) => c.endpoint === '/auth/logout');
    assert.equal(logoutCalls.length, 1, '[A-22] POST /auth/logout called on manual logout');
    assert.equal(logoutCalls[0].hasToken, true, '[A-22] Token attached before clearing session');

    // A-21: Forged/expired session in sessionStorage -> 401 -> cleared & redirected without local fallback
    await page.evaluate(() => {
      window.sessionStorage.setItem(
        'lessfile.admin.session',
        JSON.stringify({
          token: 'lfs_invalidtoken.invalidsig',
          admin: { id: 'ADM-001', email: 'x@x.local', name: 'X', role: 'owner', updated_at: '' },
          expires_at: '2099-01-01T00:00:00.000Z',
        }),
      );
    });
    await page.goto(`${baseUrl}/admin/barang`, { waitUntil: 'networkidle' });
    await page.waitForURL('**/lessfile/admin**');
    const clearedInvalid = await page.evaluate(() =>
      window.sessionStorage.getItem('lessfile.admin.session'),
    );
    assert.equal(clearedInvalid, null, '[A-21] Invalid session cleared on 401 without local fallback');

    assert.equal(asset404s.length, 0, `[B-01/G-03] 0 broken static assets, got: ${asset404s.join(', ')}`);
    assert.equal(cspViolations.length, 0, `[A-23/G-04] 0 CSP violations, got: ${cspViolations.join('; ')}`);
    assert.equal(pageErrors.length, 0, `0 uncaught page errors, got: ${pageErrors.join('; ')}`);
    assert.equal(
      viewportAuditRows.length,
      17 * VIEWPORTS.length,
      `Expected ${17 * VIEWPORTS.length} route×viewport audit rows (17 routes × ${VIEWPORTS.length} viewports), got ${viewportAuditRows.length}`,
    );

    const summaryReport = {
      generatedAt: new Date().toISOString(),
      totalRouteViewportChecks: viewportAuditRows.length,
      routesAudited: 17,
      viewportsAudited: VIEWPORTS.map((v) => `${v.width}x${v.height}`),
      cspViolations: cspViolations.length,
      pageErrors: pageErrors.length,
      asset404s: asset404s.length,
      xssExecuted: false,
      allPassed: true,
    };
    writeFileSync(
      join(evidenceDir, 'qa-report.json'),
      JSON.stringify(summaryReport, null, 2),
      'utf-8',
    );

    console.log(
      `[Phase 3 QA] SUCCESS! ${viewportAuditRows.length}/${17 * VIEWPORTS.length} route×viewport checks + security/functional assertions PASSED!`,
    );
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[Phase 3 QA FAILED]', err);
  process.exit(1);
});
