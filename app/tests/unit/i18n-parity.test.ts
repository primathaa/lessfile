import { describe, expect, it } from 'vitest';
import idJson from '@/i18n/id.json';
import enJson from '@/i18n/en.json';

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, val] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      keys.push(...collectLeafKeys(val as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

function collectLeafValues(obj: Record<string, unknown>): string[] {
  const values: string[] = [];
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      values.push(...collectLeafValues(val as Record<string, unknown>));
    } else if (typeof val === 'string') {
      values.push(val);
    }
  }
  return values;
}

describe('i18n bilingual parity & copy hygiene (E-05, E-06, G-06)', () => {
  it('has 100% identical leaf keys between id.json and en.json', () => {
    const idKeys = collectLeafKeys(idJson as Record<string, unknown>);
    const enKeys = collectLeafKeys(enJson as Record<string, unknown>);

    const missingInEn = idKeys.filter((k) => !enKeys.includes(k));
    const missingInId = enKeys.filter((k) => !idKeys.includes(k));

    expect(missingInEn).toEqual([]);
    expect(missingInId).toEqual([]);
    expect(idKeys.length).toBeGreaterThan(250);
  });

  it('contains zero banned legacy strings, placeholder ellipses, or default credentials', () => {
    const allStrings = [
      ...collectLeafValues(idJson as Record<string, unknown>),
      ...collectLeafValues(enJson as Record<string, unknown>),
    ];

    const bannedPatterns = [
      /Astryx Ordering/i,
      /BUKA NOW/i,
      /Akses Default/i,
      /Default Access/i,
      /lessfille123/i,
      /admin@lessfille\.com/i,
      /ax-btn-ghost/i,
      /Penyimpanan Lokal/i,
      /Inisialisasi Sheet/i,
      /\.\.\./,
    ];

    for (const str of allStrings) {
      expect(str.trim().length).toBeGreaterThan(0);
      for (const pattern of bannedPatterns) {
        expect(str).not.toMatch(pattern);
      }
    }
  });
});
