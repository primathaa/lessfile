import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createGasEnv } from '../../../tests/backend/gas-harness.mjs';

const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const appRoot = resolve(__dirname, '../..');
const repoRoot = resolve(appRoot, '..');
const distDir = join(appRoot, 'dist');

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

async function startHybridTestServer(gasEnv) {
  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(parsedUrl.pathname);

    // Same-origin Apps Script v2 bridge so strict CSP connect-src 'self' runs unmodified
    if (pathname === '/lessfile/__gas_exec' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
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

    // Mimic GitHub Pages serving dist/404.html on unknown SPA deep-links
    const notFoundHtml = join(distDir, '404.html');
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(readFileSync(notFoundHtml));
  });

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const addr = server.address();
  return { server, port: addr.port };
}

async function main() {
  console.log('[E2E] 1. Building SPA with local same-origin GAS test bridge...');
  execFileSync('npm', ['run', 'build'], {
    cwd: appRoot,
    env: {
      ...process.env,
      VITE_API_URL: '/lessfile/__gas_exec',
    },
    stdio: 'inherit',
  });

  // Seed ephemeral in-memory Code.gs v2 instance with randomized test-only credentials
  const gas = createGasEnv();
  const ownerEmail = `owner.${crypto.randomBytes(4).toString('hex')}@test.local`;
  const ownerPassword = `Own_${crypto.randomBytes(8).toString('hex')}!9`;
  const staffEmail = `staff.${crypto.randomBytes(4).toString('hex')}@test.local`;
  const staffPassword = `Stf_${crypto.randomBytes(8).toString('hex')}!9`;

  gas.sandbox.setupInitialAdmin(ownerEmail, ownerPassword, 'Owner E2E');
  gas.sandbox.createAdminAccount(staffEmail, staffPassword, 'Staff E2E', 'staff');

  const ownerLogin = gas.callApi('/auth/login', 'POST', {
    email: ownerEmail,
    password: ownerPassword,
  });
  assert.equal(ownerLogin.ok, true);

  // Import all 46 official products into Code.gs Products sheet
  const csvOut = execFileSync(
    'node',
    [join(repoRoot, 'scripts/generate-products-csv.mjs')],
    { encoding: 'utf-8' },
  );
  const csvProducts = parseCsvRowsSimple(csvOut);
  assert.equal(csvProducts.length, 46);
  const impRes = gas.callApi(
    '/admin/products/import',
    'POST',
    { items: csvProducts },
    ownerLogin.token,
  );
  assert.equal(impRes.ok, true);
  assert.equal(impRes.imported, 46);

  // Create one public promo voucher in Announcements
  const annRes = gas.callApi(
    '/announcements',
    'POST',
    {
      title: 'Promo Hemat E2E',
      message: 'Potongan Rp 5.000 minimal belanja Rp 20.000',
      category: 'voucher',
      audience: 'all',
      voucher_code: 'SOLO5K',
      discount_type: 'fixed',
      discount_value: 5000,
      min_order: 20000,
      expires_at: '2099-12-31',
      active: true,
    },
    ownerLogin.token,
  );
  assert.equal(annRes.ok, true);

  const { server, port } = await startHybridTestServer(gas);
  const baseUrl = `http://127.0.0.1:${port}/lessfile`;

  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server'],
  });

  const cspViolations = [];
  const pageErrors = [];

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
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    console.log('[E2E] 2. Verifying Storefront catalog, Burger-only upgrade, cart, voucher & checkout...');
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });

    // B-01: Zero admin links on storefront
    const adminHrefCount = await page.locator('a[href*="admin"]').count();
    assert.equal(adminHrefCount, 0, 'Storefront must not expose any link to /admin');

    // Verify 46 official SKUs grouped into 22 unified grid cards + 9 dense addon rows
    const menuCardsCount = await page.locator('#catalog-section article').count();
    assert.equal(menuCardsCount, 22, 'Expected 22 unified menu cards across 4 main categories');

    // B-03: Burger upgrade buttons exist ONLY on the 4 Burger cards
    const cardUpgradeCount = await page
      .locator('#catalog-section article button[aria-pressed]')
      .count();
    assert.equal(cardUpgradeCount, 4, 'Only the 4 Chicken Burger cards may have +Paket upgrade');

    // Toggle upgrade on first Burger card (#0047 Brown Melt Burger 26K + 4K = 30K) and click Add
    const firstBurger = page.locator('#catalog-section article').first();
    await firstBurger.locator('button[aria-pressed]').click();
    await firstBurger.locator('button', { hasText: 'Tambah' }).click();

    // Navigate to /cart and apply voucher SOLO5K (30K - 5K = Rp 25.000)
    await page.goto(`${baseUrl}/cart`, { waitUntil: 'networkidle' });
    await page.locator('button', { hasText: 'SOLO5K' }).first().click();
    await page.waitForSelector('text=-Rp 5.000');
    await page.waitForSelector('text=Rp 25.000');

    // Intercept window.open so we verify WhatsApp ONLY opens on server success (B-06)
    await page.evaluate(() => {
      window.__openedUrls = [];
      window.open = (u) => {
        window.__openedUrls.push(String(u));
        return null;
      };
    });

    // Submit without required fields -> validation error, 0 WhatsApp opens
    await page.locator('button[type="submit"]').click();
    let opened = await page.evaluate(() => window.__openedUrls);
    assert.equal(opened.length, 0, 'WhatsApp must never open on validation/server failure');

    // Fill checkout form and submit -> records TX in Code.gs and opens wa.me with canonical total
    await page.locator('select').first().selectOption({ index: 1 });
    await page.locator('input[autocomplete="name"]').fill('Budi Pelanggan');
    await page.locator('input[autocomplete="tel"]').fill('081234567890');
    await page.locator('button[type="submit"]').click();

    await page.waitForSelector('text=Pesanan Berhasil Dicatat!');
    opened = await page.evaluate(() => window.__openedUrls);
    assert.equal(opened.length, 1, 'WhatsApp must open after server records transaction');
    assert.match(opened[0], /^https:\/\/wa\.me\/62\d+\?text=/);

    const orderIdText = (await page.locator('.font-mono.text-\\[16px\\]').textContent())?.trim();
    assert.ok(orderIdText && orderIdText.startsWith('TX-'), 'Canonical TX ID displayed');

    console.log('[E2E] 3. Verifying Guest Order Tracking & GitHub Pages 404 Deep-Link Fallback...');
    await page.goto(
      `${baseUrl}/lacak-pesanan?id=${encodeURIComponent(orderIdText)}&contact=081234567890`,
      { waitUntil: 'networkidle' },
    );
    await page.locator('button[type="submit"]').click();
    await page.waitForSelector('text=Budi Pelanggan');
    await page.waitForSelector('text=Proses');

    console.log('[E2E] 4. Verifying Member Registration, Welcome Voucher & Order History...');
    await page.goto(`${baseUrl}/akun/daftar`, { waitUntil: 'networkidle' });
    await page.locator('input[autocomplete="name"]').fill('Siti Member');
    await page.locator('input[autocomplete="username"]').fill('sitimember');
    await page.locator('input[autocomplete="email"]').fill('siti@example.com');
    await page.locator('input[autocomplete="tel"]').fill('081298765432');
    await page.locator('input[autocomplete="new-password"]').fill('Rahasia123!');
    await page.locator('button[type="submit"]').click();
    await page.waitForURL('**/lessfile/akun');

    // Privacy check: zero PII in localStorage member session
    const rawMemberSession = await page.evaluate(() =>
      window.localStorage.getItem('lessfile.member.session'),
    );
    assert.ok(rawMemberSession && !rawMemberSession.includes('siti@example.com'));

    console.log('[E2E] 5. Verifying Admin LoginSplit, 8 Modules, Stock Restore on Cancel & RBAC...');
    await page.goto(`${baseUrl}/admin/`, { waitUntil: 'networkidle' });
    const robotsContent = await page
      .locator('meta[name="robots"]')
      .getAttribute('content');
    assert.equal(robotsContent, 'noindex,nofollow');

    // Invalid password -> inline role="alert"
    await page.locator('input[type="email"]').fill(ownerEmail);
    await page.locator('input[type="password"]').fill('WrongPassword123');
    await page.locator('button[type="submit"]').click();
    await page.waitForSelector('[role="alert"]');

    // Valid Owner login -> success state -> redirects to /admin/dashboard
    await page.locator('input[type="password"]').fill(ownerPassword);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL('**/lessfile/admin/dashboard', { timeout: 10000 });
    await page.waitForSelector('canvas');

    // Verify admin token is in sessionStorage ONLY, never in localStorage
    const adminInLocal = await page.evaluate(() =>
      window.localStorage.getItem('lessfile.admin.session'),
    );
    const adminInSession = await page.evaluate(() =>
      window.sessionStorage.getItem('lessfile.admin.session'),
    );
    assert.equal(adminInLocal, null);
    assert.ok(adminInSession && adminInSession.includes('lfs_'));

    // Deep-link refresh on /lessfile/admin/uang via 404.html -> 404-init.js -> replaceState
    await page.goto(`${baseUrl}/admin/uang`, { waitUntil: 'networkidle' });
    await page.locator('table').getByText(orderIdText).waitFor({ state: 'visible' });

    // Cancel the order (Proses -> Batal) and verify stock of #0047 restored back to 50
    const cancelBtn = page.locator(
      `table button[aria-label*="Batalkan"][aria-label*="${orderIdText}"]`,
    );
    await cancelBtn.click();
    await page.locator('table').getByText('Batal').waitFor({ state: 'visible' });

    const prodCheck = gas.callApi('/products', 'GET');
    const burger47 = prodCheck.items.find((p) => p.code === '0047');
    assert.equal(burger47.stock, 50, 'Cancelling order must restore product stock once');

    // Visit remaining admin modules to ensure clean render
    for (const mod of ['barang', 'jam', 'user', 'pengumuman', 'pengaturan', 'audit']) {
      await page.goto(`${baseUrl}/admin/${mod}`, { waitUntil: 'networkidle' });
      const h1Text = await page.locator('h1').textContent();
      assert.ok(h1Text && h1Text.trim().length > 2, `Admin ${mod} rendered H1`);
    }

    console.log('[E2E] 6. Running 9-Viewport Responsive & Touch-Target Matrix (320px -> 1440px)...');
    const viewports = [
      { width: 320, height: 740 },
      { width: 360, height: 740 },
      { width: 390, height: 844 },
      { width: 430, height: 932 },
      { width: 768, height: 1024 },
      { width: 960, height: 900 },
      { width: 1024, height: 768 },
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
    ];

    const routesToAudit = [
      '/',
      '/cart',
      '/lacak-pesanan',
      '/admin/dashboard',
      '/admin/barang',
      '/admin/uang',
      '/admin/jam',
      '/admin/pengaturan',
      '/admin/audit',
    ];

    for (const route of routesToAudit) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      for (const vp of viewports) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(40);

        const metrics = await page.evaluate(() => {
          const docW = document.documentElement.scrollWidth;
          const bodyW = document.body.scrollWidth;
          const winW = window.innerWidth;

          const smallInputs = [];
          if (winW <= 768) {
            for (const el of document.querySelectorAll('input:not([type="checkbox"]):not([type="file"]), select, textarea')) {
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 || rect.height === 0) continue;
              const fs = Number.parseFloat(window.getComputedStyle(el).fontSize);
              if (fs < 16) smallInputs.push({ tag: el.tagName, fs });
            }
          }

          let minCalendarCellW = null;
          let minCalendarCellH = null;
          for (const btn of document.querySelectorAll('button[aria-label^="202"]')) {
            const r = btn.getBoundingClientRect();
            if (r.width > 0) {
              minCalendarCellW = minCalendarCellW === null ? r.width : Math.min(minCalendarCellW, r.width);
              minCalendarCellH = minCalendarCellH === null ? r.height : Math.min(minCalendarCellH, r.height);
            }
          }

          let firstCardWidth = null;
          const card = document.querySelector('#catalog-section article');
          if (card) {
            firstCardWidth = card.getBoundingClientRect().width;
          }

          let adminTitleWidth = null;
          const topbarH1 = document.querySelector('#admin-topbar h1');
          if (topbarH1) {
            adminTitleWidth = topbarH1.getBoundingClientRect().width;
          }

          return {
            docW,
            bodyW,
            winW,
            smallInputs,
            minCalendarCellW,
            minCalendarCellH,
            firstCardWidth,
            adminTitleWidth,
          };
        });

        assert.ok(
          metrics.docW <= metrics.winW && metrics.bodyW <= metrics.winW,
          `Overflow on ${route} at ${vp.width}x${vp.height}: docW=${metrics.docW}, bodyW=${metrics.bodyW}`,
        );
        assert.equal(
          metrics.smallInputs.length,
          0,
          `Inputs < 16px on ${route} at ${vp.width}px: ${JSON.stringify(metrics.smallInputs)}`,
        );

        if (route === '/' && vp.width === 1024 && metrics.firstCardWidth !== null) {
          assert.ok(
            metrics.firstCardWidth >= 300,
            `Expected 1024px catalog card >= 300px (D-04), got ${metrics.firstCardWidth}`,
          );
        }

        if (route === '/admin/jam' && vp.width === 320 && metrics.minCalendarCellW !== null) {
          assert.ok(
            metrics.minCalendarCellW >= 40 && metrics.minCalendarCellH >= 40,
            `Expected 320px calendar cell >= 40x40 (D-08), got ${metrics.minCalendarCellW}x${metrics.minCalendarCellH}`,
          );
        }

        if (route.startsWith('/admin/') && vp.width === 320 && metrics.adminTitleWidth !== null) {
          assert.ok(
            metrics.adminTitleWidth >= 120,
            `Expected 320px admin topbar title >= 120px (D-07), got ${metrics.adminTitleWidth}`,
          );
        }
      }
    }

    // Verify Toast positioning below 64px topbar (D-11) on /admin/pengaturan
    await page.goto(`${baseUrl}/admin/pengaturan`, { waitUntil: 'networkidle' });
    await page.locator('button', { hasText: 'Uji Koneksi' }).click();
    await page.waitForSelector('.ax-toast-stack-admin [role="status"]');
    const toastCheck = await page.evaluate(() => {
      const topbar = document.getElementById('admin-topbar').getBoundingClientRect();
      const toast = document
        .querySelector('.ax-toast-stack-admin [role="status"]')
        .getBoundingClientRect();
      return { topbarBottom: topbar.bottom, toastTop: toast.top };
    });
    assert.ok(
      toastCheck.toastTop >= toastCheck.topbarBottom + 8,
      `Toast must sit >=8px below admin topbar (D-11): topbarBottom=${toastCheck.topbarBottom}, toastTop=${toastCheck.toastTop}`,
    );

    // Also test LoginSplit container query at 320px & Staff RBAC (C-16) after signing out
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${baseUrl}/admin/dashboard`, { waitUntil: 'networkidle' });
    await page.locator('aside button', { hasText: 'Keluar' }).click();
    await page.waitForURL('**/lessfile/admin');

    await page.setViewportSize({ width: 320, height: 740 });
    await page.waitForTimeout(50);
    const login320 = await page.evaluate(() => {
      const visual = document.querySelector('.ax-login-split-visual');
      const form = document.querySelector('.ax-login-split-form');
      const vr = visual.getBoundingClientRect();
      const fr = form.getBoundingClientRect();
      return {
        docW: document.documentElement.scrollWidth,
        winW: window.innerWidth,
        visualHeight: vr.height,
        visualAboveForm: vr.top < fr.top,
      };
    });
    assert.ok(
      login320.docW <= login320.winW,
      `0px overflow on 320px LoginSplit (docW=${login320.docW}, winW=${login320.winW})`,
    );
    assert.ok(login320.visualAboveForm, 'LoginSplit visual stacks above form at <=511px (D-14)');
    assert.ok(
      login320.visualHeight <= 180.5,
      `LoginSplit visual max-height <= 180px, got ${login320.visualHeight}`,
    );

    // C-16: Login as Staff -> verify RBAC (no backup button, no delete tx button, owner notice on Audit)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('input[type="email"]').fill(staffEmail);
    await page.locator('input[type="password"]').fill(staffPassword);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL('**/lessfile/admin/dashboard', { timeout: 10000 });

    await page.goto(`${baseUrl}/admin/pengaturan`, { waitUntil: 'networkidle' });
    const staffBackupBtns = await page.locator('button', { hasText: 'Backup JSON' }).count();
    assert.equal(staffBackupBtns, 0, 'Staff must not see Owner JSON Backup button (C-16)');

    await page.goto(`${baseUrl}/admin/audit`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Akses Terbatas untuk Owner');

    assert.equal(cspViolations.length, 0, `CSP violations: ${cspViolations.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join('; ')}`);

    console.log('[E2E] ALL E2E FUNCTIONAL & 9-VIEWPORT RESPONSIVE CHECKS PASSED!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[E2E FAILED]', err);
  process.exit(1);
});
