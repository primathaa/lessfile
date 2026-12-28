import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock,
  ExternalLink,
  MessageCircle,
  PackageCheck,
  RefreshCw,
  ShoppingBag,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import { Badge, Button, useToast, type BadgeTone } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { buildWhatsAppUrl } from '@/lib/whatsapp';
import { useI18n } from '@/lib/i18n';
import { customerExtendOrderWait } from '@/lib/pos-api';
import {
  formatCountdownMmSs,
  formatWibTimeOnly,
  getOrderLifecycleStatus,
} from '@/lib/pos-receipt';
import {
  ORDER_EXTEND_GRACE_MS,
  ORDER_EXTEND_MAX_COUNT,
  canCustomerExtendOrderWait,
} from '@/lib/pos-schedule';
import type { OrderLifecycleStatus, TransactionItem } from '@/lib/types';

export const ACTIVE_ORDER_LIFECYCLE_STATUSES: ReadonlySet<OrderLifecycleStatus> = new Set([
  'pending_confirmation',
  'confirmed',
  'cooking',
  'ready',
]);

export function isOrderLifecycleActive(tx: TransactionItem): boolean {
  return ACTIVE_ORDER_LIFECYCLE_STATUSES.has(getOrderLifecycleStatus(tx));
}

export function getLifecycleBadgeTone(status: OrderLifecycleStatus): BadgeTone {
  switch (status) {
    case 'pending_confirmation':
      return 'warning';
    case 'confirmed':
      return 'accent';
    case 'cooking':
      return 'warning';
    case 'ready':
      return 'success';
    case 'completed':
      return 'success';
    case 'cancelled':
      return 'danger';
    case 'expired':
      return 'danger';
  }
}

export function getLifecycleLabelKey(status: OrderLifecycleStatus): string {
  switch (status) {
    case 'pending_confirmation':
      return 'pos.statusLabelPending';
    case 'confirmed':
      return 'pos.statusLabelConfirmed';
    case 'cooking':
      return 'pos.statusLabelCooking';
    case 'ready':
      return 'pos.statusLabelReady';
    case 'completed':
      return 'pos.statusLabelCompleted';
    case 'cancelled':
      return 'pos.statusLabelCancelled';
    case 'expired':
      return 'pos.statusLabelExpired';
  }
}

export interface OrderLifecycleTrackerProps {
  order: TransactionItem;
  contact?: string;
  memberToken?: string | null;
  branchWhatsapp?: string;
  isLivePolling?: boolean;
  onOrderUpdated?: (nextOrder: TransactionItem) => void;
}

