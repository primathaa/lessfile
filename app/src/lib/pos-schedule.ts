import type { OrderLifecycleStatus, OutletOperationalStatus } from './types';

export interface OutletDefaultSpec {
  outlet_id: string;
  name: string;
  open_time: string;
  close_time: string;
}

export const DEFAULT_OUTLET_CATALOG: readonly OutletDefaultSpec[] = [
  {
    outlet_id: 'colomadu',
    name: 'LessFille 1 – Colomadu',
    open_time: '10:00',
    close_time: '22:00',
  },
  {
    outlet_id: 'kartasura',
    name: 'LessFille 2 – Kartasura',
    open_time: '10:00',
    close_time: '22:00',
  },
  {
    outlet_id: 'baturan',
    name: 'LessFille 3 – Baturan',
    open_time: '10:00',
    close_time: '22:00',
  },
] as const;

export const ORDER_CONFIRM_TIMEOUT_MS = 5 * 60 * 1000;
export const ORDER_EXTEND_DURATION_MS = 3 * 60 * 1000;
export const ORDER_EXTEND_GRACE_MS = 60 * 1000;
export const ORDER_EXTEND_MAX_COUNT = 1;

export const VALID_ORDER_LIFECYCLE_TRANSITIONS: Readonly<
  Record<OrderLifecycleStatus, readonly OrderLifecycleStatus[]>
> = {
  pending_confirmation: ['confirmed', 'cancelled'],
  confirmed: ['cooking', 'cancelled'],
  cooking: ['ready', 'cancelled'],
  ready: ['completed'],
  completed: [],
  cancelled: [],
  expired: [],
};

export interface ParsedHhMm {
  hours: number;
  minutes: number;
  totalMinutes: number;
  formatted: string;
}

export interface WibDateParts {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
  totalMinutes: number;
  ymd: string;
}

export interface OutletScheduleInput {
  open_time: string;
  close_time: string;
  session_open_until?: string | null;
  is_holiday?: boolean;
  holiday_date?: string | null;
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export function parseHhMm(raw: string | null | undefined): ParsedHhMm | null {
  const s = String(raw ?? '').trim();
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  return {
    hours,
    minutes,
    totalMinutes: hours * 60 + minutes,
    formatted: `${m[1]}:${m[2]}`,
  };
}

export function getWibDateParts(epochMs: number): WibDateParts {
  const wib = new Date(epochMs + WIB_OFFSET_MS);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  const hours = wib.getUTCHours();
  const minutes = wib.getUTCMinutes();
  const mm = month < 10 ? `0${month}` : String(month);
  const dd = day < 10 ? `0${day}` : String(day);
  return {
    year,
    month,
    day,
    hours,
    minutes,
    totalMinutes: hours * 60 + minutes,
    ymd: `${year}-${mm}-${dd}`,
  };
}

/**
 * Evaluates whether `nowMs` (in WIB / Asia/Jakarta) falls inside the regular
 * schedule window. Supports both normal (`10:00`–`22:00`) and overnight
 * (`10:00`–`03:00` next day) operating schedules.
 */
export function isWithinOutletSchedule(
  openTime: string,
  closeTime: string,
  nowMs: number = Date.now(),
): boolean {
  const open = parseHhMm(openTime);
  const close = parseHhMm(closeTime);
  if (!open || !close) return false;
  if (open.totalMinutes === close.totalMinutes) return true;
  const wib = getWibDateParts(nowMs);
  if (open.totalMinutes < close.totalMinutes) {
    return wib.totalMinutes >= open.totalMinutes && wib.totalMinutes < close.totalMinutes;
  }
  return wib.totalMinutes >= open.totalMinutes || wib.totalMinutes < close.totalMinutes;
}

/**
 * Computes the next automatic closing timestamp (`session_open_until`) in ISO UTC
 * corresponding to `closeTime` (or `overrideCloseTime`) in WIB. Automatically rolls
 * to the next WIB calendar day when the closing time is earlier than or equal to `nowMs`.
 */
export function computeSessionOpenUntil(
  closeTime: string,
  nowMs: number = Date.now(),
  overrideCloseTime?: string | null,
): string | null {
  const target = parseHhMm(overrideCloseTime ? overrideCloseTime : closeTime);
  if (!target) return null;
  const wib = getWibDateParts(nowMs);
  let candidateMs =
    Date.UTC(wib.year, wib.month - 1, wib.day, target.hours, target.minutes, 0, 0) - WIB_OFFSET_MS;
  if (candidateMs <= nowMs) {
    candidateMs += 24 * 60 * 60 * 1000;
  }
  return new Date(candidateMs).toISOString();
}

export function computeOutletEffectiveStatus(
  input: OutletScheduleInput,
  nowMs: number = Date.now(),
): OutletOperationalStatus {
  const wib = getWibDateParts(nowMs);
  const holidayDate = String(input.holiday_date ?? '').trim();
  if (Boolean(input.is_holiday) && (!holidayDate || holidayDate === wib.ymd)) {
    return 'holiday';
  }
  const openUntilMs = input.session_open_until ? Date.parse(input.session_open_until) : NaN;
  if (Number.isFinite(openUntilMs) && openUntilMs > nowMs) {
    return 'open';
  }
  if (isWithinOutletSchedule(input.open_time, input.close_time, nowMs)) {
    return 'preparing';
  }
  return 'closed';
}

export function resolveOutletId(rawBranchOrId: string): string {
  const raw = String(rawBranchOrId ?? '').trim().toLowerCase();
  if (!raw) return '';
  for (const outlet of DEFAULT_OUTLET_CATALOG) {
    if (
      raw === outlet.outlet_id ||
      raw === outlet.name.toLowerCase() ||
      raw.includes(outlet.outlet_id)
    ) {
      return outlet.outlet_id;
    }
  }
  return '';
}

export function canTransitionOrderStatus(
  from: OrderLifecycleStatus,
  to: OrderLifecycleStatus,
): boolean {
  return VALID_ORDER_LIFECYCLE_TRANSITIONS[from].includes(to);
}

export function canConfirmPendingOrder(
  confirmDeadlineIso: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!confirmDeadlineIso) return true;
  const deadlineMs = Date.parse(confirmDeadlineIso);
  if (!Number.isFinite(deadlineMs)) return true;
  return nowMs <= deadlineMs;
}

export function canCustomerExtendOrderWait(
  orderStatus: OrderLifecycleStatus,
  confirmDeadlineIso: string | null | undefined,
  extendedCount: number,
  nowMs: number = Date.now(),
): { allowed: boolean; reason?: 'EXTEND_LIMIT_REACHED' | 'ORDER_NOT_EXTENDABLE' } {
  if (extendedCount >= ORDER_EXTEND_MAX_COUNT) {
    return { allowed: false, reason: 'EXTEND_LIMIT_REACHED' };
  }
  const deadlineMs = confirmDeadlineIso ? Date.parse(confirmDeadlineIso) : NaN;
  const hasDeadline = Number.isFinite(deadlineMs);
  const withinGrace = hasDeadline && nowMs <= deadlineMs + ORDER_EXTEND_GRACE_MS;

  if (orderStatus === 'pending_confirmation' && (!hasDeadline || withinGrace)) {
    return { allowed: true };
  }
  if (orderStatus === 'expired' && withinGrace) {
    return { allowed: true };
  }
  return { allowed: false, reason: 'ORDER_NOT_EXTENDABLE' };
}
