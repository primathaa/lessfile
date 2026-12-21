import type { AnnouncementItem, VoucherStatus } from './types';

export const UPGRADE_COMBO_PRICE_IDR = 4000;

const idrFormatter = new Intl.NumberFormat('id-ID', {
  maximumFractionDigits: 0,
});

export function formatIdr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  if (safe < 0) {
    return `-Rp ${idrFormatter.format(Math.abs(safe))}`;
  }
  return `Rp ${idrFormatter.format(safe)}`;
}

export function todayJakartaYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Evaluates whether the outlet is currently open in Asia/Jakarta (WIB) time
 * against a configured range like "10:00 - 21:30 WIB" or "10:00–22:00".
 */
export function isStoreOpenNowWib(
  openHours: string | null | undefined,
  now: Date = new Date(),
): boolean {
  const raw = String(openHours ?? '').trim();
  const match = /(\d{1,2})\s*[:.]\s*(\d{2})\s*[–—-]\s*(\d{1,2})\s*[:.]\s*(\d{2})/.exec(raw);
  if (!match) return true;

  const startH = Number.parseInt(match[1], 10);
  const startM = Number.parseInt(match[2], 10);
  const endH = Number.parseInt(match[3], 10);
  const endM = Number.parseInt(match[4], 10);

  if (
    startH < 0 ||
    startH > 23 ||
    startM < 0 ||
    startM > 59 ||
    endH < 0 ||
    endH > 24 ||
    endM < 0 ||
    endM > 59 ||
    (endH === 24 && endM > 0)
  ) {
    return true;
  }

  const startMin = startH * 60 + startM;
  const endMin = endH * 60 + endM;
  if (startMin === endMin) return true;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hourVal = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10) % 24;
  const minVal = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
  const nowMin = hourVal * 60 + minVal;

  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  // Overnight window (e.g. 18:00 - 02:00)
  return nowMin >= startMin || nowMin < endMin;
}

export function formatJakartaDateTime(iso: string, locale: 'id' | 'en' = 'id'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatJakartaDate(ymdOrIso: string, locale: 'id' | 'en' = 'id'): string {
  if (!ymdOrIso) return '—';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(ymdOrIso)
    ? new Date(`${ymdOrIso}T00:00:00+07:00`)
    : new Date(ymdOrIso);
  if (Number.isNaN(d.getTime())) return ymdOrIso;
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function normalizeMenuCode(val: string | number | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!/^\d{1,5}$/.test(s)) return null;
  const num = Number.parseInt(s, 10);
  if (!Number.isFinite(num) || num <= 0 || num > 9999) return null;
  return String(num).padStart(4, '0');
}

export function normalizePhone(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let digits = s.replace(/\D+/g, '');
  if (!digits) return null;
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  }
  if (digits.length < 9 || digits.length > 15) return null;
  return digits;
}

export function validateEmail(raw: string | null | undefined): string | null {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s || s.length > 120) return null;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s)) return null;
  return s;
}

export function validateUsername(raw: string | null | undefined): string | null {
  const s = String(raw ?? '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
  if (!s) return null;
  if (!/^[a-z0-9][a-z0-9._-]{1,31}$/.test(s)) return null;
  return s;
}

export function isUpgradeEligibleCategory(category: string): boolean {
  return String(category ?? '')
    .toUpperCase()
    .includes('BURGER');
}

export function computeVoucherDiscount(
  ann: Pick<AnnouncementItem, 'discount_type' | 'discount_value' | 'max_discount'>,
  subtotal: number,
): number {
  const dVal = Math.max(0, Number(ann.discount_value) || 0);
  if (dVal <= 0 || subtotal <= 0) return 0;
  if (ann.discount_type === 'percent') {
    const pct = Math.min(100, Math.max(0, dVal));
    let raw = Math.floor((subtotal * pct) / 100);
    const maxDisc = Math.max(0, Number(ann.max_discount) || 0);
    if (maxDisc > 0) {
      raw = Math.min(raw, maxDisc);
    }
    return Math.min(subtotal, raw);
  }
  return Math.min(subtotal, dVal);
}

/**
 * Parses voucher expires_at in Asia/Jakarta (WIB) time.
 * Supports "YYYY-MM-DD" (valid until 23:59:59 WIB), "YYYY-MM-DD HH:mm" / "YYYY-MM-DDTHH:mm", or ISO-8601.
 */
export function parseExpiresAtWibMs(raw: string | null | undefined): number | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const ms = Date.parse(`${s}T23:59:59+07:00`);
    return Number.isNaN(ms) ? null : ms;
  }
  const dtMatch = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (dtMatch) {
    const sec = dtMatch[4] ?? '59';
    const ms = Date.parse(`${dtMatch[1]}T${dtMatch[2]}:${dtMatch[3]}:${sec}+07:00`);
    return Number.isNaN(ms) ? null : ms;
  }
  const isoMs = Date.parse(s);
  return Number.isNaN(isoMs) ? null : isoMs;
}

export function isVoucherExpiredWib(
  raw: string | null | undefined,
  now: Date | number = Date.now(),
): boolean {
  const expMs = parseExpiresAtWibMs(raw);
  if (expMs === null) return false;
  const nowMs = typeof now === 'number' ? now : now.getTime();
  return nowMs > expMs;
}

