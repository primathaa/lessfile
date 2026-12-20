import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGroup, motion } from 'motion/react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Instagram,
  Mail,
  MapPin,
  MessageCircle,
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
} from '@/components/ui';
import { StorefrontShell } from '@/components/storefront/StorefrontShell';
import { useCartStore } from '@/lib/cart-store';
import {
  UPGRADE_COMBO_PRICE_IDR,
  buildWhatsAppUrlSafePhone,
  formatIdr,
  menuImageSrc,
} from '@/lib/format-helpers';
import { useI18n } from '@/lib/i18n';
import { useStorefrontData, type CatalogCategory, type CatalogMenuItem } from '@/lib/storefront-data';

function CategoryPillBar({
  categories,
  activeCategory,
  totalItemsCount,
  onSelectCategory,
}: {
  categories: CatalogCategory[];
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
            onClick={() => onSelectCategory('all')}
          >
            {t('menu.allCategories')}
          </Pill>
          {categories.map((cat) => (
            <Pill
              key={cat.key}
              active={activeCategory === cat.key}
              count={cat.items.length}
              indicatorLayoutId="storefront-active-category-pill"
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
  item,
  priorityImage,
}: {
  item: CatalogMenuItem;
  priorityImage: boolean;
}) {
  const { t, tc } = useI18n();
  const { items: cartItems, addItem, setItemQty, removeItem } = useCartStore();
  const [wantUpgrade, setWantUpgrade] = useState(false);

  const effectiveUpgrade = item.upgradeEligible ? wantUpgrade : false;
  const targetKey = `${item.code}:${effectiveUpgrade ? '1' : '0'}`;
  const cartHit = cartItems.find((ci) => ci.key === targetKey);
  const totalCodeInCart = cartItems
    .filter((ci) => ci.code === item.code)
    .reduce((acc, ci) => acc + ci.qty, 0);

  const isOutOfStock = item.stock !== null && item.stock <= 0;
  const isLowStock = item.stock !== null && item.stock > 0 && item.stock <= 10;
  const displayPrice = item.price + (effectiveUpgrade ? UPGRADE_COMBO_PRICE_IDR : 0);

  return (
    <article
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
            alt={tc(item.name)}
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
          ) : null}
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-1 flex-wrap">
            {item.variant ? <Badge tone="accent">{tc(item.variant)}</Badge> : null}
          </div>
          <h3
            className="text-[14px] sm:text-[15px] font-bold m-0 leading-snug break-words"
            style={{ color: 'var(--color-text-primary)' }}
          >
            {tc(item.name)}
          </h3>
          {item.descriptionNote ? (
            <p
              className="text-[12px] m-0 leading-snug break-words"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {tc(item.descriptionNote)}
            </p>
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

export function HomePage() {
  const { t, tc } = useI18n();
  const {
    categories,
    business,
    staticLoading,
    staticError,
    reloadStatic,
    settings,
  } = useStorefrontData();

  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  if (typeof document !== 'undefined') {
    document.title = t('meta.homeTitle');
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredCategories = useMemo(() => {
    return categories
      .filter((cat) => activeCategory === 'all' || cat.key === activeCategory)
      .map((cat) => {
        if (!normalizedQuery) return cat;
        const matched = cat.items.filter((it) => {
          const hay = [
            it.code,
            it.name,
            tc(it.name),
            it.variant,
            tc(it.variant),
            it.descriptionNote,
            tc(it.descriptionNote),
            cat.title,
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(normalizedQuery);
        });
        return { ...cat, items: matched };
      })
      .filter((cat) => cat.items.length > 0);
  }, [activeCategory, categories, normalizedQuery, tc]);

  const totalItemsCount = useMemo(
    () => categories.reduce((sum, cat) => sum + cat.items.length, 0),
    [categories],
  );

  const heroSrc = `${import.meta.env.BASE_URL}img/hero-banner.webp`;
  const waAdminHref = buildWhatsAppUrlSafePhone(settings.whatsapp_admin);

  return (
    <StorefrontShell
      activeCategoryKey={activeCategory}
      onSelectCategory={setActiveCategory}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
    >
      <div className="flex flex-col gap-6">
        {/* Hero Banner: Full-bleed food photo with smooth Astryx Bloodwine gradient scrim */}
        <section
          className="relative overflow-hidden rounded-[var(--radius-container)] min-h-[340px] sm:min-h-[360px] md:min-h-[296px] lg:min-h-[312px] flex items-start md:items-center"
          style={{
            backgroundColor: 'var(--color-accent)',
            color: 'var(--color-on-accent)',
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
          <div className="ax-hero-scrim absolute inset-0 pointer-events-none" aria-hidden="true" />

          <div className="relative z-10 w-full md:max-w-[58%] lg:max-w-[56%] p-5 pb-40 sm:p-7 sm:pb-44 md:p-7 lg:p-8 flex flex-col gap-3 min-w-0">
            <div>
              <Badge tone="sunflare">{t('hero.eyebrow')}</Badge>
            </div>
            <h1 className="text-[22px] sm:text-[29px] font-extrabold m-0 leading-tight">
              {t('hero.title')}
            </h1>
            <p className="text-[13px] sm:text-[14px] m-0 opacity-95 leading-relaxed max-w-xl">
              {t('hero.subtitle')}
            </p>
            <div className="flex items-center gap-2.5 flex-wrap pt-1">
              <Button
                variant="secondary"
                size="md"
                onClick={() => {
                  document
                    .getElementById('catalog-section')
                    ?.scrollIntoView({ behavior: 'smooth' });
                }}
              >
                {t('hero.ctaMenu')}
              </Button>
              <Link to="/lacak-pesanan" className="no-underline">
                <Button
                  variant="outline"
                  size="md"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--color-on-accent) 14%, transparent)',
                    color: 'var(--color-on-accent)',
                    borderColor: 'color-mix(in srgb, var(--color-on-accent) 36%, transparent)',
                  }}
                >
                  {t('hero.ctaTrack')}
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* Catalog Section */}
        <section id="catalog-section" className="flex flex-col gap-4 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <div
                className="text-[12px] font-bold uppercase tracking-wider"
                style={{ color: 'var(--color-text-accent)' }}
              >
                {t('menu.sectionEyebrow')}
              </div>
              <h2 className="text-[20px] sm:text-[24px] font-extrabold m-0 leading-tight">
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
            categories={categories}
            activeCategory={activeCategory}
            totalItemsCount={totalItemsCount}
            onSelectCategory={setActiveCategory}
          />

          {staticLoading ? (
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
                setActiveCategory('all');
              }}
            />
          ) : (
            <motion.div
              key={activeCategory}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={AX_FILTER_ENTER}
              className="flex flex-col gap-7"
            >
              {filteredCategories.map((cat, catIndex) => (
                <div key={cat.key} className="flex flex-col gap-3 min-w-0">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2
                        className="text-[17px] sm:text-[19px] font-extrabold m-0"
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

                  {cat.isDenseList ? (
                    <div
                      className="rounded-[var(--radius-container)] overflow-hidden"
                      style={{
                        backgroundColor: 'var(--color-bg-card)',
                        border: '1px solid var(--color-border-subtle)',
                        boxShadow: 'var(--shadow-low)',
                      }}
                    >
                      {cat.items.map((item) => (
                        <DenseAddonRow key={item.code} item={item} />
                      ))}
                    </div>
                  ) : (
                    <div className="ax-catalog-grid">
                      {cat.items.map((item, itemIdx) => (
                        <MenuGridCard
                          key={item.code}
                          item={item}
                          priorityImage={catIndex === 0 && itemIdx < 4}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))}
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
              {business.branches.map((br) => (
                <Card key={br.number} className="flex flex-col justify-between gap-3">
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone="accent">{t('branches.branchLabel', { num: br.number })}</Badge>
                      <Store className="w-4 h-4" style={{ color: 'var(--color-text-secondary)' }} aria-hidden="true" />
                    </div>
                    <h3 className="text-[16px] font-bold m-0">{br.name}</h3>
                    <p
                      className="text-[13px] m-0 leading-relaxed"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {br.address}
                    </p>
                  </div>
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
                </Card>
              ))}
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
    </StorefrontShell>
  );
}
