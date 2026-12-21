import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, Sparkles } from 'lucide-react';
import { VoucherTicketCard, pickTicketVariant } from '@/components/VoucherTicketCard';
import { Badge, Button, EmptyState, SegmentedControl, Sheet, useToast } from '@/components/ui';
import { useCartStore } from '@/lib/cart-store';
import { formatIdr, formatJakartaDate } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { AX_DURATION, AX_EASE } from '@/lib/motion-tokens';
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
  const { voucherCode, setVoucherCode } = useCartStore();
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
            <AnimatePresence initial={false}>
              {filtered.map((ann, idx) => {
                const isPersonal = Boolean(ann.is_personal || ann.audience === 'specific');
                const discountText =
                  ann.discount_type === 'percent'
                    ? `${ann.discount_value}%`
                    : formatIdr(ann.discount_value);

                return (
                  <motion.div
                    key={ann.id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: -6 }}
                    transition={{
                      duration: AX_DURATION.fastMax,
                      ease: AX_EASE.standard,
                    }}
                  >
                    {ann.voucher_code ? (
                      <div className="flex flex-col gap-2">
                        <VoucherTicketCard
                          voucher={ann}
                          variant={pickTicketVariant(ann, idx)}
                          compact
                          applied={voucherCode === ann.voucher_code}
                          onCopy={(code) => void handleCopyCode(code)}
                          onApply={(code) => {
                            setVoucherCode(code);
                            pushToast(
                              t('voucher.applied', {
                                code,
                                discount: discountText,
                              }),
                              'success',
                            );
                            onClose();
                          }}
                        />
                        {ann.message ? (
                          <p
                            className="text-[12px] m-0 px-1 leading-relaxed whitespace-pre-line"
                            style={{ color: 'var(--color-text-secondary)' }}
                          >
                            {ann.message}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <article
                        className="p-3.5 rounded-[var(--radius-container)] flex flex-col gap-2"
                        style={{
                          backgroundColor: 'var(--color-bg-card)',
                          border: '1px solid var(--color-border-default)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge tone={isPersonal ? 'sunflare' : 'accent'}>
                              {isPersonal
                                ? t('voucher.personalBadge')
                                : t(categoryLabelKey(ann.category))}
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
                      </article>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>
    </Sheet>
  );
}
