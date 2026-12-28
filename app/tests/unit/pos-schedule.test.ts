import { describe, expect, it } from 'vitest';
import {
  canConfirmPendingOrder,
  canCustomerExtendOrderWait,
  canTransitionOrderStatus,
  computeOutletEffectiveStatus,
  computeSessionOpenUntil,
  isWithinOutletSchedule,
  resolveOutletId,
} from '@/lib/pos-schedule';

function wibMs(ymd: string, hm: string): number {
  return Date.parse(`${ymd}T${hm}:00+07:00`);
}

describe('POS overnight schedule & order lifecycle helpers', () => {
  it('evaluates normal (10:00–22:00) and overnight (10:00–03:00) WIB schedules across midnight', () => {
    // Normal 10:00–22:00
    expect(isWithinOutletSchedule('10:00', '22:00', wibMs('2026-12-28', '09:59'))).toBe(false);
    expect(isWithinOutletSchedule('10:00', '22:00', wibMs('2026-12-28', '10:00'))).toBe(true);
    expect(isWithinOutletSchedule('10:00', '22:00', wibMs('2026-12-28', '21:59'))).toBe(true);
    expect(isWithinOutletSchedule('10:00', '22:00', wibMs('2026-12-28', '22:00'))).toBe(false);

    // Overnight 10:00–03:00 (23:30, 01:30, 03:05)
    expect(isWithinOutletSchedule('10:00', '03:00', wibMs('2026-12-28', '23:30'))).toBe(true);
    expect(isWithinOutletSchedule('10:00', '03:00', wibMs('2026-12-29', '01:30'))).toBe(true);
    expect(isWithinOutletSchedule('10:00', '03:00', wibMs('2026-12-29', '03:05'))).toBe(false);
    expect(isWithinOutletSchedule('10:00', '03:00', wibMs('2026-12-29', '09:55'))).toBe(false);
  });

  it('transitions cleanly between preparing, open, closed (auto-close), and holiday', () => {
    const t2330 = wibMs('2026-12-28', '23:30');
    const t0130 = wibMs('2026-12-29', '01:30');
    const t0305 = wibMs('2026-12-29', '03:05');

    // Inside schedule without cashier confirmation -> preparing
    expect(
      computeOutletEffectiveStatus(
        { open_time: '10:00', close_time: '03:00', session_open_until: '', is_holiday: false },
        t2330,
      ),
    ).toBe('preparing');
    expect(
      computeOutletEffectiveStatus(
        { open_time: '10:00', close_time: '03:00', session_open_until: '', is_holiday: false },
        t0130,
      ),
    ).toBe('preparing');
    expect(
      computeOutletEffectiveStatus(
        { open_time: '10:00', close_time: '03:00', session_open_until: '', is_holiday: false },
        t0305,
      ),
    ).toBe('closed');

    // Cashier confirms open at 23:30 WIB -> open until 03:00 WIB next day, auto-closes at 03:05
    const until = computeSessionOpenUntil('03:00', t2330);
    expect(until).not.toBeNull();
    expect(Date.parse(until!)).toBe(wibMs('2026-12-29', '03:00'));

    expect(
      computeOutletEffectiveStatus(
        { open_time: '10:00', close_time: '03:00', session_open_until: until, is_holiday: false },
        t0130,
      ),
    ).toBe('open');
    expect(
      computeOutletEffectiveStatus(
        { open_time: '10:00', close_time: '03:00', session_open_until: until, is_holiday: false },
        t0305,
      ),
    ).toBe('closed');

    // Holiday overrides even an active open session
    expect(
      computeOutletEffectiveStatus(
        { open_time: '10:00', close_time: '03:00', session_open_until: until, is_holiday: true },
        t2330,
      ),
    ).toBe('holiday');
  });

  it('enforces order lifecycle transitions, post-deadline confirmation rejection, and 1x customer wait extension with 60s grace window', () => {
    expect(canTransitionOrderStatus('pending_confirmation', 'confirmed')).toBe(true);
    expect(canTransitionOrderStatus('pending_confirmation', 'cancelled')).toBe(true);
    expect(canTransitionOrderStatus('pending_confirmation', 'ready')).toBe(false);
    expect(canTransitionOrderStatus('confirmed', 'cooking')).toBe(true);
    expect(canTransitionOrderStatus('cooking', 'ready')).toBe(true);
    expect(canTransitionOrderStatus('ready', 'completed')).toBe(true);
    expect(canTransitionOrderStatus('ready', 'cancelled')).toBe(false);
    expect(canTransitionOrderStatus('completed', 'cancelled')).toBe(false);

    const deadlineMs = wibMs('2026-12-28', '12:05');
    const deadlineIso = new Date(deadlineMs).toISOString();

    // Anti-kitchen-drama: confirm allowed at/before deadline, rejected past deadline
    expect(canConfirmPendingOrder(deadlineIso, deadlineMs - 1000)).toBe(true);
    expect(canConfirmPendingOrder(deadlineIso, deadlineMs)).toBe(true);
    expect(canConfirmPendingOrder(deadlineIso, deadlineMs + 1000)).toBe(false);

    // Customer extend: allowed once during pending_confirmation or within 60s grace after expired
    expect(canCustomerExtendOrderWait('pending_confirmation', deadlineIso, 0, deadlineMs - 30_000)).toEqual({
      allowed: true,
    });
    expect(canCustomerExtendOrderWait('expired', deadlineIso, 0, deadlineMs + 45_000)).toEqual({
      allowed: true,
    });
    // Past 60s grace window -> rejected
    expect(canCustomerExtendOrderWait('expired', deadlineIso, 0, deadlineMs + 61_000)).toEqual({
      allowed: false,
      reason: 'ORDER_NOT_EXTENDABLE',
    });
    // Already extended once -> EXTEND_LIMIT_REACHED
    expect(canCustomerExtendOrderWait('pending_confirmation', deadlineIso, 1, deadlineMs - 10_000)).toEqual({
      allowed: false,
      reason: 'EXTEND_LIMIT_REACHED',
    });
    // Already confirmed -> ORDER_NOT_EXTENDABLE
    expect(canCustomerExtendOrderWait('confirmed', deadlineIso, 0, deadlineMs - 10_000)).toEqual({
      allowed: false,
      reason: 'ORDER_NOT_EXTENDABLE',
    });

    // Outlet resolver matches branch display names & canonical IDs
    expect(resolveOutletId('LessFille 1 – Colomadu')).toBe('colomadu');
    expect(resolveOutletId('LessFille 2 – Kartasura')).toBe('kartasura');
    expect(resolveOutletId('LessFille 3 – Baturan')).toBe('baturan');
    expect(resolveOutletId('colomadu')).toBe('colomadu');
  });
});
