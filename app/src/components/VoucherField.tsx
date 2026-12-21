import { useEffect, useId, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Ticket, X } from 'lucide-react';
import { VoucherTicketCard, pickTicketVariant } from '@/components/VoucherTicketCard';
import { Badge, Button, Input } from '@/components/ui';
import type { EvaluatedVoucher } from '@/lib/cart-store';
import { formatIdr, resolveVoucherStatus } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { AX_DURATION, AX_EASE } from '@/lib/motion-tokens';
import type { AnnouncementItem } from '@/lib/types';

export interface VoucherFieldProps {
  appliedCode: string;
  evaluated: EvaluatedVoucher | null;
  announcements: AnnouncementItem[];
  compact?: boolean;
  onApplyCode: (code: string) => void;
  onRemoveCode: () => void;
}

export function VoucherField({
  appliedCode,
  evaluated,
  announcements,
  compact = false,
  onApplyCode,
  onRemoveCode,
}: VoucherFieldProps) {
  const { t } = useI18n();
  const inputId = useId();
  const [draft, setDraft] = useState(appliedCode);

  useEffect(() => {
    setDraft(appliedCode);
  }, [appliedCode]);

  const eligibleVouchers = announcements.filter(
    (a) => Boolean(a.voucher_code) && resolveVoucherStatus(a) === 'Aktif',
  );

  const triggerApply = () => {
    const cleaned = draft.trim().toUpperCase();
    if (!cleaned) return;
    onApplyCode(cleaned);
  };

  let errorMsg = '';
  if (evaluated && evaluated.errorReason) {
    if (evaluated.errorReason === 'expired') {
      errorMsg = t('voucher.expired');
    } else if (evaluated.errorReason === 'quotaExhausted') {
      errorMsg = t('voucher.quotaExhausted');
    } else if (evaluated.errorReason === 'alreadyUsed') {
      errorMsg = t('voucher.alreadyUsed');
    } else if (evaluated.errorReason === 'notEligible') {
      errorMsg = t('voucher.notEligible');
    } else if (evaluated.errorReason === 'minOrder') {
      errorMsg = t('voucher.minOrder', {
        min: formatIdr(evaluated.minOrderRequired),
        code: evaluated.code,
      });
    } else {
      errorMsg = t('voucher.notFound');
    }
  }

  return (
    <div
      className="rounded-[var(--radius-element)] p-3 flex flex-col gap-2.5 min-w-0"
      style={{
        backgroundColor: 'var(--color-bg-muted)',
        border: '1px solid var(--color-border-subtle)',
      }}
    >
      <label
        htmlFor={inputId}
        className="flex items-center gap-1.5 text-[12px] font-bold"
        style={{ color: 'var(--color-text-primary)' }}
      >
        <Ticket className="w-3.5 h-3.5" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
        <span>{t('voucher.label')}</span>
      </label>

      {appliedCode && evaluated && !evaluated.errorReason ? (
        <div
          className="flex items-center justify-between gap-2 px-3 py-2 rounded-[var(--radius-element)]"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            border: '1px solid var(--color-border-default)',
          }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Badge tone="sunflare">{appliedCode}</Badge>
              <span
                className="ax-tabular text-[12px] font-bold"
                style={{ color: 'var(--color-success)' }}
              >
                -{formatIdr(evaluated.discountIdr)}
              </span>
            </div>
          </div>
          <button
            type="button"
            aria-label={t('voucher.removeBtn')}
            onClick={() => {
              setDraft('');
              onRemoveCode();
            }}
            className="ax-pressable inline-flex items-center gap-1 min-h-[40px] min-w-[40px] px-2.5 rounded-[var(--radius-element)] text-[12px] font-semibold cursor-pointer"
            style={{
              backgroundColor: 'var(--color-bg-muted)',
              color: 'var(--color-text-primary)',
            }}
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('voucher.removeBtn')}</span>
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Input
            id={inputId}
            value={draft}
            onChange={(e) => setDraft(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                triggerApply();
              }
            }}
            placeholder={t('voucher.placeholder')}
            invalid={Boolean(errorMsg)}
            className="flex-1 min-w-0 uppercase"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!draft.trim()}
            onClick={triggerApply}
          >
            {t('voucher.applyBtn')}
          </Button>
        </div>
      )}

      {errorMsg ? (
        <div className="flex items-center justify-between gap-2">
          <p
            role="alert"
            className="text-[12px] font-medium m-0 flex-1 min-w-0"
            style={{ color: 'var(--color-error)' }}
          >
            {errorMsg}
          </p>
          {appliedCode ? (
            <button
              type="button"
              onClick={() => {
                setDraft('');
                onRemoveCode();
              }}
              className="min-h-[40px] px-2.5 text-[12px] font-semibold underline cursor-pointer shrink-0 bg-transparent border-0"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {t('voucher.removeBtn')}
            </button>
          ) : null}
        </div>
      ) : null}

      {eligibleVouchers.length > 0 && (!appliedCode || Boolean(errorMsg)) ? (
        <div className="flex flex-col gap-2 pt-0.5 min-w-0">
          <span
            className="text-[11px] font-semibold"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {t('voucher.availableLabel')}
          </span>
          <div className="flex flex-col gap-2 min-w-0">
            <AnimatePresence initial={false}>
              {eligibleVouchers.slice(0, 4).map((ann, idx) => (
                <motion.div
                  key={ann.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -4 }}
                  transition={{
                    duration: AX_DURATION.fastMax,
                    ease: AX_EASE.standard,
                  }}
                >
                  <VoucherTicketCard
                    voucher={ann}
                    variant={pickTicketVariant(ann, idx)}
                    compact={compact}
                    applied={appliedCode === ann.voucher_code && Boolean(evaluated && !evaluated.errorReason)}
                    onApply={(code) => {
                      setDraft(code);
                      onApplyCode(code);
                    }}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      ) : null}
    </div>
  );
}
