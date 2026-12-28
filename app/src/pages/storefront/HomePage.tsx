import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { LayoutGroup, motion } from 'motion/react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Instagram,
  Mail,
  MapPin,
  MessageCircle,
  Minus,
  Plus,
  Sparkles,
  Store,
} from 'lucide-react';
import { AX_FILTER_ENTER } from '@/lib/motion-tokens';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Pill,
  Skeleton,
  Stepper,
  useToast,
} from '@/components/ui';
import { MobileProductDetailSheet } from '@/components/storefront/MobileProductDetailSheet';
import {
  OutletClosedBanner,
  OutletStatusBadge,
} from '@/components/storefront/OutletStatusWidgets';
import { StorefrontShell } from '@/components/storefront/StorefrontShell';
import { VariantBadge, VariantSwitcher } from '@/components/storefront/VariantSwitcher';
import { useCartStore } from '@/lib/cart-store';
import {
  UPGRADE_COMBO_PRICE_IDR,
  buildWhatsAppUrlSafePhone,
  formatIdr,
  menuImageSrc,
} from '@/lib/format-helpers';
import { useI18n } from '@/lib/i18n';
import {
  detectSearchVariantPreference,
  getDefaultVariantCode,
  groupMenuVariants,
  matchesMenuGroupSearch,
  type MenuVariantGroup,
} from '@/lib/menu-variants';
import { useStorefrontData, type CatalogCategory, type CatalogMenuItem } from '@/lib/storefront-data';

interface GroupedCatalogCategory extends CatalogCategory {
  groups: MenuVariantGroup[];
}

