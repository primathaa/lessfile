import { describe, expect, it } from 'vitest';
import {
  computeVoucherDiscount,
  evaluateVoucherRules,
  formatVoucherHighlight,
  isVoucherExpiredWib,
  parseExpiresAtWibMs,
  resolveVoucherStatus,
} from '@/lib/format';
import type { AnnouncementItem } from '@/lib/types';

function makeVoucher(overrides: Partial<AnnouncementItem> = {}): AnnouncementItem {
  return {
    id: 'ANN-TEST',
    title: 'Promo Ayam Boneless',
    message: 'Hemat spesial Solo Raya',
    category: 'voucher',
    audience: 'all',
    voucher_code: 'HEMAT5K',
    discount_type: 'fixed',
    discount_value: 5000,
    max_discount: 0,
    min_order: 20000,
    max_uses: 10,
    used_count: 0,
    per_user_limit: 1,
    expires_at: '2099-12-31 23:59',
    terms: 'Berlaku 1x per pelanggan',
    active: true,
    created_at: '2026-12-20T08:00:00+07:00',
    ...overrides,
  };
}

describe('Voucher validation, expiry (WIB), quota, single-use, and discount caps', () => {
  it('computes fixed and percent discounts with max_discount cap and subtotal clamp', () => {
    expect(computeVoucherDiscount({ discount_type: 'fixed', discount_value: 5000 }, 30000)).toBe(5000);
    expect(computeVoucherDiscount({ discount_type: 'fixed', discount_value: 5000 }, 3000)).toBe(3000);
    expect(computeVoucherDiscount({ discount_type: 'percent', discount_value: 25 }, 40000)).toBe(10000);
    // 50% of 60,000 = 30,000 -> capped at 10,000
    expect(
      computeVoucherDiscount(
        { discount_type: 'percent', discount_value: 50, max_discount: 10000 },
        60000,
      ),
    ).toBe(10000);
    // 10% of 30,000 = 3,000 -> below cap 10,000
    expect(
      computeVoucherDiscount(
        { discount_type: 'percent', discount_value: 10, max_discount: 10000 },
        30000,
      ),
    ).toBe(3000);
  });

  it('parses and evaluates WIB expiry timestamps accurately', () => {
    const ymdMs = parseExpiresAtWibMs('2026-12-25');
    expect(ymdMs).toBe(Date.parse('2026-12-25T23:59:59+07:00'));

    const exactMs = parseExpiresAtWibMs('2026-12-25 14:30');
    expect(exactMs).toBe(Date.parse('2026-12-25T14:30:59+07:00'));

    const beforeDeadline = new Date('2026-12-25T14:30:00+07:00');
    const afterDeadline = new Date('2026-12-25T14:31:00+07:00');
    expect(isVoucherExpiredWib('2026-12-25 14:30', beforeDeadline)).toBe(false);
    expect(isVoucherExpiredWib('2026-12-25 14:30', afterDeadline)).toBe(true);
    expect(isVoucherExpiredWib('', afterDeadline)).toBe(false);
  });

  it('resolves effective status: Aktif, Kadaluarsa, Habis, Nonaktif', () => {
    const now = new Date('2026-12-21T12:00:00+07:00');
    expect(resolveVoucherStatus(makeVoucher(), now)).toBe('Aktif');
    expect(resolveVoucherStatus(makeVoucher({ active: false }), now)).toBe('Nonaktif');
    expect(resolveVoucherStatus(makeVoucher({ expires_at: '2026-12-21 11:00' }), now)).toBe('Kadaluarsa');
    expect(resolveVoucherStatus(makeVoucher({ max_uses: 5, used_count: 5 }), now)).toBe('Habis');
    expect(resolveVoucherStatus(makeVoucher({ active: false, voucher_status: 'Habis' }), now)).toBe('Habis');
  });

  it('rejects expired, minOrder, quotaExhausted, alreadyUsed, notEligible, and notFound', () => {
    const now = new Date('2026-12-21T12:00:00+07:00');
    const vouchers: AnnouncementItem[] = [
      makeVoucher({
        id: 'V1',
        voucher_code: 'HEMAT5K',
        min_order: 25000,
        discount_type: 'fixed',
        discount_value: 5000,
      }),
      makeVoucher({
        id: 'V2',
        voucher_code: 'EXPIRED',
        expires_at: '2026-12-20 23:59',
      }),
      makeVoucher({
        id: 'V3',
        voucher_code: 'HABIS',
        max_uses: 1,
        used_count: 1,
      }),
      makeVoucher({
        id: 'V4',
        voucher_code: 'VIPONLY',
        audience: 'specific',
      }),
      makeVoucher({
        id: 'V5',
        voucher_code: 'PCT50',
        discount_type: 'percent',
        discount_value: 50,
        max_discount: 12000,
        min_order: 20000,
      }),
    ];

    // Valid fixed voucher
    const okFixed = evaluateVoucherRules(vouchers, {
      code: 'hemat5k',
      subtotal: 30000,
      isMemberSignedIn: false,
      now,
    });
    expect(okFixed?.errorReason).toBeNull();
    expect(okFixed?.discountIdr).toBe(5000);

    // Valid percent voucher capped by max_discount
    const okPct = evaluateVoucherRules(vouchers, {
      code: 'PCT50',
      subtotal: 50000,
      isMemberSignedIn: false,
      now,
    });
    expect(okPct?.errorReason).toBeNull();
    expect(okPct?.discountIdr).toBe(12000);

    // minOrder rejected
    const minErr = evaluateVoucherRules(vouchers, {
      code: 'HEMAT5K',
      subtotal: 19000,
      isMemberSignedIn: false,
      now,
    });
    expect(minErr?.errorReason).toBe('minOrder');
    expect(minErr?.minOrderRequired).toBe(25000);

    // Expired rejected
    const expErr = evaluateVoucherRules(vouchers, {
      code: 'EXPIRED',
      subtotal: 50000,
      isMemberSignedIn: false,
      now,
    });
    expect(expErr?.errorReason).toBe('expired');

    // Quota exhausted rejected
    const quotaErr = evaluateVoucherRules(vouchers, {
      code: 'HABIS',
      subtotal: 50000,
      isMemberSignedIn: false,
      now,
    });
    expect(quotaErr?.errorReason).toBe('quotaExhausted');

    // Already redeemed (single-use) rejected even after removed from announcements
    const usedErr = evaluateVoucherRules([], {
      code: 'HEMAT5K',
      subtotal: 50000,
      isMemberSignedIn: false,
      redeemedCodes: new Set(['HEMAT5K']),
      now,
    });
    expect(usedErr?.errorReason).toBe('alreadyUsed');

    // Specific audience requires member sign-in
    const memberErr = evaluateVoucherRules(vouchers, {
      code: 'VIPONLY',
      subtotal: 50000,
      isMemberSignedIn: false,
      now,
    });
    expect(memberErr?.errorReason).toBe('notEligible');

    // Unknown code
    const missingErr = evaluateVoucherRules(vouchers, {
      code: 'UNKNOWN99',
      subtotal: 50000,
      isMemberSignedIn: true,
      now,
    });
    expect(missingErr?.errorReason).toBe('notFound');
  });

  it('formats ticket card discount highlights cleanly', () => {
    expect(formatVoucherHighlight('percent', 50)).toEqual({ main: '50%', suffix: 'OFF' });
    expect(formatVoucherHighlight('fixed', 10000)).toEqual({ main: 'Rp10K', suffix: 'OFF' });
    expect(formatVoucherHighlight('fixed', 5000)).toEqual({ main: 'Rp5K', suffix: 'OFF' });
    expect(formatVoucherHighlight('fixed', 2500)).toEqual({ main: 'Rp2.500', suffix: 'OFF' });
  });
});
