import { useMemo, useState } from 'react';
import { Check, Copy, Info } from 'lucide-react';
import { Badge, Button, Dialog } from '@/components/ui';
import {
  formatIdr,
  formatVoucherExpiry,
  formatVoucherHighlight,
} from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import type { AnnouncementItem } from '@/lib/types';

export type VoucherTicketVariant = 'yellow' | 'bloodwine' | 'neutral';

export type VoucherTicketData = Pick<
  AnnouncementItem,
  | 'title'
  | 'message'
  | 'voucher_code'
  | 'discount_type'
  | 'discount_value'
  | 'max_discount'
  | 'min_order'
  | 'max_uses'
  | 'used_count'
  | 'per_user_limit'
  | 'expires_at'
  | 'terms'
  | 'audience'
  | 'is_personal'
>;

export interface VoucherTicketCardProps {
  voucher: VoucherTicketData;
  variant?: VoucherTicketVariant;
  compact?: boolean;
  applied?: boolean;
  previewOnly?: boolean;
  onApply?: (code: string) => void;
  onCopy?: (code: string) => void;
}

type VoucherArtKind = 'chicken-plate' | 'chicken-burger' | 'iced-tea';

function matchArtKeywords(text: string): VoucherArtKind | null {
  const s = text.toLowerCase();
  if (/\b(teh|tea|minum|drink|esteh)\b/.test(s) || s.includes('es teh')) {
    return 'iced-tea';
  }
  if (/\b(burger|combo)\b/.test(s)) {
    return 'chicken-burger';
  }
  if (/\b(ayam|chicken|boneless|crispy|alacarte|reguler|ekonomis)\b/.test(s)) {
    return 'chicken-plate';
  }
  return null;
}

function pickVoucherArt(voucher: VoucherTicketData): VoucherArtKind {
  const primary = matchArtKeywords(`${voucher.title} ${voucher.voucher_code}`);
  if (primary) return primary;
  const secondary = matchArtKeywords(voucher.message || '');
  if (secondary) return secondary;
  const code = (voucher.voucher_code || voucher.title || 'LF').toUpperCase();
  let hash = 0;
  for (let i = 0; i < code.length; i += 1) {
    hash = (hash * 31 + code.charCodeAt(i)) % 997;
  }
  const kinds: VoucherArtKind[] = ['chicken-plate', 'chicken-burger', 'iced-tea'];
  return kinds[hash % kinds.length];
}

function buildBarcodeBars(seed: string): Array<{ y: number; h: number }> {
  const clean = (seed || 'LESSFILLE').toUpperCase();
  const bars: Array<{ y: number; h: number }> = [];
  let y = 2;
  let idx = 0;
  while (y < 92) {
    const ch = clean.charCodeAt(idx % clean.length);
    const bit = ((ch + idx * 7) % 5);
    const h = bit === 0 ? 4.2 : bit === 1 ? 2.6 : bit === 2 ? 1.5 : bit === 3 ? 3.2 : 1.8;
    const gap = bit % 2 === 0 ? 2.2 : 1.7;
    if (y + h <= 96) {
      bars.push({ y, h });
    }
    y += h + gap;
    idx += 1;
  }
  return bars;
}

