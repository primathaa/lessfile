import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Printer,
  Store,
  XCircle,
} from 'lucide-react';
import { Badge, Button, Dialog, Field, Input, useToast } from '@/components/ui';
import { formatIdr, formatJakartaDateTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import {
  buildWhatsAppReceiptUrl,
  formatCountdownMmSs,
  formatDigitalReceiptText,
  formatReceiptStatusLabel,
  formatShortOrderCode,
  getOrderLifecycleStatus,
  getPosBranchInfo,
  isOvernightSchedule,
  parseOrderMeta,
} from '@/lib/pos-receipt';
import { canConfirmPendingOrder, parseHhMm } from '@/lib/pos-schedule';
import type { PublicOutletStatus, TransactionItem } from '@/lib/types';

/* ========================== 1. Mandatory Shift Gate Modal ========================== */

export interface ShiftGateModalProps {
  open: boolean;
  outlet: PublicOutletStatus | null;
  branchName: string;
  busyAction: 'open' | 'holiday' | null;
  onConfirmOpen: (closeTimeOverride?: string) => void | Promise<void>;
  onSetHoliday: (reason: string) => void | Promise<void>;
  onClose: () => void;
}

export function ShiftGateModal({
  open,
  outlet,
  branchName,
  busyAction,
  onConfirmOpen,
  onSetHoliday,
  onClose,
}: ShiftGateModalProps) {
  const { t } = useI18n();
  const [closeOverride, setCloseOverride] = useState('');
  const [holidayReason, setHolidayReason] = useState('');
  const [holidayErr, setHolidayErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCloseOverride('');
      setHolidayReason(outlet?.holiday_reason || '');
      setHolidayErr(null);
    }
  }, [open, outlet?.holiday_reason]);

  const openTime = outlet?.open_time || '10:00';
  const closeTime = outlet?.close_time || '22:00';
  const effectiveClose = closeOverride.trim() || closeTime;
  const overnight = isOvernightSchedule(openTime, effectiveClose);

  const statusText =
    outlet?.effective_status === 'holiday'
      ? t('pos.statusHoliday')
      : outlet?.effective_status === 'preparing'
        ? t('pos.statusPreparing')
        : t('pos.statusClosed');

  const quickHolidayReasons = [
    t('pos.holidayQuick1'),
    t('pos.holidayQuick2'),
    t('pos.holidayQuick3'),
  ];

  const handleHolidaySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = holidayReason.trim();
    if (!clean) {
      setHolidayErr(t('pos.holidayReasonRequired'));
      return;
    }
    setHolidayErr(null);
    void onSetHoliday(clean);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('pos.shiftGateTitle')}
      description={t('pos.shiftGateDesc', { branch: branchName, status: statusText })}
      closeLabel={t('common.close')}
      maxWidthClass="max-w-2xl"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Option A: Ready to Open Outlet */}
        <div
          className="p-4 rounded-[var(--radius-container)] flex flex-col justify-between gap-3.5"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            border: '2px solid var(--color-accent)',
          }}
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2">
              <Store className="w-5 h-5" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
              <h3 className="text-[16px] font-bold m-0">{t('pos.shiftGateOpenTitle')}</h3>
            </div>
            <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
              {overnight
                ? t('pos.shiftGateOpenScheduleTomorrow', { time: effectiveClose })
                : t('pos.shiftGateOpenScheduleToday', { time: effectiveClose })}
            </p>
            <Field
              label={t('pos.shiftGateOverrideLabel')}
              hint={t('pos.shiftGateOverrideHint', { time: closeTime })}
            >
              {({ id }) => (
                <Input
                  id={id}
                  type="time"
                  value={closeOverride}
                  onChange={(e) => setCloseOverride(e.target.value)}
                />
              )}
            </Field>
          </div>

          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busyAction === 'open'}
            disabled={busyAction !== null}
            leftIcon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
            onClick={() => void onConfirmOpen(closeOverride.trim() || undefined)}
          >
            {t('pos.shiftGateOpenBtn')}
          </Button>
        </div>

        {/* Option B: Set Holiday */}
        <form
          onSubmit={handleHolidaySubmit}
          className="p-4 rounded-[var(--radius-container)] flex flex-col justify-between gap-3.5"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            border: '1px solid var(--color-border-default)',
          }}
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2">
              <CalendarOff
                className="w-5 h-5"
                style={{ color: 'var(--color-error)' }}
                aria-hidden="true"
              />
              <h3 className="text-[16px] font-bold m-0">{t('pos.shiftGateHolidayTitle')}</h3>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {quickHolidayReasons.map((reason) => {
                const active = holidayReason.trim().toLowerCase() === reason.toLowerCase();
                return (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => {
                      setHolidayReason(reason);
                      setHolidayErr(null);
                    }}
                    className="ax-pressable min-h-[36px] px-3 rounded-[var(--radius-full)] text-[12px] font-semibold cursor-pointer"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--color-accent-secondary)',
                            color: 'var(--color-on-accent-secondary)',
                            border: '1px solid transparent',
                          }
                        : {
                            backgroundColor: 'var(--color-bg-muted)',
                            color: 'var(--color-text-primary)',
                            border: '1px solid var(--color-border-subtle)',
                          }
                    }
                  >
                    {reason}
                  </button>
                );
              })}
            </div>

            <Field
              label={t('pos.shiftGateHolidayReasonLabel')}
              error={holidayErr ?? undefined}
              required
            >
              {({ id }) => (
                <Input
                  id={id}
                  value={holidayReason}
                  onChange={(e) => {
                    setHolidayReason(e.target.value);
                    setHolidayErr(null);
                  }}
                  placeholder={t('pos.shiftGateHolidayReasonPlaceholder')}
                />
              )}
            </Field>
          </div>

          <Button
            type="submit"
            variant="danger"
            size="lg"
            fullWidth
            loading={busyAction === 'holiday'}
            disabled={busyAction !== null}
            leftIcon={<CalendarOff className="w-4 h-4" aria-hidden="true" />}
          >
            {t('pos.shiftGateHolidayBtn')}
          </Button>
        </form>
      </div>
    </Dialog>
  );
}

