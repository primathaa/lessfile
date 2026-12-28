import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock,
  MessageSquareText,
  PackageCheck,
  Receipt,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import { Badge, Button, Card, type BadgeTone } from '@/components/ui';
import { formatIdr } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import {
  formatCountdownMmSs,
  formatShortOrderCode,
  formatWibTimeOnly,
  getOrderLifecycleStatus,
  parseOrderMeta,
} from '@/lib/pos-receipt';
import { canConfirmPendingOrder } from '@/lib/pos-schedule';
import type { OrderLifecycleStatus, TransactionItem } from '@/lib/types';

function OrderItemsList({ tx }: { tx: TransactionItem }) {
  const { t } = useI18n();
  if (!tx.items || tx.items.length === 0) {
    return (
      <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
        {tx.description || '—'}
      </p>
    );
  }

  return (
    <ul className="list-none m-0 p-0 flex flex-col gap-1.5">
      {tx.items.map((item, idx) => (
        <li
          key={`${item.code}-${item.upgrade ? 'u' : 'r'}-${idx}`}
          className="flex items-start justify-between gap-2 text-[14px] leading-snug"
        >
          <span className="flex items-start gap-2 min-w-0">
            <span
              className="ax-tabular inline-flex items-center justify-center min-w-[26px] h-[22px] px-1.5 rounded-[var(--radius-inner)] text-[12px] font-extrabold shrink-0"
              style={{
                backgroundColor: 'var(--color-accent-muted)',
                color: 'var(--color-text-accent)',
              }}
            >
              {item.qty}x
            </span>
            <span className="min-w-0 font-semibold break-words">
              {item.name}
              {item.variant ? (
                <span
                  className="font-normal text-[12px] ml-1"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  ({item.variant})
                </span>
              ) : null}
              {item.upgrade ? (
                <Badge tone="sunflare" className="ml-1.5 align-middle">
                  {t('pos.orderUpgradeTag')}
                </Badge>
              ) : null}
            </span>
          </span>
          <span
            className="ax-tabular text-[13px] font-semibold shrink-0"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {formatIdr(item.line_total)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function CustomerNoteBox({ note, address }: { note: string; address: string }) {
  const { t } = useI18n();
  if (!note && !address) return null;

  return (
    <div
      className="flex flex-col gap-1 p-2.5 rounded-[var(--radius-element)] text-[13px]"
      style={{
        backgroundColor: 'var(--color-warning-muted)',
        border: '1px solid var(--color-border-default)',
        color: 'var(--color-text-primary)',
      }}
    >
      {note ? (
        <div className="flex items-start gap-2">
          <MessageSquareText
            className="w-4 h-4 shrink-0 mt-0.5"
            style={{ color: 'var(--color-warning)' }}
            aria-hidden="true"
          />
          <div className="min-w-0 break-words">
            <span className="font-bold">{t('pos.orderNoteLabel')}: </span>
            <span>{note}</span>
          </div>
        </div>
      ) : null}
      {address ? (
        <div className="text-[12px] break-words" style={{ color: 'var(--color-text-secondary)' }}>
          <span className="font-semibold">{t('pos.orderAddressLabel')}: </span>
          {address}
        </div>
      ) : null}
    </div>
  );
}

export interface PendingOrderCardProps {
  order: TransactionItem;
  nowMs: number;
  serverExpired: boolean;
  busy: boolean;
  onConfirm: (order: TransactionItem) => void;
  onRequestCancel: (order: TransactionItem) => void;
}

export function PendingOrderCard({
  order,
  nowMs,
  serverExpired,
  busy,
  onConfirm,
  onRequestCancel,
}: PendingOrderCardProps) {
  const { t } = useI18n();
  const meta = parseOrderMeta(order);
  const shortCode = formatShortOrderCode(order.id);
  const deadlineMs = order.confirm_deadline ? Date.parse(order.confirm_deadline) : NaN;
  const remainingMs = Number.isFinite(deadlineMs) ? Math.max(0, deadlineMs - nowMs) : 0;
  const isExpired =
    serverExpired ||
    getOrderLifecycleStatus(order) === 'expired' ||
    !canConfirmPendingOrder(order.confirm_deadline, nowMs);
  const isUrgent = !isExpired && Number.isFinite(deadlineMs) && remainingMs <= 60_000;

  return (
    <Card
      elevated
      className={`flex flex-col gap-3 ${isUrgent ? 'ax-pos-urgent-pulse' : ''}`}
      style={{
        border: isExpired
          ? '2px solid var(--color-error)'
          : isUrgent
            ? '2px solid var(--color-error)'
            : '2px solid var(--color-accent)',
      }}
    >
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[19px] font-extrabold ax-tabular tracking-tight">
              #{shortCode}
            </span>
            <Badge tone={meta.orderType === 'Dine-In' ? 'secondary' : 'accent'}>
              {meta.orderType === 'Dine-In'
                ? t('pos.orderTypeDineIn')
                : t('pos.orderTypeTakeAway')}
            </Badge>
            <span
              className="text-[12px] font-medium ax-tabular"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {formatWibTimeOnly(order.timestamp)} WIB
            </span>
          </div>
          <div className="text-[14px] font-bold mt-0.5 truncate">
            {order.user_name || '—'}
            {order.user_phone ? (
              <span
                className="font-normal text-[12px] ml-2 ax-tabular"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {order.user_phone}
              </span>
            ) : null}
          </div>
        </div>

        <Badge
          tone={isExpired || isUrgent ? 'danger' : 'warning'}
          className="ax-tabular text-[13px] px-3 py-1"
        >
          <Clock className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
          {isExpired
            ? t('pos.countdownExpired')
            : t('pos.countdownRemaining', { time: formatCountdownMmSs(remainingMs) })}
        </Badge>
      </div>

      <OrderItemsList tx={order} />

      <CustomerNoteBox note={meta.customerNote} address={meta.address} />

      <div
        className="flex items-center justify-between gap-2 pt-2.5 flex-wrap"
        style={{ borderTop: '1px solid var(--color-border-subtle)' }}
      >
        <div className="flex items-center gap-2 flex-wrap">
          {order.voucher_code ? (
            <Badge tone="success">
              {t('pos.orderVoucherTag', { code: order.voucher_code })} (-
              {formatIdr(order.discount_idr)})
            </Badge>
          ) : null}
        </div>
        <div className="text-[17px] font-extrabold ax-tabular">{formatIdr(order.amount)}</div>
      </div>

      {isExpired ? (
        <div
          role="alert"
          className="flex items-start gap-2 p-2.5 rounded-[var(--radius-element)] text-[13px] font-semibold"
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

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
    </Card>
  );
}

export interface ActiveOrderCardProps {
  order: TransactionItem;
  busy: boolean;
  onAdvance: (
    order: TransactionItem,
    nextStatus: 'cooking' | 'ready' | 'completed',
  ) => void;
  onRequestCancel: (order: TransactionItem) => void;
  onOpenReceipt: (order: TransactionItem) => void;
}

export function ActiveOrderCard({
  order,
  busy,
  onAdvance,
  onRequestCancel,
  onOpenReceipt,
}: ActiveOrderCardProps) {
  const { t } = useI18n();
  const meta = parseOrderMeta(order);
  const shortCode = formatShortOrderCode(order.id);
  const status = getOrderLifecycleStatus(order);

  const nextAction:
    | {
        status: 'cooking' | 'ready' | 'completed';
        label: string;
        icon: React.ReactNode;
      }
    | null =
    status === 'confirmed'
      ? {
          status: 'cooking',
          label: t('pos.startCookingBtn'),
          icon: <ChefHat className="w-4 h-4" aria-hidden="true" />,
        }
      : status === 'cooking'
        ? {
            status: 'ready',
            label: t('pos.markReadyBtn'),
            icon: <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />,
          }
        : status === 'ready'
          ? {
              status: 'completed',
              label: t('pos.markCompletedBtn'),
              icon: <PackageCheck className="w-4 h-4" aria-hidden="true" />,
            }
          : null;

  const canEmergencyCancel = status === 'confirmed' || status === 'cooking';

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[18px] font-extrabold ax-tabular tracking-tight">
              #{shortCode}
            </span>
            <Badge tone={meta.orderType === 'Dine-In' ? 'secondary' : 'accent'}>
              {meta.orderType === 'Dine-In'
                ? t('pos.orderTypeDineIn')
                : t('pos.orderTypeTakeAway')}
            </Badge>
          </div>
          <div className="text-[14px] font-bold mt-0.5 truncate">{order.user_name || '—'}</div>
        </div>

        <span
          className="text-[12px] font-semibold ax-tabular shrink-0"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          {formatWibTimeOnly(order.timestamp)} WIB
        </span>
      </div>

      <OrderItemsList tx={order} />

      <CustomerNoteBox note={meta.customerNote} address={meta.address} />

      <div
        className="flex items-center justify-between gap-2 pt-2.5"
        style={{ borderTop: '1px solid var(--color-border-subtle)' }}
      >
        <div className="min-w-0">
          {order.voucher_code ? (
            <Badge tone="success">{t('pos.orderVoucherTag', { code: order.voucher_code })}</Badge>
          ) : null}
        </div>
        <div className="text-[16px] font-extrabold ax-tabular">{formatIdr(order.amount)}</div>
      </div>

      <div className="flex flex-col gap-2">
        {nextAction ? (
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busy}
            leftIcon={nextAction.icon}
            onClick={() => onAdvance(order, nextAction.status)}
          >
            {nextAction.label}
          </Button>
        ) : null}

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            className="flex-1"
            leftIcon={<Receipt className="w-4 h-4" aria-hidden="true" />}
            onClick={() => onOpenReceipt(order)}
          >
            {t('pos.receiptBtn')}
          </Button>
          {canEmergencyCancel ? (
            <Button
              variant="subtle"
              size="sm"
              disabled={busy}
              onClick={() => onRequestCancel(order)}
              style={{ color: 'var(--color-error)' }}
            >
              {t('pos.emergencyCancelBtn')}
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

export interface HistoryOrderCardProps {
  order: TransactionItem;
  onOpenReceipt: (order: TransactionItem) => void;
}

export function HistoryOrderCard({ order, onOpenReceipt }: HistoryOrderCardProps) {
  const { t } = useI18n();
  const meta = parseOrderMeta(order);
  const shortCode = formatShortOrderCode(order.id);
  const status: OrderLifecycleStatus = getOrderLifecycleStatus(order);

  const badgeTone: BadgeTone =
    status === 'completed' ? 'success' : status === 'cancelled' ? 'danger' : 'warning';
  const statusLabel =
    status === 'completed'
      ? t('pos.statusLabelCompleted')
      : status === 'cancelled'
        ? t('pos.statusLabelCancelled')
        : t('pos.statusLabelExpired');

  return (
    <Card className="flex flex-col gap-2.5">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[16px] font-extrabold ax-tabular">#{shortCode}</span>
            <Badge tone={badgeTone}>{statusLabel}</Badge>
            <Badge tone="neutral">{meta.orderType}</Badge>
          </div>
          <div className="text-[13px] font-semibold mt-0.5 truncate">
            {order.user_name || '—'} · {formatWibTimeOnly(order.timestamp)} WIB
          </div>
        </div>
        <div className="text-[15px] font-extrabold ax-tabular">{formatIdr(order.amount)}</div>
      </div>

      <OrderItemsList tx={order} />

      {order.cancel_reason ? (
        <div
          className="text-[12px] p-2 rounded-[var(--radius-element)]"
          style={{
            backgroundColor: 'var(--color-error-muted)',
            color: 'var(--color-error)',
          }}
        >
          <span className="font-bold">{t('pos.orderCancelReasonLabel')}: </span>
          {order.cancel_reason}
        </div>
      ) : null}

      {status === 'completed' ? (
        <div className="pt-1 flex justify-end">
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Receipt className="w-4 h-4" aria-hidden="true" />}
            onClick={() => onOpenReceipt(order)}
          >
            {t('pos.receiptBtn')}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