function CategoryPillBar({
  categories,
  activeCategory,
  totalItemsCount,
  onSelectCategory,
}: {
  categories: GroupedCatalogCategory[];
  activeCategory: string;
  totalItemsCount: number;
  onSelectCategory: (key: string) => void;
}) {
  const { t, tc, locale } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollBounds = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScrollLeft - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    syncScrollBounds();
    const rafId = window.requestAnimationFrame(syncScrollBounds);

    const onScroll = () => syncScrollBounds();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(syncScrollBounds);
      resizeObserver.observe(el);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      resizeObserver?.disconnect();
    };
  }, [categories.length, locale, syncScrollBounds]);

  const scrollByDelta = (delta: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  // Auto-scroll the active category pill comfortably into view on horizontal bar (mobile-friendly, zero vertical shift)
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const activeBtn = container.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!activeBtn) return;
    const targetLeft =
      activeBtn.offsetLeft - container.clientWidth / 2 + activeBtn.offsetWidth / 2;
    const clamped = Math.max(0, Math.min(targetLeft, container.scrollWidth - container.clientWidth));
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ left: clamped, behavior: 'smooth' });
    }
  }, [activeCategory]);

  return (
    <LayoutGroup id="storefront-category-pills">
      <div className="ax-pill-rail relative min-w-0">
        <motion.div
          ref={scrollRef}
          layoutScroll
          className="ax-no-scrollbar flex items-center gap-2 overflow-x-auto py-0.5 scroll-smooth"
        >
          <Pill
            active={activeCategory === 'all'}
            count={totalItemsCount}
            indicatorLayoutId="storefront-active-category-pill"
            className="ax-mobile-tap-card"
            onClick={() => onSelectCategory('all')}
          >
            {t('menu.allCategories')}
          </Pill>
          {categories.map((cat) => (
            <Pill
              key={cat.key}
              active={activeCategory === cat.key}
              count={cat.groups.length}
              indicatorLayoutId="storefront-active-category-pill"
              className="ax-mobile-tap-card"
              onClick={() => onSelectCategory(cat.key)}
            >
              {tc(cat.title)}
            </Pill>
          ))}
        </motion.div>

        {/* Left edge fade & compact desktop scroll arrow */}
        <div
          aria-hidden="true"
          className={`ax-pill-fade-left pointer-events-none absolute inset-y-0 left-0 w-12 transition-opacity duration-[var(--duration-fast)] ${
            canScrollLeft ? 'opacity-100' : 'opacity-0'
          }`}
        />
        {canScrollLeft ? (
          <button
            type="button"
            aria-label={t('menu.scrollCategoriesLeft')}
            onClick={() => scrollByDelta(-240)}
            className="ax-pill-scroll-btn absolute left-1 inset-y-0 my-auto z-10"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
        ) : null}

        {/* Right edge fade & compact desktop scroll arrow */}
        <div
          aria-hidden="true"
          className={`ax-pill-fade-right pointer-events-none absolute inset-y-0 right-0 w-12 transition-opacity duration-[var(--duration-fast)] ${
            canScrollRight ? 'opacity-100' : 'opacity-0'
          }`}
        />
        {canScrollRight ? (
          <button
            type="button"
            aria-label={t('menu.scrollCategoriesRight')}
            onClick={() => scrollByDelta(240)}
            className="ax-pill-scroll-btn absolute right-1 inset-y-0 my-auto z-10"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </LayoutGroup>
  );
}

function MenuGridCard({
  group,
  selectedVariantCode,
  onSelectVariant,
  priorityImage,
}: {
  group: MenuVariantGroup;
  selectedVariantCode: string;
  onSelectVariant: (groupKey: string, code: string) => void;
  priorityImage: boolean;
}) {
  const { t, tc } = useI18n();
  const { items: cartItems, addItem, setItemQty, removeItem } = useCartStore();
  const [wantUpgrade, setWantUpgrade] = useState(false);

  const activeOpt =
    group.variants.find((v) => v.item.code === selectedVariantCode) ?? group.variants[0];
  const item = activeOpt.item;

  const qtyByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of group.variants) {
      const sum = cartItems
        .filter((ci) => ci.code === v.item.code)
        .reduce((acc, ci) => acc + ci.qty, 0);
      if (sum > 0) map.set(v.item.code, sum);
    }
    return map;
  }, [cartItems, group.variants]);

  const totalGroupInCart = useMemo(() => {
    let total = 0;
    qtyByCode.forEach((q) => {
      total += q;
    });
    return total;
  }, [qtyByCode]);

  const effectiveUpgrade = item.upgradeEligible ? wantUpgrade : false;
  const targetKey = `${item.code}:${effectiveUpgrade ? '1' : '0'}`;
  const cartHit = cartItems.find((ci) => ci.key === targetKey);
  const totalCodeInCart = qtyByCode.get(item.code) ?? 0;

  const isOutOfStock = !activeOpt.available;
  const isLowStock = item.stock !== null && item.stock > 0 && item.stock <= 10;
  const displayPrice = item.price + (effectiveUpgrade ? UPGRADE_COMBO_PRICE_IDR : 0);

  return (
    <article
      data-testid="desktop-menu-card"
      data-group-key={group.groupKey}
      className="flex flex-col justify-between p-2.5 sm:p-3 rounded-[var(--radius-container)] min-w-0"
      style={{
        backgroundColor: 'var(--color-bg-card)',
        border: '1px solid var(--color-border-subtle)',
        boxShadow: 'var(--shadow-low)',
      }}
    >
      <div className="flex flex-col gap-2 min-w-0">
        <div
          className="relative aspect-square w-full overflow-hidden rounded-[var(--radius-element)]"
          style={{ backgroundColor: 'var(--color-bg-muted)' }}
        >
          <img
            src={menuImageSrc(item.code)}
            alt={tc(group.baseName)}
            width={320}
            height={320}
            loading={priorityImage ? 'eager' : 'lazy'}
            decoding="async"
            className={`w-full h-full object-cover ${isOutOfStock ? 'opacity-50 grayscale' : ''}`}
          />
          <span
            className="ax-tabular absolute top-2 left-2 px-2 py-0.5 rounded-[var(--radius-full)] text-[11px] font-bold"
            style={{
              backgroundColor: 'rgba(10, 19, 23, 0.72)',
              color: '#ffffff',
            }}
          >
            #{item.code}
          </span>
          {isOutOfStock ? (
            <span
              className="absolute bottom-2 left-2 right-2 text-center py-1 px-2 rounded-[var(--radius-element)] text-[11px] font-bold"
              style={{
                backgroundColor: 'var(--color-error)',
                color: '#ffffff',
              }}
            >
              {t('menu.outOfStock')}
            </span>
          ) : isLowStock ? (
            <span
              className="ax-tabular absolute top-2 right-2 px-2 py-0.5 rounded-[var(--radius-full)] text-[11px] font-bold"
              style={{
                backgroundColor: 'var(--color-sunflare)',
                color: 'var(--color-on-sunflare)',
              }}
            >
              {t('menu.stockLeft', { count: item.stock ?? 0 })}
            </span>
          ) : group.hasMultipleVariants && totalGroupInCart > 0 ? (
            <span
              className="ax-tabular absolute top-2 right-2 px-2 py-0.5 rounded-[var(--radius-full)] text-[11px] font-bold"
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
              }}
            >
              {t('menu.inCartCount', { count: totalGroupInCart })}
            </span>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          {!group.hasMultipleVariants && activeOpt.label ? (
            <div className="flex items-center gap-1 flex-wrap">
              <VariantBadge label={activeOpt.label} kind={activeOpt.kind} />
            </div>
          ) : null}
          <h3
            className="text-[14px] sm:text-[15px] font-bold m-0 leading-snug break-words"
            style={{ color: 'var(--color-text-primary)' }}
          >
            {tc(group.baseName)}
          </h3>
          {item.descriptionNote ? (
            <p
              className="text-[12px] m-0 leading-snug break-words"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {tc(item.descriptionNote)}
            </p>
          ) : null}
          {group.hasMultipleVariants ? (
            <div className="pt-0.5">
              <VariantSwitcher
                variants={group.variants}
                selectedCode={item.code}
                onSelect={(code) => onSelectVariant(group.groupKey, code)}
                qtyByCode={qtyByCode}
                size="compact"
                ariaLabel={`${t('menu.variantLabel')} ${tc(group.baseName)}`}
              />
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-3 pt-2.5 flex flex-col gap-2" style={{ borderTop: '1px solid var(--color-border-subtle)' }}>
        {item.upgradeEligible ? (
          <button
            type="button"
            aria-pressed={wantUpgrade}
            disabled={isOutOfStock}
            onClick={() => setWantUpgrade((prev) => !prev)}
            className="ax-pressable w-full min-h-[40px] px-2.5 py-1.5 rounded-[var(--radius-element)] flex items-center justify-between gap-1.5 text-[11px] sm:text-[12px] font-semibold text-left cursor-pointer disabled:opacity-50"
            style={
              wantUpgrade
                ? {
                    backgroundColor: 'var(--color-accent-muted)',
                    color: 'var(--color-text-accent)',
                    border: '1px solid var(--color-accent)',
                  }
                : {
                    backgroundColor: 'var(--color-bg-muted)',
                    color: 'var(--color-text-secondary)',
                    border: '1px solid var(--color-border-subtle)',
                  }
            }
          >
            <span className="inline-flex items-center gap-1 min-w-0">
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{t('menu.upgradeShort')}</span>
            </span>
            <span className="shrink-0 font-bold">{wantUpgrade ? '✓' : '+'}</span>
          </button>
        ) : null}

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span
            className="ax-tabular text-[14px] sm:text-[15px] font-extrabold"
            style={{ color: 'var(--color-text-primary)' }}
          >
            {formatIdr(displayPrice)}
          </span>

          {cartHit ? (
            <Stepper
              value={cartHit.qty}
              min={0}
              max={item.stock ?? 99}
              onDecrement={() =>
                cartHit.qty <= 1
                  ? removeItem(cartHit.key)
                  : setItemQty(cartHit.key, cartHit.qty - 1, item.stock ?? undefined)
              }
              onIncrement={() =>
                setItemQty(cartHit.key, cartHit.qty + 1, item.stock ?? undefined)
              }
              decrementLabel={t('menu.decreaseQty', { name: tc(item.name) })}
              incrementLabel={t('menu.increaseQty', { name: tc(item.name) })}
              disabledIncrement={item.stock !== null && totalCodeInCart >= item.stock}
            />
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={isOutOfStock || (item.stock !== null && totalCodeInCart >= item.stock)}
              leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
              onClick={() =>
                addItem({
                  code: item.code,
                  name: item.name,
                  category: item.categoryTitle,
                  variant: item.variant,
                  unitPrice: item.price,
                  upgrade: effectiveUpgrade,
                  maxStock: item.stock ?? undefined,
                })
              }
            >
              {isOutOfStock ? t('menu.outOfStock') : t('menu.addToCart')}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

function DenseAddonRow({ item }: { item: CatalogMenuItem }) {
  const { t, tc } = useI18n();
  const { items: cartItems, addItem, setItemQty, removeItem } = useCartStore();
  const key = `${item.code}:0`;
  const cartHit = cartItems.find((ci) => ci.key === key);
  const isOutOfStock = item.stock !== null && item.stock <= 0;

  return (
    <div
      className="flex items-center justify-between gap-3 px-3.5 py-3 min-w-0"
      style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <img
          src={menuImageSrc(item.code)}
          alt={tc(item.name)}
          width={48}
          height={48}
          loading="lazy"
          decoding="async"
          className="w-11 h-11 rounded-[var(--radius-element)] object-cover shrink-0"
          style={{ backgroundColor: 'var(--color-bg-muted)' }}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h3
              className="text-[14px] font-bold m-0 truncate"
              style={{ color: 'var(--color-text-primary)' }}
            >
              {tc(item.name)}
            </h3>
            <span
              className="ax-tabular text-[11px]"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              #{item.code}
            </span>
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span
              className="ax-tabular text-[13px] font-bold"
              style={{ color: 'var(--color-text-accent)' }}
            >
              {formatIdr(item.price)}
            </span>
            {item.groupName && item.groupName !== item.name ? (
              <span className="text-[11px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
                · {tc(item.groupName)}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="shrink-0">
        {cartHit ? (
          <Stepper
            value={cartHit.qty}
            min={0}
            max={item.stock ?? 99}
            onDecrement={() =>
              cartHit.qty <= 1
                ? removeItem(cartHit.key)
                : setItemQty(cartHit.key, cartHit.qty - 1, item.stock ?? undefined)
            }
            onIncrement={() =>
              setItemQty(cartHit.key, cartHit.qty + 1, item.stock ?? undefined)
            }
            decrementLabel={t('menu.decreaseQty', { name: tc(item.name) })}
            incrementLabel={t('menu.increaseQty', { name: tc(item.name) })}
            disabledIncrement={item.stock !== null && cartHit.qty >= item.stock}
          />
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={isOutOfStock}
            leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            onClick={() =>
              addItem({
                code: item.code,
                name: item.name,
                category: item.categoryTitle,
                variant: item.variant,
                unitPrice: item.price,
                upgrade: false,
                maxStock: item.stock ?? undefined,
              })
            }
          >
            {isOutOfStock ? t('menu.outOfStock') : t('menu.addToCart')}
          </Button>
        )}
      </div>
    </div>
  );
}

function MobileMenuListCard({
  group,
  selectedVariantCode,
  onSelectVariant,
  staggerIndex,
  priorityImage,
  onOpenDetail,
}: {
  group: MenuVariantGroup;
  selectedVariantCode: string;
  onSelectVariant: (groupKey: string, code: string) => void;
  staggerIndex: number;
  priorityImage: boolean;
  onOpenDetail: (groupKey: string) => void;
}) {
  const { t, tc } = useI18n();
  const { items: cartItems, addItem, setItemQty, removeItem } = useCartStore();

  const activeOpt =
    group.variants.find((v) => v.item.code === selectedVariantCode) ?? group.variants[0];
  const item = activeOpt.item;

  const qtyByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of group.variants) {
      const sum = cartItems
        .filter((ci) => ci.code === v.item.code)
        .reduce((acc, ci) => acc + ci.qty, 0);
      if (sum > 0) map.set(v.item.code, sum);
    }
    return map;
  }, [cartItems, group.variants]);

  const defaultKey = `${item.code}:0`;
  const cartHit = cartItems.find((ci) => ci.key === defaultKey);
  const totalCodeInCart = qtyByCode.get(item.code) ?? 0;

  const isOutOfStock = !activeOpt.available;
  const isLowStock = item.stock !== null && item.stock > 0 && item.stock <= 10;
  const shouldStagger = staggerIndex >= 0 && staggerIndex < 8;
  const staggerStyle: CSSProperties | undefined = shouldStagger
    ? ({ '--ax-stagger-i': staggerIndex } as CSSProperties)
    : undefined;

  return (
    <div
      role="listitem"
      data-testid="mobile-menu-card"
      data-group-key={group.groupKey}
      className={`ax-mobile-tap-card ${shouldStagger ? 'ax-stagger-item' : ''} flex flex-col gap-2 p-2.5 rounded-2xl min-w-0`}
      style={{
        backgroundColor: 'var(--color-bg-card)',
        border: '1px solid var(--color-border-subtle)',
        boxShadow: 'var(--shadow-low)',
        ...staggerStyle,
      }}
    >
      <div className="flex items-center gap-3 min-w-0">
        {/* Tappable left + center area opens Mobile Full-Bleed Detail Sheet */}
        <button
          type="button"
          aria-label={t('menu.openDetailAria', { name: tc(group.baseName) })}
          onClick={() => onOpenDetail(group.groupKey)}
          className="flex items-center gap-3 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer min-h-[76px]"
        >
          <div
            className="relative w-[76px] h-[76px] rounded-xl overflow-hidden shrink-0"
            style={{ backgroundColor: 'var(--color-bg-muted)' }}
          >
            <img
              src={menuImageSrc(item.code)}
              alt={tc(group.baseName)}
              width={152}
              height={152}
              loading={priorityImage ? 'eager' : 'lazy'}
              decoding="async"
              className={`w-full h-full object-cover ${isOutOfStock ? 'opacity-50 grayscale' : ''}`}
            />
            {isOutOfStock ? (
              <span
                className="absolute inset-x-1 bottom-1 text-center py-0.5 px-1 rounded-md text-[9px] font-extrabold leading-tight"
                style={{
                  backgroundColor: 'var(--color-error)',
                  color: '#ffffff',
                }}
              >
                {t('menu.outOfStock')}
              </span>
            ) : isLowStock ? (
              <span
                className="ax-tabular absolute top-1 left-1 px-1.5 py-0.5 rounded-full text-[9px] font-extrabold leading-tight"
                style={{
                  backgroundColor: 'var(--color-sunflare)',
                  color: 'var(--color-on-sunflare)',
                }}
              >
                {t('menu.stockLeft', { count: item.stock ?? 0 })}
              </span>
            ) : null}
          </div>

          <div className="flex flex-col gap-1 min-w-0 flex-1">
            {(!group.hasMultipleVariants && activeOpt.label) || item.upgradeEligible ? (
              <div className="flex items-center gap-1 flex-wrap">
                {!group.hasMultipleVariants && activeOpt.label ? (
                  <VariantBadge label={activeOpt.label} kind={activeOpt.kind} compact />
                ) : null}
                {item.upgradeEligible ? (
                  <span
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold"
                    style={{
                      backgroundColor: 'var(--color-accent-muted)',
                      color: 'var(--color-text-accent)',
                    }}
                  >
                    <Sparkles className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                    <span>+Paket</span>
                  </span>
                ) : null}
              </div>
            ) : null}
            <h3
              className="text-[14px] font-bold m-0 leading-snug line-clamp-2 break-words"
              style={{ color: 'var(--color-text-primary)' }}
            >
              {tc(group.baseName)}
            </h3>
            <div
              className="ax-tabular text-[14px] font-extrabold leading-tight"
              style={{ color: 'var(--color-text-accent)' }}
            >
              {formatIdr(item.price)}
            </div>
          </div>
        </button>

        {/* Thumb-friendly Quick Add (+) or Inline Stepper (- qty +) */}
        <div className="shrink-0">
          {cartHit ? (
            <div
              className="inline-flex items-center rounded-full p-0.5"
              style={{
                backgroundColor: 'var(--color-bg-muted)',
                border: '1px solid var(--color-border-subtle)',
              }}
            >
              <button
                type="button"
                aria-label={t('menu.decreaseQty', { name: tc(item.name) })}
                onClick={() =>
                  cartHit.qty <= 1
                    ? removeItem(cartHit.key)
                    : setItemQty(cartHit.key, cartHit.qty - 1, item.stock ?? undefined)
                }
                className="ax-mobile-tap-icon inline-flex items-center justify-center w-10 h-10 rounded-full cursor-pointer border-0"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  color: 'var(--color-text-primary)',
                }}
              >
                <Minus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span
                className="ax-tabular min-w-[22px] text-center text-[13px] font-extrabold select-none"
                style={{ color: 'var(--color-text-primary)' }}
              >
                {cartHit.qty}
              </span>
              <button
                type="button"
                aria-label={t('menu.increaseQty', { name: tc(item.name) })}
                disabled={item.stock !== null && totalCodeInCart >= item.stock}
                onClick={() => setItemQty(cartHit.key, cartHit.qty + 1, item.stock ?? undefined)}
                className="ax-mobile-tap-icon inline-flex items-center justify-center w-10 h-10 rounded-full cursor-pointer disabled:opacity-40 border-0"
                style={{
                  backgroundColor: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                }}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label={t('menu.quickAddAria', { name: tc(item.name) })}
              disabled={isOutOfStock || (item.stock !== null && totalCodeInCart >= item.stock)}
              onClick={() =>
                addItem({
                  code: item.code,
                  name: item.name,
                  category: item.categoryTitle,
                  variant: item.variant,
                  unitPrice: item.price,
                  upgrade: false,
                  maxStock: item.stock ?? undefined,
                })
              }
              className="ax-mobile-tap-icon inline-flex items-center justify-center w-10 h-10 rounded-full cursor-pointer disabled:opacity-45 border-0"
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
                boxShadow: 'var(--shadow-low)',
              }}
            >
              <Plus className="w-5 h-5" strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Inline Variant Switcher for Multi-Variant Menus (outside detail button for valid HTML) */}
      {group.hasMultipleVariants ? (
        <div
          className="pt-1.5"
          style={{ borderTop: '1px solid var(--color-border-subtle)' }}
        >
          <VariantSwitcher
            variants={group.variants}
            selectedCode={item.code}
            onSelect={(code) => onSelectVariant(group.groupKey, code)}
            qtyByCode={qtyByCode}
            size="compact"
            ariaLabel={`${t('menu.variantLabel')} ${tc(group.baseName)}`}
          />
        </div>
      ) : null}
    </div>
  );
}

export function HomePage() {
  const { t, tc } = useI18n();
  const { pushToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    categories,
    business,
    staticLoading,
    staticError,
    reloadStatic,
    settings,
    outletsStatus,
    selectedBranch,
    setSelectedBranch,
    activeOutletStatus,
    openOutlets,
    getOutletStatusForBranch,
  } = useStorefrontData();

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [detailGroupKey, setDetailGroupKey] = useState<string | null>(null);
  const [manualVariantByGroup, setManualVariantByGroup] = useState<Record<string, string>>({});
  const isBranchesHash = location.hash === '#cabang' || location.hash === '#branches';
  const [activeSection, setActiveSection] = useState<'menu' | 'branches'>(
    isBranchesHash ? 'branches' : 'menu',
  );
  const [mobileHomeSection, setMobileHomeSection] = useState<'home' | 'menu'>(
    location.search.includes('category=') ? 'menu' : 'home',
  );
  const scrollLockRef = useRef<{ target: 'menu' | 'branches' | null; until: number }>({
    target: null,
    until: 0,
  });
  const pendingCatalogScrollRef = useRef<boolean>(false);

  if (typeof document !== 'undefined') {
    document.title = t('meta.homeTitle');
  }

  const rawCategoryParam = searchParams.get('category')?.trim() ?? '';

  const activeCategory = useMemo(() => {
    if (!rawCategoryParam || rawCategoryParam.toLowerCase() === 'all') {
      return 'all';
    }
    const lower = rawCategoryParam.toLowerCase();
    const matched = categories.find(
      (cat) => cat.key.toLowerCase() === lower || cat.title.toLowerCase() === lower,
    );
    if (matched) return matched.key;
    // Preserve raw param until static catalog finishes loading so we never reset prematurely
    return staticLoading ? rawCategoryParam : 'all';
  }, [categories, rawCategoryParam, staticLoading]);

  const scrollToElement = useCallback((elementId: string) => {
    const el = document.getElementById(elementId);
    if (!el) return false;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  }, []);

  const handleSelectCategory = useCallback(
    (catKey: string) => {
      scrollLockRef.current = { target: 'menu', until: Date.now() + 850 };
      setActiveSection('menu');
      setMobileHomeSection('menu');

      const matched = categories.find(
        (c) => c.key === catKey || c.title.toLowerCase() === catKey.toLowerCase(),
      );
      const nextParams = new URLSearchParams(searchParams);
      if (catKey === 'all' || !matched) {
        nextParams.delete('category');
      } else {
        nextParams.set('category', matched.title);
      }

      if (window.location.hash === '#cabang' || window.location.hash === '#branches') {
        const qs = nextParams.toString();
        navigate(qs ? `/?${qs}` : '/', { replace: true });
      } else {
        setSearchParams(nextParams, { replace: true });
      }

      window.requestAnimationFrame(() => {
        scrollToElement('catalog-section');
      });
    },
    [categories, navigate, scrollToElement, searchParams, setSearchParams],
  );

  const handleSelectBranches = useCallback(() => {
    scrollLockRef.current = { target: 'branches', until: Date.now() + 1000 };
    setActiveSection('branches');
    setMobileHomeSection('menu');
    if (location.hash !== '#cabang') {
      const qs = searchParams.toString();
      navigate(qs ? `/?${qs}#cabang` : '/#cabang', { replace: true });
    }
    window.requestAnimationFrame(() => {
      scrollToElement('branches-section');
    });
  }, [location.hash, navigate, scrollToElement, searchParams]);

  const handleSelectHome = useCallback(() => {
    scrollLockRef.current = { target: 'menu', until: Date.now() + 850 };
    setActiveSection('menu');
    setMobileHomeSection('home');
    if (location.hash === '#cabang' || location.hash === '#branches') {
      const qs = searchParams.toString();
      navigate(qs ? `/?${qs}` : '/', { replace: true });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [location.hash, navigate, searchParams]);

  const handleSelectMenu = useCallback(() => {
    scrollLockRef.current = { target: 'menu', until: Date.now() + 850 };
    setActiveSection('menu');
    setMobileHomeSection('menu');
    if (location.hash === '#cabang' || location.hash === '#branches') {
      const qs = searchParams.toString();
      navigate(qs ? `/?${qs}` : '/', { replace: true });
    }
    window.requestAnimationFrame(() => {
      scrollToElement('catalog-section');
    });
  }, [location.hash, navigate, scrollToElement, searchParams]);

  // Sync #cabang hash navigation (including from other routes like /lacak-pesanan -> /#cabang)
  useEffect(() => {
    if (location.hash === '#cabang' || location.hash === '#branches') {
      scrollLockRef.current = { target: 'branches', until: Date.now() + 1000 };
      setActiveSection('branches');
      setMobileHomeSection('menu');
      if (business && business.branches.length > 0) {
        window.requestAnimationFrame(() => {
          scrollToElement('branches-section');
        });
      }
    }
  }, [business, location.hash, scrollToElement]);

  // Auto-scroll to catalog when arriving from another page via sidebar category link or ?category=...
  useEffect(() => {
    const navState = location.state as { scrollToCatalog?: boolean } | null;
    if (navState?.scrollToCatalog || (rawCategoryParam && !isBranchesHash)) {
      pendingCatalogScrollRef.current = true;
    }
  }, [isBranchesHash, location.state, rawCategoryParam]);

  useEffect(() => {
    if (!pendingCatalogScrollRef.current || staticLoading) return;
    pendingCatalogScrollRef.current = false;
    scrollLockRef.current = { target: 'menu', until: Date.now() + 850 };
    setActiveSection('menu');
    setMobileHomeSection('menu');
    window.requestAnimationFrame(() => {
      scrollToElement('catalog-section');
    });
  }, [rawCategoryParam, scrollToElement, staticLoading]);

  // Scrollspy: keep Menu vs Cabang active state & mobile Home vs Menu state synchronized
  useEffect(() => {
    if (!business || business.branches.length === 0) return;
    const branchesEl = document.getElementById('branches-section');
    if (!branchesEl) return;

    const syncUrlHash = (next: 'menu' | 'branches') => {
      const basePath = `${window.location.pathname}${window.location.search}`;
      if (next === 'branches') {
        if (window.location.hash !== '#cabang') {
          window.history.replaceState(window.history.state, '', `${basePath}#cabang`);
        }
      } else if (window.location.hash === '#cabang' || window.location.hash === '#branches') {
        window.history.replaceState(window.history.state, '', basePath);
      }
    };

    const evaluateScrollPosition = () => {
      const lock = scrollLockRef.current;
      if (lock.target && Date.now() < lock.until) {
        return;
      }
      const rect = branchesEl.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const inBranchesBand = rect.top <= vh * 0.55 && rect.bottom >= vh * 0.15;
      const next: 'menu' | 'branches' = inBranchesBand ? 'branches' : 'menu';
      setActiveSection((prev) => (prev === next ? prev : next));
      syncUrlHash(next);

      const catalogEl = document.getElementById('catalog-section');
      if (catalogEl) {
        const catTop = catalogEl.getBoundingClientRect().top;
        const nextMobileSec: 'home' | 'menu' = catTop <= 150 ? 'menu' : 'home';
        setMobileHomeSection((prev) => (prev === nextMobileSec ? prev : nextMobileSec));
      }
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        () => {
          evaluateScrollPosition();
        },
        {
          rootMargin: '-15% 0px -35% 0px',
          threshold: [0, 0.15, 0.35],
        },
      );
      observer.observe(branchesEl);
    }

    window.addEventListener('scroll', evaluateScrollPosition, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', evaluateScrollPosition);
    };
  }, [business]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const searchVariantPreference = useMemo(
    () => detectSearchVariantPreference(searchQuery),
    [searchQuery],
  );

  // Auto-select matching variant (e.g. "spicy") when search keyword switches variant preference
  useEffect(() => {
    if (searchVariantPreference) {
      setManualVariantByGroup({});
    }
  }, [searchVariantPreference]);

  const groupedCategories = useMemo(
    () =>
      categories.map((cat) => ({
        ...cat,
        groups: groupMenuVariants(cat.items),
      })),
    [categories],
  );

  const groupLookup = useMemo(() => {
    const map = new Map<string, MenuVariantGroup>();
    for (const cat of groupedCategories) {
      for (const grp of cat.groups) {
        map.set(grp.groupKey, grp);
      }
    }
    return map;
  }, [groupedCategories]);

  const handleSelectVariant = useCallback((groupKey: string, code: string) => {
    setManualVariantByGroup((prev) =>
      prev[groupKey] === code ? prev : { ...prev, [groupKey]: code },
    );
  }, []);

  const getSelectedVariantCode = useCallback(
    (group: MenuVariantGroup): string => {
      const manual = manualVariantByGroup[group.groupKey];
      if (manual) {
        const manualValid = group.variants.find((v) => v.item.code === manual && v.available);
        if (manualValid) return manualValid.item.code;
      }
      return getDefaultVariantCode(group, searchVariantPreference);
    },
    [manualVariantByGroup, searchVariantPreference],
  );

  const filteredCategories = useMemo(() => {
    return groupedCategories
      .filter((cat) => activeCategory === 'all' || cat.key === activeCategory)
      .map((cat) => {
        if (!normalizedQuery) return cat;
        const matchedGroups = cat.groups.filter((grp) => {
          if (matchesMenuGroupSearch(grp, normalizedQuery)) return true;
          const translatedHay = [
            tc(grp.baseName),
            tc(grp.categoryTitle),
            ...grp.variants.flatMap((v) => [
              tc(v.label),
              tc(v.item.name),
              tc(v.item.variant),
              tc(v.item.descriptionNote),
            ]),
          ]
            .join(' ')
            .toLowerCase();
          return normalizedQuery
            .split(/\s+/)
            .filter(Boolean)
            .every((tok) => translatedHay.includes(tok));
        });
        return {
          ...cat,
          groups: matchedGroups,
          items: matchedGroups.flatMap((g) => g.variants.map((v) => v.item)),
        };
      })
      .filter((cat) => cat.groups.length > 0);
  }, [activeCategory, groupedCategories, normalizedQuery, tc]);

  const visualMobileCategories = useMemo(
    () => groupedCategories.filter((c) => c.groups.length > 0).slice(0, 4),
    [groupedCategories],
  );

  const categoryStartIndex = useMemo(() => {
    const starts: number[] = [];
    let running = 0;
    for (const cat of filteredCategories) {
      starts.push(running);
      running += cat.groups.length;
    }
    return starts;
  }, [filteredCategories]);

  const totalItemsCount = useMemo(
    () => groupedCategories.reduce((sum, cat) => sum + cat.groups.length, 0),
    [groupedCategories],
  );

  const activeDetailGroup = detailGroupKey ? (groupLookup.get(detailGroupKey) ?? null) : null;

  const heroSrc = `${import.meta.env.BASE_URL}img/hero-banner.webp`;
  const waAdminHref = buildWhatsAppUrlSafePhone(settings.whatsapp_admin);

  return (
    <StorefrontShell
      activeCategoryKey={activeCategory}
      activeSection={activeSection}
      mobileHomeSection={mobileHomeSection}
      onSelectCategory={handleSelectCategory}
      onSelectHome={handleSelectHome}
      onSelectMenu={handleSelectMenu}
      onSelectBranches={handleSelectBranches}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
    >
      <div className="flex flex-col gap-5 md:gap-6">
        {/* Hero Banner: Mobile rounded-3xl promo card (<768px) + Desktop/Tablet full banner (>=768px untouched) */}
        <section
          className="ax-mobile-tap-card relative overflow-hidden rounded-3xl md:rounded-[var(--radius-container)] min-h-[212px] sm:min-h-[236px] md:min-h-[296px] lg:min-h-[312px] flex items-end md:items-center"
          style={{
            backgroundColor: 'var(--color-hero-surface)',
            color: 'var(--color-on-hero)',
            boxShadow: 'var(--shadow-medium)',
          }}
        >
          <img
            src={heroSrc}
            alt={t('hero.imageAlt')}
            width={1280}
            height={720}
            fetchPriority="high"
            className="ax-hero-img absolute inset-0 w-full h-full object-cover select-none pointer-events-none"
          />
          {/* Mobile bottom dark gradient scrim */}
          <div
            className="md:hidden ax-mobile-hero-scrim absolute inset-0 pointer-events-none"
            aria-hidden="true"
          />
          {/* Tablet & Desktop left-to-right scrim (100% preserved) */}
          <div
            className="hidden md:block ax-hero-scrim absolute inset-0 pointer-events-none"
            aria-hidden="true"
          />

          <div className="relative z-10 w-full md:max-w-[58%] lg:max-w-[56%] p-4 sm:p-5 md:p-7 lg:p-8 flex items-end justify-between gap-3 md:flex-col md:items-start md:justify-center min-w-0">
            <div className="flex flex-col gap-1.5 md:gap-3 min-w-0 flex-1">
              <div>
                <span className="inline-flex md:hidden">
                  <Badge tone="sunflare">{t('hero.mobileBadge')}</Badge>
                </span>
                <span className="hidden md:inline-flex">
                  <Badge tone="sunflare">{t('hero.eyebrow')}</Badge>
                </span>
              </div>
              <h1 className="text-[18px] sm:text-[21px] md:text-[29px] font-extrabold m-0 leading-tight">
                {t('hero.title')}
              </h1>
              <p className="hidden md:block text-[14px] m-0 opacity-95 leading-relaxed max-w-xl">
                {t('hero.subtitle')}
              </p>
              <div className="hidden md:flex items-center gap-2.5 flex-wrap pt-1">
                <Button variant="primary" size="md" onClick={handleSelectMenu}>
                  {t('hero.ctaMenu')}
                </Button>
                <Link to="/lacak-pesanan" className="no-underline">
                  <Button
                    variant="outline"
                    size="md"
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--color-on-hero) 14%, transparent)',
                      color: 'var(--color-on-hero)',
                      borderColor: 'color-mix(in srgb, var(--color-on-hero) 38%, transparent)',
                    }}
                  >
                    {t('hero.ctaTrack')}
                  </Button>
                </Link>
              </div>
            </div>

            {/* Mobile round arrow CTA button at bottom-right */}
            <button
              type="button"
              aria-label={t('hero.ctaMenu')}
              onClick={handleSelectMenu}
              className="md:hidden ax-mobile-tap-icon inline-flex items-center justify-center w-11 h-11 rounded-full shrink-0 cursor-pointer border-0"
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
                boxShadow: 'var(--shadow-medium)',
              }}
            >
              <ArrowRight className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </section>

        {/* Mobile-Only 2x2 Visual Category Grid (< 768px) */}
        {!normalizedQuery && visualMobileCategories.length > 0 ? (
          <section aria-label={t('menu.browseCategories')} className="md:hidden flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2
                className="text-[16px] font-extrabold m-0 leading-tight"
                style={{ color: 'var(--color-text-primary)' }}
              >
                {t('menu.browseCategories')}
              </h2>
              <button
                type="button"
                onClick={() => handleSelectCategory('all')}
                className="ax-mobile-tap-icon inline-flex items-center gap-0.5 min-h-[40px] px-2 text-[12px] font-bold bg-transparent border-0 cursor-pointer"
                style={{ color: 'var(--color-text-accent)' }}
              >
                <span>{t('menu.seeAll')}</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {visualMobileCategories.map((cat, idx) => {
                const thumbItem = cat.groups[0]?.variants[0]?.item ?? cat.items[0];
                const isSelected = activeCategory === cat.key;
                const staggerStyle = { '--ax-stagger-i': idx } as CSSProperties;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => handleSelectCategory(cat.key)}
                    className="ax-mobile-tap-card ax-stagger-item flex flex-col overflow-hidden rounded-2xl text-left cursor-pointer p-0 min-w-0"
                    style={{
                      backgroundColor: 'var(--color-bg-card)',
                      border: `1.5px solid ${
                        isSelected ? 'var(--color-accent)' : 'var(--color-border-subtle)'
                      }`,
                      boxShadow: 'var(--shadow-low)',
                      ...staggerStyle,
                    }}
                  >
                    <div
                      className="relative aspect-[16/10] w-full overflow-hidden"
                      style={{ backgroundColor: 'var(--color-bg-muted)' }}
                    >
                      <img
                        src={menuImageSrc(thumbItem.code)}
                        alt={tc(cat.title)}
                        width={240}
                        height={150}
                        loading="eager"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                      <span
                        className="ax-tabular absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold backdrop-blur-sm"
                        style={{
                          backgroundColor: 'rgba(17, 17, 18, 0.68)',
                          color: '#ffffff',
                        }}
                      >
                        {cat.groups.length}
                      </span>
                    </div>
                    <div className="px-2.5 py-2 min-w-0">
                      <div
                        className="text-[12px] font-extrabold leading-snug truncate"
                        style={{ color: 'var(--color-text-primary)' }}
                      >
                        {tc(cat.title)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Catalog Section */}
        <section id="catalog-section" className="flex flex-col gap-3.5 md:gap-4 min-w-0 scroll-mt-32">
          {activeOutletStatus && activeOutletStatus.effective_status !== 'open' ? (
            <OutletClosedBanner
              outlet={activeOutletStatus}
              openOutlets={openOutlets}
              allOutlets={outletsStatus}
              onSwitchBranch={(nextBranch) => {
                setSelectedBranch(nextBranch);
                pushToast(t('pos.outletSwitchedToast', { branch: nextBranch }), 'success');
              }}
            />
          ) : null}

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <div
                className="text-[12px] font-bold uppercase tracking-wider"
                style={{ color: 'var(--color-text-accent)' }}
              >
                {t('menu.sectionEyebrow')}
              </div>
              <h2 className="text-[19px] sm:text-[24px] font-extrabold m-0 leading-tight">
                {t('menu.sectionTitle')}
              </h2>
            </div>
            <span
              className="ax-tabular text-[13px] font-semibold"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {t('menu.itemCount', { count: totalItemsCount })}
            </span>
          </div>

          {/* Horizontal Category Filter Pills */}
          <CategoryPillBar
            categories={groupedCategories}
            activeCategory={activeCategory}
            totalItemsCount={totalItemsCount}
            onSelectCategory={handleSelectCategory}
          />

          {staticLoading ? (
            <>
              {/* Mobile horizontal list skeletons */}
              <div className="md:hidden flex flex-col gap-2.5">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-3 p-2.5 rounded-2xl"
                    style={{
                      backgroundColor: 'var(--color-bg-card)',
                      border: '1px solid var(--color-border-subtle)',
                    }}
                  >
                    <Skeleton className="w-[76px] h-[76px] rounded-xl shrink-0" />
                    <div className="flex-1 flex flex-col gap-2 min-w-0">
                      <Skeleton className="h-3.5 w-16 rounded-full" />
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="h-4 w-1/3" />
                    </div>
                    <Skeleton className="w-10 h-10 rounded-full shrink-0" />
                  </div>
                ))}
              </div>
              {/* Tablet & Desktop grid skeletons (untouched) */}
              <div className="hidden md:block">
                <div className="ax-catalog-grid">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <Card key={idx} className="flex flex-col gap-3">
                      <Skeleton className="aspect-square w-full" />
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="h-4 w-1/2" />
                      <Skeleton className="h-10 w-full" />
                    </Card>
                  ))}
                </div>
              </div>
            </>
          ) : staticError ? (
            <ErrorState
              title={t('common.errorTitle')}
              description={staticError}
              retryLabel={t('common.retry')}
              onRetry={() => void reloadStatic()}
            />
          ) : filteredCategories.length === 0 ? (
            <EmptyState
              title={t('menu.emptySearchTitle')}
              description={t('menu.emptySearchDesc')}
              actionLabel={t('menu.resetFilter')}
              onAction={() => {
                setSearchQuery('');
                handleSelectCategory('all');
              }}
            />
          ) : (
            <motion.div
              key={activeCategory}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={AX_FILTER_ENTER}
              className="flex flex-col gap-6 md:gap-7"
            >
              {filteredCategories.map((cat, catIndex) => {
                const startIdx = categoryStartIndex[catIndex] ?? 0;
                return (
                  <div key={cat.key} className="flex flex-col gap-2.5 md:gap-3 min-w-0">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2
                          className="text-[16px] sm:text-[19px] font-extrabold m-0"
                          style={{ color: 'var(--color-text-primary)' }}
                        >
                          {tc(cat.title)}
                        </h2>
                        {cat.badge ? <Badge tone="sunflare">{tc(cat.badge)}</Badge> : null}
                      </div>
                      {cat.note ? (
                        <p
                          className="text-[13px] m-0 leading-relaxed"
                          style={{ color: 'var(--color-text-secondary)' }}
                        >
                          {tc(cat.note)}
                        </p>
                      ) : cat.isDenseList ? (
                        <p
                          className="text-[13px] m-0"
                          style={{ color: 'var(--color-text-secondary)' }}
                        >
                          {t('menu.denseSectionHint')}
                        </p>
                      ) : null}
                    </div>

                    {/* Mobile Horizontal Menu List (< 768px) */}
                    <div className="md:hidden flex flex-col gap-2.5" role="list">
                      {cat.groups.map((grp, grpIdx) => (
                        <MobileMenuListCard
                          key={grp.groupKey}
                          group={grp}
                          selectedVariantCode={getSelectedVariantCode(grp)}
                          onSelectVariant={handleSelectVariant}
                          staggerIndex={startIdx + grpIdx}
                          priorityImage={catIndex === 0 && grpIdx < 4}
                          onOpenDetail={setDetailGroupKey}
                        />
                      ))}
                    </div>

                    {/* Tablet & Desktop Catalog View (>= 768px) */}
                    {cat.isDenseList ? (
                      <div
                        className="hidden md:block rounded-[var(--radius-container)] overflow-hidden"
                        style={{
                          backgroundColor: 'var(--color-bg-card)',
                          border: '1px solid var(--color-border-subtle)',
                          boxShadow: 'var(--shadow-low)',
                        }}
                      >
                        {cat.groups.map((grp) => (
                          <DenseAddonRow key={grp.groupKey} item={grp.variants[0].item} />
                        ))}
                      </div>
                    ) : (
                      <div className="hidden md:block">
                        <div className="ax-catalog-grid">
                          {cat.groups.map((grp, grpIdx) => (
                            <MenuGridCard
                              key={grp.groupKey}
                              group={grp}
                              selectedVariantCode={getSelectedVariantCode(grp)}
                              onSelectVariant={handleSelectVariant}
                              priorityImage={catIndex === 0 && grpIdx < 4}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </motion.div>
          )}
        </section>

        {/* Business Profile & Package Tiers */}
        {business ? (
          <section id="about-section" className="flex flex-col gap-4 pt-2 min-w-0">
            <div>
              <div
                className="text-[12px] font-bold uppercase tracking-wider"
                style={{ color: 'var(--color-text-accent)' }}
              >
                {t('business.sectionEyebrow')}
              </div>
              <h2 className="text-[20px] sm:text-[24px] font-extrabold m-0">
                {t('business.sectionTitle')}
              </h2>
            </div>

            <Card className="flex flex-col gap-3">
              <h3 className="text-[16px] font-bold m-0">{t('business.historyTitle')}</h3>
              <p
                className="text-[14px] m-0 leading-relaxed"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {tc(business.intro)}
              </p>
            </Card>

            {business.packages.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {business.packages.map((pkg) => (
                  <Card key={pkg.name} className="flex flex-col gap-3 min-w-0">
                    <div className="flex flex-col items-start gap-1.5 min-w-0">
                      <h3 className="text-[16px] font-extrabold m-0">{tc(pkg.name)}</h3>
                      {pkg.priceHint ? (
                        <span
                          className="inline-block px-2.5 py-1 rounded-[var(--radius-element)] text-[12px] font-bold leading-snug break-words max-w-full"
                          style={{
                            backgroundColor: 'var(--color-accent-muted)',
                            color: 'var(--color-text-accent)',
                          }}
                        >
                          {tc(pkg.priceHint)}
                        </span>
                      ) : null}
                    </div>
                    <ul className="m-0 pl-0 list-none flex flex-col gap-2">
                      {pkg.bullets.map((b) => (
                        <li
                          key={b}
                          className="flex items-start gap-2 text-[13px] leading-snug"
                          style={{ color: 'var(--color-text-secondary)' }}
                        >
                          <CheckCircle2
                            className="w-4 h-4 mt-0.5 shrink-0"
                            style={{ color: 'var(--color-success)' }}
                            aria-hidden="true"
                          />
                          <span className="break-words">{tc(b)}</span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ))}
              </div>
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {business.experience.length > 0 ? (
                <Card className="flex flex-col gap-2.5">
                  <h3 className="text-[16px] font-bold m-0">{t('business.experienceTitle')}</h3>
                  <ul className="m-0 pl-4 flex flex-col gap-1.5 text-[13px]" style={{ color: 'var(--color-text-secondary)' }}>
                    {business.experience.map((exp) => (
                      <li key={exp}>{tc(exp)}</li>
                    ))}
                  </ul>
                </Card>
              ) : null}

              {business.notes.length > 0 ? (
                <Card className="flex flex-col gap-2.5">
                  <h3 className="text-[16px] font-bold m-0">{t('business.notesTitle')}</h3>
                  <ul className="m-0 pl-4 flex flex-col gap-1.5 text-[13px]" style={{ color: 'var(--color-text-secondary)' }}>
                    {business.notes.map((n) => (
                      <li key={n}>{tc(n)}</li>
                    ))}
                  </ul>
                  {business.sauces.length > 0 ? (
                    <div className="pt-2 flex items-center gap-1.5 flex-wrap">
                      {business.sauces.map((s) => (
                        <Badge key={s} tone="neutral">
                          {tc(s)}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </Card>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Official Branches Section */}
        {business && business.branches.length > 0 ? (
          <section id="branches-section" className="flex flex-col gap-4 pt-2 min-w-0">
            <div>
              <div
                className="text-[12px] font-bold uppercase tracking-wider"
                style={{ color: 'var(--color-text-accent)' }}
              >
                {t('branches.sectionEyebrow')}
              </div>
              <h2 className="text-[20px] sm:text-[24px] font-extrabold m-0">
                {t('branches.sectionTitle')}
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {business.branches.map((br) => {
                const liveOutlet = getOutletStatusForBranch(br.name);
                const isSelectedBranch = selectedBranch === br.name;
                return (
                  <Card
                    key={br.number}
                    className="flex flex-col justify-between gap-3"
                    style={
                      isSelectedBranch
                        ? { border: '1.5px solid var(--color-accent)' }
                        : undefined
                    }
                  >
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <Badge tone="secondary">{t('branches.branchLabel', { num: br.number })}</Badge>
                        {liveOutlet ? (
                          <OutletStatusBadge outlet={liveOutlet} />
                        ) : (
                          <Store
                            className="w-4 h-4"
                            style={{ color: 'var(--color-text-secondary)' }}
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <h3 className="text-[16px] font-bold m-0">{br.name}</h3>
                      {liveOutlet?.effective_status === 'holiday' && liveOutlet.holiday_reason ? (
                        <p
                          className="text-[12px] font-semibold m-0"
                          style={{ color: 'var(--color-error)' }}
                        >
                          {t('pos.outletHolidayReason', { reason: liveOutlet.holiday_reason })}
                        </p>
                      ) : liveOutlet?.effective_status === 'preparing' ? (
                        <p
                          className="text-[12px] font-medium m-0"
                          style={{ color: 'var(--color-warning)' }}
                        >
                          {t('pos.outletPreparingSchedule', {
                            open: liveOutlet.open_time,
                            close: liveOutlet.close_time,
                          })}
                        </p>
                      ) : null}
                      <p
                        className="text-[13px] m-0 leading-relaxed"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        {br.address}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2">
                      <Button
                        variant={isSelectedBranch ? 'secondary' : 'primary'}
                        size="sm"
                        fullWidth
                        disabled={isSelectedBranch}
                        onClick={() => {
                          setSelectedBranch(br.name);
                          pushToast(t('pos.outletSwitchedToast', { branch: br.name }), 'success');
                        }}
                      >
                        {isSelectedBranch
                          ? t('pos.outletSelectedBadge')
                          : t('pos.outletSelectBranchBtn')}
                      </Button>
                      {br.mapUrl ? (
                        <a
                          href={br.mapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="no-underline"
                        >
                          <Button
                            variant="outline"
                            size="sm"
                            fullWidth
                            leftIcon={<MapPin className="w-4 h-4" aria-hidden="true" />}
                            rightIcon={<ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />}
                          >
                            {t('branches.openMap')}
                          </Button>
                        </a>
                      ) : null}
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Official Contacts & Socials */}
        {business ? (
          <section id="contact-section" className="flex flex-col gap-4 pt-2 min-w-0">
            <div>
              <div
                className="text-[12px] font-bold uppercase tracking-wider"
                style={{ color: 'var(--color-text-accent)' }}
              >
                {t('contact.sectionEyebrow')}
              </div>
              <h2 className="text-[20px] sm:text-[24px] font-extrabold m-0">
                {t('contact.sectionTitle')}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {waAdminHref ? (
                <a
                  href={waAdminHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="no-underline"
                >
                  <Card className="h-full flex items-center gap-3 hover:opacity-90">
                    <MessageCircle
                      className="w-5 h-5 shrink-0"
                      style={{ color: 'var(--color-success)' }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                        {t('contact.whatsapp')}
                      </div>
                      <div className="text-[13px] font-bold truncate">
                        {t('contact.chatWa')}
                      </div>
                    </div>
                  </Card>
                </a>
              ) : null}

              {business.contacts.instagramUrl ? (
                <a
                  href={business.contacts.instagramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="no-underline"
                >
                  <Card className="h-full flex items-center gap-3 hover:opacity-90">
                    <Instagram
                      className="w-5 h-5 shrink-0"
                      style={{ color: 'var(--color-text-accent)' }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                        {t('contact.instagram')}
                      </div>
                      <div className="text-[13px] font-bold truncate">
                        {business.contacts.instagram}
                      </div>
                    </div>
                  </Card>
                </a>
              ) : null}

              {business.contacts.email ? (
                <a href={`mailto:${business.contacts.email}`} className="no-underline">
                  <Card className="h-full flex items-center gap-3 hover:opacity-90">
                    <Mail
                      className="w-5 h-5 shrink-0"
                      style={{ color: 'var(--color-text-accent)' }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                        {t('contact.email')}
                      </div>
                      <div className="text-[13px] font-bold truncate">
                        {business.contacts.email}
                      </div>
                    </div>
                  </Card>
                </a>
              ) : null}

              {business.contacts.linktreeUrl ? (
                <a
                  href={business.contacts.linktreeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="no-underline"
                >
                  <Card className="h-full flex items-center gap-3 hover:opacity-90">
                    <ExternalLink
                      className="w-5 h-5 shrink-0"
                      style={{ color: 'var(--color-text-accent)' }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                        {t('contact.linktree')}
                      </div>
                      <div className="text-[13px] font-bold truncate">
                        linktr.ee/lessfille.official
                      </div>
                    </div>
                  </Card>
                </a>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      {/* Mobile-Only Full-Bleed Menu Detail Sheet (< 768px) */}
      <MobileProductDetailSheet
        group={activeDetailGroup}
        selectedVariantCode={
          activeDetailGroup ? getSelectedVariantCode(activeDetailGroup) : undefined
        }
        onSelectVariant={handleSelectVariant}
        onClose={() => setDetailGroupKey(null)}
      />
    </StorefrontShell>
  );
}
