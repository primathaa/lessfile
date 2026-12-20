import React, { useMemo, useRef, useState } from 'react';
import {
  Database,
  Download,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  ResponsiveTable,
  Select,
  Skeleton,
  useToast,
  type TableColumn,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { ApiError, apiRequest } from '@/lib/api';
import {
  parseProductsCsv,
  serializeCsv,
  triggerDownload,
  type ProductCsvParseResult,
} from '@/lib/csv';
import { formatIdr, menuImageSrc, normalizeMenuCode } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { parseMenuTxt } from '@/lib/menu-parser';
import { SWR_POLICIES, invalidateSwrKey, useSwrQuery } from '@/lib/swr';
import type { ProductItem, ProductStatus } from '@/lib/types';

const PAGE_SIZE = 20;

const DEFAULT_CATEGORIES = [
  'CHICKEN BURGER BY LESSFILLE',
  'LESSFILLE EKONOMIS',
  'LESSFILLE REGULER',
  'LESSFILLE ALACARTE',
  'LESSFILLE ADD-ON',
];

export default function BarangPage() {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { token } = useAdminAuth();

  if (typeof document !== 'undefined') {
    document.title = `${t('admin.barang.title')} — ${t('admin.brandTitle')}`;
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

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ProductStatus>('ALL');
  const [page, setPage] = useState(1);

  // Add/Edit Dialog State
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ProductItem | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState(DEFAULT_CATEGORIES[0]);
  const [variant, setVariant] = useState('');
  const [price, setPrice] = useState('0');
  const [stock, setStock] = useState('100');
  const [status, setStatus] = useState<ProductStatus>('Aktif');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Delete Confirm State
  const [deletingTarget, setDeletingTarget] = useState<ProductItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // CSV Import & Default Catalog Seed State
  const [importOpen, setImportOpen] = useState(false);
  const [csvPreview, setCsvPreview] = useState<ProductCsvParseResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [loadingDefaultCatalog, setLoadingDefaultCatalog] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const products = useMemo(() => productsQuery.data ?? [], [productsQuery.data]);

  const categories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.variant.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, products, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );

  const openCreateModal = () => {
    setEditingItem(null);
    setCode('');
    setName('');
    setCategory(categories[0] ?? DEFAULT_CATEGORIES[0]);
    setVariant('');
    setPrice('20000');
    setStock('100');
    setStatus('Aktif');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (item: ProductItem) => {
    setEditingItem(item);
    setCode(item.code);
    setName(item.name);
    setCategory(item.category);
    setVariant(item.variant);
    setPrice(String(item.price));
    setStock(String(item.stock));
    setStatus(item.status);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setFormError(null);

    const normCode = normalizeMenuCode(code);
    const cleanName = name.trim();
    const cleanCategory = category.trim();
    const priceInt = /^\d+$/.test(price.trim()) ? Number.parseInt(price.trim(), 10) : -1;
    const stockInt = /^\d+$/.test(stock.trim()) ? Number.parseInt(stock.trim(), 10) : -1;

    if (!normCode || !cleanName || !cleanCategory || priceInt < 0 || stockInt < 0) {
      setFormError(t('admin.barang.validationError'));
      return;
    }

    const snapshot = products;
    setSaving(true);

    const payload = {
      code: normCode,
      name: cleanName,
      category: cleanCategory,
      variant: variant.trim(),
      price: priceInt,
      stock: stockInt,
      status,
    };

    try {
      if (editingItem) {
        const optimisticItem: ProductItem = {
          ...editingItem,
          ...payload,
          updated_at: new Date().toISOString(),
        };
        productsQuery.mutate(
          products.map((p) => (p.id === editingItem.id ? optimisticItem : p)),
        );

        const res = await apiRequest<{ item: ProductItem }>(
          `/admin/products/${encodeURIComponent(editingItem.id)}`,
          {
            method: 'PUT',
            token,
            authScope: 'admin',
            body: payload,
          },
        );
        productsQuery.mutate(
          snapshot.map((p) => (p.id === editingItem.id ? res.item : p)),
        );
      } else {
        const tempId = `PRD-OPT-${Date.now()}`;
        const optimisticItem: ProductItem = {
          id: tempId,
          ...payload,
          updated_at: new Date().toISOString(),
        };
        productsQuery.mutate([optimisticItem, ...products]);

        const res = await apiRequest<{ item: ProductItem }>('/admin/products', {
          method: 'POST',
          token,
          authScope: 'admin',
          body: payload,
        });
        productsQuery.mutate([res.item, ...snapshot]);
      }

      invalidateSwrKey('products');
      pushToast(t('admin.barang.savedToast'), 'success');
      setFormOpen(false);
    } catch (err) {
      productsQuery.mutate(snapshot);
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      setFormError(msg);
      pushToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!token || !deletingTarget) return;
    const target = deletingTarget;
    const snapshot = products;
    setDeleting(true);
    productsQuery.mutate(products.filter((p) => p.id !== target.id));

    try {
      await apiRequest(`/admin/products/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        token,
        authScope: 'admin',
      });
      invalidateSwrKey('products');
      pushToast(t('admin.barang.deletedToast'), 'success');
      setDeletingTarget(null);
    } catch (err) {
      productsQuery.mutate(snapshot);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportCsv = () => {
    const csv = serializeCsv(
      ['code', 'name', 'category', 'variant', 'price', 'stock', 'status'],
      filtered.map((p) => [
        p.code,
        p.name,
        p.category,
        p.variant,
        p.price,
        p.stock,
        p.status,
      ]),
    );
    triggerDownload('lessfille-products.csv', csv, 'text/csv;charset=utf-8');
    pushToast(t('admin.barang.exportedToast'), 'success');
  };

  const handleCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvPreview(parseProductsCsv(text));
  };

  const handleExecuteImport = async () => {
    if (!token || !csvPreview || csvPreview.items.length === 0) return;
    setImporting(true);
    try {
      const res = await apiRequest<{ imported: number; updated: number }>(
        '/admin/products/import',
        {
          method: 'POST',
          token,
          authScope: 'admin',
          body: {
            items: csvPreview.items,
          },
        },
      );
      invalidateSwrKey('products');
      await productsQuery.refresh(true);
      pushToast(
        t('admin.barang.importedToast', {
          imported: res.imported,
          updated: res.updated,
        }),
        'success',
      );
      setImportOpen(false);
      setCsvPreview(null);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleLoadDefaultCatalog = async () => {
    if (!token || loadingDefaultCatalog) return;
    setLoadingDefaultCatalog(true);
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}data/lessfilemenu.txt`, {
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(t('admin.barang.loadDefaultError'));
      }
      const rawText = await response.text();
      const parsedCategories = parseMenuTxt(rawText);
      const items = parsedCategories.flatMap((cat) =>
        cat.items.map((item) => ({
          code: item.code,
          name: item.name,
          category: item.categoryTitle,
          variant: item.variant || 'Regular',
          price: item.price,
          stock: 50,
          status: 'Aktif' as ProductStatus,
        })),
      );

      if (items.length === 0) {
        throw new Error(t('admin.barang.loadDefaultError'));
      }

      const res = await apiRequest<{ imported: number; updated: number }>(
        '/admin/products/import',
        {
          method: 'POST',
          token,
          authScope: 'admin',
          body: { items },
        },
      );
      invalidateSwrKey('products');
      await productsQuery.refresh(true);
      pushToast(
        t('admin.barang.importedToast', {
          imported: res.imported,
          updated: res.updated,
        }),
        'success',
      );
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : t('common.networkError');
      pushToast(msg, 'error');
    } finally {
      setLoadingDefaultCatalog(false);
    }
  };

  const columns = useMemo<TableColumn<ProductItem>[]>(
    () => [
      {
        key: 'code',
        header: t('admin.barang.colCode'),
        numeric: true,
        render: (r) => (
          <div className="flex items-center gap-2.5">
            <img
              src={menuImageSrc(r.code)}
              alt={r.name}
              width={36}
              height={36}
              loading="lazy"
              className="w-9 h-9 rounded-[var(--radius-element)] object-cover shrink-0"
              style={{ backgroundColor: 'var(--color-bg-muted)' }}
            />
            <span className="font-mono text-[12px] font-bold">#{r.code}</span>
          </div>
        ),
      },
      {
        key: 'name',
        header: t('admin.barang.colName'),
        render: (r) => <span className="font-bold">{r.name}</span>,
      },
      {
        key: 'category',
        header: t('admin.barang.colCategory'),
        render: (r) => <span className="text-[12px]">{r.category}</span>,
      },
      {
        key: 'variant',
        header: t('admin.barang.colVariant'),
        render: (r) => (r.variant ? <Badge tone="neutral">{r.variant}</Badge> : '—'),
      },
      {
        key: 'price',
        header: t('admin.barang.colPrice'),
        align: 'right',
        numeric: true,
        render: (r) => <span className="font-bold">{formatIdr(r.price)}</span>,
      },
      {
        key: 'stock',
        header: t('admin.barang.colStock'),
        align: 'right',
        numeric: true,
        render: (r) => (
          <span
            className="font-bold"
            style={{
              color:
                r.stock <= 0
                  ? 'var(--color-error)'
                  : r.stock <= 10
                    ? 'var(--color-warning)'
                    : 'var(--color-text-primary)',
            }}
          >
            {r.stock}
          </span>
        ),
      },
      {
        key: 'status',
        header: t('admin.barang.colStatus'),
        render: (r) => (
          <Badge tone={r.status === 'Aktif' ? 'success' : 'neutral'}>
            {r.status === 'Aktif'
              ? t('admin.barang.statusActive')
              : t('admin.barang.statusInactive')}
          </Badge>
        ),
      },
      {
        key: 'actions',
        header: t('admin.barang.colActions'),
        align: 'right',
        render: (r) => (
          <div className="inline-flex items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="outline"
              leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={() => openEditModal(r)}
            >
              {t('common.edit')}
            </Button>
            <Button
              size="sm"
              variant="subtle"
              aria-label={`${t('common.delete')} ${r.name}`}
              onClick={() => setDeletingTarget(r)}
            >
              <Trash2 className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
            </Button>
          </div>
        ),
      },
    ],
    [t],
  );

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('admin.barang.subtitle')}
        </p>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            variant="outline"
            loading={loadingDefaultCatalog}
            disabled={importing}
            leftIcon={<Database className="w-4 h-4" aria-hidden="true" />}
            onClick={() => void handleLoadDefaultCatalog()}
          >
            {t('admin.barang.loadDefaultBtn')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Upload className="w-4 h-4" aria-hidden="true" />}
            onClick={() => {
              setCsvPreview(null);
              if (fileInputRef.current) fileInputRef.current.value = '';
              setImportOpen(true);
            }}
          >
            {t('admin.barang.importCsvBtn')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={filtered.length === 0}
            leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
            onClick={handleExportCsv}
          >
            {t('admin.barang.exportCsvBtn')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            onClick={openCreateModal}
          >
            {t('admin.barang.addBtn')}
          </Button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <Card className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Input
          type="search"
          aria-label={t('admin.barang.searchPlaceholder')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={t('admin.barang.searchPlaceholder')}
          leftAdornment={<Search className="w-4 h-4" aria-hidden="true" />}
        />

        <Select
          aria-label={t('admin.barang.colCategory')}
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="ALL">{t('admin.barang.allCategories')}</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </Select>

        <Select
          aria-label={t('admin.barang.colStatus')}
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'ALL' | ProductStatus);
            setPage(1);
          }}
        >
          <option value="ALL">{t('admin.barang.allStatus')}</option>
          <option value="Aktif">{t('admin.barang.statusActive')}</option>
          <option value="Nonaktif">{t('admin.barang.statusInactive')}</option>
        </Select>
      </Card>

      {productsQuery.isLoading ? (
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : productsQuery.error ? (
        <ErrorState
          title={t('common.errorTitle')}
          description={productsQuery.error.message}
          retryLabel={t('common.retry')}
          onRetry={() => void productsQuery.refresh(true)}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Package className="w-5 h-5" aria-hidden="true" />}
          title={t('admin.barang.emptyTitle')}
          description={t('admin.barang.emptyDesc')}
          actions={
            <>
              {products.length === 0 ? (
                <Button
                  variant="primary"
                  size="sm"
                  loading={loadingDefaultCatalog}
                  disabled={importing}
                  leftIcon={<Database className="w-4 h-4" aria-hidden="true" />}
                  onClick={() => void handleLoadDefaultCatalog()}
                >
                  {t('admin.barang.loadDefaultBtn')}
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={openCreateModal}>
                {t('admin.barang.addBtn')}
              </Button>
            </>
          }
        />
      ) : (
        <>
          <ResponsiveTable
            ariaLabel={t('admin.barang.title')}
            columns={columns}
            rows={pageRows}
            getRowKey={(r) => r.id}
            renderMobileCard={(r) => (
              <div className="flex flex-col gap-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={menuImageSrc(r.code)}
                      alt={r.name}
                      width={44}
                      height={44}
                      loading="lazy"
                      className="w-11 h-11 rounded-[var(--radius-element)] object-cover shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-[14px] break-words">{r.name}</div>
                      <div
                        className="text-[11px]"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        #{r.code}
                        {r.variant ? ` · ${r.variant}` : ''}
                      </div>
                    </div>
                  </div>
                  <Badge tone={r.status === 'Aktif' ? 'success' : 'neutral'}>{r.status}</Badge>
                </div>

                <div className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="ax-tabular font-extrabold">{formatIdr(r.price)}</span>
                  <span className="ax-tabular" style={{ color: 'var(--color-text-secondary)' }}>
                    {t('admin.barang.colStock')}: <strong>{r.stock}</strong>
                  </span>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1 border-t border-[var(--color-border-subtle)]">
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => openEditModal(r)}
                  >
                    {t('common.edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => setDeletingTarget(r)}
                  >
                    {t('common.delete')}
                  </Button>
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

      {/* Add / Edit Product Dialog */}
      <Dialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingItem ? t('admin.barang.modalEdit') : t('admin.barang.modalAdd')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={saving}
              onClick={(e) => void handleSaveProduct(e as unknown as React.FormEvent)}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleSaveProduct(e)} className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('admin.barang.fieldCode')} required>
              {({ id }) => (
                <Input
                  id={id}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="0049"
                  className="font-mono"
                />
              )}
            </Field>
            <Field label={t('admin.barang.fieldStatus')} required>
              {({ id }) => (
                <Select
                  id={id}
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ProductStatus)}
                >
                  <option value="Aktif">{t('admin.barang.statusActive')}</option>
                  <option value="Nonaktif">{t('admin.barang.statusInactive')}</option>
                </Select>
              )}
            </Field>
          </div>

          <Field label={t('admin.barang.fieldName')} required>
            {({ id }) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('admin.barang.fieldCategory')} required>
              {({ id }) => (
                <Select id={id} value={category} onChange={(e) => setCategory(e.target.value)}>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('admin.barang.fieldVariant')}>
              {({ id }) => (
                <Input
                  id={id}
                  value={variant}
                  onChange={(e) => setVariant(e.target.value)}
                  placeholder="Original / Spicy"
                />
              )}
            </Field>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('admin.barang.fieldPrice')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={0}
                  step={500}
                  inputMode="numeric"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              )}
            </Field>
            <Field label={t('admin.barang.fieldStock')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                />
              )}
            </Field>
          </div>

          {formError ? (
            <p role="alert" className="text-[12px] font-medium m-0" style={{ color: 'var(--color-error)' }}>
              {formError}
            </p>
          ) : null}
        </form>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingTarget)}
        onClose={() => setDeletingTarget(null)}
        title={t('admin.confirmDeleteTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setDeletingTarget(null)}>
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
          {deletingTarget
            ? t('admin.barang.deleteConfirm', {
                name: deletingTarget.name,
                code: deletingTarget.code,
              })
            : ''}
        </p>
      </Dialog>

      {/* CSV Import Dialog */}
      <Dialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t('admin.barang.importModalTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setImportOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={importing}
              disabled={!csvPreview || csvPreview.items.length === 0}
              onClick={() => void handleExecuteImport()}
            >
              {t('admin.barang.importConfirmBtn', {
                count: csvPreview?.items.length ?? 0,
              })}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('admin.barang.importSelectFile')}>
            {({ id }) => (
              <Input
                ref={fileInputRef}
                id={id}
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void handleCsvFileChange(e)}
              />
            )}
          </Field>

          {csvPreview ? (
            <div className="flex flex-col gap-2.5">
              <div
                className="p-3 rounded-[var(--radius-element)] text-[13px] font-semibold"
                style={{ backgroundColor: 'var(--color-bg-muted)' }}
              >
                {t('admin.barang.importPreviewReady', {
                  valid: csvPreview.items.length,
                  invalid: csvPreview.errors.length,
                })}
              </div>

              {csvPreview.errors.length > 0 ? (
                <div
                  role="alert"
                  className="p-3 rounded-[var(--radius-element)] max-h-[160px] overflow-y-auto flex flex-col gap-1 text-[12px]"
                  style={{
                    backgroundColor: 'var(--color-error-muted)',
                    color: 'var(--color-error)',
                    border: '1px solid var(--color-error)',
                  }}
                >
                  {csvPreview.errors.map((err, idx) => (
                    <div key={`${err.row}-${idx}`}>
                      {t('admin.barang.importRowError', {
                        row: err.row,
                        msg: err.message,
                      })}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