export function resolveVoucherStatus(
  ann: Pick<
    AnnouncementItem,
    'active' | 'voucher_status' | 'expires_at' | 'max_uses' | 'used_count'
  >,
  now: Date | number = Date.now(),
): VoucherStatus {
  const raw = String(ann.voucher_status ?? '').trim().toLowerCase();
  const maxUses = Math.max(0, Number(ann.max_uses) || 0);
  const usedCount = Math.max(0, Number(ann.used_count) || 0);
  if (raw === 'habis' || (maxUses > 0 && usedCount >= maxUses)) return 'Habis';
  if (!ann.active || raw === 'nonaktif' || raw === 'inactive') return 'Nonaktif';
  if (raw === 'kadaluarsa' || isVoucherExpiredWib(ann.expires_at, now)) return 'Kadaluarsa';
  return 'Aktif';
}

export function formatVoucherExpiry(raw: string | null | undefined, locale: 'id' | 'en' = 'id'): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return formatJakartaDate(s, locale);
  }
  const ms = parseExpiresAtWibMs(s);
  if (ms === null) return s;
  return `${formatJakartaDateTime(new Date(ms).toISOString(), locale)} WIB`;
}

export function formatVoucherHighlight(
  discountType: 'fixed' | 'percent',
  discountValue: number,
): { main: string; suffix: string } {
  const val = Math.max(0, Math.round(Number(discountValue) || 0));
  if (discountType === 'percent') {
    return { main: `${Math.min(100, val)}%`, suffix: 'OFF' };
  }
  if (val >= 1000 && val % 1000 === 0) {
    return { main: `Rp${val / 1000}K`, suffix: 'OFF' };
  }
  return { main: formatIdr(val).replace(' ', ''), suffix: 'OFF' };
}

export type VoucherValidationError =
  | 'notFound'
  | 'expired'
  | 'quotaExhausted'
  | 'alreadyUsed'
  | 'notEligible'
  | 'minOrder';

export interface VoucherEvaluationResult {
  code: string;
  discountIdr: number;
  announcement: AnnouncementItem | null;
  errorReason: VoucherValidationError | null;
  minOrderRequired: number;
}

export function evaluateVoucherRules(
  announcements: AnnouncementItem[],
  opts: {
    code: string;
    subtotal: number;
    isMemberSignedIn: boolean;
    redeemedCodes?: ReadonlySet<string> | string[];
    now?: Date | number;
  },
): VoucherEvaluationResult | null {
  const code = String(opts.code ?? '').trim().toUpperCase();
  if (!code) return null;

  const redeemedSet = new Set(
    Array.from(opts.redeemedCodes ?? [], (c) => c.trim().toUpperCase()),
  );

  if (redeemedSet.has(code)) {
    return {
      code,
      discountIdr: 0,
      announcement: null,
      errorReason: 'alreadyUsed',
      minOrderRequired: 0,
    };
  }

  const matches = announcements.filter(
    (a) => String(a.voucher_code ?? '').trim().toUpperCase() === code,
  );
  if (matches.length === 0) {
    return {
      code,
      discountIdr: 0,
      announcement: null,
      errorReason: 'notFound',
      minOrderRequired: 0,
    };
  }

  const nowMs =
    typeof opts.now === 'number' ? opts.now : opts.now ? opts.now.getTime() : Date.now();

  for (const ann of matches) {
    const maxUses = Math.max(0, Number(ann.max_uses) || 0);
    const usedCount = Math.max(0, Number(ann.used_count) || 0);
    if (
      String(ann.voucher_status ?? '').toLowerCase() === 'habis' ||
      (maxUses > 0 && usedCount >= maxUses)
    ) {
      return {
        code,
        discountIdr: 0,
        announcement: ann,
        errorReason: 'quotaExhausted',
        minOrderRequired: 0,
      };
    }
    if (!ann.active) continue;
    if (isVoucherExpiredWib(ann.expires_at, nowMs)) {
      return {
        code,
        discountIdr: 0,
        announcement: ann,
        errorReason: 'expired',
        minOrderRequired: 0,
      };
    }
    if (ann.audience === 'specific' && !opts.isMemberSignedIn) {
      return {
        code,
        discountIdr: 0,
        announcement: ann,
        errorReason: 'notEligible',
        minOrderRequired: 0,
      };
    }
    const minOrder = Math.max(0, Number(ann.min_order) || 0);
    if (opts.subtotal < minOrder) {
      return {
        code,
        discountIdr: 0,
        announcement: ann,
        errorReason: 'minOrder',
        minOrderRequired: minOrder,
      };
    }
    const discountIdr = computeVoucherDiscount(ann, opts.subtotal);
    return {
      code,
      discountIdr,
      announcement: ann,
      errorReason: null,
      minOrderRequired: minOrder,
    };
  }

  return {
    code,
    discountIdr: 0,
    announcement: null,
    errorReason: 'notFound',
    minOrderRequired: 0,
  };
}

export function menuImageSrc(code: string): string {
  const norm = normalizeMenuCode(code) ?? '0001';
  return `${import.meta.env.BASE_URL}material/${norm}.webp`;
}

export function generateClientOrderId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ord_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `ord_${Date.now()}_${rand}`;
}
