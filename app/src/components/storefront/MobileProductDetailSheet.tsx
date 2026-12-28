import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, Minus, Plus, Sparkles } from 'lucide-react';
import { motion, useDragControls, type PanInfo } from 'motion/react';
import { VariantBadge, VariantSwitcher } from '@/components/storefront/VariantSwitcher';
import { Badge } from '@/components/ui';
import { useCartStore } from '@/lib/cart-store';
import { UPGRADE_COMBO_PRICE_IDR, formatIdr, menuImageSrc } from '@/lib/format-helpers';
import { useI18n } from '@/lib/i18n';
import { getDefaultVariantCode, type MenuVariantGroup } from '@/lib/menu-variants';
import { usePresence } from '@/lib/use-presence';

export interface MobileProductDetailSheetProps {
  group: MenuVariantGroup | null;
  selectedVariantCode?: string;
  onSelectVariant?: (groupKey: string, code: string) => void;
  onClose: () => void;
}

export function MobileProductDetailSheet({
  group,
  selectedVariantCode,
  onSelectVariant,
  onClose,
}: MobileProductDetailSheetProps) {
  const { t, tc } = useI18n();
  const { items: cartItems, addItem } = useCartStore();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const lastGroupRef = useRef<MenuVariantGroup | null>(null);
  const dragControls = useDragControls();

  const open = Boolean(group);
  if (group) {
    lastGroupRef.current = group;
  }
  const activeGroup = group ?? lastGroupRef.current;

  const { mounted, state } = usePresence(open, 240);

  const [localVariantCode, setLocalVariantCode] = useState<string>('');
  const [qty, setQty] = useState<number>(1);
  const [wantUpgrade, setWantUpgrade] = useState<boolean>(false);

  useEffect(() => {
    if (group) {
      setLocalVariantCode(selectedVariantCode || getDefaultVariantCode(group));
      setQty(1);
      setWantUpgrade(false);
    }
  }, [group, selectedVariantCode]);

  const resolvedVariantCode = activeGroup
    ? selectedVariantCode &&
      activeGroup.variants.some((v) => v.item.code === selectedVariantCode)
      ? selectedVariantCode
      : localVariantCode &&
          activeGroup.variants.some((v) => v.item.code === localVariantCode)
        ? localVariantCode
        : getDefaultVariantCode(activeGroup)
    : '';

  const activeVariantOpt = activeGroup
    ? (activeGroup.variants.find((v) => v.item.code === resolvedVariantCode) ??
        activeGroup.variants[0] ??
        null)
    : null;
  const activeItem = activeVariantOpt?.item ?? null;

  const qtyByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const ci of cartItems) {
      map.set(ci.code, (map.get(ci.code) ?? 0) + ci.qty);
    }
    return map;
  }, [cartItems]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const timer = window.setTimeout(() => {
      if (panelRef.current && !panelRef.current.contains(document.activeElement)) {
        panelRef.current.focus();
      }
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!mounted || !activeGroup || !activeItem || !activeVariantOpt) return null;
  if (typeof document === 'undefined') return null;

  const handleVariantChange = (nextCode: string) => {
    setLocalVariantCode(nextCode);
    setQty(1);
    onSelectVariant?.(activeGroup.groupKey, nextCode);
  };

  const effectiveUpgrade = activeItem.upgradeEligible ? wantUpgrade : false;
  const unitPriceWithUpgrade =
    activeItem.price + (effectiveUpgrade ? UPGRADE_COMBO_PRICE_IDR : 0);
  const lineTotal = unitPriceWithUpgrade * qty;

  const totalCodeInCart = cartItems
    .filter((ci) => ci.code === activeItem.code)
    .reduce((acc, ci) => acc + ci.qty, 0);
  const remainingStock =
    activeItem.stock !== null ? Math.max(0, activeItem.stock - totalCodeInCart) : 20;
  const maxAddQty = Math.min(20, Math.max(1, remainingStock));
  const isOutOfStock = activeItem.stock !== null && activeItem.stock <= 0;
  const isLowStock = activeItem.stock !== null && activeItem.stock > 0 && activeItem.stock <= 10;
  const cannotAddMore = isOutOfStock || (activeItem.stock !== null && remainingStock <= 0);

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y > 90 || info.velocity.y > 460) {
      onClose();
    }
  };

  const handleAddToCart = () => {
    if (cannotAddMore) return;
    for (let i = 0; i < qty; i += 1) {
      addItem({
        code: activeItem.code,
        name: activeItem.name,
        category: activeItem.categoryTitle,
        variant: activeItem.variant,
        unitPrice: activeItem.price,
        upgrade: effectiveUpgrade,
        maxStock: activeItem.stock ?? undefined,
      });
    }
    onClose();
  };

  return createPortal(
    <div
      data-state={state}
      aria-hidden={!open || undefined}
      className="md:hidden ax-overlay-backdrop fixed inset-0 z-[140] flex items-end justify-center"
      style={{ backgroundColor: 'rgba(10, 19, 23, 0.58)' }}
      onMouseDown={(e) => {
        if (open && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-side="bottom"
        data-state={state}
        className="ax-sheet-panel w-full flex justify-center"
      >
        <motion.div
          ref={panelRef}
          role={open ? 'dialog' : undefined}
          aria-modal={open ? 'true' : undefined}
          aria-labelledby={open ? titleId : undefined}
          tabIndex={-1}
          drag="y"
          dragControls={dragControls}
          dragListener={false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.04, bottom: 0.65 }}
          dragMomentum={false}
          onDragEnd={handleDragEnd}
          className="flex flex-col overflow-hidden w-full rounded-t-3xl"
          style={{
            maxHeight: 'min(92vh, 92dvh)',
            backgroundColor: 'var(--color-bg-popover)',
            boxShadow: 'var(--shadow-high)',
          }}
        >
          {/* Scrollable full-bleed hero image + curved details surface */}
          <div className="overflow-y-auto flex-1 min-h-0">
            <div
              className="relative w-full h-[240px] sm:h-[268px] overflow-hidden touch-none select-none"
              style={{ backgroundColor: 'var(--color-bg-muted)' }}
              onPointerDown={(e) => dragControls.start(e)}
            >
              <img
                src={menuImageSrc(activeItem.code)}
                alt={tc(activeItem.name)}
                className={`w-full h-full object-cover ${isOutOfStock ? 'opacity-55 grayscale' : ''}`}
              />
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-20 pointer-events-none"
                style={{
                  background:
                    'linear-gradient(180deg, rgba(10, 19, 23, 0.48) 0%, transparent 100%)',
                }}
              />
              {/* Swipe pill handle */}
              <div
                aria-hidden="true"
                className="absolute top-2.5 inset-x-0 flex justify-center pointer-events-none"
              >
                <span className="w-11 h-1.5 rounded-full bg-white/75" />
              </div>

              {/* Semi-transparent circular back button */}
              <button
                type="button"
                aria-label={t('common.back')}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={onClose}
                className="ax-mobile-tap-icon absolute top-4 left-4 inline-flex items-center justify-center w-11 h-11 rounded-full cursor-pointer border-0 backdrop-blur-md"
                style={{
                  backgroundColor: 'rgba(17, 17, 18, 0.62)',
                  color: '#ffffff',
                }}
              >
                <ArrowLeft className="w-5 h-5" aria-hidden="true" />
              </button>

              {/* Menu code pill */}
              <span
                className="ax-tabular absolute top-4 right-4 px-2.5 py-1 rounded-full text-[11px] font-bold backdrop-blur-md"
                style={{
                  backgroundColor: 'rgba(17, 17, 18, 0.64)',
                  color: '#ffffff',
                }}
              >
                #{activeItem.code}
              </span>
            </div>

            {/* Curved overlapping content sheet */}
            <div
              className="relative -mt-6 rounded-t-3xl px-4 pt-5 pb-6 flex flex-col gap-4"
              style={{ backgroundColor: 'var(--color-bg-popover)' }}
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Badge tone="neutral">{tc(activeItem.categoryTitle)}</Badge>
                    {!activeGroup.hasMultipleVariants && activeVariantOpt.label ? (
                      <VariantBadge label={activeVariantOpt.label} kind={activeVariantOpt.kind} />
                    ) : null}
                  </div>
                  {isOutOfStock ? (
                    <Badge tone="danger">{t('menu.outOfStock')}</Badge>
                  ) : isLowStock ? (
                    <Badge tone="sunflare">
                      {t('menu.stockLeft', { count: activeItem.stock ?? 0 })}
                    </Badge>
                  ) : (
                    <Badge tone="success">{t('menu.inStock')}</Badge>
                  )}
                </div>

                <h2
                  id={titleId}
                  className="text-[21px] font-extrabold m-0 leading-snug break-words"
                  style={{ color: 'var(--color-text-primary)' }}
                >
                  {tc(activeGroup.baseName)}
                </h2>

                <div
                  className="ax-tabular text-[19px] font-extrabold"
                  style={{ color: 'var(--color-text-accent)' }}
                >
                  {formatIdr(activeItem.price)}
                </div>

                {activeGroup.hasMultipleVariants ? (
                  <div className="flex flex-col gap-1.5 pt-1">
                    <span
                      className="text-[12px] font-bold"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {t('menu.variantLabel')}
                    </span>
                    <VariantSwitcher
                      variants={activeGroup.variants}
                      selectedCode={activeItem.code}
                      onSelect={handleVariantChange}
                      qtyByCode={qtyByCode}
                      size="md"
                      ariaLabel={`${t('menu.variantLabel')} ${tc(activeGroup.baseName)}`}
                    />
                  </div>
                ) : null}

                <p
                  className="text-[14px] m-0 leading-relaxed"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {activeItem.descriptionNote
                    ? tc(activeItem.descriptionNote)
                    : t('menu.detailDescriptionFallback')}
                </p>
              </div>

              {/* Interactive Upgrade Paket toggle card for Chicken Burger series */}
              {activeItem.upgradeEligible ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={wantUpgrade}
                  disabled={isOutOfStock}
                  onClick={() => setWantUpgrade((prev) => !prev)}
                  className="ax-mobile-tap-card w-full min-h-[64px] p-3.5 rounded-2xl flex items-center justify-between gap-3 text-left cursor-pointer disabled:opacity-50"
                  style={
                    wantUpgrade
                      ? {
                          backgroundColor: 'var(--color-accent-muted)',
                          border: '1.5px solid var(--color-accent)',
                          color: 'var(--color-text-primary)',
                        }
                      : {
                          backgroundColor: 'var(--color-bg-surface)',
                          border: '1px solid var(--color-border-default)',
                          color: 'var(--color-text-primary)',
                        }
                  }
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                      style={{
                        backgroundColor: wantUpgrade
                          ? 'var(--color-accent)'
                          : 'var(--color-bg-muted)',
                        color: wantUpgrade
                          ? 'var(--color-on-accent)'
                          : 'var(--color-text-accent)',
                      }}
                    >
                      <Sparkles className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold leading-snug">
                        {t('menu.upgradeToggle')}
                      </div>
                      <div
                        className="text-[12px] leading-snug mt-0.5"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        {t('menu.upgradeHint')}
                      </div>
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center justify-center w-6 h-6 rounded-full shrink-0"
                    style={
                      wantUpgrade
                        ? {
                            backgroundColor: 'var(--color-accent)',
                            color: 'var(--color-on-accent)',
                          }
                        : {
                            backgroundColor: 'transparent',
                            border: '2px solid var(--color-border-default)',
                          }
                    }
                  >
                    {wantUpgrade ? <Check className="w-3.5 h-3.5" strokeWidth={3} /> : null}
                  </span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Sticky Bottom Action Bar */}
          <div
            className="px-4 pt-3 flex items-center gap-3 shrink-0"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              borderTop: '1px solid var(--color-border-subtle)',
              paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))',
            }}
          >
            <div
              className="inline-flex items-center rounded-full shrink-0 p-1"
              style={{
                backgroundColor: 'var(--color-bg-muted)',
                border: '1px solid var(--color-border-subtle)',
              }}
            >
              <button
                type="button"
                aria-label={t('menu.decreaseQty', { name: tc(activeItem.name) })}
                disabled={qty <= 1 || cannotAddMore}
                onClick={() => setQty((prev) => Math.max(1, prev - 1))}
                className="ax-mobile-tap-icon inline-flex items-center justify-center w-10 h-10 rounded-full cursor-pointer disabled:opacity-40 border-0"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  color: 'var(--color-text-primary)',
                }}
              >
                <Minus className="w-4 h-4" aria-hidden="true" />
              </button>
              <span
                className="ax-tabular min-w-[32px] text-center text-[15px] font-extrabold select-none"
                style={{ color: 'var(--color-text-primary)' }}
              >
                {qty}
              </span>
              <button
                type="button"
                aria-label={t('menu.increaseQty', { name: tc(activeItem.name) })}
                disabled={qty >= maxAddQty || cannotAddMore}
                onClick={() => setQty((prev) => Math.min(maxAddQty, prev + 1))}
                className="ax-mobile-tap-icon inline-flex items-center justify-center w-10 h-10 rounded-full cursor-pointer disabled:opacity-40 border-0"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  color: 'var(--color-text-primary)',
                }}
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              disabled={cannotAddMore}
              onClick={handleAddToCart}
              className="ax-mobile-tap-card ax-tabular flex-1 min-h-[48px] px-4 py-2.5 rounded-full text-[14px] font-extrabold cursor-pointer disabled:opacity-50 border-0 truncate"
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
                boxShadow: 'var(--shadow-low)',
              }}
            >
              {isOutOfStock
                ? t('menu.outOfStock')
                : t('menu.addToCartWithPrice', { price: formatIdr(lineTotal) })}
            </button>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body,
  );
}
