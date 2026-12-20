import { useMemo, useState } from 'react';
import { Eye, Lock, ScrollText, Search } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  ResponsiveTable,
  Select,
  Sheet,
  Skeleton,
  type TableColumn,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { apiRequest } from '@/lib/api';
import { formatJakartaDateTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SWR_POLICIES, useSwrQuery } from '@/lib/swr';
import type { AuditItem } from '@/lib/types';

const PAGE_SIZE = 50;

export default function AuditPage() {
  const { t, locale } = useI18n();
  const { token, isOwner } = useAdminAuth();

  if (typeof document !== 'undefined') {
    document.title = `${t('admin.audit.title')} — ${t('admin.brandTitle')}`;
  }

  const auditQuery = useSwrQuery<AuditItem[]>(
    token && isOwner ? 'admin:audit' : null,
    async () => {
      const res = await apiRequest<{ items: AuditItem[] }>('/audit', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return (res.items ?? []).map((it) => ({
        ...it,
        detail: it.details ?? it.detail ?? '',
      }));
    },
    SWR_POLICIES.adminAudit,
  );

  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [selectedEntry, setSelectedEntry] = useState<{ item: AuditItem; key: string } | null>(
    null,
  );

  const entries = useMemo(() => auditQuery.data ?? [], [auditQuery.data]);

  const actionsList = useMemo(() => {
    const set = new Set<string>();
    for (const item of entries) {
      if (item.action) set.add(item.action);
    }
    return Array.from(set).sort();
  }, [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((item) => {
      if (actionFilter !== 'ALL' && item.action !== actionFilter) return false;
      if (!q) return true;
      return (
        item.admin.toLowerCase().includes(q) ||
        item.action.toLowerCase().includes(q) ||
        item.target.toLowerCase().includes(q) ||
        (item.detail ?? '').toLowerCase().includes(q)
      );
    });
  }, [actionFilter, entries, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () =>
      filtered
        .slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
        .map((item, idx) => ({
          item,
          key: `${item.timestamp}-${item.action}-${(safePage - 1) * PAGE_SIZE + idx}`,
        })),
    [filtered, safePage],
  );

  const columns = useMemo<TableColumn<{ item: AuditItem; key: string }>[]>(
    () => [
      {
        key: 'time',
        header: t('admin.audit.colTime'),
        numeric: true,
        render: ({ item }) => formatJakartaDateTime(item.timestamp, locale),
      },
      {
        key: 'actor',
        header: t('admin.audit.colActor'),
        render: ({ item }) => <span className="font-semibold">{item.admin}</span>,
      },
      {
        key: 'action',
        header: t('admin.audit.colAction'),
        render: ({ item }) => <Badge tone="accent">{item.action}</Badge>,
      },
      {
        key: 'target',
        header: t('admin.audit.colTarget'),
        render: ({ item }) => <span className="font-mono text-[12px]">{item.target}</span>,
      },
      {
        key: 'status',
        header: t('admin.audit.colStatus'),
        render: ({ item }) => (
          <Badge tone={item.status === 'SUCCESS' ? 'success' : 'danger'}>
            {item.status}
          </Badge>
        ),
      },
      {
        key: 'detail',
        header: t('admin.audit.colDetail'),
        render: (row) => (
          <div className="flex items-center justify-between gap-2 max-w-xs">
            <span className="truncate">{row.item.detail || '—'}</span>
            <Button
              size="sm"
              variant="subtle"
              aria-label={t('admin.audit.detailTitle')}
              onClick={() => setSelectedEntry(row)}
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          </div>
        ),
      },
    ],
    [locale, t],
  );

  if (!isOwner) {
    return (
      <EmptyState
        icon={<Lock className="w-5 h-5" aria-hidden="true" />}
        title={t('admin.ownerRequiredTitle')}
        description={t('admin.ownerRequiredDesc')}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('admin.audit.subtitle')}
        </p>
        <Badge tone="neutral">{t('admin.audit.readOnlyBadge')}</Badge>
      </div>

      <Card className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2">
          <Input
            type="search"
            aria-label={t('admin.audit.searchPlaceholder')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t('admin.audit.searchPlaceholder')}
            leftAdornment={<Search className="w-4 h-4" aria-hidden="true" />}
          />
        </div>
        <Select
          aria-label={t('admin.audit.colAction')}
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="ALL">{t('admin.audit.allActions')}</option>
          {actionsList.map((act) => (
            <option key={act} value={act}>
              {act}
            </option>
          ))}
        </Select>
      </Card>

      {auditQuery.isLoading ? (
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : auditQuery.error ? (
        <ErrorState
          title={t('common.errorTitle')}
          description={auditQuery.error.message}
          retryLabel={t('common.retry')}
          onRetry={() => void auditQuery.refresh(true)}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ScrollText className="w-5 h-5" aria-hidden="true" />}
          title={t('admin.audit.emptyTitle')}
          description={t('admin.audit.emptyDesc')}
        />
      ) : (
        <>
          <ResponsiveTable
            ariaLabel={t('admin.audit.title')}
            columns={columns}
            rows={pageRows}
            getRowKey={(r) => r.key}
            renderMobileCard={(row) => (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="accent">{row.item.action}</Badge>
                  <Badge tone={row.item.status === 'SUCCESS' ? 'success' : 'danger'}>
                    {row.item.status}
                  </Badge>
                </div>
                <div className="text-[13px] font-bold break-words">{row.item.admin}</div>
                <div className="font-mono text-[11px] break-all" style={{ color: 'var(--color-text-secondary)' }}>
                  {row.item.target}
                </div>
                {row.item.detail ? (
                  <div className="text-[12px] break-words">{row.item.detail}</div>
                ) : null}
                <div className="ax-tabular text-[11px] pt-1" style={{ color: 'var(--color-text-secondary)' }}>
                  {formatJakartaDateTime(row.item.timestamp, locale)}
                </div>
              </div>
            )}
          />

          <div className="flex items-center justify-between gap-2 flex-wrap text-[12px]">
            <span className="ax-tabular" style={{ color: 'var(--color-text-secondary)' }}>
              {t('admin.showingCount', {
                shown: pageRows.length,
                total: filtered.length,
              })}
            </span>
            {totalPages > 1 ? (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t('admin.prev')}
                </Button>
                <span className="ax-tabular font-semibold">
                  {t('admin.pageOf', { page: safePage, total: totalPages })}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  {t('admin.next')}
                </Button>
              </div>
            ) : null}
          </div>
        </>
      )}

      <Sheet
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        side="right"
        title={t('admin.audit.detailTitle')}
        closeLabel={t('common.close')}
      >
        {selectedEntry ? (
          <div className="flex flex-col gap-3 text-[13px]">
            <div className="flex items-center gap-2">
              <Badge tone="accent">{selectedEntry.item.action}</Badge>
              <Badge tone={selectedEntry.item.status === 'SUCCESS' ? 'success' : 'danger'}>
                {selectedEntry.item.status}
              </Badge>
            </div>
            <div>
              <strong>{t('admin.audit.colTime')}:</strong>{' '}
              {formatJakartaDateTime(selectedEntry.item.timestamp, locale)}
            </div>
            <div>
              <strong>{t('admin.audit.colActor')}:</strong> {selectedEntry.item.admin}
            </div>
            <div>
              <strong>{t('admin.audit.colTarget')}:</strong>{' '}
              <span className="font-mono">{selectedEntry.item.target}</span>
            </div>
            <div>
              <strong>{t('admin.audit.colDetail')}:</strong>
              <p className="mt-1 m-0 leading-relaxed break-words" style={{ color: 'var(--color-text-secondary)' }}>
                {selectedEntry.item.detail || '—'}
              </p>
            </div>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
