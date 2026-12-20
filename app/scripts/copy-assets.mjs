import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(appRoot, '..');
const publicDir = join(appRoot, 'public');

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function normalizeFourDigitWebp(filename) {
  const match = /^0*(\d{1,5})\.webp$/i.exec(filename);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  if (!Number.isFinite(num) || num <= 0 || num > 9999) return null;
  return `${String(num).padStart(4, '0')}.webp`;
}

// 1. Copy official data files (menu & business info)
const dataSrc = join(repoRoot, 'data');
const dataDst = join(publicDir, 'data');
ensureDir(dataDst);
if (existsSync(dataSrc)) {
  for (const file of readdirSync(dataSrc)) {
    if (file.endsWith('.txt')) {
      copyFileSync(join(dataSrc, file), join(dataDst, file));
    }
  }
}

// 2. Copy menu WebP images & ensure normalized 4-digit aliases (e.g. 00046.webp -> 0046.webp)
const materialSrc = join(repoRoot, 'material');
const materialDst = join(publicDir, 'material');
ensureDir(materialDst);
if (existsSync(materialSrc)) {
  for (const file of readdirSync(materialSrc)) {
    if (!file.toLowerCase().endsWith('.webp')) continue;
    const srcPath = join(materialSrc, file);
    copyFileSync(srcPath, join(materialDst, file));
    const normalized = normalizeFourDigitWebp(file);
    if (normalized && normalized !== file) {
      copyFileSync(srcPath, join(materialDst, normalized));
    }
  }
}

// 3. Copy official brand logo & create optimized <200KB WebP hero banner
const imgDst = join(publicDir, 'img');
ensureDir(imgDst);
const logoSrc = join(repoRoot, 'assets', 'img', 'lessfille-logo.jpg');
if (existsSync(logoSrc)) {
  copyFileSync(logoSrc, join(imgDst, 'lessfille-logo.jpg'));
}

const heroSrc = join(repoRoot, 'assets', 'hero-banner.jpg');
const heroWebpDst = join(imgDst, 'hero-banner.webp');
if (existsSync(heroSrc)) {
  let converted = false;
  try {
    execFileSync(
      'python3',
      [
        '-c',
        `
from PIL import Image
img = Image.open(${JSON.stringify(heroSrc)}).convert("RGB")
if img.width > 1280:
    ratio = 1280.0 / img.width
    img = img.resize((1280, int(img.height * ratio)), Image.Resampling.LANCZOS)
img.save(${JSON.stringify(heroWebpDst)}, "WEBP", quality=78, method=6)
`,
      ],
      { stdio: 'ignore' },
    );
    converted = existsSync(heroWebpDst);
  } catch {
    converted = false;
  }

  if (!converted) {
    try {
      execFileSync('cwebp', ['-q', '78', '-resize', '1280', '0', heroSrc, '-o', heroWebpDst], {
        stdio: 'ignore',
      });
      converted = existsSync(heroWebpDst);
    } catch {
      converted = false;
    }
  }

  if (!converted) {
    copyFileSync(heroSrc, join(imgDst, 'hero-banner.jpg'));
  }
}

// 4. Copy self-hosted Plus Jakarta Sans Variable .woff2 files for strict font-src 'self'
const fontSrc = join(
  appRoot,
  'node_modules',
  '@fontsource-variable',
  'plus-jakarta-sans',
  'files',
);
const fontDst = join(publicDir, 'fonts', 'plus-jakarta-sans');
ensureDir(fontDst);
if (existsSync(fontSrc)) {
  for (const file of readdirSync(fontSrc)) {
    if (file.endsWith('.woff2') && file.includes('latin')) {
      copyFileSync(join(fontSrc, file), join(fontDst, file));
    }
  }
}
