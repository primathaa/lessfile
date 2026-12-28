import { Flame } from 'lucide-react';
import { Badge } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { MenuVariantOption, VariantKind } from '@/lib/menu-variants';

export interface VariantBadgeProps {
  label: string;
  kind: VariantKind;
  compact?: boolean;
}

export function VariantBadge({ label, kind, compact = false }: VariantBadgeProps) {
  const { tc } = useI18n();
  if (!label) return null;

  const isSpicy = kind === 'spicy';
  return (
    <Badge
      tone={isSpicy ? 'secondary' : 'neutral'}
      className={compact ? 'text-[10px] px-1.5 py-0' : ''}
    >
      <span className="inline-flex items-center gap-1">
        {isSpicy ? <Flame className="w-3 h-3 shrink-0" aria-hidden="true" /> : null}
        <span>{tc(label)}</span>
      </span>
    </Badge>
  );
}

export interface VariantSwitcherProps {
  variants: MenuVariantOption[];
  selectedCode: string;
  onSelect: (code: string) => void;
  qtyByCode?: ReadonlyMap<string, number>;
  size?: 'compact' | 'md';
  ariaLabel?: string;
}

export function VariantSwitcher({
  variants,
  selectedCode,
  onSelect,
  qtyByCode,
  size = 'compact',
  ariaLabel,
}: VariantSwitcherProps) {
  const { t, tc } = useI18n();
  if (variants.length <= 1) return null;

  const isCompact = size === 'compact';

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel || t('menu.variantLabel')}
      className={`inline-flex items-center gap-1 p-0.5 rounded-[var(--radius-full)] w-full ${
        isCompact ? 'max-w-full' : ''
      }`}
      style={{
        backgroundColor: 'var(--color-bg-muted)',
        border: '1px solid var(--color-border-subtle)',
      }}
    >
      {variants.map((opt) => {
        const isSelected = opt.item.code === selectedCode;
        const isSpicy = opt.kind === 'spicy';
        const disabled = !opt.available;
        const inCartQty = qtyByCode?.get(opt.item.code) ?? 0;

        const activeStyle = isSpicy
          ? {
              backgroundColor: 'var(--color-accent-secondary)',
              color: 'var(--color-on-accent-secondary)',
              boxShadow: 'var(--shadow-low)',
            }
          : {
              backgroundColor: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
              boxShadow: 'var(--shadow-low)',
            };

        const inactiveStyle = {
          backgroundColor: 'transparent',
          color: 'var(--color-text-secondary)',
        };

        return (
          <button
            key={opt.item.code}
            type="button"
            role="radio"
            aria-checked={isSelected}
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              if (!disabled) onSelect(opt.item.code);
            }}
            className={`ax-pressable flex-1 min-w-0 inline-flex items-center justify-center gap-1 rounded-[var(--radius-full)] font-bold border-0 transition-colors ${
              isCompact
                ? 'min-h-[40px] md:min-h-[34px] px-2.5 text-[12px] md:text-[11px]'
                : 'min-h-[44px] px-3 text-[13px]'
            } ${disabled ? 'opacity-45 cursor-not-allowed line-through' : 'cursor-pointer'}`}
            style={isSelected && !disabled ? activeStyle : inactiveStyle}
          >
            {isSpicy ? (
              <Flame
                className={isCompact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'}
                aria-hidden="true"
              />
            ) : null}
            <span className="truncate">{tc(opt.label)}</span>
            {disabled ? (
              <span className="shrink-0 text-[10px] font-semibold no-underline">
                ({t('menu.variantOutShort')})
              </span>
            ) : inCartQty > 0 ? (
              <span
                className="ax-tabular shrink-0 inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-extrabold"
                style={
                  isSelected
                    ? {
                        backgroundColor: 'rgba(17, 17, 18, 0.18)',
                        color: 'inherit',
                      }
                    : {
                        backgroundColor: isSpicy
                          ? 'var(--color-accent-secondary-muted)'
                          : 'var(--color-accent-muted)',
                        color: isSpicy
                          ? 'var(--color-text-accent-secondary)'
                          : 'var(--color-text-accent)',
                      }
                }
              >
                {inCartQty}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
