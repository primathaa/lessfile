import React, { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ClipboardList,
  Clock,
  ExternalLink,
  Home,
  MapPin,
  Moon,
  PackageSearch,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Sun,
  User,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  IconButton,
  Input,
  PopCountBadge,
  SegmentedControl,
  Sheet,
  useTheme,
} from '@/components/ui';
import { useCartStore } from '@/lib/cart-store';
import { formatIdr, isStoreOpenNowWib } from '@/lib/format';
import { useI18n, type Locale } from '@/lib/i18n';
import { groupMenuVariants } from '@/lib/menu-variants';
import { useStorefrontData } from '@/lib/storefront-data';
import { usePresence } from '@/lib/use-presence';
import { CartPanelContent } from './CartPanelContent';
import { NotificationsDrawer } from './NotificationsDrawer';
import { getOutletDisplayInfo, OutletStatusBadge } from './OutletStatusWidgets';

// Persist last active mobile bottom-nav tab index across route transitions so the
// sliding pill & directional page slide animate smoothly from the previous tab.
let persistedMobileTabIndex = 0;

export interface StorefrontShellProps {
  children: React.ReactNode;
  activeCategoryKey?: string;
  activeSection?: 'menu' | 'branches';
  mobileHomeSection?: 'home' | 'menu';
  onSelectCategory?: (key: string) => void;
  onSelectHome?: () => void;
  onSelectMenu?: () => void;
  onSelectBranches?: () => void;
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  openNotifSignal?: number;
  openPrefsSignal?: number;
}

