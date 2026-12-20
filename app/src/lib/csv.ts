import { normalizeMenuCode } from './format';
import type { ProductStatus } from './types';

export function sanitizeCsvCellForExport(
  value: string | number | boolean | null | undefined,
): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/^\s*[=+\-@]/.test(str) || str.startsWith('\t') || str.startsWith('\r')) {
    return `'${str}`;
  }
  return str;
}

function escapeCsvCell(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function serializeCsv(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
): string {
  const headerLine = headers.map((h) => escapeCsvCell(sanitizeCsvCellForExport(h))).join(',');
  const bodyLines = rows.map((row) =>
    row.map((cell) => escapeCsvCell(sanitizeCsvCellForExport(cell))).join(','),
  );
  return [headerLine, ...bodyLines].join('\r\n');
}

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell);
      currentCell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

export interface ProductCsvImportItem {
  code: string;
  name: string;
  category: string;
  variant: string;
  price: number;
  stock: number;
  status: ProductStatus;
}

export interface ProductCsvParseResult {
  items: ProductCsvImportItem[];
  errors: Array<{ row: number; message: string }>;
}

function stripLeadingFormulaQuote(s: string): string {
  const trimmed = s.trim();
  if (trimmed.startsWith("'") && /^'\s*\d+$/.test(trimmed)) {
    return trimmed.slice(1).trim();
  }
  return trimmed;
}

export function parseProductsCsv(csvText: string): ProductCsvParseResult {
  const table = parseCsv(csvText);
  if (table.length < 2) {
    return {
      items: [],
      errors: [{ row: 1, message: 'CSV minimal berisi baris header dan 1 baris data.' }],
    };
  }

  const rawHeaders = table[0].map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/^'+/, ''),
  );

  const idxCode = rawHeaders.findIndex((h) => h === 'code' || h === 'kode');
  const idxName = rawHeaders.findIndex((h) => h === 'name' || h === 'nama');
  const idxCategory = rawHeaders.findIndex((h) => h === 'category' || h === 'kategori');
  const idxVariant = rawHeaders.findIndex((h) => h === 'variant' || h === 'varian');
  const idxPrice = rawHeaders.findIndex((h) => h === 'price' || h === 'harga');
  const idxStock = rawHeaders.findIndex((h) => h === 'stock' || h === 'stok');
  const idxStatus = rawHeaders.findIndex((h) => h === 'status');

  if (idxCode < 0 || idxName < 0 || idxCategory < 0 || idxPrice < 0) {
    return {
      items: [],
      errors: [
        {
          row: 1,
          message: 'Header wajib memuat kolom: code, name, category, price (opsional: variant, stock, status).',
        },
      ],
    };
  }

  const items: ProductCsvImportItem[] = [];
  const errors: Array<{ row: number; message: string }> = [];
  const seenCodes = new Set<string>();

  for (let r = 1; r < table.length; r++) {
    const row = table[r];
    const rowNumber = r + 1;

    const rawCode = stripLeadingFormulaQuote(row[idxCode] ?? '');
    const code = normalizeMenuCode(rawCode);
    if (!code) {
      errors.push({ row: rowNumber, message: `Kode "${rawCode}" tidak valid (harus 1-9999).` });
      continue;
    }
    if (seenCodes.has(code)) {
      errors.push({ row: rowNumber, message: `Kode duplikat di file CSV: ${code}.` });
      continue;
    }

    const name = String(row[idxName] ?? '')
      .replace(/^'+/, '')
      .trim();
    if (!name || name.length > 120) {
      errors.push({ row: rowNumber, message: 'Nama produk wajib diisi (maks 120 karakter).' });
      continue;
    }

    const category = String(row[idxCategory] ?? '')
      .replace(/^'+/, '')
      .trim();
    if (!category || category.length > 80) {
      errors.push({ row: rowNumber, message: 'Kategori wajib diisi (maks 80 karakter).' });
      continue;
    }

    const variant =
      idxVariant >= 0
        ? String(row[idxVariant] ?? '')
            .replace(/^'+/, '')
            .trim()
            .slice(0, 60)
        : '';

    const rawPrice = stripLeadingFormulaQuote(row[idxPrice] ?? '');
    if (!/^\d+$/.test(rawPrice)) {
      errors.push({ row: rowNumber, message: `Harga "${rawPrice}" harus bilangan bulat >= 0.` });
      continue;
    }
    const price = Number.parseInt(rawPrice, 10);

    const rawStock = idxStock >= 0 ? stripLeadingFormulaQuote(row[idxStock] ?? '100') : '100';
    if (!/^\d+$/.test(rawStock)) {
      errors.push({ row: rowNumber, message: `Stok "${rawStock}" harus bilangan bulat >= 0.` });
      continue;
    }
    const stock = Number.parseInt(rawStock, 10);

    const rawStatus =
      idxStatus >= 0
        ? String(row[idxStatus] ?? 'Aktif')
            .replace(/^'+/, '')
            .trim()
        : 'Aktif';
    const status: ProductStatus =
      rawStatus.toLowerCase() === 'nonaktif' || rawStatus.toLowerCase() === 'inactive'
        ? 'Nonaktif'
        : 'Aktif';

    seenCodes.add(code);
    items.push({
      code,
      name,
      category,
      variant,
      price,
      stock,
      status,
    });
  }

  return { items, errors };
}

export function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
