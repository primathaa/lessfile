import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(appRoot, '..');
const publicDir = join(appRoot, 'public');

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function requireFile(path) {
  if (!existsSync(path)) {
    console.error(`copy-assets: required file missing: ${path}`);
    process.exit(1);
  }
}

// "00046.webp" -> "0046.webp" so image lookup by 4-digit menu code always resolves.
function normalizeFourDigitWebp(filename) {
  const match = /^0*(\d{1,5})\.webp$/i.exec(filename);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  if (!Number.isFinite(num) || num <= 0 || num > 9999) return null;
  return `${String(num).padStart(4, '0')}.webp`;
}

// 1. Official data files (menu + business profile)
const dataSrc = join(repoRoot, 'data');
const dataDst = join(publicDir, 'data');
requireFile(join(dataSrc, 'lessfilemenu.txt'));
requireFile(join(dataSrc, 'Chicken LessFille Solo.txt'));
ensureDir(dataDst);
for (const file of readdirSync(dataSrc)) {
  if (file.endsWith('.txt')) {
    copyFileSync(join(dataSrc, file), join(dataDst, file));
  }
}

// 2. Menu images named by menu code, plus normalized 4-digit aliases
const materialSrc = join(repoRoot, 'material');
const materialDst = join(publicDir, 'material');
requireFile(materialSrc);
ensureDir(materialDst);
for (const file of readdirSync(materialSrc)) {
  if (!file.toLowerCase().endsWith('.webp')) continue;
  const srcPath = join(materialSrc, file);
  copyFileSync(srcPath, join(materialDst, file));
  const normalized = normalizeFourDigitWebp(file);
  if (normalized && normalized !== file) {
    copyFileSync(srcPath, join(materialDst, normalized));
  }
}

// 3. Brand assets (official logo + AI-generated hero banner + voucher line-art, pre-optimized WebP)
const brandSrc = join(repoRoot, 'brand');
const imgDst = join(publicDir, 'img');
requireFile(join(brandSrc, 'lessfille-logo.jpg'));
requireFile(join(brandSrc, 'hero-banner.webp'));
ensureDir(imgDst);
copyFileSync(join(brandSrc, 'lessfille-logo.jpg'), join(imgDst, 'lessfille-logo.jpg'));
copyFileSync(join(brandSrc, 'hero-banner.webp'), join(imgDst, 'hero-banner.webp'));

const voucherSrc = join(brandSrc, 'vouchers');
const voucherDst = join(publicDir, 'assets', 'vouchers');
if (existsSync(voucherSrc)) {
  ensureDir(voucherDst);
  for (const file of readdirSync(voucherSrc)) {
    if (/\.(webp|png|svg)$/i.test(file)) {
      copyFileSync(join(voucherSrc, file), join(voucherDst, file));
    }
  }
}

// 4. Self-hosted Plus Jakarta Sans (.woff2) so CSP font-src 'self' holds
const fontSrc = join(
  appRoot,
  'node_modules',
  '@fontsource-variable',
  'plus-jakarta-sans',
  'files',
);
const fontDst = join(publicDir, 'fonts', 'plus-jakarta-sans');
requireFile(fontSrc);
ensureDir(fontDst);
for (const file of readdirSync(fontSrc)) {
  if (file.endsWith('.woff2') && file.includes('latin')) {
    copyFileSync(join(fontSrc, file), join(fontDst, file));
  }
}
