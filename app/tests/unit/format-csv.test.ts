import { describe, expect, it } from 'vitest';
import { parseCsv, parseProductsCsv, sanitizeCsvCellForExport, serializeCsv } from '@/lib/csv';
import {
  computeVoucherDiscount,
  formatIdr,
  normalizeMenuCode,
  normalizePhone,
  validateEmail,
  validateUsername,
} from '@/lib/format';

describe('Domain formatters, normalizers, and formula-safe CSV', () => {
  it('normalizes 1-5 digit menu codes into 4-digit strings', () => {
    expect(normalizeMenuCode(1)).toBe('0001');
    expect(normalizeMenuCode('47')).toBe('0047');
    expect(normalizeMenuCode('00046')).toBe('0046');
    expect(normalizeMenuCode('9999')).toBe('9999');
    expect(normalizeMenuCode('0')).toBeNull();
    expect(normalizeMenuCode('10000')).toBeNull();
    expect(normalizeMenuCode('abc')).toBeNull();
  });

  it('normalizes Indonesian phone numbers and validates emails/usernames', () => {
    expect(normalizePhone('0895-3361-00187')).toBe('62895336100187');
    expect(normalizePhone('+62 812 3456 7890')).toBe('6281234567890');
    expect(normalizePhone('8123456789')).toBe('628123456789');
    expect(normalizePhone('12345')).toBeNull();

    expect(validateEmail('Member@Example.COM ')).toBe('member@example.com');
    expect(validateEmail('not-an-email')).toBeNull();

    expect(validateUsername('@Ayam_Solo.01')).toBe('ayam_solo.01');
    expect(validateUsername('a')).toBeNull();
  });

  it('formats IDR currency and computes fixed/percent voucher discounts', () => {
    expect(formatIdr(25000)).toBe('Rp 25.000');
    expect(formatIdr(0)).toBe('Rp 0');
    expect(formatIdr(-5000)).toBe('-Rp 5.000');

    expect(
      computeVoucherDiscount({ discount_type: 'fixed', discount_value: 5000 }, 26000),
    ).toBe(5000);
    expect(
      computeVoucherDiscount({ discount_type: 'fixed', discount_value: 50000 }, 26000),
    ).toBe(26000);
    expect(
      computeVoucherDiscount({ discount_type: 'percent', discount_value: 10 }, 25500),
    ).toBe(2550);
  });

  it('neutralizes CSV formula injection and parses valid + invalid product CSV rows', () => {
    expect(sanitizeCsvCellForExport('=CMD()')).toBe("'=CMD()");
    expect(sanitizeCsvCellForExport('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCellForExport(' -1+2')).toBe("' -1+2");
    expect(sanitizeCsvCellForExport('@IMPORTXML()')).toBe("'@IMPORTXML()");
    expect(sanitizeCsvCellForExport('Brown Melt Burger')).toBe('Brown Melt Burger');

    const csv = serializeCsv(
      ['code', 'name', 'category', 'variant', 'price', 'stock', 'status'],
      [
        ['0047', '=HYPERLINK("http://evil")', 'CHICKEN BURGER', '', 26000, 50, 'Aktif'],
        ['48', 'Magma, "Spicy" Burger', 'CHICKEN BURGER', 'Spicy', 23000, 40, 'Aktif'],
      ],
    );

    const parsedCells = parseCsv(csv);
    expect(parsedCells[1][1]).toBe('\'=HYPERLINK("http://evil")');
    expect(parsedCells[2][1]).toBe('Magma, "Spicy" Burger');

    const importSample = [
      'code,name,category,variant,price,stock,status',
      '47,Brown Melt Burger,CHICKEN BURGER BY LESSFILLE,,26000,50,Aktif',
      '0047,Duplicate Code,CHICKEN BURGER BY LESSFILLE,,26000,50,Aktif',
      'invalid,Bad Code,LESSFILLE EKONOMIS,,20000,10,Aktif',
      '0005,Original,LESSFILLE EKONOMIS,Original,-500,10,Aktif',
    ].join('\n');

    const res = parseProductsCsv(importSample);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].code).toBe('0047');
    expect(res.errors).toHaveLength(3);
    expect(res.errors.map((e) => e.row)).toEqual([3, 4, 5]);
  });
});
