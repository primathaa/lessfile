import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Clock,
  LogOut,
  MapPin,
  Pencil,
  Plus,
  Star,
  Trash2,
  User,
} from 'lucide-react';
import { StorefrontShell } from '@/components/storefront/StorefrontShell';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Pill,
  ResponsiveTable,
  Select,
  Skeleton,
  Textarea,
  useToast,
  type TableColumn,
} from '@/components/ui';
import { ApiError, apiRequest } from '@/lib/api';
import { clearMemberSessionLocal, logoutMemberSession } from '@/lib/auth';
import {
  formatIdr,
  formatJakartaDateTime,
  normalizePhone,
  validateUsername,
} from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useStorefrontData } from '@/lib/storefront-data';
import { SWR_POLICIES, useSwrQuery } from '@/lib/swr';
import type { MemberUser, SavedAddress, TransactionItem, TransactionStatus } from '@/lib/types';

function MemberPortalNav({ title }: { title: string }) {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { memberUser } = useStorefrontData();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    await logoutMemberSession();
    pushToast(t('account.logoutSuccess'), 'info');
    navigate('/akun/masuk', { replace: true });
  };

  const tabs = [
    { to: '/akun', label: t('account.profileTitle'), icon: User },
    { to: '/akun/alamat', label: t('nav.addresses'), icon: MapPin },
    { to: '/akun/riwayat', label: t('nav.history'), icon: Clock },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Badge tone="accent">{t('account.portalBadge')}</Badge>
            {memberUser?.username ? <Badge tone="sunflare">@{memberUser.username}</Badge> : null}
          </div>
          <h1 className="text-[24px] sm:text-[29px] font-extrabold m-0 leading-tight">{title}</h1>
        </div>
        <Button
          variant="outline"
          size="sm"
          loading={loggingOut}
          leftIcon={<LogOut className="w-4 h-4" aria-hidden="true" />}
          onClick={() => void handleLogout()}
        >
          {t('account.logoutBtn')}
        </Button>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {tabs.map((tb) => {
          const active = location.pathname === tb.to;
          const IconComp = tb.icon;
          return (
            <Link key={tb.to} to={tb.to} className="no-underline shrink-0">
              <Pill active={active}>
                <span className="inline-flex items-center gap-1.5">
                  <IconComp className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{tb.label}</span>
                </span>
              </Pill>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function useRequireMemberAuth() {
  const navigate = useNavigate();
  const { memberToken, memberUser, memberLoading } = useStorefrontData();

  useEffect(() => {
    if (!memberToken) {
      navigate('/akun/masuk', { replace: true });
    }
  }, [memberToken, navigate]);

  return { memberToken, memberUser, memberLoading };
}

export function MemberProfilePage() {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { business, setMemberUserOptimistic, isMaintenance } = useStorefrontData();
  const { memberToken, memberUser, memberLoading } = useRequireMemberAuth();

  if (typeof document !== 'undefined') {
    document.title = t('meta.accountTitle');
  }

  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [branch, setBranch] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!memberUser) return;
    setName(memberUser.name || '');
    setUsername(memberUser.username || '');
    setPhone(memberUser.phone || '');
    setBranch(memberUser.branch || '');
    setAddress(memberUser.address || '');
  }, [memberUser]);

  const branches =
    business && business.branches.length > 0
      ? business.branches.map((b) => b.name)
      : ['Solo Baru / Pabelan', 'UNS / Kentingan', 'Kota Barat / Manahan'];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberToken) return;
    setError(null);

    if (name.trim().length < 2) {
      setError(t('account.errRequired'));
      return;
    }
    const cleanUser = validateUsername(username);
    if (!cleanUser) {
      setError(t('account.errUsername'));
      return;
    }
    if (phone.trim() && !normalizePhone(phone)) {
      setError(t('account.errPhone'));
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ user: MemberUser }>('/auth/user/profile', {
        method: 'PUT',
        token: memberToken,
        authScope: 'member',
        body: {
          name: name.trim(),
          username: cleanUser,
          phone: phone.trim() ? normalizePhone(phone) : '',
          branch: branch.trim(),
          address: address.trim(),
        },
      });
      setMemberUserOptimistic(res.user);
      pushToast(t('account.profileSaved'), 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.networkError'));
    } finally {
      setSaving(false);
    }
  };

  if (!memberToken) return null;

  return (
    <StorefrontShell>
      <div className="max-w-2xl mx-auto flex flex-col gap-4">
        <MemberPortalNav title={t('account.profileTitle')} />

        {memberLoading && !memberUser ? (
          <Card className="flex flex-col gap-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </Card>
        ) : (
          <Card>
            <form onSubmit={(e) => void handleSave(e)} noValidate className="flex flex-col gap-3.5">
              <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
                {t('account.profileSubtitle')}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Field label={t('account.nameLabel')} required>
                  {({ id }) => (
                    <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />
                  )}
                </Field>

                <Field label={t('account.usernameLabel')} required>
                  {({ id }) => (
                    <Input id={id} value={username} onChange={(e) => setUsername(e.target.value)} />
                  )}
                </Field>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Field label={t('account.emailLabel')}>
                  {({ id }) => <Input id={id} value={memberUser?.email ?? ''} disabled />}
                </Field>

                <Field label={t('account.phoneLabel')}>
                  {({ id }) => (
                    <Input
                      id={id}
                      type="tel"
                      inputMode="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder={t('account.phonePlaceholder')}
                    />
                  )}
                </Field>
              </div>

              <Field label={t('account.branchLabel')}>
                {({ id }) => (
                  <Select id={id} value={branch} onChange={(e) => setBranch(e.target.value)}>
                    <option value="">{t('cart.branchPlaceholder')}</option>
                    {branches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              <Field label={t('account.addressLabel')}>
                {({ id }) => (
                  <Textarea
                    id={id}
                    rows={2}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={t('account.addressPlaceholder')}
                  />
                )}
              </Field>

              {error ? (
                <p
                  role="alert"
                  className="text-[13px] font-medium m-0"
                  style={{ color: 'var(--color-error)' }}
                >
                  {error}
                </p>
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  loading={saving}
                  disabled={isMaintenance}
                >
                  {t('account.saveProfileBtn')}
                </Button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </StorefrontShell>
  );
}

export function MemberAddressesPage() {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { business, setMemberUserOptimistic, isMaintenance } = useStorefrontData();
  const { memberToken, memberUser, memberLoading } = useRequireMemberAuth();

  if (typeof document !== 'undefined') {
    document.title = t('meta.addressesTitle');
  }

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [recipient, setRecipient] = useState('');
  const [phone, setPhone] = useState('');
  const [branch, setBranch] = useState('');
  const [fullAddress, setFullAddress] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const addresses = memberUser?.saved_addresses ?? [];
  const branches =
    business && business.branches.length > 0
      ? business.branches.map((b) => b.name)
      : ['Solo Baru / Pabelan', 'UNS / Kentingan', 'Kota Barat / Manahan'];

  const openAdd = () => {
    if (addresses.length >= 10) {
      pushToast(t('addresses.maxLimit'), 'warning');
      return;
    }
    setEditingId(null);
    setLabel('');
    setRecipient(memberUser?.name ?? '');
    setPhone(memberUser?.phone ?? '');
    setBranch(memberUser?.branch ?? '');
    setFullAddress('');
    setIsDefault(addresses.length === 0);
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (addr: SavedAddress) => {
    setEditingId(addr.id);
    setLabel(addr.label);
    setRecipient(addr.recipient);
    setPhone(addr.phone);
    setBranch(addr.branch);
    setFullAddress(addr.address);
    setIsDefault(addr.is_default);
    setFormError(null);
    setDialogOpen(true);
  };

  const persistAddresses = async (nextList: SavedAddress[]) => {
    if (!memberToken) return;
    setSaving(true);
    try {
      const defaultAddr = nextList.find((a) => a.is_default) ?? nextList[0];
      const res = await apiRequest<{ user: MemberUser }>('/auth/user/profile', {
        method: 'PUT',
        token: memberToken,
        authScope: 'member',
        body: {
          saved_addresses: nextList,
          address: defaultAddr ? defaultAddr.address : '',
        },
      });
      setMemberUserOptimistic(res.user);
      pushToast(t('addresses.savedToast'), 'success');
      setDialogOpen(false);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      pushToast(msg, 'error');
      setFormError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !fullAddress.trim()) {
      setFormError(t('addresses.validationRequired'));
      return;
    }
    if (phone.trim() && !normalizePhone(phone)) {
      setFormError(t('account.errPhone'));
      return;
    }

    const entry: SavedAddress = {
      id: editingId ?? `ADR-${Date.now()}`,
      label: label.trim().slice(0, 40),
      recipient: (recipient.trim() || memberUser?.name || '').slice(0, 80),
      phone: phone.trim() ? (normalizePhone(phone) ?? '') : '',
      branch: branch.trim().slice(0, 80),
      address: fullAddress.trim().slice(0, 300),
      is_default: isDefault,
    };

    let nextList = editingId
      ? addresses.map((a) => (a.id === editingId ? entry : a))
      : [...addresses, entry];

    if (entry.is_default || nextList.length === 1) {
      nextList = nextList.map((a) => ({ ...a, is_default: a.id === entry.id }));
    } else if (!nextList.some((a) => a.is_default) && nextList.length > 0) {
      nextList[0] = { ...nextList[0], is_default: true };
    }

    await persistAddresses(nextList);
  };

  if (!memberToken) return null;

  return (
    <StorefrontShell>
      <div className="max-w-2xl mx-auto flex flex-col gap-4">
        <MemberPortalNav title={t('addresses.title')} />

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
            {t('addresses.subtitle')}
          </p>
          <Button
            size="sm"
            variant="primary"
            disabled={isMaintenance || addresses.length >= 10}
            leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            onClick={openAdd}
          >
            {t('addresses.addBtn')}
          </Button>
        </div>

        {memberLoading && !memberUser ? (
          <Skeleton className="h-32 w-full" />
        ) : addresses.length === 0 ? (
          <EmptyState
            icon={<MapPin className="w-5 h-5" aria-hidden="true" />}
            title={t('addresses.emptyTitle')}
            description={t('addresses.emptyDesc')}
            actionLabel={t('addresses.addBtn')}
            onAction={openAdd}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {addresses.map((addr) => (
              <Card key={addr.id} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[15px] font-bold m-0">{addr.label}</h2>
                    {addr.is_default ? (
                      <Badge tone="sunflare">{t('addresses.defaultBadge')}</Badge>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {!addr.is_default ? (
                      <Button
                        size="sm"
                        variant="subtle"
                        disabled={saving || isMaintenance}
                        leftIcon={<Star className="w-3.5 h-3.5" aria-hidden="true" />}
                        onClick={() =>
                          void persistAddresses(
                            addresses.map((a) => ({ ...a, is_default: a.id === addr.id })),
                          )
                        }
                      >
                        {t('addresses.setDefault')}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving || isMaintenance}
                      leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => openEdit(addr)}
                    >
                      {t('common.edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="subtle"
                      disabled={saving || isMaintenance}
                      leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => {
                        const rest = addresses.filter((a) => a.id !== addr.id);
                        if (rest.length > 0 && !rest.some((a) => a.is_default)) {
                          rest[0] = { ...rest[0], is_default: true };
                        }
                        void persistAddresses(rest);
                      }}
                    >
                      {t('common.delete')}
                    </Button>
                  </div>
                </div>
                <div className="text-[13px] font-semibold">
                  {addr.recipient}
                  {addr.phone ? ` · ${addr.phone}` : ''}
                  {addr.branch ? ` · ${addr.branch}` : ''}
                </div>
                <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
                  {addr.address}
                </p>
              </Card>
            ))}
          </div>
        )}

        <Dialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          title={editingId ? t('addresses.editTitle') : t('addresses.addTitle')}
          closeLabel={t('common.close')}
          footer={
            <>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                loading={saving}
                onClick={(e) => void handleSaveModal(e as unknown as React.FormEvent)}
              >
                {t('common.save')}
              </Button>
            </>
          }
        >
          <form onSubmit={(e) => void handleSaveModal(e)} className="flex flex-col gap-3">
            <Field label={t('addresses.labelField')} required>
              {({ id }) => (
                <Input
                  id={id}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={t('addresses.labelPlaceholder')}
                />
              )}
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={t('addresses.recipientField')}>
                {({ id }) => (
                  <Input
                    id={id}
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                    placeholder={t('addresses.recipientPlaceholder')}
                  />
                )}
              </Field>
              <Field label={t('addresses.phoneField')}>
                {({ id }) => (
                  <Input
                    id={id}
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={t('addresses.phonePlaceholder')}
                  />
                )}
              </Field>
            </div>
            <Field label={t('addresses.branchField')}>
              {({ id }) => (
                <Select id={id} value={branch} onChange={(e) => setBranch(e.target.value)}>
                  <option value="">{t('cart.branchPlaceholder')}</option>
                  {branches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('addresses.fullField')} required>
              {({ id }) => (
                <Textarea
                  id={id}
                  rows={3}
                  value={fullAddress}
                  onChange={(e) => setFullAddress(e.target.value)}
                  placeholder={t('addresses.fullPlaceholder')}
                />
              )}
            </Field>
            <label className="inline-flex items-center gap-2 min-h-[40px] text-[13px] font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="w-4 h-4"
              />
              <span>{t('addresses.defaultCheck')}</span>
            </label>
            {formError ? (
              <p role="alert" className="text-[12px] font-medium m-0" style={{ color: 'var(--color-error)' }}>
                {formError}
              </p>
            ) : null}
          </form>
        </Dialog>
      </div>
    </StorefrontShell>
  );
}

function statusTone(status: TransactionStatus): 'warning' | 'success' | 'danger' {
  if (status === 'Selesai') return 'success';
  if (status === 'Batal') return 'danger';
  return 'warning';
}

export function MemberHistoryPage() {
  const { t, locale } = useI18n();
  const { memberToken } = useRequireMemberAuth();
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransactionStatus>('ALL');

  if (typeof document !== 'undefined') {
    document.title = t('meta.historyTitle');
  }

  const historyQuery = useSwrQuery<TransactionItem[]>(
    memberToken ? `member:tx:${memberToken.slice(0, 12)}` : null,
    async () => {
      try {
        const res = await apiRequest<{ items: TransactionItem[] }>('/transactions/my', {
          method: 'GET',
          token: memberToken,
          authScope: 'member',
        });
        return Array.isArray(res.items) ? res.items : [];
      } catch (err) {
        if (err instanceof ApiError && (err.code === 401 || err.code === 403)) {
          clearMemberSessionLocal();
        }
        throw err;
      }
    },
    SWR_POLICIES.session,
  );

  const orders = useMemo(() => historyQuery.data ?? [], [historyQuery.data]);
  const filtered = useMemo(
    () =>
      statusFilter === 'ALL'
        ? orders
        : orders.filter((o) => o.status === statusFilter),
    [orders, statusFilter],
  );

  const columns = useMemo<TableColumn<TransactionItem>[]>(
    () => [
      {
        key: 'id',
        header: t('history.colId'),
        render: (row) => <span className="font-mono text-[12px] font-bold">{row.id}</span>,
      },
      {
        key: 'date',
        header: t('history.colDate'),
        numeric: true,
        render: (row) => formatJakartaDateTime(row.timestamp, locale),
      },
      {
        key: 'items',
        header: t('history.colItems'),
        render: (row) => (
          <div className="max-w-xs truncate" title={row.description}>
            {row.items && row.items.length > 0
              ? row.items.map((it) => `${it.qty}x ${it.name}`).join(', ')
              : row.description || '—'}
          </div>
        ),
      },
      {
        key: 'branch',
        header: t('history.colBranch'),
        render: (row) => row.branch || '—',
      },
      {
        key: 'total',
        header: t('history.colTotal'),
        align: 'right',
        numeric: true,
        render: (row) => <span className="font-bold">{formatIdr(row.amount)}</span>,
      },
      {
        key: 'status',
        header: t('history.colStatus'),
        render: (row) => <Badge tone={statusTone(row.status)}>{row.status}</Badge>,
      },
    ],
    [locale, t],
  );

  if (!memberToken) return null;

  return (
    <StorefrontShell>
      <div className="max-w-4xl mx-auto flex flex-col gap-4">
        <MemberPortalNav title={t('history.title')} />

        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('history.subtitle')}
        </p>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <Pill active={statusFilter === 'ALL'} count={orders.length} onClick={() => setStatusFilter('ALL')}>
            {t('history.filterAll')}
          </Pill>
          <Pill
            active={statusFilter === 'Proses'}
            onClick={() => setStatusFilter('Proses')}
          >
            {t('history.filterProses')}
          </Pill>
          <Pill
            active={statusFilter === 'Selesai'}
            onClick={() => setStatusFilter('Selesai')}
          >
            {t('history.filterSelesai')}
          </Pill>
          <Pill
            active={statusFilter === 'Batal'}
            onClick={() => setStatusFilter('Batal')}
          >
            {t('history.filterBatal')}
          </Pill>
        </div>

        {historyQuery.isLoading ? (
          <div className="flex flex-col gap-2.5">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : historyQuery.error ? (
          <ErrorState
            title={t('common.errorTitle')}
            description={historyQuery.error.message}
            retryLabel={t('common.retry')}
            onRetry={() => void historyQuery.refresh(true)}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Clock className="w-5 h-5" aria-hidden="true" />}
            title={t('history.emptyTitle')}
            description={t('history.emptyDesc')}
          />
        ) : (
          <ResponsiveTable
            ariaLabel={t('history.title')}
            columns={columns}
            rows={filtered}
            getRowKey={(r) => r.id}
            renderMobileCard={(row) => (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-bold">{row.id}</span>
                  <Badge tone={statusTone(row.status)}>{row.status}</Badge>
                </div>
                <div className="text-[13px] font-medium break-words">
                  {row.items && row.items.length > 0
                    ? row.items.map((it) => `${it.qty}x ${it.name}`).join(', ')
                    : row.description}
                </div>
                <div className="flex items-center justify-between gap-2 text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                  <span className="ax-tabular">{formatJakartaDateTime(row.timestamp, locale)}</span>
                  <span className="ax-tabular text-[14px] font-extrabold" style={{ color: 'var(--color-text-accent)' }}>
                    {formatIdr(row.amount)}
                  </span>
                </div>
              </div>
            )}
          />
        )}
      </div>
    </StorefrontShell>
  );
}
