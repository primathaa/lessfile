#!/usr/bin/env node
/**
 * Generate RFC-4180 formula-safe CSV of all 46 menu products from data/lessfilemenu.txt
 * for importing into Google Sheets (Admin -> Barang -> Import CSV).
 *
 * Usage:
 *   node scripts/generate-products-csv.mjs [--out path/to/products.csv] [--stock 50]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const DEFAULT_MENU_PATH = path.join(PROJECT_ROOT, "data", "lessfilemenu.txt");

function stripInvisible(line) {
  return String(line || "")
    .replace(/[\u200B\uFEFF]/g, "")
    .trim();
}

function parsePriceIdr(token) {
  const cleaned = String(token || "")
    .trim()
    .toUpperCase()
    .replace(/[.,]/g, "");
  const kMatch = /(\d+)\s*K\b/.exec(cleaned);
  if (kMatch) return Number(kMatch[1]) * 1000;
  const numMatch = /(\d+)/.exec(cleaned);
  return numMatch ? Number(numMatch[1]) : 0;
}

function csvEscapeCell(value) {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function parseMenuToProductRows(menuText, defaultStock = 50) {
  const lines = String(menuText || "")
    .split(/\r?\n/)
    .map(stripInvisible)
    .filter(Boolean);

  const products = [];
  let currentCategory = "";
  let pendingGroup = null; // { name, price }

  for (const line of lines) {
    if (/^menu\s*:?$/i.test(line)) continue;
    if (/^upgrade ke paket/i.test(line)) continue;
    if (/^sudah termasuk/i.test(line)) continue;

    // Sub-item under pending group (e.g. "- Saus Keju Alakarte (0040)")
    if (line.startsWith("-") && pendingGroup) {
      const m = /^-\s*(.+?)\s*\((\d{1,4})\)\s*$/.exec(line);
      if (m) {
        products.push({
          code: m[2].padStart(4, "0"),
          name: m[1].trim(),
          category: currentCategory,
          variant: "Regular",
          price: pendingGroup.price,
          stock: defaultStock,
          status: "Aktif",
        });
      }
      continue;
    }

    pendingGroup = null;

    // Category heading (ALL CAPS with optional parenthetical badge, no em-dash price)
    const strippedParen = line.replace(/\s*\([^)]*\)\s*$/, "").trim();
    if (!/[—–]/.test(line) && !/\(\d{3,4}\)/.test(line) && strippedParen && /^[A-Z0-9\s\-]+$/.test(strippedParen)) {
      currentCategory = strippedParen;
      continue;
    }

    // Item line: "<Name> — <Right>"
    const dashMatch = /^(.+?)\s*[—–]\s*(.+)$/.exec(line);
    if (!dashMatch) continue;

    const rawName = dashMatch[1].replace(/\s*\([^)]*\)\s*$/, "").trim();
    const right = dashMatch[2].trim();

    // Pending group header like "All Sauce — 6K" (no code in parentheses)
    if (!/\(\d{1,4}\)/.test(right)) {
      pendingGroup = { name: rawName, price: parsePriceIdr(right) };
      continue;
    }

    const segments = right.split("|").map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      const codeMatch = /\((\d{1,4})\)/.exec(seg);
      if (!codeMatch) continue;
      const code = codeMatch[1].padStart(4, "0");
      const price = parsePriceIdr(seg);
      const beforePrice = seg
        .replace(/\(\d{1,4}\)/g, "")
        .replace(/\([^)]*\)/g, "")
        .replace(/\d+\s*K\b/gi, "")
        .trim();

      let variant = "Regular";
      if (/^original$/i.test(beforePrice)) variant = "Original";
      else if (/^spicy$/i.test(beforePrice)) variant = "Spicy";
      else if (beforePrice) variant = beforePrice;

      products.push({
        code,
        name: rawName,
        category: currentCategory,
        variant,
        price,
        stock: defaultStock,
        status: "Aktif",
      });
    }
  }

  return products;
}

export function serializeProductsCsv(products) {
  const headers = ["code", "name", "category", "variant", "price", "stock", "status"];
  const lines = [headers.join(",")];
  for (const p of products) {
    lines.push(headers.map((h) => csvEscapeCell(p[h])).join(","));
  }
  return lines.join("\n") + "\n";
}

// CLI entrypoint
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  let outPath = "";
  let stock = 50;
  let menuPath = DEFAULT_MENU_PATH;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out" && args[i + 1]) outPath = args[++i];
    else if (args[i] === "--stock" && args[i + 1]) stock = Math.max(0, parseInt(args[++i], 10) || 0);
    else if (args[i] === "--menu" && args[i + 1]) menuPath = args[++i];
  }

  const text = fs.readFileSync(menuPath, "utf8");
  const rows = parseMenuToProductRows(text, stock);
  const csv = serializeProductsCsv(rows);

  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, csv, "utf8");
    console.log(`Generated ${rows.length} products -> ${outPath}`);
  } else {
    process.stdout.write(csv);
  }
}
