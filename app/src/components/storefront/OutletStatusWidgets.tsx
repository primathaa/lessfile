import { AlertTriangle, ArrowRightLeft, CalendarOff, Clock, Store } from 'lucide-react';
import { Badge, Button, Dialog, type BadgeTone } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { formatWibTimeOnly, isOvernightSchedule } from '@/lib/pos-receipt';
import type {
  OpenOutletSummary,
  OutletOperationalStatus,
  PublicOutletStatus,
} from '@/lib/types';

export interface OutletDisplayInfo {
  tone: BadgeTone;
  badgeLabel: string;
  detailText: string;
  isOpen: boolean;
  isOvernight: boolean;
  closeDisplay: string;
}

export function getOutletDisplayInfo(
  outlet: PublicOutletStatus,
  t: (key: string, params?: Record<string, string | number>) => string,
): OutletDisplayInfo {
  const closeDisplay = outlet.session_open_until
    ? formatWibTimeOnly(outlet.session_open_until)
    : outlet.close_time || '22:00';
  const overnight = isOvernightSchedule(outlet.open_time, closeDisplay);

  if (outlet.effective_status === 'open') {
    return {
      tone: 'success',
      badgeLabel: overnight
        ? t('pos.outletOpenUntilTomorrow', { time: closeDisplay })
        : t('pos.outletOpenUntil', { time: closeDisplay }),
      detailText: overnight
        ? t('pos.outletOpenUntilTomorrowShort', { time: closeDisplay })
        : t('pos.outletOpenUntilShort', { time: closeDisplay }),
      isOpen: true,
      isOvernight: overnight,
      closeDisplay,
    };
  }

  if (outlet.effective_status === 'preparing') {
    return {
      tone: 'warning',
      badgeLabel: t('pos.outletPreparingBadge'),
      detailText: t('pos.outletPreparingSchedule', {
        open: outlet.open_time || '10:00',
        close: outlet.close_time || '22:00',
      }),
      isOpen: false,
      isOvernight: isOvernightSchedule(outlet.open_time, outlet.close_time),
      closeDisplay: outlet.close_time || '22:00',
    };
  }

  if (outlet.effective_status === 'holiday') {
    const reason = outlet.holiday_reason.trim();
    return {
      tone: 'danger',
      badgeLabel: t('pos.outletHolidayBadge'),
      detailText: reason
        ? t('pos.outletHolidayReason', { reason })
        : t('pos.outletBannerHolidayFallback'),
      isOpen: false,
      isOvernight: false,
      closeDisplay: outlet.close_time || '22:00',
    };
  }

  return {
    tone: 'danger',
    badgeLabel: t('pos.outletClosedUntil', { time: outlet.open_time || '10:00' }),
    detailText: t('pos.outletPreparingSchedule', {
      open: outlet.open_time || '10:00',
      close: outlet.close_time || '22:00',
    }),
    isOpen: false,
    isOvernight: isOvernightSchedule(outlet.open_time, outlet.close_time),
    closeDisplay: outlet.close_time || '22:00',
  };
}

export interface OutletStatusBadgeProps {
  outlet: PublicOutletStatus;
  className?: string;
}

export function OutletStatusBadge({ outlet, className = '' }: OutletStatusBadgeProps) {
  const { t } = useI18n();
  const info = getOutletDisplayInfo(outlet, t);

  return (
    <Badge tone={info.tone} className={className}>
      <span className="inline-flex items-center gap-1.5 min-w-0">
        {info.isOpen ? (
          <span
            className="ax-live-dot shrink-0"
            aria-hidden="true"
            style={{ width: '6px', height: '6px' }}
          />
        ) : (
          <span
            className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
            aria-hidden="true"
            style={{ backgroundColor: 'currentColor' }}
          />
        )}
        <span className="truncate">{info.badgeLabel}</span>
      </span>
    </Badge>
  );
}

export interface OutletClosedBannerProps {
  outlet: PublicOutletStatus;
  openOutlets: Array<PublicOutletStatus | OpenOutletSummary>;
  allOutlets?: PublicOutletStatus[];
  onSwitchBranch: (branchNameOrId: string) => void;
  compact?: boolean;
}

