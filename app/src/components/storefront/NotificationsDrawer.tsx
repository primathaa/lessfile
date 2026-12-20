import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Copy, Sparkles, Ticket } from 'lucide-react';
import { Badge, Button, EmptyState, SegmentedControl, Sheet, useToast } from '@/components/ui';
import { useCartStore } from '@/lib/cart-store';
import { formatIdr, formatJakartaDate } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import type { AnnouncementCategory, AnnouncementItem } from '@/lib/types';

export interface NotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  announcements: AnnouncementItem[];
  isMemberSignedIn: boolean;
}

function categoryLabelKey(cat: AnnouncementCategory): string {
  switch (cat) {
    case 'update':
      return 'notif.catUpdate';
    case 'promo':
      return 'notif.catPromo';
    case 'voucher':
      return 'notif.catVoucher';
    case 'maintenance':
      return 'notif.catMaintenance';
    case 'milestone':
      return 'notif.catMilestone';
    default:
      return 'notif.catInfo';
  }
}

export function NotificationsDrawer({
  open,
  onClose,
  announcements,
  isMemberSignedIn,
}: NotificationsDrawerProps) {
  const { t, locale } = useI18n();
  const { pushToast } = useToast();
  const { setVoucherCode } = useCartStore();
  const [tab, setTab] = useState<'all' | 'personal' | 'general'>('all');

  const personalCount = useMemo(
    () => announcements.filter((a) => a.is_personal || a.audience === 'specific').length,
    [announcements],
  );

  const filtered = useMemo(() => {
    if (tab === 'personal') {
      return announcements.filter((a) => a.is_personal || a.audience === 'specific');
    }
    if (tab === 'general') {
      return announcements.filter((a) => !a.is_personal && a.audience !== 'specific');
    }
    return announcements;
  }, [announcements, tab]);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      pushToast(t('voucher.copied', { code }), 'success');
    } catch {
      pushToast(code, 'info');
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      side="right"
      title={t('notif.modalTitle')}
      closeLabel={t('common.close')}
    >
      <div className="flex flex-col gap-3.5">
        <SegmentedControl
          ariaLabel={t('notif.modalTitle')}
          fullWidth
          value={tab}
          onChange={setTab}
          options={[
            { value: 'all', label: t('notif.tabAll'), badge: announcements.length },
            { value: 'personal', label: t('notif.tabPersonal'), badge: personalCount },
            { value: 'general', label: t('notif.tabGeneral') },
          ]}
        />

        {!isMemberSignedIn ? (
          <div
            className="p-3.5 rounded-[var(--radius-container)] flex flex-col gap-2.5"
            style={{
              backgroundColor: 'var(--color-accent-muted)',
              border: '1px solid var(--color-border-subtle)',
            }}
          >
            <div className="flex items-start gap-2">
              <Sparkles
                className="w-4 h-4 mt-0.5 shrink-0"
                style={{ color: 'var(--color-text-accent)' }}
                aria-hidden="true"
              />
              <p className="text-[12px] leading-snug m-0" style={{ color: 'var(--color-text-primary)' }}>
                {t('notif.guestBanner')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link to="/akun/masuk" onClick={onClose} className="no-underline">
                <Button size="sm" variant="primary">
                  {t('account.signInBtn')}
                </Button>
              </Link>
              <Link to="/akun/daftar" onClick={onClose} className="no-underline">
                <Button size="sm" variant="outline">
                  {t('account.registerBtn')}
                </Button>
              </Link>
            </div>
          </div>
        ) : null}

        {filtered.length === 0 ? (
          <EmptyState
            compact
            icon={<Bell className="w-5 h-5" aria-hidden="true" />}
            title={t('notif.empty')}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {filtered.map((ann) => {
              const isPersonal = Boolean(ann.is_personal || ann.audience === 'specific');
              const discountText =
                ann.discount_type === 'percent'
                  ? `${ann.discount_value}%`
                  : formatIdr(ann.discount_value);

              return (
                <article
                  key={ann.id}
                  className="p-3.5 rounded-[var(--radius-container)] flex flex-col gap-2"
                  style={{
                    backgroundColor: 'var(--color-bg-card)',
                    border: '1px solid var(--color-border-default)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge tone={isPersonal ? 'sunflare' : 'accent'}>
                        {isPersonal ? t('voucher.personalBadge') : t(categoryLabelKey(ann.category))}
                      </Badge>
                      {isPersonal ? (
                        <Badge tone="neutral">{t(categoryLabelKey(ann.category))}</Badge>
                      ) : null}
                    </div>
                    {ann.created_at ? (
                      <span
                        className="ax-tabular text-[11px]"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        {formatJakartaDate(ann.created_at, locale)}
                      </span>
                    ) : null}
                  </div>

                  <h3
                    className="text-[14px] font-bold m-0 leading-snug"
                    style={{ color: 'var(--color-text-primary)' }}
                  >
                    {ann.title}
                  </h3>
                  <p
                    className="text-[13px] m-0 leading-relaxed whitespace-pre-line"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {ann.message}
                  </p>

                  {ann.voucher_code ? (
                    <div
                      className="mt-1 p-2.5 rounded-[var(--radius-element)] flex flex-col gap-2"
                      style={{
                        backgroundColor: 'var(--color-bg-muted)',
                        border: '1px dashed var(--color-border-default)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <Ticket
                            className="w-4 h-4 shrink-0"
                            style={{ color: 'var(--color-text-accent)' }}
                            aria-hidden="true"
                          />
                          <span
                            className="font-mono text-[13px] font-bold tracking-wide"
                            style={{ color: 'var(--color-text-primary)' }}
                          >
                            {ann.voucher_code}
                          </span>
                          <Badge tone="sunflare">-{discountText}</Badge>
                        </div>
                      </div>
                      <div
                        className="flex items-center gap-2 flex-wrap text-[11px]"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        {ann.min_order > 0 ? (
                          <span>
                            {t('voucher.minOrderNote', { min: formatIdr(ann.min_order) })}
                          </span>
                        ) : null}
                        {ann.expires_at ? (
                          <span>
                            · {t('voucher.expiresNote', { date: formatJakartaDate(ann.expires_at, locale) })}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => {
                            setVoucherCode(ann.voucher_code);
                            pushToast(
                              t('voucher.applied', {
                                code: ann.voucher_code,
                                discount: discountText,
                              }),
                              'success',
                            );
                            onClose();
                          }}
                        >
                          {t('voucher.useBtn')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          leftIcon={<Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                          onClick={() => void handleCopyCode(ann.voucher_code)}
                        >
                          {t('voucher.copyBtn')}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
}
