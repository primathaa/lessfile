import type { AnnouncementItem } from './types';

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
  ann: Pick<AnnouncementItem, 'discount_type' | 'discount_value'>,
  subtotal: number,
): number {
  const dVal = Math.max(0, Number(ann.discount_value) || 0);
  if (dVal <= 0 || subtotal <= 0) return 0;
  if (ann.discount_type === 'percent') {
    const pct = Math.min(100, Math.max(0, dVal));
    return Math.min(subtotal, Math.floor((subtotal * pct) / 100));
  }
  return Math.min(subtotal, dVal);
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
