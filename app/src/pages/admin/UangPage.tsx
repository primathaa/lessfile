import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  Plus,
  Search,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  DatePickerInput,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  ResponsiveTable,
  Select,
  Sheet,
  Skeleton,
  Textarea,
  useToast,
  type TableColumn,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { ApiError, apiRequest } from '@/lib/api';
import { serializeCsv, triggerDownload } from '@/lib/csv';
import { formatIdr, formatJakartaDateTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SWR_POLICIES, invalidateSwrKey, useSwrQuery } from '@/lib/swr';
import type { TransactionItem, TransactionStatus, TransactionType } from '@/lib/types';

const PAGE_SIZE = 20;

function statusBadgeTone(status: TransactionStatus): 'warning' | 'success' | 'danger' {
  if (status === 'Selesai') return 'success';
  if (status === 'Batal') return 'danger';
  return 'warning';
}

function isoToJakartaYmd(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export default function UangPage() {
  const { t, locale } = useI18n();
  const { pushToast } = useToast();
  const { token, isOwner } = useAdminAuth();

  if (typeof document !== 'undefined') {
    document.title = `${t('admin.uang.title')} — ${t('admin.brandTitle')}`;
  }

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

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | TransactionType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransactionStatus>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  // Manual Entry Modal
  const [addOpen, setAddOpen] = useState(false);
  const [newType, setNewType] = useState<TransactionType>('OUT');
  const [newCategory, setNewCategory] = useState('Operasional');
  const [newAmount, setNewAmount] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [newStatus, setNewStatus] = useState<TransactionStatus>('Selesai');
  const [newDesc, setNewDesc] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Detail Sheet & Delete Confirm
  const [detailTx, setDetailTx] = useState<TransactionItem | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TransactionItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const transactions = useMemo(() => txQuery.data ?? [], [txQuery.data]);

  const summary = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const tx of transactions) {
      if (tx.status === 'Batal') continue;
      if (tx.type === 'OUT') {
        totalOut += Number(tx.amount) || 0;
      } else {
        totalIn += Number(tx.amount) || 0;
      }
    }
    return {
      totalIn,
      totalOut,
      balance: totalIn - totalOut,
    };
  }, [transactions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (typeFilter !== 'ALL' && tx.type !== typeFilter) return false;
      if (statusFilter !== 'ALL' && tx.status !== statusFilter) return false;
      if (dateFrom || dateTo) {
        const ymd = isoToJakartaYmd(tx.timestamp);
        if (dateFrom && ymd && ymd < dateFrom) return false;
        if (dateTo && ymd && ymd > dateTo) return false;
      }
      if (!q) return true;
      return (
        tx.id.toLowerCase().includes(q) ||
        (tx.user_name ?? '').toLowerCase().includes(q) ||
        (tx.description ?? '').toLowerCase().includes(q) ||
        (tx.category ?? '').toLowerCase().includes(q)
      );
    });
  }, [dateFrom, dateTo, search, statusFilter, transactions, typeFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );

  const handleAddTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setAddError(null);

    const amountInt = /^\d+$/.test(newAmount.trim())
      ? Number.parseInt(newAmount.trim(), 10)
      : 0;
    if (amountInt <= 0 || !newDesc.trim()) {
      setAddError(t('account.errRequired'));
      return;
    }

    setAdding(true);
    try {
      const res = await apiRequest<{ item: TransactionItem }>('/admin/transactions', {
        method: 'POST',
        token,
        authScope: 'admin',
        body: {
          type: newType,
          category: newCategory.trim() || (newType === 'OUT' ? 'Operasional' : 'Pemasukan'),
          amount: amountInt,
          branch: newBranch.trim(),
          status: newStatus,
          description: newDesc.trim(),
        },
      });
      txQuery.mutate([res.item, ...transactions]);
      pushToast(t('admin.uang.savedToast'), 'success');
      setAddOpen(false);
      setNewAmount('');
      setNewDesc('');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      setAddError(msg);
      pushToast(msg, 'error');
    } finally {
      setAdding(false);
    }
  };

  const handleTransitionStatus = async (
    tx: TransactionItem,
    nextStatus: 'Selesai' | 'Batal',
  ) => {
    if (!token || tx.status !== 'Proses') return;
    const snapshot = transactions;
    setUpdatingId(tx.id);

    const optimistic: TransactionItem = { ...tx, status: nextStatus };
    txQuery.mutate(transactions.map((item) => (item.id === tx.id ? optimistic : item)));
    if (detailTx?.id === tx.id) setDetailTx(optimistic);

    try {
      const res = await apiRequest<{ item: TransactionItem }>(
        `/transactions/${encodeURIComponent(tx.id)}`,
        {
          method: 'PUT',
          token,
          authScope: 'admin',
          body: { status: nextStatus },
        },
      );
      txQuery.mutate(snapshot.map((item) => (item.id === tx.id ? res.item : item)));
      if (detailTx?.id === tx.id) setDetailTx(res.item);

      if (nextStatus === 'Batal') {
        invalidateSwrKey('admin:products');
        invalidateSwrKey('products');
      }
      pushToast(t('admin.uang.statusUpdatedToast'), 'success');
    } catch (err) {
      txQuery.mutate(snapshot);
      if (detailTx?.id === tx.id) setDetailTx(tx);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!token || !deleteTarget || !isOwner) return;
    const target = deleteTarget;
    const snapshot = transactions;
    setDeleting(true);
    txQuery.mutate(transactions.filter((tx) => tx.id !== target.id));

    try {
      await apiRequest(`/transactions/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        token,
        authScope: 'admin',
      });
      if (detailTx?.id === target.id) setDetailTx(null);
      setDeleteTarget(null);
      pushToast(t('admin.uang.deletedToast'), 'success');
    } catch (err) {
      txQuery.mutate(snapshot);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportCsv = () => {
    const csv = serializeCsv(
      [
        'id',
        'timestamp',
        'user_name',
        'type',
        'category',
        'subtotal',
        'discount_idr',
        'voucher_code',
        'amount',
        'status',
        'branch',
        'description',
      ],
      filtered.map((tx) => [
        tx.id,
        tx.timestamp,
        tx.user_name,
        tx.type,
        tx.category,
        tx.subtotal,
        tx.discount_idr,
        tx.voucher_code,
        tx.amount,
        tx.status,
        tx.branch,
        tx.description ?? '',
      ]),
    );
    triggerDownload('lessfille-transactions.csv', csv, 'text/csv;charset=utf-8');
  };

  const columns = useMemo<TableColumn<TransactionItem>[]>(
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
        render: (r) => (
          <div className="min-w-0 max-w-[180px]">
            <div className="font-bold truncate">{r.user_name || '—'}</div>
            {r.branch ? (
              <div className="text-[11px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
                {r.branch}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        key: 'type',
        header: t('admin.uang.colType'),
        render: (r) => (
          <Badge tone={r.type === 'OUT' ? 'warning' : 'accent'}>{r.type}</Badge>
        ),
      },
      {
        key: 'category',
        header: t('admin.uang.colCategory'),
        render: (r) => <span className="text-[12px]">{r.category}</span>,
      },
      {
        key: 'amount',
        header: t('admin.uang.colAmount'),
        align: 'right',
        numeric: true,
        render: (r) => (
          <span
            className="font-bold"
            style={{
              color:
                r.type === 'OUT' ? 'var(--color-error)' : 'var(--color-text-primary)',
            }}
          >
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
      {
        key: 'actions',
        header: t('admin.uang.colActions'),
        align: 'right',
        render: (r) => (
          <div className="inline-flex items-center justify-end gap-1">
            {r.status === 'Proses' ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  loading={updatingId === r.id}
                  aria-label={`${t('admin.uang.markDone')} ${r.id}`}
                  onClick={() => void handleTransitionStatus(r, 'Selesai')}
                >
                  <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--color-success)' }} aria-hidden="true" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  loading={updatingId === r.id}
                  aria-label={`${t('admin.uang.markCancel')} ${r.id}`}
                  onClick={() => void handleTransitionStatus(r, 'Batal')}
                >
                  <XCircle className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
                </Button>
              </>
            ) : null}
            <Button
              size="sm"
              variant="subtle"
              aria-label={`${t('admin.uang.detailTitle')} ${r.id}`}
              onClick={() => setDetailTx(r)}
            >
              <Eye className="w-4 h-4" aria-hidden="true" />
            </Button>
            {isOwner ? (
              <Button
                size="sm"
                variant="subtle"
                aria-label={`${t('common.delete')} ${r.id}`}
                onClick={() => setDeleteTarget(r)}
              >
                <Trash2 className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isOwner, locale, t, updatingId],
  );

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('admin.uang.subtitle')}
        </p>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            variant="outline"
            disabled={filtered.length === 0}
            leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
            onClick={handleExportCsv}
          >
            {t('admin.uang.exportCsvBtn')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            onClick={() => {
              setAddError(null);
              setAddOpen(true);
            }}
          >
            {t('admin.uang.addBtn')}
          </Button>
        </div>
      </div>

      {/* 3 Cashflow KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {txQuery.isLoading ? (
          <>
            <Skeleton className="h-[104px] w-full" />
            <Skeleton className="h-[104px] w-full" />
            <Skeleton className="h-[104px] w-full" />
          </>
        ) : (
          <>
            <Card className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
                {t('admin.uang.kpiBalance')}
              </span>
              <span className="ax-tabular text-[22px] font-extrabold truncate">
                {formatIdr(summary.balance)}
              </span>
            </Card>
            <Card className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
                {t('admin.uang.kpiIn')}
              </span>
              <span
                className="ax-tabular text-[22px] font-extrabold truncate"
                style={{ color: 'var(--color-success)' }}
              >
                {formatIdr(summary.totalIn)}
              </span>
            </Card>
            <Card className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
                {t('admin.uang.kpiOut')}
              </span>
              <span
                className="ax-tabular text-[22px] font-extrabold truncate"
                style={{ color: 'var(--color-error)' }}
              >
                {formatIdr(summary.totalOut)}
              </span>
            </Card>
          </>
        )}
      </div>

      {/* Filters Toolbar */}
      <Card className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <Input
          type="search"
          aria-label={t('admin.uang.searchPlaceholder')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={t('admin.uang.searchPlaceholder')}
          leftAdornment={<Search className="w-4 h-4" aria-hidden="true" />}
        />

        <Select
          aria-label={t('admin.uang.colType')}
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value as 'ALL' | TransactionType);
            setPage(1);
          }}
        >
          <option value="ALL">{t('admin.uang.allTypes')}</option>
          <option value="IN">{t('admin.uang.typeIn')}</option>
          <option value="OUT">{t('admin.uang.typeOut')}</option>
        </Select>

        <Select
          aria-label={t('admin.uang.colStatus')}
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'ALL' | TransactionStatus);
            setPage(1);
          }}
        >
          <option value="ALL">{t('admin.uang.allStatuses')}</option>
          <option value="Proses">{t('admin.uang.statusProses')}</option>
          <option value="Selesai">{t('admin.uang.statusSelesai')}</option>
          <option value="Batal">{t('admin.uang.statusBatal')}</option>
        </Select>

        <DatePickerInput
          value={dateFrom}
          onChange={(v) => {
            setDateFrom(v);
            setPage(1);
          }}
          placeholder={t('admin.uang.dateFrom')}
          locale={locale}
          prevMonthLabel={t('admin.jam.prevMonth')}
          nextMonthLabel={t('admin.jam.nextMonth')}
          clearLabel={t('common.reset')}
        />

        <DatePickerInput
          value={dateTo}
          onChange={(v) => {
            setDateTo(v);
            setPage(1);
          }}
          placeholder={t('admin.uang.dateTo')}
          locale={locale}
          prevMonthLabel={t('admin.jam.prevMonth')}
          nextMonthLabel={t('admin.jam.nextMonth')}
          clearLabel={t('common.reset')}
        />
      </Card>

      {txQuery.isLoading ? (
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : txQuery.error ? (
        <ErrorState
          title={t('common.errorTitle')}
          description={txQuery.error.message}
          retryLabel={t('common.retry')}
          onRetry={() => void txQuery.refresh(true)}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Wallet className="w-5 h-5" aria-hidden="true" />}
          title={t('admin.uang.emptyTitle')}
          description={t('admin.uang.emptyDesc')}
        />
      ) : (
        <>
          <ResponsiveTable
            ariaLabel={t('admin.uang.title')}
            columns={columns}
            rows={pageRows}
            getRowKey={(r) => r.id}
            renderMobileCard={(r) => (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-bold">{r.id}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={r.type === 'OUT' ? 'warning' : 'accent'}>{r.type}</Badge>
                    <Badge tone={statusBadgeTone(r.status)}>{r.status}</Badge>
                  </div>
                </div>
                <div className="text-[14px] font-bold">{r.user_name || '—'}</div>
                <div className="text-[12px] break-words" style={{ color: 'var(--color-text-secondary)' }}>
                  {r.description || r.category}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="ax-tabular text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                    {formatJakartaDateTime(r.timestamp, locale)}
                  </span>
                  <span className="ax-tabular text-[15px] font-extrabold">
                    {r.type === 'OUT' ? '-' : ''}
                    {formatIdr(r.amount)}
                  </span>
                </div>
                <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-[var(--color-border-subtle)] flex-wrap">
                  {r.status === 'Proses' ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        loading={updatingId === r.id}
                        onClick={() => void handleTransitionStatus(r, 'Selesai')}
                      >
                        {t('admin.uang.markDone')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        loading={updatingId === r.id}
                        onClick={() => void handleTransitionStatus(r, 'Batal')}
                      >
                        {t('common.cancel')}
                      </Button>
                    </>
                  ) : null}
                  <Button
                    size="sm"
                    variant="subtle"
                    aria-label={`${t('admin.uang.detailTitle')} ${r.id}`}
                    className="min-w-[40px]"
                    onClick={() => setDetailTx(r)}
                  >
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  </Button>
                  {isOwner ? (
                    <Button
                      size="sm"
                      variant="subtle"
                      aria-label={`${t('common.delete')} ${r.id}`}
                      className="min-w-[40px]"
                      onClick={() => setDeleteTarget(r)}
                    >
                      <Trash2 className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
                    </Button>
                  ) : null}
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

      {/* Manual Transaction Modal */}
      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t('admin.uang.modalAddTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={adding}
              onClick={(e) => void handleAddTransaction(e as unknown as React.FormEvent)}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleAddTransaction(e)} className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('admin.uang.fieldType')} required>
              {({ id }) => (
                <Select
                  id={id}
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as TransactionType)}
                >
                  <option value="OUT">{t('admin.uang.typeOut')}</option>
                  <option value="IN">{t('admin.uang.typeIn')}</option>
                </Select>
              )}
            </Field>
            <Field label={t('admin.uang.fieldStatus')} required>
              {({ id }) => (
                <Select
                  id={id}
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as TransactionStatus)}
                >
                  <option value="Selesai">{t('admin.uang.statusSelesai')}</option>
                  <option value="Proses">{t('admin.uang.statusProses')}</option>
                </Select>
              )}
            </Field>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('admin.uang.fieldCategory')} required>
              {({ id }) => (
                <Input
                  id={id}
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                />
              )}
            </Field>
            <Field label={t('admin.uang.fieldAmount')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.target.value)}
                />
              )}
            </Field>
          </div>

          <Field label={t('admin.uang.fieldBranch')}>
            {({ id }) => (
              <Input
                id={id}
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
                placeholder="Solo Baru / UNS / Kota Barat"
              />
            )}
          </Field>

          <Field label={t('admin.uang.fieldDesc')} required>
            {({ id }) => (
              <Textarea
                id={id}
                rows={3}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
              />
            )}
          </Field>

          {addError ? (
            <p role="alert" className="text-[12px] font-medium m-0" style={{ color: 'var(--color-error)' }}>
              {addError}
            </p>
          ) : null}
        </form>
      </Dialog>

      {/* Transaction Detail Sheet */}
      <Sheet
        open={Boolean(detailTx)}
        onClose={() => setDetailTx(null)}
        side="right"
        title={t('admin.uang.detailTitle')}
        closeLabel={t('common.close')}
      >
        {detailTx ? (
          <div className="flex flex-col gap-4 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[15px] font-extrabold">{detailTx.id}</span>
              <div className="flex items-center gap-1.5">
                <Badge tone={detailTx.type === 'OUT' ? 'warning' : 'accent'}>
                  {detailTx.type}
                </Badge>
                <Badge tone={statusBadgeTone(detailTx.status)}>{detailTx.status}</Badge>
              </div>
            </div>

            <div
              className="p-3 rounded-[var(--radius-element)] flex flex-col gap-1.5"
              style={{ backgroundColor: 'var(--color-bg-muted)' }}
            >
              <div>
                <strong>{t('admin.uang.colUser')}:</strong> {detailTx.user_name || '—'}
              </div>
              {detailTx.user_phone ? (
                <div>
                  <strong>WhatsApp:</strong> {detailTx.user_phone}
                </div>
              ) : null}
              {detailTx.user_email ? (
                <div>
                  <strong>Email:</strong> {detailTx.user_email}
                </div>
              ) : null}
              {detailTx.branch ? (
                <div>
                  <strong>{t('cart.waBranch')}:</strong> {detailTx.branch}
                </div>
              ) : null}
              <div className="ax-tabular">
                <strong>{t('admin.uang.colTime')}:</strong>{' '}
                {formatJakartaDateTime(detailTx.timestamp, locale)}
              </div>
            </div>

            {detailTx.items && detailTx.items.length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="font-bold">{t('cart.itemsTitle')}</div>
                {detailTx.items.map((line, idx) => (
                  <div
                    key={`${line.code}-${idx}`}
                    className="flex items-center justify-between gap-2 py-1.5"
                    style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
                  >
                    <span>
                      <strong className="ax-tabular">{line.qty}x</strong> {line.name}
                      {line.variant ? ` (${line.variant})` : ''}
                      {line.upgrade ? ' · +Paket' : ''}
                    </span>
                    <span className="ax-tabular font-semibold">
                      {formatIdr(line.line_total)}
                    </span>
                  </div>
                ))}
              </div>
            ) : detailTx.description ? (
              <div>
                <div className="font-bold mb-1">{t('admin.uang.fieldDesc')}</div>
                <p className="m-0 leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                  {detailTx.description}
                </p>
              </div>
            ) : null}

            <div className="p-3 rounded-[var(--radius-element)] flex flex-col gap-1" style={{ border: '1px solid var(--color-border-default)' }}>
              <div className="flex justify-between">
                <span>{t('cart.subtotal')}</span>
                <span className="ax-tabular font-semibold">{formatIdr(detailTx.subtotal)}</span>
              </div>
              {detailTx.discount_idr > 0 ? (
                <div className="flex justify-between" style={{ color: 'var(--color-success)' }}>
                  <span>
                    {t('voucher.discountLabel')}
                    {detailTx.voucher_code ? ` (${detailTx.voucher_code})` : ''}
                  </span>
                  <span className="ax-tabular font-semibold">
                    -{formatIdr(detailTx.discount_idr)}
                  </span>
                </div>
              ) : null}
              <div className="flex justify-between pt-1.5 mt-1 font-extrabold text-[15px]" style={{ borderTop: '1px solid var(--color-border-subtle)' }}>
                <span>{t('admin.uang.colAmount')}</span>
                <span className="ax-tabular" style={{ color: 'var(--color-text-accent)' }}>
                  {formatIdr(detailTx.amount)}
                </span>
              </div>
            </div>

            {detailTx.status === 'Proses' ? (
              <div className="flex flex-col gap-2">
                <Button
                  variant="primary"
                  fullWidth
                  loading={updatingId === detailTx.id}
                  leftIcon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
                  onClick={() => void handleTransitionStatus(detailTx, 'Selesai')}
                >
                  {t('admin.uang.markDone')}
                </Button>
                <Button
                  variant="danger"
                  fullWidth
                  loading={updatingId === detailTx.id}
                  leftIcon={<XCircle className="w-4 h-4" aria-hidden="true" />}
                  onClick={() => void handleTransitionStatus(detailTx, 'Batal')}
                >
                  {t('admin.uang.markCancel')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </Sheet>

      {/* Owner Delete Transaction Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={t('admin.confirmDeleteTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {t('admin.confirmProceed')}
            </Button>
          </>
        }
      >
        <p className="text-[14px] m-0">
          {deleteTarget ? t('admin.uang.deleteConfirm', { id: deleteTarget.id }) : ''}
        </p>
      </Dialog>
    </div>
  );
}