export function StorefrontShell({
  children,
  activeCategoryKey = 'all',
  activeSection,
  mobileHomeSection = 'home',
  onSelectCategory,
  onSelectHome,
  onSelectMenu,
  onSelectBranches,
  searchQuery = '',
  onSearchChange,
  openNotifSignal = 0,
  openPrefsSignal = 0,
}: StorefrontShellProps) {
  const { t, tc, locale, setLocale } = useI18n();
  const { theme, setTheme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    categories,
    business,
    settings,
    isMaintenance,
    announcements,
    redeemedVoucherCodes,
    memberToken,
    memberUser,
    selectedBranch,
    setSelectedBranch,
    activeOutletStatus,
    getOutletStatusForBranch,
  } = useStorefrontData();
  const { totalQty, subtotal, evaluateVoucher } = useCartStore();

  const [notifOpen, setNotifOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [branchSheetOpen, setBranchSheetOpen] = useState(false);
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [tabletCartOpen, setTabletCartOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (openNotifSignal > 0) setNotifOpen(true);
  }, [openNotifSignal]);

  useEffect(() => {
    if (openPrefsSignal > 0) setPrefsOpen(true);
  }, [openPrefsSignal]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const isWithinOpenHours = useMemo(
    () => isStoreOpenNowWib(settings.open_hours, new Date(nowMs)),
    [settings.open_hours, nowMs],
  );
  const liveDisplayInfo = useMemo(
    () => (activeOutletStatus ? getOutletDisplayInfo(activeOutletStatus, t) : null),
    [activeOutletStatus, t],
  );
  const outletStatus: 'maintenance' | 'open' | 'preparing' | 'closed' | 'holiday' = isMaintenance
    ? 'maintenance'
    : activeOutletStatus
      ? activeOutletStatus.effective_status
      : isWithinOpenHours
        ? 'open'
        : 'closed';
  const outletBadgeTone = isMaintenance
    ? 'warning'
    : liveDisplayInfo
      ? liveDisplayInfo.tone
      : outletStatus === 'open'
        ? 'success'
        : 'danger';
  const outletStatusLabel = isMaintenance
    ? t('maintenance.title')
    : liveDisplayInfo
      ? liveDisplayInfo.badgeLabel
      : outletStatus === 'open'
        ? t('shell.openNow')
        : t('shell.closedNow');
  const outletHoursDisplay = activeOutletStatus
    ? `${activeOutletStatus.open_time} – ${activeOutletStatus.close_time} WIB`
    : settings.open_hours;

  const isCatalogHome = location.pathname === '/' || location.pathname === '';
  const isCartRoute = location.pathname.startsWith('/cart');
  const isTrackRoute = location.pathname.startsWith('/lacak-pesanan');
  const isHistoryRoute = location.pathname.startsWith('/akun/riwayat');
  const isAccountRoute = location.pathname.startsWith('/akun');

  const isBranchesActive =
    isCatalogHome &&
    (activeSection === 'branches' ||
      (activeSection === undefined &&
        (location.hash === '#cabang' || location.hash === '#branches')));
  const isMenuActive = isCatalogHome && !isBranchesActive;

  const isMobileHomeActive = isCatalogHome && mobileHomeSection === 'home' && !isBranchesActive;
  const isMobileMenuActive = isCatalogHome && (mobileHomeSection === 'menu' || isBranchesActive);
  const isMobileOrdersActive = isTrackRoute || isHistoryRoute;
  const isMobileAccountActive = isAccountRoute && !isHistoryRoute;

  const activeMobileTabIndex = isMobileHomeActive
    ? 0
    : isMobileMenuActive
      ? 1
      : isMobileOrdersActive
        ? 2
        : isMobileAccountActive
          ? 3
          : -1;

  // Determine directional slide on route mount (right if moving to higher index, left if lower)
  const [slideDirection] = useState<'none' | 'left' | 'right'>(() => {
    if (activeMobileTabIndex < 0 || activeMobileTabIndex === persistedMobileTabIndex) {
      return 'none';
    }
    return activeMobileTabIndex > persistedMobileTabIndex ? 'right' : 'left';
  });

  // Start sliding capsule at previous tab index on mount, then glide to activeMobileTabIndex on next frame
  const [visualTabIndex, setVisualTabIndex] = useState<number>(() =>
    activeMobileTabIndex >= 0 ? persistedMobileTabIndex : -1,
  );

  useEffect(() => {
    if (activeMobileTabIndex < 0) {
      setVisualTabIndex(-1);
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      setVisualTabIndex(activeMobileTabIndex);
      persistedMobileTabIndex = activeMobileTabIndex;
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeMobileTabIndex]);

  // Trigger subtle spring bounce/jiggle on Floating Cart Pill whenever item quantity changes
  const prevCartQtyRef = useRef<number>(totalQty);
  const [cartBumpTick, setCartBumpTick] = useState<number>(0);
  useEffect(() => {
    const prev = prevCartQtyRef.current;
    prevCartQtyRef.current = totalQty;
    if (totalQty > 0 && prev > 0 && totalQty !== prev) {
      setCartBumpTick((n) => n + 1);
    }
  }, [totalQty]);

  const mobileViewAnimClass =
    slideDirection === 'right'
      ? 'ax-mobile-slide-right'
      : slideDirection === 'left'
        ? 'ax-mobile-slide-left'
        : 'ax-mobile-view-enter';

  const hasActiveVoucher = useMemo(
    () =>
      announcements.some(
        (ann) =>
          Boolean(ann.voucher_code) &&
          !redeemedVoucherCodes.has(String(ann.voucher_code).trim().toUpperCase()),
      ),
    [announcements, redeemedVoucherCodes],
  );
  const hasUnreadIndicator = hasActiveVoucher || announcements.length > 0;

  const activeBranchDisplay = selectedBranch || memberUser?.branch || t('shell.region');

  const groupedCountByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const cat of categories) {
      map.set(cat.key, groupMenuVariants(cat.items).length);
    }
    return map;
  }, [categories]);

  const showFloatingCart = totalQty > 0 && !cartSheetOpen && !isCartRoute;
  const floatingCartPresence = usePresence(showFloatingCart, 240);

  const evaluated = evaluateVoucher(announcements, Boolean(memberToken), redeemedVoucherCodes);
  const discountIdr = evaluated && !evaluated.errorReason ? evaluated.discountIdr : 0;
  const finalTotal = Math.max(0, subtotal - discountIdr);

  const logoSrc = `${import.meta.env.BASE_URL}img/lessfille-logo.jpg`;

  const handleCategoryNav = (catKey: string, catTitle?: string) => {
    if (!isCatalogHome) {
      const targetUrl =
        catKey === 'all' ? '/' : `/?category=${encodeURIComponent(catTitle || catKey)}`;
      navigate(targetUrl, { state: { scrollToCatalog: true } });
    } else if (onSelectCategory) {
      onSelectCategory(catKey);
    } else {
      const targetUrl =
        catKey === 'all' ? '/' : `/?category=${encodeURIComponent(catTitle || catKey)}`;
      navigate(targetUrl, { state: { scrollToCatalog: true } });
    }
  };

  const handleBranchesNav = () => {
    if (!isCatalogHome) {
      navigate('/#cabang');
    } else if (onSelectBranches) {
      onSelectBranches();
    } else {
      navigate('/#cabang', { replace: true });
      document.getElementById('branches-section')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleHomeNav = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isCatalogHome && onSelectHome) {
      e.preventDefault();
      onSelectHome();
    } else if (isCatalogHome) {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleMenuNav = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isCatalogHome && onSelectMenu) {
      e.preventDefault();
      onSelectMenu();
    } else if (!isCatalogHome) {
      e.preventDefault();
      navigate('/', { state: { scrollToCatalog: true } });
    }
  };

  return (
    <div className="ax-min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--color-bg-body)' }}>
      <a href="#main-content" className="ax-skip-link">
        {t('common.skipToContent')}
      </a>

      {/* Global Maintenance Mode Banner */}
      {isMaintenance ? (
        <div
          role="status"
          aria-live="polite"
          className="px-4 py-2.5 flex items-center justify-center gap-2 text-[13px] font-semibold text-center"
          style={{
            backgroundColor: 'var(--color-warning-muted)',
            color: 'var(--color-warning)',
            borderBottom: '1px solid var(--color-border-default)',
          }}
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{settings.maintenance_message || t('maintenance.banner')}</span>
        </div>
      ) : null}

      {/* Mobile-Only Native F&B Header (< 768px) */}
      <header
        className="md:hidden sticky top-0 z-40 ax-frosted-surface backdrop-blur-md"
        style={{
          borderBottom: '1px solid var(--color-border-subtle)',
          boxShadow: 'var(--shadow-low)',
        }}
      >
        <div className="h-[60px] px-3 flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label={t('shell.selectBranchAria')}
            onClick={() => setBranchSheetOpen(true)}
            className="ax-mobile-tap-card flex items-center gap-2.5 min-w-0 min-h-[44px] flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
          >
            <img
              src={logoSrc}
              alt={settings.store_name || t('shell.brandName')}
              width={36}
              height={36}
              className="w-9 h-9 rounded-full object-cover shrink-0"
              style={{ border: '2px solid var(--color-accent)' }}
            />
            <div className="min-w-0 flex-1">
              <div
                className="text-[14px] font-extrabold leading-tight truncate"
                style={{ color: 'var(--color-text-primary)' }}
              >
                {settings.store_name || t('shell.brandName')}
              </div>
              <div
                className="text-[11px] font-semibold leading-tight flex items-center gap-1 min-w-0 mt-0.5"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {outletStatus === 'open' ? (
                  <span
                    className="ax-live-dot"
                    aria-hidden="true"
                    style={{ color: 'var(--color-success)', width: '6px', height: '6px' }}
                  />
                ) : (
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                    aria-hidden="true"
                    style={{
                      backgroundColor:
                        outletStatus === 'maintenance' || outletStatus === 'preparing'
                          ? 'var(--color-warning)'
                          : 'var(--color-error)',
                    }}
                  />
                )}
                <span className="truncate min-w-0">{activeBranchDisplay}</span>
                <ChevronDown className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label={t('notif.aria')}
              onClick={() => setNotifOpen(true)}
              className="ax-mobile-tap-icon relative inline-flex items-center justify-center w-10 h-10 rounded-full cursor-pointer"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                color: 'var(--color-text-primary)',
                border: '1px solid var(--color-border-subtle)',
              }}
            >
              <Bell className="w-[18px] h-[18px]" aria-hidden="true" />
              {hasUnreadIndicator ? (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--color-accent-secondary)',
                    border: '2px solid var(--color-bg-surface)',
                  }}
                />
              ) : null}
            </button>

            <button
              type="button"
              aria-label={t('theme.toggleAria')}
              onClick={toggleTheme}
              className="ax-mobile-tap-icon inline-flex items-center justify-center w-10 h-10 rounded-full cursor-pointer"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                color: 'var(--color-text-primary)',
                border: '1px solid var(--color-border-subtle)',
              }}
            >
              {theme === 'Dark' ? (
                <Sun className="w-[18px] h-[18px]" aria-hidden="true" />
              ) : (
                <Moon className="w-[18px] h-[18px]" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              aria-label={t('lang.label')}
              onClick={() => setLocale(locale === 'id' ? 'en' : 'id')}
              className="ax-mobile-tap-icon inline-flex items-center justify-center min-w-[40px] h-10 px-2 rounded-full text-[12px] font-extrabold cursor-pointer"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                color: 'var(--color-text-primary)',
                border: '1px solid var(--color-border-subtle)',
              }}
            >
              {locale === 'id' ? t('lang.shortId') : t('lang.shortEn')}
            </button>
          </div>
        </div>

        {isCatalogHome && onSearchChange ? (
          <div className="px-3 pb-3">
            <div className="relative flex items-center w-full">
              <Search
                className="w-4 h-4 absolute left-3.5 pointer-events-none"
                style={{ color: 'var(--color-text-secondary)' }}
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label={t('menu.searchLabel')}
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={t('menu.searchPlaceholder')}
                className="w-full min-h-[44px] pl-10 pr-11 rounded-full text-[16px] leading-normal transition-colors duration-[var(--motion-fast)]"
                style={{
                  backgroundColor: 'var(--color-bg-muted)',
                  color: 'var(--color-text-primary)',
                  border: '1px solid var(--color-border-subtle)',
                }}
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label={t('menu.clearSearch')}
                  onClick={() => onSearchChange('')}
                  className="ax-mobile-tap-icon absolute right-1 inline-flex items-center justify-center w-10 h-10 rounded-full cursor-pointer bg-transparent border-0"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      {/* Tablet Header (768px-1023px ONLY — preserved 100% intact) */}
      <header
        className="hidden md:block lg:hidden sticky top-0 z-40 ax-frosted-surface backdrop-blur-md"
        style={{
          borderBottom: '1px solid var(--color-border-subtle)',
          boxShadow: 'var(--shadow-low)',
        }}
      >
        <div className="h-[56px] px-3 flex items-center justify-between gap-2">
          <Link
            to="/"
            className="flex items-center gap-2.5 min-w-0 min-h-[44px] flex-1 no-underline"
          >
            <img
              src={logoSrc}
              alt={settings.store_name || t('shell.brandName')}
              width={36}
              height={36}
              className="w-9 h-9 rounded-full object-cover shrink-0"
              style={{ border: '2px solid var(--color-sunflare)' }}
            />
            <div className="min-w-0 flex-1">
              <div
                className="text-[14px] font-extrabold leading-tight truncate"
                style={{ color: 'var(--color-text-primary)' }}
              >
                {settings.store_name || t('shell.brandName')}
              </div>
              <div
                className="text-[11px] leading-tight flex items-center gap-1.5 min-w-0 pl-0.5"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {outletStatus === 'open' ? (
                  <span
                    className="ax-live-dot"
                    aria-hidden="true"
                    style={{ color: 'var(--color-success)' }}
                  />
                ) : (
                  <span
                    className="inline-block w-2 h-2 rounded-full shrink-0"
                    aria-hidden="true"
                    style={{
                      backgroundColor:
                        outletStatus === 'maintenance' || outletStatus === 'preparing'
                          ? 'var(--color-warning)'
                          : 'var(--color-error)',
                    }}
                  />
                )}
                <span className="truncate min-w-0">
                  {outletStatus === 'closed'
                    ? `${t('shell.closedNow')} · ${settings.open_hours}`
                    : t('shell.mobileSubtitle')}
                </span>
              </div>
            </div>
          </Link>

          <div className="flex items-center gap-1.5 shrink-0">
            <IconButton
              aria-label={t('notif.aria')}
              variant="outline"
              badgeCount={announcements.length}
              onClick={() => setNotifOpen(true)}
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
            </IconButton>
            <IconButton
              aria-label={t('nav.moreOptions')}
              variant="outline"
              onClick={() => setPrefsOpen(true)}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            </IconButton>
          </div>
        </div>

        {isCatalogHome && onSearchChange ? (
          <div className="px-3 pb-2.5">
            <Input
              type="search"
              aria-label={t('menu.searchLabel')}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t('menu.searchPlaceholder')}
              leftAdornment={<Search className="w-4 h-4" aria-hidden="true" />}
              rightAdornment={
                searchQuery ? (
                  <button
                    type="button"
                    aria-label={t('menu.clearSearch')}
                    onClick={() => onSearchChange('')}
                    className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] -mr-1 cursor-pointer"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : null}
      </header>

      {/* Astryx Frame-First AppShell: 1 col (<1024), 240/1fr (1024-1279), 240/1fr/340 (>=1280) */}
      <div className="ax-storefront-shell flex-1">
        {/* Left Navigation Sidebar (>= 1024px) */}
        <aside
          className="ax-thin-scrollbar hidden lg:flex flex-col justify-between gap-3 sticky top-0 ax-h-dvh p-3.5 overflow-y-auto"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            borderRight: '1px solid var(--color-border-subtle)',
          }}
        >
          <div className="flex flex-col gap-3">
            <Link to="/" className="flex items-center gap-2.5 no-underline">
              <img
                src={logoSrc}
                alt={settings.store_name || t('shell.brandName')}
                width={38}
                height={38}
                className="w-[38px] h-[38px] rounded-full object-cover shrink-0"
                style={{ border: '2px solid var(--color-sunflare)' }}
              />
              <div className="min-w-0">
                <div
                  className="text-[14px] font-extrabold leading-snug truncate"
                  style={{ color: 'var(--color-text-primary)' }}
                >
                  {settings.store_name || t('shell.brandName')}
                </div>
                <div
                  className="text-[11px] truncate"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {t('shell.subtitle')}
                </div>
              </div>
            </Link>

            <nav aria-label={t('shell.menuCategories')} className="flex flex-col gap-0.5">
              <div
                className="text-[10px] font-bold uppercase tracking-wider px-2.5 mb-0.5"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('shell.menuCategories')}
              </div>

              <button
                type="button"
                aria-current={isMenuActive && activeCategoryKey === 'all' ? 'true' : undefined}
                data-active={isMenuActive && activeCategoryKey === 'all' ? 'true' : undefined}
                onClick={() => handleCategoryNav('all')}
                className="ax-pressable flex items-center justify-between gap-2 min-h-[34px] px-2.5 py-1.5 rounded-[var(--radius-element)] text-[13px] font-semibold text-left cursor-pointer"
                style={
                  isMenuActive && activeCategoryKey === 'all'
                    ? {
                        backgroundColor: 'var(--color-accent)',
                        color: 'var(--color-on-accent)',
                      }
                    : {
                        backgroundColor: 'transparent',
                        color: 'var(--color-text-primary)',
                      }
                }
              >
                <span className="truncate">{t('menu.allCategories')}</span>
              </button>

              {categories.map((cat) => {
                const active = isMenuActive && activeCategoryKey === cat.key;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    aria-current={active ? 'true' : undefined}
                    data-active={active ? 'true' : undefined}
                    onClick={() => handleCategoryNav(cat.key, cat.title)}
                    className="ax-pressable flex items-center justify-between gap-2 min-h-[34px] px-2.5 py-1.5 rounded-[var(--radius-element)] text-[13px] font-semibold text-left cursor-pointer"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--color-accent)',
                            color: 'var(--color-on-accent)',
                          }
                        : {
                            backgroundColor: 'transparent',
                            color: 'var(--color-text-secondary)',
                          }
                    }
                  >
                    <span className="truncate">{tc(cat.title)}</span>
                    <span className="ax-tabular text-[11px] opacity-80">
                      {groupedCountByCategory.get(cat.key) ?? cat.items.length}
                    </span>
                  </button>
                );
              })}

              <div className="my-1.5 border-t border-[var(--color-border-subtle)]" />

              <button
                type="button"
                aria-current={isBranchesActive ? 'location' : undefined}
                data-active={isBranchesActive ? 'true' : undefined}
                onClick={handleBranchesNav}
                className="ax-pressable flex items-center gap-2 min-h-[34px] px-2.5 py-1.5 rounded-[var(--radius-element)] text-[13px] font-semibold text-left cursor-pointer bg-transparent border-0"
                style={
                  isBranchesActive
                    ? {
                        backgroundColor: 'var(--color-accent-muted)',
                        color: 'var(--color-text-accent)',
                      }
                    : { color: 'var(--color-text-secondary)' }
                }
              >
                <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t('nav.branches')}</span>
              </button>

              <Link
                to="/lacak-pesanan"
                className="flex items-center gap-2 min-h-[34px] px-2.5 py-1.5 rounded-[var(--radius-element)] text-[13px] font-semibold no-underline"
                style={
                  isTrackRoute
                    ? {
                        backgroundColor: 'var(--color-accent-muted)',
                        color: 'var(--color-text-accent)',
                      }
                    : { color: 'var(--color-text-secondary)' }
                }
              >
                <PackageSearch className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t('nav.trackFull')}</span>
              </Link>

              <Link
                to={memberToken ? '/akun' : '/akun/masuk'}
                className="flex items-center gap-2 min-h-[34px] px-2.5 py-1.5 rounded-[var(--radius-element)] text-[13px] font-semibold no-underline"
                style={
                  isAccountRoute
                    ? {
                        backgroundColor: 'var(--color-accent-muted)',
                        color: 'var(--color-text-accent)',
                      }
                    : { color: 'var(--color-text-secondary)' }
                }
              >
                <User className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {memberUser ? `@${memberUser.username || memberUser.name}` : t('nav.account')}
                </span>
              </Link>
            </nav>
          </div>

          {/* Outlet Status Card */}
          <div
            className="p-3 rounded-[var(--radius-container)] flex flex-col gap-1.5"
            style={{
              backgroundColor: 'var(--color-bg-muted)',
              border: '1px solid var(--color-border-subtle)',
            }}
          >
            <div className="flex items-center justify-between flex-wrap gap-x-2 gap-y-1.5">
              <span
                className="text-[10px] font-bold uppercase tracking-wider shrink-0"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('shell.outletInfo')}
              </span>
              <Badge tone={outletBadgeTone} className="px-2 py-0.5 shrink-0">
                <span className="inline-flex items-center gap-1.5">
                  {outletStatus === 'open' ? (
                    <span
                      className="ax-live-dot"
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
                  <span>{outletStatusLabel}</span>
                </span>
              </Badge>
            </div>
            <button
              type="button"
              onClick={() => setBranchSheetOpen(true)}
              className="ax-pressable flex items-center justify-between gap-2 text-[12px] font-semibold bg-transparent border-0 p-0 text-left cursor-pointer"
              style={{ color: 'var(--color-text-primary)' }}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <MapPin
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--color-text-accent)' }}
                  aria-hidden="true"
                />
                <span className="truncate">{activeBranchDisplay}</span>
              </span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
            </button>
            <div
              className="flex items-center gap-2 text-[11px]"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{outletHoursDisplay}</span>
            </div>
            {activeOutletStatus?.effective_status === 'holiday' &&
            activeOutletStatus.holiday_reason ? (
              <div
                className="text-[11px] font-semibold leading-snug"
                style={{ color: 'var(--color-error)' }}
              >
                {t('pos.outletHolidayReason', { reason: activeOutletStatus.holiday_reason })}
              </div>
            ) : null}
            <div
              className="text-[11px] leading-snug pt-2 mt-0.5 border-t border-[var(--color-border-default)]"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {t('shell.refillInfo')}
            </div>
          </div>
        </aside>

        {/* Center Main Canvas */}
        <div className="flex flex-col min-w-0">
          {/* Desktop Top Bar (>= 1024px) */}
          <div
            className="hidden lg:flex items-center justify-between gap-3 sticky top-0 z-30 h-[64px] px-6 ax-frosted-surface backdrop-blur-md"
            style={{
              borderBottom: '1px solid var(--color-border-subtle)',
            }}
          >
            <div className="flex-1 max-w-md min-w-0">
              {isCatalogHome && onSearchChange ? (
                <Input
                  type="search"
                  aria-label={t('menu.searchLabel')}
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={t('menu.searchPlaceholder')}
                  leftAdornment={<Search className="w-4 h-4" aria-hidden="true" />}
                  rightAdornment={
                    searchQuery ? (
                      <button
                        type="button"
                        aria-label={t('menu.clearSearch')}
                        onClick={() => onSearchChange('')}
                        className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] cursor-pointer"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                <Link
                  to="/"
                  className="inline-flex items-center gap-2 text-[14px] font-semibold no-underline"
                  style={{ color: 'var(--color-text-primary)' }}
                >
                  <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
                  <span>{t('cart.browseMenu')}</span>
                </Link>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* 1024-1279px Cart Drawer Trigger (hidden >= 1280px where persistent right inspector lives) */}
              <div className="xl:hidden">
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<ShoppingBag className="w-4 h-4" aria-hidden="true" />}
                  onClick={() => setTabletCartOpen(true)}
                >
                  <span className="ax-tabular">
                    {t('nav.cart')} ({totalQty})
                  </span>
                </Button>
              </div>

              <IconButton
                aria-label={t('notif.aria')}
                variant="outline"
                badgeCount={announcements.length}
                onClick={() => setNotifOpen(true)}
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
              </IconButton>

              <SegmentedControl<Locale>
                ariaLabel={t('lang.label')}
                size="sm"
                value={locale}
                onChange={setLocale}
                options={[
                  { value: 'id', label: t('lang.shortId') },
                  { value: 'en', label: t('lang.shortEn') },
                ]}
              />

              <IconButton
                aria-label={t('theme.toggleAria')}
                variant="outline"
                onClick={toggleTheme}
              >
                {theme === 'Dark' ? (
                  <Sun className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4" aria-hidden="true" />
                )}
              </IconButton>
            </div>
          </div>

          <main
            id="main-content"
            className="flex-1 min-w-0 overflow-x-clip px-3 sm:px-5 lg:px-6 pt-3.5 md:pt-4 pb-44 md:pb-36 lg:pb-10"
          >
            <div key={location.pathname} className={mobileViewAnimClass}>
              {children}
            </div>
          </main>

          <footer
            className="px-4 lg:px-6 py-5 pb-36 md:pb-28 lg:pb-6 text-[12px]"
            style={{
              color: 'var(--color-text-secondary)',
              borderTop: '1px solid var(--color-border-subtle)',
            }}
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
              <span>© {new Date().getFullYear()} Chicken LessFille Solo</span>
              <span>{t('footer.rights')}</span>
            </div>
          </footer>
        </div>

        {/* Persistent Right Cart Inspector (>= 1280px ONLY, D-04) */}
        <aside
          aria-label={t('cart.title')}
          className="ax-thin-scrollbar hidden xl:flex flex-col sticky top-0 ax-h-dvh p-4 overflow-y-auto"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            borderLeft: '1px solid var(--color-border-subtle)',
          }}
        >
          <CartPanelContent />
        </aside>
      </div>

      {/* Floating Cart Pill (Mobile < 768px rounded-full pill above 4-tab nav; Tablet 768-1023px preserved intact) */}
      {floatingCartPresence.mounted ? (
        <div
          data-state={floatingCartPresence.state}
          aria-hidden={!showFloatingCart || undefined}
          className="ax-floating-cart lg:hidden fixed left-3 right-3 z-40 bottom-[calc(var(--mobile-bottom-nav-h)+12px+env(safe-area-inset-bottom,0px))] md:bottom-[calc(var(--bottom-nav-h)+10px+env(safe-area-inset-bottom,0px))]"
        >
          <button
            key={cartBumpTick > 0 ? `cart-bump-${cartBumpTick}` : 'cart-idle'}
            type="button"
            tabIndex={showFloatingCart ? 0 : -1}
            onClick={() => setCartSheetOpen(true)}
            className={`ax-pressable ax-mobile-tap-card ${
              cartBumpTick > 0 ? 'ax-cart-pill-bump' : ''
            } w-full min-h-[54px] md:min-h-[52px] px-3.5 py-2 rounded-full md:rounded-[var(--radius-container)] flex items-center justify-between gap-3 cursor-pointer ax-frosted-surface backdrop-blur-md`}
            style={{
              color: 'var(--color-text-primary)',
              border: '1px solid var(--color-border-subtle)',
              boxShadow: 'var(--shadow-high)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <PopCountBadge
                count={totalQty}
                className="ax-tabular min-w-[30px] h-[30px] md:min-w-[28px] md:h-[28px] px-1.5 rounded-full text-[12px] font-extrabold inline-flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--color-accent-secondary)',
                  color: 'var(--color-on-accent-secondary)',
                }}
              >
                {totalQty}
              </PopCountBadge>
              <div className="text-left min-w-0">
                <div
                  className="text-[11px] md:text-[12px] font-semibold truncate leading-tight"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {t('floatingCart.items', { count: totalQty })}
                </div>
                <div
                  className="ax-tabular text-[14px] font-extrabold truncate leading-tight"
                  style={{ color: 'var(--color-text-primary)' }}
                >
                  <span key={`${totalQty}-${finalTotal}`} className="ax-cart-value-pop">
                    {formatIdr(finalTotal)}
                  </span>
                </div>
              </div>
            </div>
            <span
              className="px-3.5 py-2 md:px-3 md:py-1.5 rounded-full md:rounded-[var(--radius-element)] text-[12px] font-extrabold whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
              }}
            >
              {t('floatingCart.viewCart')} →
            </span>
          </button>
        </div>
      ) : null}

      {/* Mobile-Only 4-Tab Native Bottom Navigation Bar with Physical Sliding Capsule (< 768px) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 ax-frosted-surface backdrop-blur-md"
        style={{
          borderTop: '1px solid var(--color-border-subtle)',
          boxShadow: '0 -4px 16px rgba(10, 19, 23, 0.06)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        <div
          className="relative grid items-stretch h-[64px] px-2"
          style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}
        >
          {/* Physical Sliding Pill / Capsule Indicator behind the 4 tabs */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-1.5 left-2 right-2"
          >
            <div
              data-testid="mobile-nav-sliding-pill"
              data-active-index={visualTabIndex}
              className="ax-mobile-nav-pill h-full w-1/4 px-1 flex items-center justify-center"
              style={
                {
                  '--ax-nav-idx': Math.max(0, visualTabIndex),
                  opacity: visualTabIndex >= 0 ? 1 : 0,
                } as CSSProperties
              }
            >
              <div
                className="w-full h-full max-w-[78px] rounded-2xl"
                style={{
                  backgroundColor: 'var(--color-accent)',
                  boxShadow: 'var(--shadow-low)',
                }}
              />
            </div>
          </div>

          <Link
            to="/"
            onClick={handleHomeNav}
            aria-current={isMobileHomeActive ? 'page' : undefined}
            data-active={isMobileHomeActive ? 'true' : undefined}
            className="ax-mobile-tap-icon relative z-10 flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[48px] px-1 no-underline"
            style={{
              color: isMobileHomeActive ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <span
              className={`ax-mobile-nav-icon inline-flex items-center justify-center ${
                isMobileHomeActive ? 'ax-nav-icon-active' : ''
              }`}
            >
              <Home className="w-[19px] h-[19px] shrink-0" aria-hidden="true" />
            </span>
            <span
              className={`text-[11px] leading-tight truncate max-w-full ${
                isMobileHomeActive ? 'font-extrabold' : 'font-semibold'
              }`}
            >
              {t('nav.home')}
            </span>
          </Link>

          <Link
            to="/"
            onClick={handleMenuNav}
            aria-current={isMobileMenuActive ? 'page' : undefined}
            data-active={isMobileMenuActive ? 'true' : undefined}
            className="ax-mobile-tap-icon relative z-10 flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[48px] px-1 no-underline"
            style={{
              color: isMobileMenuActive ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <span
              className={`ax-mobile-nav-icon inline-flex items-center justify-center ${
                isMobileMenuActive ? 'ax-nav-icon-active' : ''
              }`}
            >
              <UtensilsCrossed className="w-[19px] h-[19px] shrink-0" aria-hidden="true" />
            </span>
            <span
              className={`text-[11px] leading-tight truncate max-w-full ${
                isMobileMenuActive ? 'font-extrabold' : 'font-semibold'
              }`}
            >
              {t('nav.menu')}
            </span>
          </Link>

          <Link
            to={memberToken ? '/akun/riwayat' : '/lacak-pesanan'}
            aria-current={isMobileOrdersActive ? 'page' : undefined}
            data-active={isMobileOrdersActive ? 'true' : undefined}
            className="ax-mobile-tap-icon relative z-10 flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[48px] px-1 no-underline"
            style={{
              color: isMobileOrdersActive
                ? 'var(--color-on-accent)'
                : 'var(--color-text-secondary)',
            }}
          >
            <span
              className={`ax-mobile-nav-icon inline-flex items-center justify-center ${
                isMobileOrdersActive ? 'ax-nav-icon-active' : ''
              }`}
            >
              <ClipboardList className="w-[19px] h-[19px] shrink-0" aria-hidden="true" />
            </span>
            <span
              className={`text-[11px] leading-tight truncate max-w-full ${
                isMobileOrdersActive ? 'font-extrabold' : 'font-semibold'
              }`}
            >
              {t('nav.orders')}
            </span>
          </Link>

          <Link
            to={memberToken ? '/akun' : '/akun/masuk'}
            aria-current={isMobileAccountActive ? 'page' : undefined}
            data-active={isMobileAccountActive ? 'true' : undefined}
            className="ax-mobile-tap-icon relative z-10 flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[48px] px-1 no-underline"
            style={{
              color: isMobileAccountActive
                ? 'var(--color-on-accent)'
                : 'var(--color-text-secondary)',
            }}
          >
            <span
              className={`ax-mobile-nav-icon inline-flex items-center justify-center ${
                isMobileAccountActive ? 'ax-nav-icon-active' : ''
              }`}
            >
              <User className="w-[19px] h-[19px] shrink-0" aria-hidden="true" />
            </span>
            <span
              className={`text-[11px] leading-tight truncate max-w-full ${
                isMobileAccountActive ? 'font-extrabold' : 'font-semibold'
              }`}
            >
              {t('nav.account')}
            </span>
          </Link>
        </div>
      </nav>

      {/* Tablet 5-Item Bottom Navigation Bar (768px-1023px ONLY — preserved 100% intact) */}
      <nav
        aria-label="Tablet Navigation"
        className="hidden md:block lg:hidden fixed bottom-0 left-0 right-0 z-40 ax-frosted-surface backdrop-blur-md"
        style={{
          borderTop: '1px solid var(--color-border-subtle)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        <div
          className="grid items-stretch h-[56px]"
          style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}
        >
          <Link
            to="/"
            onClick={handleMenuNav}
            aria-current={isMenuActive ? 'page' : undefined}
            data-active={isMenuActive ? 'true' : undefined}
            className="flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[44px] px-1 no-underline"
            style={{
              color: isMenuActive ? 'var(--color-text-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <UtensilsCrossed className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-semibold leading-tight truncate max-w-full">
              {t('nav.menu')}
            </span>
          </Link>

          <button
            type="button"
            onClick={handleBranchesNav}
            aria-current={isBranchesActive ? 'location' : undefined}
            data-active={isBranchesActive ? 'true' : undefined}
            className="flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[44px] px-1 cursor-pointer bg-transparent border-0"
            style={{
              color: isBranchesActive ? 'var(--color-text-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-semibold leading-tight truncate max-w-full">
              {t('nav.branches')}
            </span>
          </button>

          <Link
            to="/lacak-pesanan"
            className="flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[44px] px-1 no-underline"
            style={{
              color: isTrackRoute ? 'var(--color-text-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <PackageSearch className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-semibold leading-tight truncate max-w-full">
              {t('nav.track')}
            </span>
          </Link>

          <Link
            to="/cart"
            className="relative flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[44px] px-1 no-underline"
            style={{
              color: isCartRoute ? 'var(--color-text-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <div className="relative">
              <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
              {totalQty > 0 ? (
                <PopCountBadge
                  count={totalQty}
                  className="ax-tabular absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-extrabold flex items-center justify-center"
                  style={{
                    backgroundColor: 'var(--color-accent-secondary)',
                    color: 'var(--color-on-accent-secondary)',
                  }}
                >
                  {totalQty > 99 ? '99+' : totalQty}
                </PopCountBadge>
              ) : null}
            </div>
            <span className="text-[11px] font-semibold leading-tight truncate max-w-full">
              {t('nav.cart')}
            </span>
          </Link>

          <Link
            to={memberToken ? '/akun' : '/akun/masuk'}
            className="flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[44px] px-1 no-underline"
            style={{
              color: isAccountRoute ? 'var(--color-text-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <User className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-semibold leading-tight truncate max-w-full">
              {t('nav.account')}
            </span>
          </Link>
        </div>
      </nav>

      {/* Mobile Branch Quick-Selector Sheet */}
      <Sheet
        open={branchSheetOpen}
        onClose={() => setBranchSheetOpen(false)}
        side="bottom"
        title={t('shell.branchSheetTitle')}
        closeLabel={t('common.close')}
      >
        <div className="flex flex-col gap-3">
          <div
            className="p-3 rounded-2xl flex items-center justify-between gap-2 flex-wrap"
            style={{
              backgroundColor: 'var(--color-bg-muted)',
              border: '1px solid var(--color-border-subtle)',
            }}
          >
            <div className="flex items-center gap-2 text-[12px] font-semibold min-w-0">
              <Clock className="w-4 h-4 shrink-0" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
              <span className="truncate">{outletHoursDisplay}</span>
            </div>
            <Badge tone={outletBadgeTone}>{outletStatusLabel}</Badge>
          </div>

          <div className="flex flex-col gap-2">
            {(business?.branches ?? []).map((br) => {
              const isSelected = activeBranchDisplay === br.name;
              const branchLive = getOutletStatusForBranch(br.name);
              return (
                <div
                  key={br.number}
                  className="p-3 rounded-2xl flex items-start justify-between gap-3"
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--color-accent-muted)'
                      : 'var(--color-bg-card)',
                    border: `1px solid ${
                      isSelected ? 'var(--color-accent)' : 'var(--color-border-subtle)'
                    }`,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBranch(br.name);
                      setBranchSheetOpen(false);
                    }}
                    className="flex-1 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer min-h-[44px]"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Store className="w-4 h-4 shrink-0" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
                      <span
                        className="text-[14px] font-bold truncate"
                        style={{ color: 'var(--color-text-primary)' }}
                      >
                        {br.name}
                      </span>
                    </div>
                    {branchLive ? (
                      <div className="mt-1.5 flex flex-col gap-1 items-start">
                        <OutletStatusBadge outlet={branchLive} />
                        {branchLive.effective_status === 'holiday' && branchLive.holiday_reason ? (
                          <span
                            className="text-[11px] font-semibold leading-snug"
                            style={{ color: 'var(--color-error)' }}
                          >
                            {t('pos.outletHolidayReason', { reason: branchLive.holiday_reason })}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    <p
                      className="text-[12px] m-0 mt-1 leading-snug"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {br.address}
                    </p>
                  </button>
                  {br.mapUrl ? (
                    <a
                      href={br.mapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${t('branches.openMap')} - ${br.name}`}
                      className="ax-mobile-tap-icon inline-flex items-center justify-center w-10 h-10 rounded-full shrink-0"
                      style={{
                        backgroundColor: 'var(--color-bg-surface)',
                        color: 'var(--color-text-primary)',
                        border: '1px solid var(--color-border-default)',
                      }}
                    >
                      <ExternalLink className="w-4 h-4" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              );
            })}
          </div>

          <Button
            variant="outline"
            fullWidth
            leftIcon={<MapPin className="w-4 h-4" aria-hidden="true" />}
            onClick={() => {
              setBranchSheetOpen(false);
              handleBranchesNav();
            }}
          >
            {t('shell.allBranches')}
          </Button>
        </div>
      </Sheet>

      {/* Mobile Cart Bottom Sheet */}
      <Sheet
        open={cartSheetOpen}
        onClose={() => setCartSheetOpen(false)}
        side="bottom"
        title={t('cart.title')}
        closeLabel={t('common.close')}
      >
        <CartPanelContent onNavigateToCart={() => setCartSheetOpen(false)} />
      </Sheet>

      {/* Tablet (1024-1279px) Right Cart Drawer */}
      <Sheet
        open={tabletCartOpen}
        onClose={() => setTabletCartOpen(false)}
        side="right"
        title={t('cart.title')}
        closeLabel={t('common.close')}
      >
        <CartPanelContent onNavigateToCart={() => setTabletCartOpen(false)} />
      </Sheet>

      {/* Display Preferences Overflow Sheet (Mobile Language + Theme + Account Quick Status) */}
      <Sheet
        open={prefsOpen}
        onClose={() => setPrefsOpen(false)}
        side="bottom"
        title={t('nav.moreOptions')}
        closeLabel={t('common.close')}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">{t('lang.label')}</span>
            <SegmentedControl<Locale>
              ariaLabel={t('lang.label')}
              fullWidth
              value={locale}
              onChange={(next) => setLocale(next)}
              options={[
                { value: 'id', label: `${t('lang.shortId')} · ${t('lang.id')}` },
                { value: 'en', label: `${t('lang.shortEn')} · ${t('lang.en')}` },
              ]}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">{t('theme.toggleAria')}</span>
            <SegmentedControl<'Light' | 'Dark'>
              ariaLabel={t('theme.toggleAria')}
              fullWidth
              value={theme}
              onChange={(next) => setTheme(next)}
              options={[
                { value: 'Light', label: t('theme.light') },
                { value: 'Dark', label: t('theme.dark') },
              ]}
            />
          </div>
        </div>
      </Sheet>

      {/* Announcements & Vouchers Drawer */}
      <NotificationsDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        announcements={announcements}
        isMemberSignedIn={Boolean(memberToken)}
      />
    </div>
  );
}