export function OutletClosedBanner({
  outlet,
  openOutlets,
  allOutlets = [],
  onSwitchBranch,
  compact = false,
}: OutletClosedBannerProps) {
  const { t } = useI18n();
  if (outlet.effective_status === 'open') return null;

  const isHoliday = outlet.effective_status === 'holiday';
  const isPreparing = outlet.effective_status === 'preparing';

  const title = isHoliday
    ? t('pos.outletBannerHolidayTitle', { branch: outlet.name })
    : isPreparing
      ? t('pos.outletBannerPreparingTitle', { branch: outlet.name })
      : t('pos.outletBannerClosedTitle', { branch: outlet.name });

  const description = isHoliday
    ? outlet.holiday_reason.trim()
      ? t('pos.outletBannerHolidayDesc', { reason: outlet.holiday_reason.trim() })
      : t('pos.outletBannerHolidayFallback')
    : isPreparing
      ? t('pos.outletBannerPreparingDesc', {
          open: outlet.open_time || '10:00',
          close: outlet.close_time || '22:00',
        })
      : t('pos.outletBannerClosedDesc', { open: outlet.open_time || '10:00' });

  const otherOpen = openOutlets.filter((o) => o.outlet_id !== outlet.outlet_id);
  const nearestOpenTime =
    allOutlets
      .map((o) => o.open_time)
      .filter(Boolean)
      .sort()[0] ||
    outlet.open_time ||
    '10:00';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-[var(--radius-container)] flex flex-col gap-3 ${compact ? 'p-3.5' : 'p-4'}`}
      style={{
        backgroundColor: isPreparing ? 'var(--color-warning-muted)' : 'var(--color-error-muted)',
        border: `1px solid ${isPreparing ? 'var(--color-warning)' : 'var(--color-error)'}`,
      }}
    >
      <div className="flex items-start gap-2.5">
        {isHoliday ? (
          <CalendarOff
            className="w-5 h-5 mt-0.5 shrink-0"
            style={{ color: 'var(--color-error)' }}
            aria-hidden="true"
          />
        ) : isPreparing ? (
          <Clock
            className="w-5 h-5 mt-0.5 shrink-0"
            style={{ color: 'var(--color-warning)' }}
            aria-hidden="true"
          />
        ) : (
          <AlertTriangle
            className="w-5 h-5 mt-0.5 shrink-0"
            style={{ color: 'var(--color-error)' }}
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 flex-1">
          <div
            className="text-[14px] font-extrabold leading-snug"
            style={{ color: 'var(--color-text-primary)' }}
          >
            {title}
          </div>
          <p
            className="text-[13px] m-0 mt-0.5 leading-relaxed"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {description}
          </p>
        </div>
      </div>

      {otherOpen.length > 0 ? (
        <div
          className="flex flex-col gap-2 pt-2.5"
          style={{ borderTop: '1px solid var(--color-border-default)' }}
        >
          <div className="text-[12px] font-bold" style={{ color: 'var(--color-text-primary)' }}>
            {t('pos.outletOtherOpenHeading')}
          </div>
          <div className="flex flex-col gap-2">
            {otherOpen.map((alt) => {
              const closeTime = alt.session_open_until
                ? formatWibTimeOnly(alt.session_open_until)
                : alt.close_time || '22:00';
              const overnight = isOvernightSchedule(alt.open_time, closeTime);
              return (
                <div
                  key={alt.outlet_id}
                  className="p-2.5 rounded-[var(--radius-element)] flex items-center justify-between gap-2.5 flex-wrap"
                  style={{
                    backgroundColor: 'var(--color-bg-surface)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[13px] font-bold">
                      <Store
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: 'var(--color-success)' }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{alt.name}</span>
                    </div>
                    <div
                      className="text-[12px] font-medium mt-0.5"
                      style={{ color: 'var(--color-success)' }}
                    >
                      {overnight
                        ? t('pos.outletOpenUntilTomorrowShort', { time: closeTime })
                        : t('pos.outletOpenUntilShort', { time: closeTime })}
                    </div>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => onSwitchBranch(alt.name)}
                  >
                    {t('pos.outletSwitchBtn')}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          className="text-[12px] font-medium pt-2"
          style={{
            borderTop: '1px solid var(--color-border-default)',
            color: 'var(--color-text-secondary)',
          }}
        >
          {t('pos.outletAllClosedDesc', { time: nearestOpenTime })}
        </div>
      )}
    </div>
  );
}

export interface OutletNotOpenRaceModalProps {
  open: boolean;
  branchName: string;
  outletStatus: OutletOperationalStatus;
  holidayReason: string;
  openOutlets: OpenOutletSummary[];
  onClose: () => void;
  onSwitchBranch: (branchNameOrId: string) => void;
}

export function OutletNotOpenRaceModal({
  open,
  branchName,
  outletStatus,
  holidayReason,
  openOutlets,
  onClose,
  onSwitchBranch,
}: OutletNotOpenRaceModalProps) {
  const { t } = useI18n();

  const syntheticOutlet: PublicOutletStatus = {
    outlet_id: '__race__',
    name: branchName,
    effective_status: outletStatus,
    open_time: '10:00',
    close_time: '22:00',
    session_open_until: '',
    opened_at: '',
    opened_by: '',
    is_holiday: outletStatus === 'holiday',
    holiday_reason: holidayReason,
    holiday_date: '',
    updated_at: '',
    updated_by: '',
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('pos.raceModalTitle')}
      description={t('pos.raceModalDesc', { branch: branchName })}
      closeLabel={t('common.close')}
      maxWidthClass="max-w-lg"
    >
      <div className="flex flex-col gap-4">
        <OutletClosedBanner
          outlet={syntheticOutlet}
          openOutlets={openOutlets}
          onSwitchBranch={(nextBranch) => {
            onSwitchBranch(nextBranch);
            onClose();
          }}
        />
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
