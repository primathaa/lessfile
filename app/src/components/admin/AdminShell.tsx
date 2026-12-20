import React, { useMemo, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  ExternalLink,
  LayoutDashboard,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Package,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Sun,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  SegmentedControl,
  Sheet,
  Skeleton,
  useTheme,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { apiRequest } from '@/lib/api';
import { useI18n, type Locale } from '@/lib/i18n';
import { SWR_POLICIES, useSwrQuery } from '@/lib/swr';
import type { AdminSettings, ProductItem, TransactionItem } from '@/lib/types';

export function AdminPageSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="ax-kpi-grid">
        <Skeleton className="h-[118px] w-full" />
        <Skeleton className="h-[118px] w-full" />
        <Skeleton className="h-[118px] w-full" />
        <Skeleton className="h-[118px] w-full" />
      </div>
      <Skeleton className="h-[260px] w-full" />
    </div>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme, toggleTheme } = useTheme();
  const location = useLocation();
  const { session, admin, token, isOwner, isVerifying, signOut } = useAdminAuth();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [alertsSheetOpen, setAlertsSheetOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  // Lightweight background alerts summary from memory SWR cache
  const productsQuery = useSwrQuery<ProductItem[]>(
    token ? 'admin:products' : null,
    async () => {
      const res = await apiRequest<{ items: ProductItem[] }>('/admin/products', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return res.items ?? [];
    },
    SWR_POLICIES.adminProducts,
  );

  const txQuery = useSwrQuery<TransactionItem[]>(
    token ? 'admin:transactions' : null,
    async () => {
      const res = await apiRequest<{ items: TransactionItem[] }>('/transactions', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return res.items ?? [];
    },
    SWR_POLICIES.adminTransactions,
  );

  const settingsQuery = useSwrQuery<AdminSettings>(
    token ? 'admin:settings' : null,
    async () => {
      const res = await apiRequest<{ settings: AdminSettings }>('/admin/settings', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return res.settings;
    },
    SWR_POLICIES.adminSettings,
  );

  const navItems = useMemo(
    () => [
      {
        to: '/admin/dashboard',
        label: t('admin.nav.dashboard'),
        title: t('admin.dashboard.title'),
        icon: LayoutDashboard,
        ownerOnly: false,
      },
      {
        to: '/admin/barang',
        label: t('admin.nav.barang'),
        title: t('admin.barang.title'),
        icon: Package,
        ownerOnly: false,
      },
      {
        to: '/admin/uang',
        label: t('admin.nav.uang'),
        title: t('admin.uang.title'),
        icon: Wallet,
        ownerOnly: false,
      },
      {
        to: '/admin/jam',
        label: t('admin.nav.jam'),
        title: t('admin.jam.title'),
        icon: CalendarClock,
        ownerOnly: false,
      },
      {
        to: '/admin/user',
        label: t('admin.nav.user'),
        title: t('admin.user.title'),
        icon: Users,
        ownerOnly: false,
      },
      {
        to: '/admin/pengumuman',
        label: t('admin.nav.pengumuman'),
        title: t('admin.pengumuman.title'),
        icon: Megaphone,
        ownerOnly: false,
      },
      {
        to: '/admin/pengaturan',
        label: t('admin.nav.pengaturan'),
        title: t('admin.pengaturan.title'),
        icon: Settings,
        ownerOnly: false,
      },
      {
        to: '/admin/audit',
        label: t('admin.nav.audit'),
        title: t('admin.audit.title'),
        icon: ScrollText,
        ownerOnly: true,
      },
    ],
    [t],
  );

  if (isVerifying) {
    return (
      <div
        className="ax-min-h-dvh p-6"
        style={{ backgroundColor: 'var(--color-bg-body)' }}
      >
        <AdminPageSkeleton />
      </div>
    );
  }

  if (!session || !token) {
    return <Navigate to="/admin" replace />;
  }

  const activeNav =
    navItems.find((item) => location.pathname.startsWith(item.to)) ?? navItems[0];

  const lowStockThreshold = Math.max(
    0,
    Number.parseInt(settingsQuery.data?.low_stock_threshold ?? '10', 10) || 10,
  );
  const lowStockCount = (productsQuery.data ?? []).filter(
    (p) => p.status === 'Aktif' && p.stock <= lowStockThreshold,
  ).length;
  const pendingOrdersCount = (txQuery.data ?? []).filter(
    (tx) => tx.type === 'IN' && tx.status === 'Proses',
  ).length;
  const alertsTotal = (lowStockCount > 0 ? 1 : 0) + (pendingOrdersCount > 0 ? 1 : 0);

  const logoSrc = `${import.meta.env.BASE_URL}img/lessfille-logo.jpg`;

  const handleManualLogout = async () => {
    setLoggingOut(true);
    await signOut('manual');
  };

  const renderSidebarLinks = (onNavigate?: () => void) => (
    <div className="flex flex-col justify-between h-full gap-4">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2.5 px-1">
          <img
            src={logoSrc}
            alt={t('admin.brandTitle')}
            width={38}
            height={38}
            className="w-[38px] h-[38px] rounded-full object-cover shrink-0"
            style={{ border: '2px solid var(--color-sunflare)' }}
          />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-extrabold leading-tight truncate">
              {t('admin.brandTitle')}
            </div>
            <div
              className="text-[11px] truncate"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {admin?.name || admin?.email}
            </div>
          </div>
          <Badge tone={isOwner ? 'sunflare' : 'neutral'}>
            {isOwner ? 'OWNER' : 'STAFF'}
          </Badge>
        </div>

        <nav aria-label={t('admin.navAria')} className="flex flex-col gap-1">
          {navItems.map((item) => {
            const active = location.pathname.startsWith(item.to);
            const IconComp = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                className="flex items-center justify-between gap-2 min-h-[44px] md:min-h-[40px] px-3 rounded-[var(--radius-element)] text-[13px] font-semibold no-underline transition-colors duration-[var(--duration-fast)]"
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
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <IconComp className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.ownerOnly && !isOwner ? (
                  <Lock className="w-3.5 h-3.5 shrink-0 opacity-70" aria-hidden="true" />
                ) : null}
              </Link>
            );
          })}
        </nav>
      </div>

      <div
        className="pt-3 flex flex-col gap-1.5"
        style={{ borderTop: '1px solid var(--color-border-subtle)' }}
      >
        <a
          href={import.meta.env.BASE_URL}
          className="flex items-center justify-between gap-2 min-h-[42px] px-3 rounded-[var(--radius-element)] text-[13px] font-semibold no-underline"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          <span className="truncate">{t('admin.viewStorefront')}</span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </a>

        <Button
          variant="outline"
          size="sm"
          fullWidth
          loading={loggingOut}
          leftIcon={<LogOut className="w-4 h-4" aria-hidden="true" />}
          onClick={() => void handleManualLogout()}
        >
          {t('admin.logout')}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="ax-admin-shell" style={{ backgroundColor: 'var(--color-bg-body)' }}>
      <a href="#admin-main-content" className="ax-skip-link">
        {t('common.skipToContent')}
      </a>

      {/* Desktop Persistent 240px Sidebar (>= 960px) */}
      <aside
        className="hidden min-[960px]:flex flex-col sticky top-0 ax-h-dvh p-4 overflow-y-auto"
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          borderRight: '1px solid var(--color-border-subtle)',
        }}
      >
        {renderSidebarLinks()}
      </aside>

      {/* Main Column */}
      <div className="flex flex-col min-w-0">
        {/* Sticky 64px Topbar (D-07 & D-11: at 320px title >= 120px, <= 4 controls, no dual language pills on narrow topbar) */}
        <header
          id="admin-topbar"
          className="sticky top-0 z-40 h-[64px] px-2.5 sm:px-5 lg:px-6 flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            borderBottom: '1px solid var(--color-border-subtle)',
            boxShadow: 'var(--shadow-low)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="min-[960px]:hidden shrink-0">
              <IconButton
                aria-label={t('admin.openMenuAria')}
                variant="outline"
                onClick={() => setMobileNavOpen(true)}
              >
                <Menu className="w-5 h-5" aria-hidden="true" />
              </IconButton>
            </div>

            <h1
              className="text-[16px] sm:text-[19px] font-extrabold m-0 truncate min-w-[120px] flex-1"
              style={{ color: 'var(--color-text-primary)' }}
            >
              {activeNav.title}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <IconButton
              aria-label={t('admin.notifAria')}
              variant="outline"
              badgeCount={alertsTotal}
              onClick={() => setAlertsSheetOpen(true)}
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
            </IconButton>

            {/* Compact Overflow Button (< 960px) */}
            <div className="min-[960px]:hidden">
              <IconButton
                aria-label={t('admin.moreMenuAria')}
                variant="outline"
                onClick={() => setMoreSheetOpen(true)}
              >
                <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              </IconButton>
            </div>

            {/* Wide Topbar Controls (>= 960px) */}
            <div className="hidden min-[960px]:flex items-center gap-2">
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
        </header>

        <main
          id="admin-main-content"
          className="flex-1 min-w-0 px-2.5 sm:px-5 lg:px-6 py-4 sm:py-5"
        >
          {children}
        </main>
      </div>

      {/* Off-Canvas Admin Navigation Drawer (< 960px) */}
      <Sheet
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        side="left"
        title={t('admin.brandTitle')}
        closeLabel={t('admin.closeMenuAria')}
      >
        {renderSidebarLinks(() => setMobileNavOpen(false))}
      </Sheet>

      {/* Narrow Viewport Display & Session Sheet (< 960px) */}
      <Sheet
        open={moreSheetOpen}
        onClose={() => setMoreSheetOpen(false)}
        side="bottom"
        title={t('admin.moreMenuAria')}
        closeLabel={t('common.close')}
      >
        <div className="flex flex-col gap-4">
          <div
            className="p-3 rounded-[var(--radius-element)] flex items-center justify-between gap-2"
            style={{ backgroundColor: 'var(--color-bg-muted)' }}
          >
            <div className="min-w-0">
              <div className="text-[13px] font-bold truncate">{admin?.name}</div>
              <div className="text-[12px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
                {admin?.email}
              </div>
            </div>
            <Badge tone={isOwner ? 'sunflare' : 'neutral'}>
              {isOwner ? 'OWNER' : 'STAFF'}
            </Badge>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">{t('lang.label')}</span>
            <SegmentedControl<Locale>
              ariaLabel={t('lang.label')}
              fullWidth
              value={locale}
              onChange={setLocale}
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
              onChange={setTheme}
              options={[
                { value: 'Light', label: t('theme.light') },
                { value: 'Dark', label: t('theme.dark') },
              ]}
            />
          </div>

          <Button
            variant="danger"
            fullWidth
            loading={loggingOut}
            leftIcon={<LogOut className="w-4 h-4" aria-hidden="true" />}
            onClick={() => void handleManualLogout()}
          >
            {t('admin.logout')}
          </Button>
        </div>
      </Sheet>

      {/* Operational Alerts Sheet */}
      <Sheet
        open={alertsSheetOpen}
        onClose={() => setAlertsSheetOpen(false)}
        side="right"
        title={t('admin.notifTitle')}
        closeLabel={t('common.close')}
      >
        {alertsTotal === 0 ? (
          <EmptyState
            compact
            icon={<Bell className="w-5 h-5" aria-hidden="true" />}
            title={t('admin.notifEmpty')}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {pendingOrdersCount > 0 ? (
              <Link
                to="/admin/uang"
                onClick={() => setAlertsSheetOpen(false)}
                className="p-3.5 rounded-[var(--radius-container)] flex items-start gap-2.5 no-underline"
                style={{
                  backgroundColor: 'var(--color-warning-muted)',
                  color: 'var(--color-text-primary)',
                  border: '1px solid var(--color-warning)',
                }}
              >
                <AlertTriangle
                  className="w-4 h-4 mt-0.5 shrink-0"
                  style={{ color: 'var(--color-warning)' }}
                  aria-hidden="true"
                />
                <span className="text-[13px] font-semibold">
                  {t('admin.notifPendingOrders', { count: pendingOrdersCount })}
                </span>
              </Link>
            ) : null}

            {lowStockCount > 0 ? (
              <Link
                to="/admin/barang"
                onClick={() => setAlertsSheetOpen(false)}
                className="p-3.5 rounded-[var(--radius-container)] flex items-start gap-2.5 no-underline"
                style={{
                  backgroundColor: 'var(--color-error-muted)',
                  color: 'var(--color-text-primary)',
                  border: '1px solid var(--color-error)',
                }}
              >
                <AlertTriangle
                  className="w-4 h-4 mt-0.5 shrink-0"
                  style={{ color: 'var(--color-error)' }}
                  aria-hidden="true"
                />
                <span className="text-[13px] font-semibold">
                  {t('admin.notifLowStock', {
                    count: lowStockCount,
                    threshold: lowStockThreshold,
                  })}
                </span>
              </Link>
            ) : null}
          </div>
        )}
      </Sheet>
    </div>
  );
}