export function OrderLifecycleTracker({
  order,
  contact,
  memberToken,
  branchWhatsapp,
  isLivePolling = false,
  onOrderUpdated,
}: OrderLifecycleTrackerProps) {
  const { t } = useI18n();
  const { pushToast } = useToast();

  const lifecycle = getOrderLifecycleStatus(order);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [extending, setExtending] = useState(false);
  const [extendError, setExtendError] = useState<string | null>(null);

  const deadlineMs = order.confirm_deadline ? Date.parse(order.confirm_deadline) : NaN;
  const hasDeadline = Number.isFinite(deadlineMs);
  const extendedCount = Number(order.confirm_extended_count ?? 0) || 0;

  // Tick every 1 second only while pending_confirmation or within 60s grace after expired
  const needsTick =
    lifecycle === 'pending_confirmation' ||
    (lifecycle === 'expired' &&
      hasDeadline &&
      extendedCount < ORDER_EXTEND_MAX_COUNT &&
      nowMs <= deadlineMs + ORDER_EXTEND_GRACE_MS);

  useEffect(() => {
    if (!needsTick) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [needsTick, order.confirm_deadline]);

  const remainingMs = hasDeadline ? Math.max(0, deadlineMs - nowMs) : 0;
  const elapsedPastDeadline = hasDeadline && nowMs > deadlineMs;
  const extendCheck = canCustomerExtendOrderWait(
    lifecycle,
    order.confirm_deadline,
    extendedCount,
    nowMs,
  );
  const canShowExtendButton =
    extendCheck.allowed &&
    ((lifecycle === 'pending_confirmation' && hasDeadline && remainingMs <= 60_000) ||
      lifecycle === 'expired');

  const effectiveExpiredView =
    (lifecycle === 'expired' && !canShowExtendButton) ||
    (lifecycle === 'pending_confirmation' && elapsedPastDeadline && !canShowExtendButton);

  const waHelpMessage = t('pos.trackerWaHelpTemplate', {
    branch: order.branch || 'Solo',
    id: order.id,
  });
  const waBranchUrl = buildWhatsAppUrl(branchWhatsapp || '6285641037428', waHelpMessage);

  const handleExtendWait = async () => {
    setExtending(true);
    setExtendError(null);
    try {
      const res = await customerExtendOrderWait(order.id, {
        contact: contact || order.user_phone || order.user_email,
        memberToken,
      });
      if (res.item) {
        onOrderUpdated?.(res.item);
      }
      pushToast(t('pos.trackerExtendSuccessToast'), 'success');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      setExtendError(msg);
      pushToast(msg, 'error');
    } finally {
      setExtending(false);
    }
  };

  /* ---- State A: Expired (unconfirmed after deadline & no extension left) ---- */
  if (effectiveExpiredView) {
    return (
      <div
        role="status"
        className="p-4 rounded-[var(--radius-container)] flex flex-col gap-3"
        style={{
          backgroundColor: 'var(--color-error-muted)',
          border: '1px solid var(--color-error)',
        }}
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle
            className="w-5 h-5 mt-0.5 shrink-0"
            style={{ color: 'var(--color-error)' }}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <h3
              className="text-[15px] font-extrabold m-0"
              style={{ color: 'var(--color-text-primary)' }}
            >
              {t('pos.trackerExpiredTitle')}
            </h3>
            <p
              className="text-[13px] m-0 mt-1 leading-relaxed"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {t('pos.trackerExpiredDesc')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap pt-1">
          <Link to="/" className="no-underline">
            <Button
              variant="primary"
              size="sm"
              leftIcon={<ShoppingBag className="w-4 h-4" aria-hidden="true" />}
            >
              {t('pos.trackerOrderAgainBtn')}
            </Button>
          </Link>
          {waBranchUrl ? (
            <a
              href={waBranchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="no-underline"
            >
              <Button
                variant="outline"
                size="sm"
                leftIcon={<MessageCircle className="w-4 h-4" aria-hidden="true" />}
                rightIcon={<ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                {t('pos.trackerContactBranchWaBtn')}
              </Button>
            </a>
          ) : null}
        </div>
      </div>
    );
  }

  /* ---- State B: Pending Confirmation (+ 60s grace window if extendable) ---- */
  if (lifecycle === 'pending_confirmation' || (lifecycle === 'expired' && canShowExtendButton)) {
    const isUrgent = hasDeadline && remainingMs <= 60_000;
    return (
      <div
        role="status"
        className="p-4 rounded-[var(--radius-container)] flex flex-col gap-3"
        style={{
          backgroundColor: isUrgent ? 'var(--color-error-muted)' : 'var(--color-accent-muted)',
          border: `1.5px solid ${isUrgent ? 'var(--color-error)' : 'var(--color-accent)'}`,
        }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <Clock
              className="w-5 h-5 mt-0.5 shrink-0"
              style={{ color: isUrgent ? 'var(--color-error)' : 'var(--color-text-accent)' }}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <h3 className="text-[15px] font-extrabold m-0">{t('pos.trackerPendingTitle')}</h3>
              <p
                className="text-[13px] m-0 mt-0.5 leading-relaxed"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {elapsedPastDeadline ? t('pos.trackerGraceNotice') : t('pos.trackerPendingDesc')}
              </p>
            </div>
          </div>

          {hasDeadline ? (
            <Badge
              tone={isUrgent ? 'danger' : 'sunflare'}
              className="ax-tabular text-[14px] px-3 py-1 shrink-0"
            >
              {formatCountdownMmSs(remainingMs)}
            </Badge>
          ) : null}
        </div>

        {canShowExtendButton ? (
          <div className="flex flex-col gap-1.5 pt-1">
            <Button
              variant="primary"
              size="md"
              loading={extending}
              leftIcon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
              onClick={() => void handleExtendWait()}
            >
              {t('pos.trackerExtendBtn')}
            </Button>
            <p className="text-[12px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
              {t('pos.trackerExtendHint')}
            </p>
          </div>
        ) : null}

        {extendedCount >= ORDER_EXTEND_MAX_COUNT ? (
          <div
            className="text-[12px] font-semibold px-3 py-2 rounded-[var(--radius-element)]"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              color: 'var(--color-text-secondary)',
              border: '1px solid var(--color-border-subtle)',
            }}
          >
            {t('pos.trackerExtendLastNotice')}
          </div>
        ) : null}

        {extendError ? (
          <p role="alert" className="text-[12px] font-semibold m-0" style={{ color: 'var(--color-error)' }}>
            {extendError}
          </p>
        ) : null}

        {isLivePolling ? (
          <div
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <span
              className="ax-live-dot"
              aria-hidden="true"
              style={{ color: 'var(--color-success)', width: '6px', height: '6px' }}
            />
            <span>{t('pos.trackerLivePolling')}</span>
          </div>
        ) : null}
      </div>
    );
  }

  /* ---- State C: Cancelled (with cashier cancel_reason) ---- */
  if (lifecycle === 'cancelled') {
    return (
      <div
        role="status"
        className="p-4 rounded-[var(--radius-container)] flex flex-col gap-2.5"
        style={{
          backgroundColor: 'var(--color-error-muted)',
          border: '1px solid var(--color-error)',
        }}
      >
        <div className="flex items-start gap-2.5">
          <XCircle
            className="w-5 h-5 mt-0.5 shrink-0"
            style={{ color: 'var(--color-error)' }}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-extrabold m-0">{t('pos.trackerCancelledTitle')}</h3>
            <p className="text-[13px] m-0 mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              {t('pos.trackerCancelledDesc')}
            </p>
            {order.cancel_reason ? (
              <div
                className="mt-2 p-2.5 rounded-[var(--radius-element)] text-[13px] font-semibold"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  color: 'var(--color-error)',
                  border: '1px solid var(--color-border-subtle)',
                }}
              >
                {t('pos.orderCancelReasonLabel')}: {order.cancel_reason}
              </div>
            ) : null}
          </div>
        </div>
        <div className="pt-1">
          <Link to="/" className="no-underline">
            <Button
              variant="outline"
              size="sm"
              leftIcon={<ShoppingBag className="w-4 h-4" aria-hidden="true" />}
            >
              {t('pos.trackerOrderAgainBtn')}
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  /* ---- State D: Post-Confirmation Progress Stepper (confirmed -> cooking -> ready -> completed) ---- */
  const steps: Array<{
    key: 'confirmed' | 'cooking' | 'ready' | 'completed';
    label: string;
    timestamp?: string;
    icon: typeof CheckCircle2;
  }> = [
    {
      key: 'confirmed',
      label: t('pos.trackerStepConfirmed'),
      timestamp: order.confirmed_at || undefined,
      icon: CheckCircle2,
    },
    {
      key: 'cooking',
      label: t('pos.trackerStepCooking'),
      timestamp: order.cooking_at || undefined,
      icon: ChefHat,
    },
    {
      key: 'ready',
      label: t('pos.trackerStepReady'),
      timestamp: order.ready_at || undefined,
      icon: UtensilsCrossed,
    },
    {
      key: 'completed',
      label: t('pos.trackerStepCompleted'),
      timestamp: order.completed_at || undefined,
      icon: PackageCheck,
    },
  ];

  const activeIdx = Math.max(
    0,
    steps.findIndex((s) => s.key === lifecycle),
  );

  return (
    <div
      className="p-4 rounded-[var(--radius-container)] flex flex-col gap-3"
      style={{
        backgroundColor: 'var(--color-bg-surface)',
        border: '1px solid var(--color-border-subtle)',
      }}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-[14px] font-extrabold m-0">{t('pos.trackerStepperTitle')}</h3>
        {isLivePolling && lifecycle !== 'completed' ? (
          <span
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold"
            style={{ color: 'var(--color-success)' }}
          >
            <span
              className="ax-live-dot"
              aria-hidden="true"
              style={{ color: 'var(--color-success)', width: '6px', height: '6px' }}
            />
            <span>{t('pos.trackerLivePolling')}</span>
          </span>
        ) : null}
      </div>

      <ol className="list-none m-0 p-0 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
        {steps.map((step, idx) => {
          const isPassed = idx <= activeIdx;
          const isCurrent = idx === activeIdx;
          const IconComp = step.icon;

          return (
            <li
              key={step.key}
              aria-current={isCurrent ? 'step' : undefined}
              className="p-2.5 rounded-[var(--radius-element)] flex sm:flex-col items-center sm:items-start gap-2.5 sm:gap-1.5"
              style={
                isCurrent
                  ? {
                      backgroundColor: 'var(--color-accent-muted)',
                      border: '1.5px solid var(--color-accent)',
                    }
                  : isPassed
                    ? {
                        backgroundColor: 'var(--color-success-muted)',
                        border: '1px solid var(--color-border-subtle)',
                      }
                    : {
                        backgroundColor: 'var(--color-bg-muted)',
                        border: '1px solid var(--color-border-subtle)',
                        opacity: 0.65,
                      }
              }
            >
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center shrink-0"
                style={
                  isCurrent
                    ? {
                        backgroundColor: 'var(--color-accent)',
                        color: 'var(--color-on-accent)',
                      }
                    : isPassed
                      ? {
                          backgroundColor: 'var(--color-success)',
                          color: '#ffffff',
                        }
                      : {
                          backgroundColor: 'var(--color-bg-surface)',
                          color: 'var(--color-text-secondary)',
                        }
                }
              >
                <IconComp className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-bold leading-snug">{step.label}</div>
                {step.timestamp ? (
                  <div
                    className="text-[11px] ax-tabular"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {formatWibTimeOnly(step.timestamp)} WIB
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
