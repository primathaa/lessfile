import React, { Suspense, useCallback, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarClock,
  Package,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  ResponsiveTable,
  Skeleton,
  type TableColumn,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { apiRequest } from '@/lib/api';
import { formatIdr, formatJakartaDateTime, todayJakartaYmd } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SWR_POLICIES, useSwrQuery } from '@/lib/swr';
import type {
  AdminSettings,
  MemberUser,
  ProductItem,
  ScheduleItem,
  TransactionItem,
  TransactionStatus,
} from '@/lib/types';
import type { CashflowDayPoint } from './DashboardCashflowChart';

const LazyCashflowChart = React.lazy(() => import('./DashboardCashflowChart'));

const AUTO_REFRESH_INTERVAL_MS = 60_000;

function statusBadgeTone(status: TransactionStatus): 'warning' | 'success' | 'danger' {
  if (status === 'Selesai') return 'success';
  if (status === 'Batal') return 'danger';
  return 'warning';
}

export default function DashboardPage() {
  const { t, locale } = useI18n();
  const { token } = useAdminAuth();

  if (typeof document !== 'undefined') {
    document.title = `${t('admin.dashboard.title')} — ${t('admin.brandTitle')}`;
  }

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

  const schedulesQuery = useSwrQuery<ScheduleItem[]>(
    token ? 'admin:schedules' : null,
    async () => {
      const res = await apiRequest<{ items: ScheduleItem[] }>('/schedules', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return res.items ?? [];
    },
    SWR_POLICIES.adminSchedules,
  );

  const usersQuery = useSwrQuery<MemberUser[]>(
    token ? 'admin:users' : null,
    async () => {
      const res = await apiRequest<{ items: MemberUser[] }>('/users', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return res.items ?? [];
    },
    SWR_POLICIES.adminUsers,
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

  const lastRefreshAtRef = useRef<number>(Date.now());

  const refreshAll = useCallback(async () => {
    lastRefreshAtRef.current = Date.now();
    await Promise.all([
      productsQuery.refresh(true),
      txQuery.refresh(true),
      schedulesQuery.refresh(true),
      usersQuery.refresh(true),
      settingsQuery.refresh(true),
    ]);
  }, [productsQuery, schedulesQuery, settingsQuery, txQuery, usersQuery]);

  // Visibility-aware 60s auto-refresh: 0 requests while document.hidden, cleaned up on unmount (C-04, F-06)
  useEffect(() => {
    if (!token) return;

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshAll();
      }
    }, AUTO_REFRESH_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastRefreshAtRef.current >= AUTO_REFRESH_INTERVAL_MS
      ) {
        void refreshAll();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshAll, token]);

  const initialLoading =
    productsQuery.data === undefined ||
    txQuery.data === undefined ||
    schedulesQuery.data === undefined ||
    usersQuery.data === undefined;

  const anyValidating =
    productsQuery.isValidating ||
    txQuery.isValidating ||
    schedulesQuery.isValidating ||
    usersQuery.isValidating;

  const firstError =
    productsQuery.error || txQuery.error || schedulesQuery.error || usersQuery.error;

  const kpis = useMemo(() => {
    const products = productsQuery.data ?? [];
    const txs = txQuery.data ?? [];
    const schedules = schedulesQuery.data ?? [];
    const users = usersQuery.data ?? [];
    const threshold = Math.max(
      0,
      Number.parseInt(settingsQuery.data?.low_stock_threshold ?? '10', 10) || 10,
    );

    const activeProducts = products.filter((p) => p.status === 'Aktif').length;
    const lowStock = products.filter((p) => p.status === 'Aktif' && p.stock <= threshold).length;

    const validInTxs = txs.filter((tx) => tx.type === 'IN' && tx.status !== 'Batal');
    const totalRevenue = validInTxs.reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0);
    const pendingOrders = txs.filter((tx) => tx.type === 'IN' && tx.status === 'Proses').length;

    const today = todayJakartaYmd();
    const todayActiveShifts = schedules.filter((s) => s.active && s.date === today);
    const todayHours =
      Math.round(
        todayActiveShifts.reduce((acc, s) => acc + (Number(s.duration_hours) || 0), 0) * 10,
      ) / 10;

    const activeUsers = users.filter((u) => u.status === 'Aktif').length;

    return {
      totalProducts: products.length,
      activeProducts,
      lowStock,
      totalRevenue,
      pendingOrders,
      todayHours,
      todayShiftsCount: todayActiveShifts.length,
      totalUsers: users.length,
      activeUsers,
    };
  }, [
    productsQuery.data,
    schedulesQuery.data,
    settingsQuery.data?.low_stock_threshold,
    txQuery.data,
    usersQuery.data,
  ]);

  const chartPoints = useMemo<CashflowDayPoint[]>(() => {
    const txs = txQuery.data ?? [];
    const ymdFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const labelFmt = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
    });

    const days: Array<{ ymd: string; label: string; income: number; expense: number }> = [];
    const now = Date.now();
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now - offset * 86_400_000);
      days.push({
        ymd: ymdFmt.format(d),
        label: labelFmt.format(d),
        income: 0,
        expense: 0,
      });
    }

    const byYmd = new Map(days.map((d) => [d.ymd, d]));
    for (const tx of txs) {
      if (tx.status === 'Batal') continue;
      const parsed = new Date(tx.timestamp);
      if (Number.isNaN(parsed.getTime())) continue;
      const bucket = byYmd.get(ymdFmt.format(parsed));
      if (!bucket) continue;
      if (tx.type === 'OUT') {
        bucket.expense += Number(tx.amount) || 0;
      } else {
        bucket.income += Number(tx.amount) || 0;
      }
    }

    return days.map(({ label, income, expense }) => ({ label, income, expense }));
  }, [locale, txQuery.data]);

  const recentTxs = useMemo(() => (txQuery.data ?? []).slice(0, 5), [txQuery.data]);

  const recentColumns = useMemo<TableColumn<TransactionItem>[]>(
    () => [
      {
        key: 'id',
        header: t('admin.uang.colId'),
        render: (r) => <span className="font-mono text-[12px] font-bold">{r.id}</span>,
      },
      {
        key: 'time',
        header: t('admin.uang.colTime'),
        numeric: true,
        render: (r) => formatJakartaDateTime(r.timestamp, locale),
      },
      {
        key: 'user',
        header: t('admin.uang.colUser'),
        render: (r) => <span className="font-semibold">{r.user_name || '—'}</span>,
      },
      {
        key: 'type',
        header: t('admin.uang.colType'),
        render: (r) => (
          <Badge tone={r.type === 'OUT' ? 'warning' : 'accent'}>{r.type}</Badge>
        ),
      },
      {
        key: 'amount',
        header: t('admin.uang.colAmount'),
        align: 'right',
        numeric: true,
        render: (r) => (
          <span className="font-bold">
            {r.type === 'OUT' ? '-' : ''}
            {formatIdr(r.amount)}
          </span>
        ),
      },
      {
        key: 'status',
        header: t('admin.uang.colStatus'),
        render: (r) => <Badge tone={statusBadgeTone(r.status)}>{r.status}</Badge>,
      },
    ],
    [locale, t],
  );

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('admin.dashboard.subtitle')}
        </p>
        <Button
          variant="outline"
          size="sm"
          loading={anyValidating && !initialLoading}
          leftIcon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
          onClick={() => void refreshAll()}
        >
          {t('admin.dashboard.refreshBtn')}
        </Button>
      </div>

      {firstError && initialLoading ? (
        <ErrorState
          title={t('common.errorTitle')}
          description={firstError.message}
          retryLabel={t('common.retry')}
          onRetry={() => void refreshAll()}
        />
      ) : null}

      {/* KPI Grid (D-06: 1 col <480px, 2x2 480-1279px, 4 cols >=1280px; skeletons on initial load without "..." or fake 0) */}
      <section aria-label={t('admin.dashboard.title')} className="ax-kpi-grid">
        {initialLoading ? (
          <>
            <Skeleton className="h-[120px] w-full" />
            <Skeleton className="h-[120px] w-full" />
            <Skeleton className="h-[120px] w-full" />
            <Skeleton className="h-[120px] w-full" />
          </>
        ) : (
          <>
            <Card className="flex flex-col justify-between gap-2 min-h-[116px]">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[12px] font-semibold truncate"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {t('admin.dashboard.kpiProducts')}
                </span>
                <Package className="w-4 h-4 shrink-0" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
              </div>
              <div className="ax-tabular text-[24px] font-extrabold leading-tight truncate">
                {kpis.activeProducts}
              </div>
              <div
                className="ax-tabular text-[12px] truncate"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('admin.dashboard.kpiProductsSub', {
                  total: kpis.totalProducts,
                  low: kpis.lowStock,
                })}
              </div>
            </Card>

            <Card className="flex flex-col justify-between gap-2 min-h-[116px]">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[12px] font-semibold truncate"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {t('admin.dashboard.kpiRevenue')}
                </span>
                <Wallet className="w-4 h-4 shrink-0" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
              </div>
              <div className="ax-tabular text-[22px] sm:text-[24px] font-extrabold leading-tight truncate">
                {formatIdr(kpis.totalRevenue)}
              </div>
              <div
                className="ax-tabular text-[12px] truncate"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('admin.dashboard.kpiRevenueSub', { pending: kpis.pendingOrders })}
              </div>
            </Card>

            <Card className="flex flex-col justify-between gap-2 min-h-[116px]">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[12px] font-semibold truncate"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {t('admin.dashboard.kpiShifts')}
                </span>
                <CalendarClock className="w-4 h-4 shrink-0" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
              </div>
              <div className="ax-tabular text-[24px] font-extrabold leading-tight truncate">
                {t('admin.dashboard.kpiShiftsVal', { hours: kpis.todayHours })}
              </div>
              <div
                className="ax-tabular text-[12px] truncate"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('admin.dashboard.kpiShiftsSub', { count: kpis.todayShiftsCount })}
              </div>
            </Card>

            <Card className="flex flex-col justify-between gap-2 min-h-[116px]">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[12px] font-semibold truncate"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {t('admin.dashboard.kpiUsers')}
                </span>
                <Users className="w-4 h-4 shrink-0" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
              </div>
              <div className="ax-tabular text-[24px] font-extrabold leading-tight truncate">
                {kpis.totalUsers}
              </div>
              <div
                className="ax-tabular text-[12px] truncate"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('admin.dashboard.kpiUsersSub', { active: kpis.activeUsers })}
              </div>
            </Card>
          </>
        )}
      </section>

      {/* Lazy-Loaded 7-Day Cashflow Chart */}
      <Card className="flex flex-col gap-3 min-w-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-[16px] font-bold m-0">{t('admin.dashboard.chartTitle')}</h2>
        </div>
        {initialLoading ? (
          <Skeleton className="h-[240px] sm:h-[280px] w-full" />
        ) : (
          <Suspense fallback={<Skeleton className="h-[240px] sm:h-[280px] w-full" />}>
            <LazyCashflowChart
              points={chartPoints}
              incomeLabel={t('admin.dashboard.chartIn')}
              expenseLabel={t('admin.dashboard.chartOut')}
            />
          </Suspense>
        )}
      </Card>

      {/* Recent 5 Transactions */}
      <div className="flex flex-col gap-3 min-w-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-[16px] font-bold m-0">{t('admin.dashboard.recentTitle')}</h2>
          <Link to="/admin/uang" className="no-underline">
            <Button
              variant="subtle"
              size="sm"
              rightIcon={<ArrowRight className="w-4 h-4" aria-hidden="true" />}
            >
              {t('admin.dashboard.viewAllTx')}
            </Button>
          </Link>
        </div>

        {initialLoading ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : recentTxs.length === 0 ? (
          <EmptyState compact title={t('admin.dashboard.emptyTx')} />
        ) : (
          <ResponsiveTable
            ariaLabel={t('admin.dashboard.recentTitle')}
            columns={recentColumns}
            rows={recentTxs}
            getRowKey={(r) => r.id}
            renderMobileCard={(r) => (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-bold">{r.id}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={r.type === 'OUT' ? 'warning' : 'accent'}>{r.type}</Badge>
                    <Badge tone={statusBadgeTone(r.status)}>{r.status}</Badge>
                  </div>
                </div>
                <div className="text-[13px] font-semibold truncate">{r.user_name || '—'}</div>
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="ax-tabular" style={{ color: 'var(--color-text-secondary)' }}>
                    {formatJakartaDateTime(r.timestamp, locale)}
                  </span>
                  <span className="ax-tabular text-[14px] font-extrabold">
                    {r.type === 'OUT' ? '-' : ''}
                    {formatIdr(r.amount)}
                  </span>
                </div>
              </div>
            )}
          />
        )}
      </div>
    </div>
  );
}