/* ========================== 2. Outlet Control & Schedule Modal ========================== */

export interface OutletControlModalProps {
  open: boolean;
  outlet: PublicOutletStatus | null;
  branchName: string;
  busyAction: 'open' | 'close' | 'holiday' | 'schedule' | null;
  onCloseModal: () => void;
  onConfirmOpen: (closeTimeOverride?: string) => void | Promise<void>;
  onCloseOutlet: () => void | Promise<void>;
  onSetHoliday: (reason: string) => void | Promise<void>;
  onUpdateSchedule: (openTime: string, closeTime: string) => void | Promise<void>;
}

export function OutletControlModal({
  open,
  outlet,
  branchName,
  busyAction,
  onCloseModal,
  onConfirmOpen,
  onCloseOutlet,
  onSetHoliday,
  onUpdateSchedule,
}: OutletControlModalProps) {
  const { t } = useI18n();
  const [openTime, setOpenTime] = useState(outlet?.open_time || '10:00');
  const [closeTime, setCloseTime] = useState(outlet?.close_time || '22:00');
  const [closeOverride, setCloseOverride] = useState('');
  const [holidayReason, setHolidayReason] = useState('');
  const [scheduleErr, setScheduleErr] = useState<string | null>(null);
  const [holidayErr, setHolidayErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setOpenTime(outlet?.open_time || '10:00');
      setCloseTime(outlet?.close_time || '22:00');
      setCloseOverride('');
      setHolidayReason(outlet?.holiday_reason || '');
      setScheduleErr(null);
      setHolidayErr(null);
    }
  }, [open, outlet?.open_time, outlet?.close_time, outlet?.holiday_reason]);

  const overnight = isOvernightSchedule(openTime, closeTime);
  const quickHolidayReasons = [
    t('pos.holidayQuick1'),
    t('pos.holidayQuick2'),
    t('pos.holidayQuick3'),
  ];

  const handleScheduleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const pOpen = parseHhMm(openTime);
    const pClose = parseHhMm(closeTime);
    if (!pOpen || !pClose) {
      setScheduleErr(t('pos.outletScheduleInvalid'));
      return;
    }
    setScheduleErr(null);
    void onUpdateSchedule(pOpen.formatted, pClose.formatted);
  };

  const handleHolidaySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = holidayReason.trim();
    if (!clean) {
      setHolidayErr(t('pos.holidayReasonRequired'));
      return;
    }
    setHolidayErr(null);
    void onSetHoliday(clean);
  };

  return (
    <Dialog
      open={open}
      onClose={onCloseModal}
      title={t('pos.outletControlTitle')}
      description={t('pos.outletControlDesc', { branch: branchName })}
      closeLabel={t('common.close')}
      maxWidthClass="max-w-xl"
    >
      <div className="flex flex-col gap-5">
        {/* Quick Actions */}
        <section className="flex flex-col gap-3">
          <h3 className="text-[14px] font-bold uppercase tracking-wide m-0" style={{ color: 'var(--color-text-secondary)' }}>
            {t('pos.outletControlQuickActions')}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Field label={t('pos.shiftGateOverrideLabel')}>
              {({ id }) => (
                <Input
                  id={id}
                  type="time"
                  value={closeOverride}
                  onChange={(e) => setCloseOverride(e.target.value)}
                />
              )}
            </Field>
            <div className="flex items-end gap-2">
              <Button
                variant="primary"
                size="md"
                fullWidth
                loading={busyAction === 'open'}
                disabled={busyAction !== null}
                onClick={() => void onConfirmOpen(closeOverride.trim() || undefined)}
              >
                {t('pos.shiftGateOpenBtn')}
              </Button>
            </div>
          </div>

          <Button
            variant="outline"
            size="md"
            fullWidth
            loading={busyAction === 'close'}
            disabled={busyAction !== null}
            onClick={() => void onCloseOutlet()}
          >
            {t('pos.outletCloseManualBtn')}
          </Button>
        </section>

        {/* Holiday Section */}
        <form
          onSubmit={handleHolidaySubmit}
          className="flex flex-col gap-2.5 pt-4"
          style={{ borderTop: '1px solid var(--color-border-subtle)' }}
        >
          <h3 className="text-[14px] font-bold m-0">{t('pos.shiftGateHolidayTitle')}</h3>
          <div className="flex flex-wrap gap-1.5">
            {quickHolidayReasons.map((reason) => (
              <button
                key={reason}
                type="button"
                onClick={() => {
                  setHolidayReason(reason);
                  setHolidayErr(null);
                }}
                className="ax-pressable min-h-[34px] px-3 rounded-[var(--radius-full)] text-[12px] font-semibold cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-bg-muted)',
                  color: 'var(--color-text-primary)',
                  border: '1px solid var(--color-border-subtle)',
                }}
              >
                {reason}
              </button>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
            <div className="flex-1 min-w-0">
              <Field label={t('pos.shiftGateHolidayReasonLabel')} error={holidayErr ?? undefined}>
                {({ id }) => (
                  <Input
                    id={id}
                    value={holidayReason}
                    onChange={(e) => {
                      setHolidayReason(e.target.value);
                      setHolidayErr(null);
                    }}
                    placeholder={t('pos.shiftGateHolidayReasonPlaceholder')}
                  />
                )}
              </Field>
            </div>
            <Button
              type="submit"
              variant="danger"
              size="md"
              loading={busyAction === 'holiday'}
              disabled={busyAction !== null}
            >
              {t('pos.shiftGateHolidayBtn')}
            </Button>
          </div>
        </form>

        {/* Regular Schedule Form */}
        <form
          onSubmit={handleScheduleSubmit}
          className="flex flex-col gap-3 pt-4"
          style={{ borderTop: '1px solid var(--color-border-subtle)' }}
        >
          <h3 className="text-[14px] font-bold m-0">{t('pos.outletScheduleTitle')}</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('pos.outletOpenTimeLabel')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="time"
                  value={openTime}
                  onChange={(e) => {
                    setOpenTime(e.target.value);
                    setScheduleErr(null);
                  }}
                />
              )}
            </Field>
            <Field label={t('pos.outletCloseTimeLabel')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="time"
                  value={closeTime}
                  onChange={(e) => {
                    setCloseTime(e.target.value);
                    setScheduleErr(null);
                  }}
                />
              )}
            </Field>
          </div>

          <div
            className="text-[12px] font-medium px-3 py-2 rounded-[var(--radius-element)]"
            style={{
              backgroundColor: overnight
                ? 'var(--color-warning-muted)'
                : 'var(--color-bg-muted)',
              color: overnight ? 'var(--color-warning)' : 'var(--color-text-secondary)',
            }}
          >
            {overnight
              ? t('pos.outletOvernightNotice', { open: openTime, close: closeTime })
              : t('pos.outletNormalNotice', { open: openTime, close: closeTime })}
          </div>

          {scheduleErr ? (
            <p className="text-[12px] font-semibold m-0" style={{ color: 'var(--color-error)' }}>
              {scheduleErr}
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={busyAction === 'schedule'}
              disabled={busyAction !== null}
            >
              {t('pos.outletScheduleSaveBtn')}
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}

/* ========================== 3. Cancel Order Reason Modal ========================== */

export interface CancelOrderModalProps {
  order: TransactionItem | null;
  submitting: boolean;
  onClose: () => void;
  onConfirmCancel: (order: TransactionItem, reason: string) => void | Promise<void>;
}

export function CancelOrderModal({
  order,
  submitting,
  onClose,
  onConfirmCancel,
}: CancelOrderModalProps) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (order) {
      setReason('');
      setErr(null);
    }
  }, [order]);

  const quickReasons = [t('pos.cancelQuick1'), t('pos.cancelQuick2'), t('pos.cancelQuick3')];
  const shortCode = order ? formatShortOrderCode(order.id) : '';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    const clean = reason.trim();
    if (!clean) {
      setErr(t('pos.cancelReasonRequired'));
      return;
    }
    setErr(null);
    void onConfirmCancel(order, clean);
  };

  return (
    <Dialog
      open={Boolean(order)}
      onClose={onClose}
      title={t('pos.cancelModalTitle', { id: shortCode })}
      description={t('pos.cancelModalDesc')}
      closeLabel={t('common.close')}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        <div className="flex flex-wrap gap-2">
          {quickReasons.map((qr) => (
            <button
              key={qr}
              type="button"
              onClick={() => {
                setReason(qr);
                setErr(null);
              }}
              className="ax-pressable min-h-[38px] px-3 rounded-[var(--radius-full)] text-[13px] font-semibold cursor-pointer"
              style={
                reason.trim().toLowerCase() === qr.toLowerCase()
                  ? {
                      backgroundColor: 'var(--color-accent-secondary)',
                      color: 'var(--color-on-accent-secondary)',
                      border: '1px solid transparent',
                    }
                  : {
                      backgroundColor: 'var(--color-bg-muted)',
                      color: 'var(--color-text-primary)',
                      border: '1px solid var(--color-border-subtle)',
                    }
              }
            >
              {qr}
            </button>
          ))}
        </div>

        <Field label={t('pos.cancelReasonInputLabel')} error={err ?? undefined} required>
          {({ id }) => (
            <Input
              id={id}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setErr(null);
              }}
              placeholder={t('pos.cancelReasonPlaceholder')}
            />
          )}
        </Field>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="outline" size="md" onClick={onClose} disabled={submitting}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="danger" size="md" loading={submitting}>
            {t('pos.cancelConfirmBtn')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/* ========================== 4. Incoming Order Alert Popup ========================== */

export interface IncomingOrderPopupProps {
  order: TransactionItem | null;
  nowMs: number;
  serverExpired: boolean;
  busy: boolean;
  onDismiss: () => void;
  onConfirm: (order: TransactionItem) => void;
  onRequestCancel: (order: TransactionItem) => void;
}

export function IncomingOrderPopup({
  order,
  nowMs,
  serverExpired,
  busy,
  onDismiss,
  onConfirm,
  onRequestCancel,
}: IncomingOrderPopupProps) {
  const { t } = useI18n();
  const meta = order ? parseOrderMeta(order) : null;
  const deadlineMs = order?.confirm_deadline ? Date.parse(order.confirm_deadline) : NaN;
  const remainingMs = Number.isFinite(deadlineMs) ? Math.max(0, deadlineMs - nowMs) : 0;
  const isExpired =
    !order ||
    serverExpired ||
    getOrderLifecycleStatus(order) === 'expired' ||
    !canConfirmPendingOrder(order.confirm_deadline, nowMs);
  const isUrgent = Boolean(order) && !isExpired && Number.isFinite(deadlineMs) && remainingMs <= 60_000;

  return (
    <Dialog
      open={Boolean(order)}
      onClose={onDismiss}
      title={t('pos.incomingPopupTitle')}
      description={t('pos.incomingPopupSubtitle')}
      closeLabel={t('common.close')}
      maxWidthClass="max-w-lg"
    >
      {order && meta ? (
        <div className="flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="text-[22px] font-extrabold ax-tabular">
                #{formatShortOrderCode(order.id)}
              </span>
              <Badge tone={meta.orderType === 'Dine-In' ? 'secondary' : 'accent'}>
                {meta.orderType}
              </Badge>
            </div>
            <Badge
              tone={isExpired || isUrgent ? 'danger' : 'warning'}
              className="ax-tabular text-[14px] px-3 py-1"
            >
              <Clock className="w-4 h-4 inline mr-1" aria-hidden="true" />
              {isExpired
                ? t('pos.countdownExpired')
                : t('pos.countdownRemaining', { time: formatCountdownMmSs(remainingMs) })}
            </Badge>
          </div>

          <div className="text-[14px] font-bold">
            {order.user_name || '—'}
            {order.user_phone ? (
              <span
                className="font-normal text-[13px] ml-2 ax-tabular"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {order.user_phone}
              </span>
            ) : null}
          </div>

          <div
            className="p-3 rounded-[var(--radius-element)] flex flex-col gap-1.5"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              border: '1px solid var(--color-border-subtle)',
            }}
          >
            {(order.items ?? []).map((item, idx) => (
              <div
                key={`${item.code}-${idx}`}
                className="flex items-center justify-between gap-2 text-[14px]"
              >
                <span className="font-semibold">
                  {item.qty}x {item.name}
                  {item.variant ? ` (${item.variant})` : ''}
                  {item.upgrade ? ` ${t('pos.orderUpgradeTag')}` : ''}
                </span>
                <span className="ax-tabular font-bold">{formatIdr(item.line_total)}</span>
              </div>
            ))}
          </div>

          {meta.customerNote ? (
            <div
              className="p-2.5 rounded-[var(--radius-element)] text-[13px]"
              style={{
                backgroundColor: 'var(--color-warning-muted)',
                color: 'var(--color-text-primary)',
              }}
            >
              <span className="font-bold">{t('pos.orderNoteLabel')}: </span>
              {meta.customerNote}
            </div>
          ) : null}

          <div className="flex items-center justify-between text-[18px] font-extrabold ax-tabular">
            <span>{t('pos.receiptTotal')}</span>
            <span>{formatIdr(order.amount)}</span>
          </div>

          {isExpired ? (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-[var(--radius-element)] text-[13px] font-semibold"
              style={{
                backgroundColor: 'var(--color-error-muted)',
                color: 'var(--color-error)',
                border: '1px solid var(--color-error)',
              }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{t('pos.orderExpiredBanner')}</span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={isExpired || busy}
              loading={busy}
              leftIcon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
              onClick={() => onConfirm(order)}
            >
              {t('pos.confirmOrderBtn')}
            </Button>
            <Button
              variant="outline"
              size="lg"
              fullWidth
              disabled={isExpired || busy}
              leftIcon={<XCircle className="w-4 h-4" aria-hidden="true" />}
              onClick={() => onRequestCancel(order)}
            >
              {t('pos.rejectOrderBtn')}
            </Button>
          </div>

          <Button variant="subtle" size="sm" fullWidth onClick={onDismiss}>
            {t('pos.incomingDismissBtn')}
          </Button>
        </div>
      ) : null}
    </Dialog>
  );
}

/* ========================== 5. Digital Receipt Modal (WA + Thermal Print) ========================== */

interface ReceiptPaperContentProps {
  order: TransactionItem;
  branchName: string;
  branchAddress: string;
  orderType: 'Dine-In' | 'Take-Away';
  customerNote: string;
  lifecycle: ReturnType<typeof getOrderLifecycleStatus>;
  subtotal: number;
}

function ReceiptPaperContent({
  order,
  branchName,
  branchAddress,
  orderType,
  customerNote,
  lifecycle,
  subtotal,
}: ReceiptPaperContentProps) {
  const { t, locale } = useI18n();

  return (
    <div className="flex flex-col gap-2 text-[12px]">
      <div
        className="text-center flex flex-col gap-0.5 pb-2"
        style={{ borderBottom: '1px dashed var(--color-border-default)' }}
      >
        <div className="text-[15px] font-extrabold tracking-wide">
          CHICKEN LESSFILLE SOLO
        </div>
        <div className="font-bold">{branchName}</div>
        <div className="text-[11px] leading-snug" style={{ color: 'var(--color-text-secondary)' }}>
          {branchAddress}
        </div>
      </div>

      <div
        className="flex flex-col gap-1 py-1.5"
        style={{ borderBottom: '1px dashed var(--color-border-default)' }}
      >
        <div className="flex justify-between gap-2">
          <span>{t('pos.receiptOrderNo')}</span>
          <span className="font-bold ax-tabular text-right">{order.id}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span>{t('pos.receiptTime')}</span>
          <span className="ax-tabular text-right">{formatJakartaDateTime(order.timestamp, locale)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span>{t('pos.receiptCustomer')}</span>
          <span className="font-bold text-right">{order.user_name || '-'}</span>
        </div>
        {order.user_phone ? (
          <div className="flex justify-between gap-2">
            <span>{t('pos.receiptPhone')}</span>
            <span className="ax-tabular text-right">{order.user_phone}</span>
          </div>
        ) : null}
        <div className="flex justify-between gap-2">
          <span>{t('pos.receiptType')}</span>
          <span className="font-semibold text-right">{orderType}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span>{t('pos.receiptStatus')}</span>
          <span className="font-bold text-right">{formatReceiptStatusLabel(lifecycle, locale)}</span>
        </div>
      </div>

      <div
        className="flex flex-col gap-1.5 py-1.5"
        style={{ borderBottom: '1px dashed var(--color-border-default)' }}
      >
        {(order.items ?? []).length > 0 ? (
          order.items.map((item, idx) => (
            <div key={`${item.code}-${idx}`} className="flex justify-between gap-2">
              <span className="min-w-0 break-words">
                {item.qty}x {item.name}
                {item.variant ? ` (${item.variant})` : ''}
                {item.upgrade ? ` ${t('pos.orderUpgradeTag')}` : ''}
              </span>
              <span className="ax-tabular shrink-0">{formatIdr(item.line_total)}</span>
            </div>
          ))
        ) : (
          <div>{order.description || '—'}</div>
        )}
        {customerNote ? (
          <div className="pt-1 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            {t('pos.receiptNote')}: {customerNote}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1 pt-1">
        <div className="flex justify-between gap-2">
          <span>{t('pos.receiptSubtotal')}</span>
          <span className="ax-tabular">{formatIdr(subtotal)}</span>
        </div>
        {order.discount_idr > 0 ? (
          <div className="flex justify-between gap-2">
            <span>
              {t('pos.receiptDiscount')}
              {order.voucher_code ? ` (${order.voucher_code})` : ''}
            </span>
            <span className="ax-tabular">-{formatIdr(order.discount_idr)}</span>
          </div>
        ) : null}
        <div className="flex justify-between gap-2 text-[14px] font-extrabold pt-1">
          <span>{t('pos.receiptTotal')}</span>
          <span className="ax-tabular">{formatIdr(order.amount)}</span>
        </div>
      </div>

      <div
        className="text-center text-[11px] pt-2 mt-1"
        style={{
          borderTop: '1px dashed var(--color-border-default)',
          color: 'var(--color-text-secondary)',
        }}
      >
        {t('pos.receiptFooter')}
      </div>
    </div>
  );
}

export interface DigitalReceiptModalProps {
  order: TransactionItem | null;
  branchName: string;
  onClose: () => void;
}

export function DigitalReceiptModal({
  order,
  branchName,
  onClose,
}: DigitalReceiptModalProps) {
  const { t, locale } = useI18n();
  const { pushToast } = useToast();

  const branchInfo = getPosBranchInfo(order?.branch || branchName);
  const meta = order ? parseOrderMeta(order) : null;
  const lifecycle = order ? getOrderLifecycleStatus(order) : 'confirmed';
  const receiptText = order ? formatDigitalReceiptText(order, branchInfo.name, locale) : '';
  const waUrl = order ? buildWhatsAppReceiptUrl(order.user_phone, receiptText) : null;
  const subtotal = order
    ? order.subtotal > 0
      ? order.subtotal
      : order.amount + (order.discount_idr || 0)
    : 0;

  const handleCopyReceipt = async () => {
    if (!receiptText) return;
    try {
      await navigator.clipboard.writeText(receiptText);
      pushToast(t('pos.receiptCopiedToast'), 'success');
    } catch {
      pushToast(t('pos.receiptCopyFailedToast'), 'error');
    }
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const printPortal =
    order && meta && typeof document !== 'undefined'
      ? createPortal(
          <div className="ax-pos-print-portal" aria-hidden="true">
            <div className="ax-pos-receipt-print-area">
              <ReceiptPaperContent
                order={order}
                branchName={branchInfo.name}
                branchAddress={branchInfo.address}
                orderType={meta.orderType}
                customerNote={meta.customerNote}
                lifecycle={lifecycle}
                subtotal={subtotal}
              />
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <Dialog
        open={Boolean(order)}
        onClose={onClose}
        title={t('pos.receiptModalTitle')}
        description={t('pos.receiptModalDesc')}
        closeLabel={t('common.close')}
        maxWidthClass="max-w-md"
      >
        {order && meta ? (
          <div className="flex flex-col gap-4">
            {/* On-screen Digital Receipt Preview */}
            <div className="ax-pos-receipt-paper">
              <ReceiptPaperContent
                order={order}
                branchName={branchInfo.name}
                branchAddress={branchInfo.address}
                orderType={meta.orderType}
                customerNote={meta.customerNote}
                lifecycle={lifecycle}
                subtotal={subtotal}
              />
            </div>

            {!waUrl ? (
              <p className="text-[12px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
                {t('pos.receiptNoPhoneNote')}
              </p>
            ) : null}

            <div className="ax-pos-no-print flex flex-col gap-2">
              {waUrl ? (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ax-pressable inline-flex items-center justify-center gap-2 min-h-[46px] px-4 rounded-[var(--radius-element)] font-bold text-[14px] no-underline"
                  style={{
                    backgroundColor: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                  }}
                >
                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                  <span>{t('pos.receiptSendWaBtn')}</span>
                </a>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  variant={waUrl ? 'outline' : 'primary'}
                  size="md"
                  fullWidth
                  leftIcon={<Copy className="w-4 h-4" aria-hidden="true" />}
                  onClick={() => void handleCopyReceipt()}
                >
                  {t('pos.receiptCopyBtn')}
                </Button>
                <Button
                  variant="outline"
                  size="md"
                  fullWidth
                  leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
                  onClick={handlePrint}
                >
                  {t('pos.receiptPrintBtn')}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </Dialog>
      {printPortal}
    </>
  );
}