function FallbackMonolineSvg({ kind, className }: { kind: VoucherArtKind; className?: string }) {
  if (kind === 'chicken-burger') {
    return (
      <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
        <path d="M12 28C12 18 21 13 32 13C43 13 52 18 52 28H12Z" />
        <path d="M10 34C14 31 18 37 22 34C26 31 30 37 34 34C38 31 42 37 46 34C50 31 53 35 54 34" />
        <rect x="12" y="38" width="40" height="7" rx="3.5" />
        <path d="M14 45H50V49C50 51.8 47.8 54 45 54H19C16.2 54 14 51.8 14 49V45Z" />
      </svg>
    );
  }
  if (kind === 'iced-tea') {
    return (
      <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
        <path d="M36 10L41 22" />
        <path d="M18 22H46L42 54H22L18 22Z" />
        <path d="M20 34C25 32 39 36 44 33" />
        <rect x="25" y="38" width="6" height="6" rx="1" />
        <rect x="33" y="42" width="6" height="6" rx="1" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <ellipse cx="32" cy="44" rx="22" ry="8" />
      <path d="M18 40C17 31 24 24 33 25C41 26 47 32 46 40" />
      <path d="M26 22C26 18 29 17 29 14" />
      <path d="M36 21C36 17 39 16 39 13" />
    </svg>
  );
}

export function pickTicketVariant(
  voucher: VoucherTicketData,
  index = 0,
): VoucherTicketVariant {
  if (voucher.is_personal || voucher.audience === 'specific') {
    return 'bloodwine';
  }
  if (voucher.discount_type === 'percent') {
    return index % 2 === 1 ? 'bloodwine' : 'yellow';
  }
  return index % 3 === 1 ? 'bloodwine' : 'yellow';
}

export function VoucherTicketCard({
  voucher,
  variant = 'yellow',
  compact = false,
  applied = false,
  previewOnly = false,
  onApply,
  onCopy,
}: VoucherTicketCardProps) {
  const { t, locale } = useI18n();
  const [termsOpen, setTermsOpen] = useState(false);
  const [artFailed, setArtFailed] = useState(false);

  const code = (voucher.voucher_code || '').trim().toUpperCase();
  const artKind = useMemo(() => pickVoucherArt(voucher), [voucher]);
  const artSrc = `${import.meta.env.BASE_URL}assets/vouchers/${artKind}.webp`;
  const barcodeBars = useMemo(() => buildBarcodeBars(code || voucher.title), [code, voucher.title]);

  const highlight = formatVoucherHighlight(
    voucher.discount_type,
    voucher.discount_value,
  );
  const highlightText = `${highlight.main} ${highlight.suffix}`;
  const expiryLabel = voucher.expires_at
    ? t('voucher.expiresNote', { date: formatVoucherExpiry(voucher.expires_at, locale) })
    : t('voucher.noExpiry');

  const maxUses = Number(voucher.max_uses) || 0;
  const usedCount = Number(voucher.used_count) || 0;
  const remainingQuota = maxUses > 0 ? Math.max(0, maxUses - usedCount) : null;
  const perUserLimit =
    voucher.per_user_limit === undefined ? 1 : Number(voucher.per_user_limit);

  const termsLines = useMemo(() => {
    const raw = (voucher.terms || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean);
    if (raw.length > 0) return raw;

    const auto: string[] = [t('voucher.noTermsFallback')];
    if (voucher.min_order > 0) {
      auto.push(t('voucher.minOrderNote', { min: formatIdr(voucher.min_order) }));
    }
    if (voucher.discount_type === 'percent' && (voucher.max_discount ?? 0) > 0) {
      auto.push(t('voucher.maxDiscountNote', { max: formatIdr(voucher.max_discount ?? 0) }));
    }
    if (perUserLimit > 0) {
      auto.push(t('voucher.singleUseNote', { limit: perUserLimit }));
    }
    if (voucher.expires_at) {
      auto.push(expiryLabel);
    }
    return auto;
  }, [
    expiryLabel,
    perUserLimit,
    t,
    voucher.discount_type,
    voucher.expires_at,
    voucher.max_discount,
    voucher.min_order,
    voucher.terms,
  ]);

  const surfaceStyle =
    variant === 'bloodwine'
      ? {
          backgroundColor: 'var(--color-accent-secondary)',
          color: 'var(--color-on-accent-secondary)',
        }
      : variant === 'neutral'
        ? {
            backgroundColor: 'var(--color-bg-card)',
            color: 'var(--color-text-primary)',
            border: '1px solid var(--color-border-default)',
          }
        : {
            backgroundColor: 'var(--color-accent)',
            color: 'var(--color-on-accent)',
          };

  const actionButtonStyle =
    applied
      ? variant === 'bloodwine'
        ? {
            backgroundColor: 'var(--color-on-accent-secondary)',
            color: 'var(--color-accent-secondary)',
          }
        : {
            backgroundColor: 'var(--color-on-accent)',
            color: 'var(--color-accent)',
          }
      : variant === 'yellow'
        ? {
            backgroundColor: 'var(--color-on-accent)',
            color: 'var(--color-accent)',
          }
        : {
            backgroundColor: 'var(--color-accent)',
            color: 'var(--color-on-accent)',
          };

  const artClass =
    variant === 'bloodwine'
      ? 'ax-voucher-art ax-voucher-art-invert'
      : variant === 'neutral'
        ? 'ax-voucher-art ax-voucher-art-neutral'
        : 'ax-voucher-art ax-voucher-art-light';

  const isPersonal = Boolean(voucher.is_personal || voucher.audience === 'specific');

  return (
    <>
      <div className="ax-voucher-ticket-wrap min-w-0 w-full">
        <article
          className={`ax-voucher-ticket ${compact ? 'ax-voucher-ticket-compact' : ''} min-w-0 w-full`}
          style={surfaceStyle}
          aria-label={`${voucher.title || t('voucher.giftLabel')} ${code}`}
        >
          {/* Left ~74% Main Offer Body */}
          <div
            className={`min-w-0 flex flex-col justify-between ${
              compact ? 'p-2.5 pr-3 gap-1.5' : 'p-3.5 pr-4 gap-2'
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.08em] opacity-85 truncate">
                  {isPersonal ? t('voucher.personalBadge') : t('voucher.giftLabel')}
                </span>
                {remainingQuota !== null ? (
                  <span
                    className="ax-tabular text-[10px] font-bold px-1.5 py-0.5 rounded-[var(--radius-inner)] shrink-0"
                    style={{
                      backgroundColor: 'color-mix(in srgb, currentColor 14%, transparent)',
                    }}
                  >
                    {t('voucher.quotaLeft', { left: remainingQuota })}
                  </span>
                ) : null}
              </div>

              <div
                className={`font-extrabold leading-tight truncate mt-0.5 ${
                  compact ? 'text-[12px]' : 'text-[14px]'
                }`}
              >
                {voucher.title || code}
              </div>
            </div>

            <div
              className={`relative min-w-0 flex flex-col justify-center ${
                compact
                  ? 'min-h-[76px] pr-[86px] py-0.5'
                  : 'min-h-[92px] sm:min-h-[104px] pr-[98px] sm:pr-[118px] py-1'
              }`}
            >
              <div className="relative z-10 min-w-0">
                <div className="text-[9px] font-bold uppercase tracking-[0.08em] opacity-80">
                  {voucher.discount_type === 'percent'
                    ? t('voucher.getUpTo')
                    : t('voucher.discountFlat')}
                </div>
                <div className="ax-tabular font-black leading-none tracking-tight mt-0.5 flex items-baseline gap-1 flex-wrap">
                  <span
                    className={
                      compact
                        ? 'text-[23px] sm:text-[26px]'
                        : 'text-[28px] sm:text-[32px]'
                    }
                  >
                    {highlight.main}
                  </span>
                  <span
                    className={`font-extrabold uppercase tracking-wider opacity-85 ${
                      compact ? 'text-[11px] sm:text-[12px]' : 'text-[13px] sm:text-[14px]'
                    }`}
                  >
                    {highlight.suffix}
                  </span>
                </div>
                {voucher.discount_type === 'percent' && (voucher.max_discount ?? 0) > 0 ? (
                  <div className="text-[10px] font-semibold opacity-85 mt-1 leading-tight">
                    {t('voucher.maxDiscountNote', { max: formatIdr(voucher.max_discount ?? 0) })}
                  </div>
                ) : null}
              </div>

              <div
                aria-hidden="true"
                className={`pointer-events-none select-none absolute -right-1 -bottom-1 flex items-center justify-center ${
                  compact
                    ? 'w-[86px] h-[86px]'
                    : 'w-[98px] h-[98px] sm:w-[114px] sm:h-[114px]'
                }`}
                style={{ transform: 'rotate(-8deg)' }}
              >
                {artFailed ? (
                  <FallbackMonolineSvg kind={artKind} className="w-full h-full opacity-90" />
                ) : (
                  <img
                    src={artSrc}
                    alt=""
                    aria-hidden="true"
                    width={116}
                    height={116}
                    loading="lazy"
                    onError={() => setArtFailed(true)}
                    className={`${artClass} w-full h-full`}
                  />
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-1.5 flex-wrap pt-1 border-t border-current/15">
              <div className="min-w-0 flex flex-col gap-0.5 text-[10px] font-semibold opacity-90 leading-tight">
                {voucher.min_order > 0 ? (
                  <span className="truncate">
                    {t('voucher.minOrderNote', { min: formatIdr(voucher.min_order) })}
                  </span>
                ) : null}
                <span className="truncate">{expiryLabel}</span>
              </div>

              <button
                type="button"
                onClick={() => setTermsOpen(true)}
                className="ax-pressable inline-flex items-center gap-1 min-h-[40px] md:min-h-[28px] px-2 rounded-[var(--radius-inner)] text-[11px] font-bold underline underline-offset-2 cursor-pointer bg-transparent border-0 shrink-0"
                style={{ color: 'inherit' }}
              >
                <Info className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{t('voucher.termsBtn')}</span>
              </button>
            </div>
          </div>

          {/* Perforated vertical dashed tear line */}
          <span className="ax-voucher-ticket-divider" aria-hidden="true" />

          {/* Right ~26% Barcode + Code + Apply Stub */}
          <div
            className={`min-w-0 flex flex-col items-center justify-between text-center ${
              compact ? 'px-2 py-2.5 gap-1.5' : 'px-2.5 py-3 gap-2'
            }`}
          >
            <svg
              viewBox="0 0 60 98"
              preserveAspectRatio="none"
              className={`w-full ${compact ? 'max-w-[44px] h-[44px]' : 'max-w-[54px] h-[54px]'} opacity-90`}
              aria-hidden="true"
            >
              {barcodeBars.map((bar, i) => (
                <rect
                  key={i}
                  x="0"
                  y={bar.y}
                  width="60"
                  height={bar.h}
                  rx="0.6"
                  fill="currentColor"
                />
              ))}
            </svg>

            <div
              className={`font-mono font-extrabold tracking-wider uppercase w-full truncate ${
                compact ? 'text-[10px]' : 'text-[11px]'
              }`}
              title={code}
            >
              {code || 'PROMO'}
            </div>

            {!previewOnly && onApply && code ? (
              <button
                type="button"
                aria-label={t('voucher.clickToApply', { code })}
                aria-pressed={applied}
                onClick={() => onApply(code)}
                className="ax-pressable w-full min-h-[40px] md:min-h-[32px] px-2 rounded-[var(--radius-element)] text-[11px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer border-0"
                style={actionButtonStyle}
              >
                {applied ? <Check className="w-3 h-3 shrink-0" aria-hidden="true" /> : null}
                <span className="truncate">
                  {applied ? t('voucher.appliedBadge') : t('voucher.useBtn')}
                </span>
              </button>
            ) : (
              <span
                className="w-full py-1 px-1.5 rounded-[var(--radius-inner)] text-[10px] font-extrabold uppercase tracking-wide truncate"
                style={{
                  backgroundColor: 'color-mix(in srgb, currentColor 14%, transparent)',
                }}
              >
                {t('voucher.useBtn')}
              </span>
            )}
          </div>
        </article>
      </div>

      {/* Terms & Conditions Modal (Astryx Dialog) */}
      <Dialog
        open={termsOpen}
        onClose={() => setTermsOpen(false)}
        maxWidthClass="max-w-md"
        title={t('voucher.termsTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            {onCopy && code ? (
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                onClick={() => onCopy(code)}
              >
                {t('voucher.copyBtn')}
              </Button>
            ) : null}
            {!previewOnly && onApply && code && !applied ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  onApply(code);
                  setTermsOpen(false);
                }}
              >
                {t('voucher.useBtn')}
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setTermsOpen(false)}>
                {t('common.close')}
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <div
            className="p-3 rounded-[var(--radius-element)] flex items-center justify-between gap-2 flex-wrap"
            style={{
              backgroundColor: 'var(--color-bg-muted)',
              border: '1px solid var(--color-border-subtle)',
            }}
          >
            <div className="min-w-0">
              <div className="text-[14px] font-bold truncate">{voucher.title || code}</div>
              <div className="font-mono text-[12px] font-bold mt-0.5" style={{ color: 'var(--color-text-accent)' }}>
                {code}
              </div>
            </div>
            <Badge tone="sunflare">{highlightText}</Badge>
          </div>

          <div
            className="flex flex-wrap gap-1.5 text-[11px]"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {voucher.min_order > 0 ? (
              <Badge tone="neutral">
                {t('voucher.minOrderNote', { min: formatIdr(voucher.min_order) })}
              </Badge>
            ) : null}
            {voucher.discount_type === 'percent' && (voucher.max_discount ?? 0) > 0 ? (
              <Badge tone="neutral">
                {t('voucher.maxDiscountNote', { max: formatIdr(voucher.max_discount ?? 0) })}
              </Badge>
            ) : null}
            {perUserLimit > 0 ? (
              <Badge tone="neutral">
                {t('voucher.singleUseNote', { limit: perUserLimit })}
              </Badge>
            ) : null}
            {remainingQuota !== null ? (
              <Badge tone="neutral">
                {t('voucher.quotaLeft', { left: remainingQuota })}
              </Badge>
            ) : null}
            <Badge tone="neutral">{expiryLabel}</Badge>
          </div>

          <ul
            className="m-0 pl-5 flex flex-col gap-1.5 text-[13px] leading-relaxed"
            style={{ color: 'var(--color-text-primary)' }}
          >
            {termsLines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      </Dialog>
    </>
  );
}
