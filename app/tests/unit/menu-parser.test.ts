import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { flattenParsedMenu, parseBusinessTxt, parseMenuTxt } from '@/lib/menu-parser';

const repoRoot = resolve(process.cwd(), '..');

describe('Official data file parsers', () => {
  it('parses all 46 menu items across 5 categories from data/lessfilemenu.txt', () => {
    const rawMenu = readFileSync(resolve(repoRoot, 'data/lessfilemenu.txt'), 'utf-8');
    const categories = parseMenuTxt(rawMenu);

    expect(categories).toHaveLength(5);
    expect(categories.map((c) => c.key)).toEqual([
      'burger',
      'ekonomis',
      'reguler',
      'alacarte',
      'addon',
    ]);

    expect(categories[0].items).toHaveLength(4);
    expect(categories[0].upgradeEligible).toBe(true);
    expect(categories[0].badge).toBe('Best Seller');

    expect(categories[1].items).toHaveLength(11);
    expect(categories[1].upgradeEligible).toBe(false);

    expect(categories[2].items).toHaveLength(11);
    expect(categories[2].badge).toBe('Jaminan Puas');
    expect(categories[2].upgradeEligible).toBe(false);

    expect(categories[3].items).toHaveLength(11);
    expect(categories[3].upgradeEligible).toBe(false);

    expect(categories[4].items).toHaveLength(9);
    expect(categories[4].isDenseList).toBe(true);
    expect(categories[4].upgradeEligible).toBe(false);

    const all = flattenParsedMenu(categories);
    expect(all).toHaveLength(46);

    const codes = new Set(all.map((i) => i.code));
    expect(codes.size).toBe(46);
    for (const item of all) {
      expect(item.code).toMatch(/^\d{4}$/);
      expect(item.price).toBeGreaterThanOrEqual(3000);
    }
  });

  it('parses business profile, 2 package tiers, and 3 official branches from Chicken LessFille Solo.txt', () => {
    const rawBiz = readFileSync(
      resolve(repoRoot, 'data/Chicken LessFille Solo.txt'),
      'utf-8',
    );
    const biz = parseBusinessTxt(rawBiz);

    expect(biz.intro).toContain('LessFille');
    expect(biz.packages).toHaveLength(2);
    expect(biz.packages[0].name).toBe('Paket Ekonomis');
    expect(biz.packages[1].name).toBe('Paket Reguler');
    expect(biz.branches).toHaveLength(3);
    for (const br of biz.branches) {
      expect(br.name.length).toBeGreaterThan(2);
      expect(br.mapUrl).toMatch(/^https:\/\//);
    }
    expect(biz.contacts.email).toContain('@');
  });
});
