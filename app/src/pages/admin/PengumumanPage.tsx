import React, { useMemo, useState } from 'react';
import { Megaphone, Pencil, Plus, Search, Ticket, Trash2, X } from 'lucide-react';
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
  Skeleton,
  Textarea,
  useToast,
  type TableColumn,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { ApiError, apiRequest } from '@/lib/api';
import { formatIdr, formatJakartaDate, validateEmail } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SWR_POLICIES, invalidateSwrKey, useSwrQuery } from '@/lib/swr';
import type {
  AnnouncementAudience,
  AnnouncementCategory,
  AnnouncementItem,
  DiscountType,
  MemberUser,
} from '@/lib/types';

const CATEGORIES: AnnouncementCategory[] = [
  'info',
  'update',
  'promo',
  'voucher',
  'maintenance',
  'milestone',
];

function checkLocalVoucherConflict(
  allRows: AnnouncementItem[],
  candidate: {
    voucher_code: string;
    active: boolean;
    audience: AnnouncementAudience;
    targets: string[];
  },
  excludeId: string | null,
): boolean {
  const code = candidate.voucher_code.trim().toUpperCase();
  if (!code || !candidate.active) return false;

  for (const row of allRows) {
    if (excludeId && row.id === excludeId) continue;
    if (!row.active) continue;
    if ((row.voucher_code || '').trim().toUpperCase() !== code) continue;
    if (candidate.audience === 'all' || row.audience === 'all') return true;
    const rowTargets = (row.target_emails ?? '')
      .split(/[,\n;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (candidate.targets.some((t) => rowTargets.includes(t))) {
      return true;
    }
  }
  return false;
}

export default function PengumumanPage() {
  const { t, locale } = useI18n();
  const { pushToast } = useToast();
  const { token, isOwner } = useAdminAuth();

  if (typeof document !== 'undefined') {
    document.title = `${t('admin.pengumuman.title')} — ${t('admin.brandTitle')}`;
  }

  const annsQuery = useSwrQuery<AnnouncementItem[]>(
    token ? 'admin:announcements' : null,
    async () => {
      const res = await apiRequest<{ items: AnnouncementItem[] }>('/admin/announcements', {
        method: 'GET',
        token,
        authScope: 'admin',
      });
      return res.items ?? [];
    },
    SWR_POLICIES.adminAnnouncements,
  );

  const usersQuery = useSwrQuery<MemberUser[]>(
    token && isOwner ? 'admin:users' : null,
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

  const [search, setSearch] = useState('');
  const [audienceFilter, setAudienceFilter] = useState<'ALL' | AnnouncementAudience>('ALL');

  // Form Modal (Owner Only)
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AnnouncementItem | null>(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState<AnnouncementCategory>('promo');
  const [audience, setAudience] = useState<AnnouncementAudience>('all');
  const [targetEmails, setTargetEmails] = useState<string[]>([]);
  const [emailDraft, setEmailDraft] = useState('');
  const [voucherCode, setVoucherCode] = useState('');
  const [discountType, setDiscountType] = useState<DiscountType>('fixed');
  const [discountValue, setDiscountValue] = useState('5000');
  const [minOrder, setMinOrder] = useState('0');
  const [expiresAt, setExpiresAt] = useState('');
  const [active, setActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AnnouncementItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const announcements = useMemo(() => annsQuery.data ?? [], [annsQuery.data]);
  const memberUsers = useMemo(() => usersQuery.data ?? [], [usersQuery.data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return announcements.filter((a) => {
      if (audienceFilter !== 'ALL' && a.audience !== audienceFilter) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.message.toLowerCase().includes(q) ||
        (a.voucher_code ?? '').toLowerCase().includes(q)
      );
    });
  }, [announcements, audienceFilter, search]);

  const openAdd = () => {
    setEditing(null);
    setTitle('');
    setMessage('');
    setCategory('promo');
    setAudience('all');
    setTargetEmails([]);
    setEmailDraft('');
    setVoucherCode('');
    setDiscountType('fixed');
    setDiscountValue('5000');
    setMinOrder('0');
    setExpiresAt('');
    setActive(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (item: AnnouncementItem) => {
    setEditing(item);
    setTitle(item.title);
    setMessage(item.message);
    setCategory(item.category);
    setAudience(item.audience);
    setTargetEmails(
      (item.target_emails ?? '')
        .split(/[,\n;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    );
    setEmailDraft('');
    setVoucherCode(item.voucher_code || '');
    setDiscountType(item.discount_type || 'fixed');
    setDiscountValue(String(item.discount_value || 0));
    setMinOrder(String(item.min_order || 0));
    setExpiresAt(item.expires_at || '');
    setActive(item.active);
    setFormError(null);
    setModalOpen(true);
  };

  const addEmailChip = (raw: string) => {
    const parts = raw
      .split(/[,\s;]+/)
      .map((s) => validateEmail(s))
      .filter((v): v is string => Boolean(v));
    if (parts.length === 0) return;
    setTargetEmails((prev) => Array.from(new Set([...prev, ...parts])).slice(0, 50));
    setEmailDraft('');
  };

  const toggleMemberChip = (email: string) => {
    const clean = email.toLowerCase();
    setTargetEmails((prev) =>
      prev.includes(clean) ? prev.filter((e) => e !== clean) : [...prev, clean].slice(0, 50),
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !isOwner) return;
    setFormError(null);

    let finalTargets = [...targetEmails];
    if (emailDraft.trim()) {
      const extra = validateEmail(emailDraft);
      if (!extra) {
        setFormError(t('account.errEmail'));
        return;
      }
      finalTargets = Array.from(new Set([...finalTargets, extra]));
      setTargetEmails(finalTargets);
      setEmailDraft('');
    }

    if (!title.trim() || !message.trim()) {
      setFormError(t('account.errRequired'));
      return;
    }
    if (audience === 'specific' && finalTargets.length === 0) {
      setFormError(t('admin.pengumuman.errTargetEmails'));
      return;
    }

    const cleanCode = voucherCode.trim().toUpperCase();
    let dVal = 0;
    let minOrd = 0;
    if (cleanCode) {
      if (!/^[A-Z0-9]{3,24}$/.test(cleanCode)) {
        setFormError(t('admin.pengumuman.fieldVoucherCode'));
        return;
      }
      dVal = /^\d+$/.test(discountValue.trim())
        ? Number.parseInt(discountValue.trim(), 10)
        : 0;
      minOrd = /^\d+$/.test(minOrder.trim()) ? Number.parseInt(minOrder.trim(), 10) : -1;
      if (dVal <= 0 || (discountType === 'percent' && dVal > 100) || minOrd < 0) {
        setFormError(t('account.errRequired'));
        return;
      }
      if (
        checkLocalVoucherConflict(
          announcements,
          {
            voucher_code: cleanCode,
            active,
            audience,
            targets: finalTargets,
          },
          editing?.id ?? null,
        )
      ) {
        setFormError(t('admin.pengumuman.errDuplicateVoucher'));
        return;
      }
    }

    const payload = {
      title: title.trim(),
      message: message.trim(),
      category,
      audience,
      target_emails: audience === 'specific' ? finalTargets.join(', ') : '',
      voucher_code: cleanCode,
      discount_type: discountType,
      discount_value: cleanCode ? dVal : 0,
      min_order: cleanCode ? minOrd : 0,
      expires_at: expiresAt,
      active,
    };

    const snapshot = announcements;
    setSaving(true);
    try {
      if (editing) {
        const res = await apiRequest<{ item: AnnouncementItem }>(
          `/announcements/${encodeURIComponent(editing.id)}`,
          {
            method: 'PUT',
            token,
            authScope: 'admin',
            body: payload,
          },
        );
        annsQuery.mutate(snapshot.map((a) => (a.id === editing.id ? res.item : a)));
      } else {
        const res = await apiRequest<{ item: AnnouncementItem }>('/announcements', {
          method: 'POST',
          token,
          authScope: 'admin',
          body: payload,
        });
        annsQuery.mutate([res.item, ...snapshot]);
      }
      invalidateSwrKey('announcements:guest');
      pushToast(t('admin.pengumuman.savedToast'), 'success');
      setModalOpen(false);
    } catch (err) {
      annsQuery.mutate(snapshot);
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      setFormError(msg);
      pushToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: AnnouncementItem) => {
    if (!token || !isOwner) return;
    const snapshot = announcements;
    const nextActive = !item.active;
    annsQuery.mutate(
      announcements.map((a) => (a.id === item.id ? { ...a, active: nextActive } : a)),
    );
    try {
      const res = await apiRequest<{ item: AnnouncementItem }>(
        `/announcements/${encodeURIComponent(item.id)}`,
        {
          method: 'PUT',
          token,
          authScope: 'admin',
          body: { active: nextActive },
        },
      );
      annsQuery.mutate(snapshot.map((a) => (a.id === item.id ? res.item : a)));
      invalidateSwrKey('announcements:guest');
    } catch (err) {
      annsQuery.mutate(snapshot);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!token || !deleteTarget || !isOwner) return;
    const target = deleteTarget;
    const snapshot = announcements;
    setDeleting(true);
    annsQuery.mutate(announcements.filter((a) => a.id !== target.id));
    try {
      await apiRequest(`/announcements/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        token,
        authScope: 'admin',
      });
      invalidateSwrKey('announcements:guest');
      setDeleteTarget(null);
      pushToast(t('admin.pengumuman.deletedToast'), 'success');
    } catch (err) {
      annsQuery.mutate(snapshot);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const columns = useMemo<TableColumn<AnnouncementItem>[]>(
    () => [
      {
        key: 'title',
        header: t('admin.pengumuman.colTitle'),
        render: (r) => (
          <div className="max-w-sm min-w-0">
            <div className="font-bold truncate">{r.title}</div>
            <div className="text-[12px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
              {r.message}
            </div>
          </div>
        ),
      },
      {
        key: 'category',
        header: t('admin.pengumuman.colCategory'),
        render: (r) => <Badge tone="neutral">{r.category}</Badge>,
      },
      {
        key: 'audience',
        header: t('admin.pengumuman.colAudience'),
        render: (r) => (
          <Badge tone={r.audience === 'specific' ? 'sunflare' : 'accent'}>
            {r.audience === 'specific'
              ? t('admin.pengumuman.audSpecific')
              : t('admin.pengumuman.audAll')}
          </Badge>
        ),
      },
      {
        key: 'voucher',
        header: t('admin.pengumuman.colVoucher'),
        render: (r) =>
          r.voucher_code ? (
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[12px] font-bold">{r.voucher_code}</span>
              <Badge tone="sunflare">
                -
                {r.discount_type === 'percent'
                  ? `${r.discount_value}%`
                  : formatIdr(r.discount_value)}
              </Badge>
            </div>
          ) : (
            '—'
          ),
      },
      {
        key: 'active',
        header: t('admin.pengumuman.colActive'),
        render: (r) =>
          isOwner ? (
            <button
              type="button"
              aria-pressed={r.active}
              onClick={() => void handleToggleActive(r)}
              className="min-h-[40px] px-2.5 rounded-[var(--radius-full)] text-[12px] font-bold cursor-pointer"
              style={
                r.active
                  ? {
                      backgroundColor: 'var(--color-success-muted)',
                      color: 'var(--color-success)',
                    }
                  : {
                      backgroundColor: 'var(--color-bg-muted)',
                      color: 'var(--color-text-secondary)',
                    }
              }
            >
              {r.active ? t('admin.jam.activeLabel') : t('admin.jam.inactiveLabel')}
            </button>
          ) : (
            <Badge tone={r.active ? 'success' : 'neutral'}>
              {r.active ? t('admin.jam.activeLabel') : t('admin.jam.inactiveLabel')}
            </Badge>
          ),
      },
      {
        key: 'actions',
        header: t('admin.pengumuman.colActions'),
        align: 'right',
        render: (r) =>
          isOwner ? (
            <div className="inline-flex items-center justify-end gap-1.5">
              <Button
                size="sm"
                variant="outline"
                leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                onClick={() => openEdit(r)}
              >
                {t('common.edit')}
              </Button>
              <Button
                size="sm"
                variant="subtle"
                aria-label={`${t('common.delete')} ${r.title}`}
                onClick={() => setDeleteTarget(r)}
              >
                <Trash2 className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
              </Button>
            </div>
          ) : (
            '—'
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isOwner, t, announcements],
  );

  const previewDiscountText =
    discountType === 'percent'
      ? `${Number.parseInt(discountValue, 10) || 0}%`
      : formatIdr(Number.parseInt(discountValue, 10) || 0);

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('admin.pengumuman.subtitle')}
        </p>

        {isOwner ? (
          <Button
            size="sm"
            variant="primary"
            leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            onClick={openAdd}
          >
            {t('admin.pengumuman.addBtn')}
          </Button>
        ) : (
          <Badge tone="neutral">{t('common.readOnlyStaff')}</Badge>
        )}
      </div>

      <Card className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2">
          <Input
            type="search"
            aria-label={t('admin.pengumuman.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('admin.pengumuman.searchPlaceholder')}
            leftAdornment={<Search className="w-4 h-4" aria-hidden="true" />}
          />
        </div>
        <Select
          aria-label={t('admin.pengumuman.colAudience')}
          value={audienceFilter}
          onChange={(e) => setAudienceFilter(e.target.value as 'ALL' | AnnouncementAudience)}
        >
          <option value="ALL">{t('admin.pengumuman.allAudiences')}</option>
          <option value="all">{t('admin.pengumuman.audAll')}</option>
          <option value="specific">{t('admin.pengumuman.audSpecific')}</option>
        </Select>
      </Card>

      {annsQuery.isLoading ? (
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : annsQuery.error ? (
        <ErrorState
          title={t('common.errorTitle')}
          description={annsQuery.error.message}
          retryLabel={t('common.retry')}
          onRetry={() => void annsQuery.refresh(true)}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Megaphone className="w-5 h-5" aria-hidden="true" />}
          title={t('admin.pengumuman.emptyTitle')}
          description={t('admin.pengumuman.emptyDesc')}
          actionLabel={isOwner ? t('admin.pengumuman.addBtn') : undefined}
          onAction={isOwner ? openAdd : undefined}
        />
      ) : (
        <ResponsiveTable
          ariaLabel={t('admin.pengumuman.title')}
          columns={columns}
          rows={filtered}
          getRowKey={(r) => r.id}
          renderMobileCard={(r) => (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Badge tone={r.audience === 'specific' ? 'sunflare' : 'accent'}>
                  {r.audience === 'specific'
                    ? t('admin.pengumuman.audSpecific')
                    : t('admin.pengumuman.audAll')}
                </Badge>
                <Badge tone={r.active ? 'success' : 'neutral'}>
                  {r.active ? t('admin.jam.activeLabel') : t('admin.jam.inactiveLabel')}
                </Badge>
              </div>
              <div className="font-bold text-[14px] break-words">{r.title}</div>
              <div className="text-[12px] break-words" style={{ color: 'var(--color-text-secondary)' }}>
                {r.message}
              </div>
              {r.voucher_code ? (
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[12px] font-bold">{r.voucher_code}</span>
                  <Badge tone="sunflare">
                    -
                    {r.discount_type === 'percent'
                      ? `${r.discount_value}%`
                      : formatIdr(r.discount_value)}
                  </Badge>
                </div>
              ) : null}
              {isOwner ? (
                <div className="flex items-center justify-end gap-2 pt-1.5 border-t border-[var(--color-border-subtle)]">
                  <Button size="sm" variant="outline" onClick={() => void handleToggleActive(r)}>
                    {r.active ? t('admin.jam.inactiveLabel') : t('admin.jam.activeLabel')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => openEdit(r)}>
                    {t('common.edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="subtle"
                    aria-label={`${t('common.delete')} ${r.title}`}
                    className="min-w-[40px]"
                    onClick={() => setDeleteTarget(r)}
                  >
                    <Trash2 className="w-4 h-4" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        />
      )}

      {/* Create / Edit Announcement & Voucher Dialog */}
      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        maxWidthClass="max-w-2xl"
        title={editing ? t('admin.pengumuman.modalEdit') : t('admin.pengumuman.modalAdd')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={saving}
              onClick={(e) => void handleSave(e as unknown as React.FormEvent)}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-3.5">
          <Field label={t('admin.pengumuman.fieldTitle')} required>
            {({ id }) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>

          <Field label={t('admin.pengumuman.fieldMessage')} required>
            {({ id }) => (
              <Textarea
                id={id}
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            )}
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t('admin.pengumuman.fieldCategory')}>
              {({ id }) => (
                <Select
                  id={id}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AnnouncementCategory)}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            <Field label={t('admin.pengumuman.fieldAudience')}>
              {({ id }) => (
                <Select
                  id={id}
                  value={audience}
                  onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}
                >
                  <option value="all">{t('admin.pengumuman.audAll')}</option>
                  <option value="specific">{t('admin.pengumuman.audSpecific')}</option>
                </Select>
              )}
            </Field>
          </div>

          {audience === 'specific' ? (
            <div className="flex flex-col gap-2">
              <Field label={t('admin.pengumuman.fieldTargets')} required>
                {({ id }) => (
                  <Input
                    id={id}
                    value={emailDraft}
                    onChange={(e) => setEmailDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        addEmailChip(emailDraft);
                      }
                    }}
                    onBlur={() => {
                      if (emailDraft.trim()) addEmailChip(emailDraft);
                    }}
                    placeholder={t('admin.pengumuman.targetInputPlaceholder')}
                  />
                )}
              </Field>

              {targetEmails.length > 0 ? (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {targetEmails.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() =>
                        setTargetEmails((prev) => prev.filter((item) => item !== em))
                      }
                      className="inline-flex items-center gap-1 min-h-[40px] px-2.5 rounded-[var(--radius-full)] text-[12px] font-semibold cursor-pointer"
                      style={{
                        backgroundColor: 'var(--color-accent-muted)',
                        color: 'var(--color-text-accent)',
                      }}
                    >
                      <span>{em}</span>
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              ) : null}

              {memberUsers.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                    {t('admin.pengumuman.pickMemberLabel')}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap max-h-[88px] overflow-y-auto">
                    {memberUsers.slice(0, 18).map((u) => {
                      const picked = targetEmails.includes(u.email.toLowerCase());
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => toggleMemberChip(u.email)}
                          className="min-h-[40px] px-2.5 rounded-[var(--radius-full)] text-[11px] font-semibold cursor-pointer"
                          style={
                            picked
                              ? {
                                  backgroundColor: 'var(--color-accent)',
                                  color: 'var(--color-on-accent)',
                                }
                              : {
                                  backgroundColor: 'var(--color-bg-muted)',
                                  color: 'var(--color-text-secondary)',
                                }
                          }
                        >
                          {u.username ? `@${u.username}` : u.email}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div
            className="p-3 rounded-[var(--radius-element)] flex flex-col gap-3"
            style={{ backgroundColor: 'var(--color-bg-muted)' }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={t('admin.pengumuman.fieldVoucherCode')}>
                {({ id }) => (
                  <Input
                    id={id}
                    value={voucherCode}
                    onChange={(e) =>
                      setVoucherCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                    }
                    placeholder="HEMAT5K"
                    className="font-mono uppercase"
                  />
                )}
              </Field>

              <Field label={t('admin.pengumuman.fieldExpires')}>
                {({ id }) => (
                  <DatePickerInput
                    id={id}
                    value={expiresAt}
                    onChange={setExpiresAt}
                    placeholder="YYYY-MM-DD"
                    locale={locale}
                    prevMonthLabel={t('admin.jam.prevMonth')}
                    nextMonthLabel={t('admin.jam.nextMonth')}
                    clearLabel={t('common.reset')}
                  />
                )}
              </Field>
            </div>

            {voucherCode.trim() ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label={t('admin.pengumuman.fieldDiscountType')}>
                  {({ id }) => (
                    <Select
                      id={id}
                      value={discountType}
                      onChange={(e) => setDiscountType(e.target.value as DiscountType)}
                    >
                      <option value="fixed">{t('admin.pengumuman.optFixed')}</option>
                      <option value="percent">{t('admin.pengumuman.optPercent')}</option>
                    </Select>
                  )}
                </Field>

                <Field label={t('admin.pengumuman.fieldDiscountValue')}>
                  {({ id }) => (
                    <Input
                      id={id}
                      type="number"
                      min={1}
                      max={discountType === 'percent' ? 100 : undefined}
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                    />
                  )}
                </Field>

                <Field label={t('admin.pengumuman.fieldMinOrder')}>
                  {({ id }) => (
                    <Input
                      id={id}
                      type="number"
                      min={0}
                      step={1000}
                      value={minOrder}
                      onChange={(e) => setMinOrder(e.target.value)}
                    />
                  )}
                </Field>
              </div>
            ) : null}
          </div>

          <label className="inline-flex items-center gap-2 min-h-[40px] text-[13px] font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="w-4 h-4"
            />
            <span>{t('admin.pengumuman.fieldActive')}</span>
          </label>

          {/* Live Storefront Card Preview */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-bold" style={{ color: 'var(--color-text-secondary)' }}>
              {t('admin.pengumuman.previewTitle')}
            </span>
            <div
              className="p-3.5 rounded-[var(--radius-container)] flex flex-col gap-2"
              style={{
                backgroundColor: 'var(--color-bg-card)',
                border: '1px solid var(--color-border-default)',
              }}
            >
              <div className="flex items-center gap-1.5">
                <Badge tone={audience === 'specific' ? 'sunflare' : 'accent'}>
                  {audience === 'specific'
                    ? t('voucher.personalBadge')
                    : t('voucher.generalBadge')}
                </Badge>
                <Badge tone="neutral">{category}</Badge>
              </div>
              <div className="text-[14px] font-bold">{title.trim() || '—'}</div>
              <div className="text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                {message.trim() || '—'}
              </div>
              {voucherCode.trim() ? (
                <div className="flex items-center gap-2 pt-1">
                  <Ticket className="w-4 h-4" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
                  <span className="font-mono text-[13px] font-bold">{voucherCode.trim()}</span>
                  <Badge tone="sunflare">-{previewDiscountText}</Badge>
                  {expiresAt ? (
                    <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                      · {formatJakartaDate(expiresAt, locale)}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          {formError ? (
            <p role="alert" className="text-[12px] font-medium m-0" style={{ color: 'var(--color-error)' }}>
              {formError}
            </p>
          ) : null}
        </form>
      </Dialog>

      {/* Delete Announcement Dialog */}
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
          {deleteTarget
            ? t('admin.pengumuman.deleteConfirm', { title: deleteTarget.title })
            : ''}
        </p>
      </Dialog>
    </div>
  );
}
