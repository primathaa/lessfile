import React, { useMemo, useState } from 'react';
import { Eye, Plus, Search, ShieldAlert, ShieldCheck, Users } from 'lucide-react';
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
  Sheet,
  Skeleton,
  useToast,
  type TableColumn,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { ApiError, apiRequest } from '@/lib/api';
import { formatJakartaDateTime, normalizePhone, validateEmail } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SWR_POLICIES, useSwrQuery } from '@/lib/swr';
import type { MemberUser, UserStatus } from '@/lib/types';

export default function UserPage() {
  const { t, locale } = useI18n();
  const { pushToast } = useToast();
  const { token, isOwner } = useAdminAuth();

  if (typeof document !== 'undefined') {
    document.title = `${t('admin.user.title')} — ${t('admin.brandTitle')}`;
  }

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

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | UserStatus>('ALL');
  const [selectedUser, setSelectedUser] = useState<MemberUser | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Add Member Dialog (Owner Only)
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const users = useMemo(() => usersQuery.data ?? [], [usersQuery.data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.username ?? '').toLowerCase().includes(q) ||
        (u.phone ?? '').includes(q)
      );
    });
  }, [search, statusFilter, users]);

  const handleToggleBlock = async (user: MemberUser) => {
    if (!token || !isOwner) return;
    const nextStatus: UserStatus = user.status === 'Blocked' ? 'Aktif' : 'Blocked';
    const snapshot = users;
    setTogglingId(user.id);

    const optimistic: MemberUser = { ...user, status: nextStatus };
    usersQuery.mutate(users.map((u) => (u.id === user.id ? optimistic : u)));
    if (selectedUser?.id === user.id) setSelectedUser(optimistic);

    try {
      const res = await apiRequest<{ item: MemberUser }>(
        `/users/${encodeURIComponent(user.id)}`,
        {
          method: 'PUT',
          token,
          authScope: 'admin',
          body: { status: nextStatus },
        },
      );
      usersQuery.mutate(snapshot.map((u) => (u.id === user.id ? res.item : u)));
      if (selectedUser?.id === user.id) setSelectedUser(res.item);
      pushToast(t('admin.user.statusUpdatedToast'), 'success');
    } catch (err) {
      usersQuery.mutate(snapshot);
      if (selectedUser?.id === user.id) setSelectedUser(user);
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !isOwner) return;
    setAddError(null);

    const cleanEmail = validateEmail(newEmail);
    if (newName.trim().length < 2 || !cleanEmail) {
      setAddError(t('account.errRequired'));
      return;
    }
    if (newPhone.trim() && !normalizePhone(newPhone)) {
      setAddError(t('account.errPhone'));
      return;
    }

    setAdding(true);
    try {
      const res = await apiRequest<{ item: MemberUser }>('/admin/users', {
        method: 'POST',
        token,
        authScope: 'admin',
        body: {
          name: newName.trim(),
          email: cleanEmail,
          phone: newPhone.trim() ? normalizePhone(newPhone) : '',
          branch: newBranch.trim(),
        },
      });
      usersQuery.mutate([res.item, ...users]);
      pushToast(t('admin.user.savedToast'), 'success');
      setAddOpen(false);
      setNewName('');
      setNewEmail('');
      setNewPhone('');
      setNewBranch('');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('common.networkError');
      setAddError(msg);
      pushToast(msg, 'error');
    } finally {
      setAdding(false);
    }
  };

  const columns = useMemo<TableColumn<MemberUser>[]>(
    () => [
      {
        key: 'name',
        header: t('admin.user.colName'),
        render: (r) => (
          <div className="min-w-0">
            <div className="font-bold">{r.name}</div>
            {r.username ? (
              <div className="text-[11px]" style={{ color: 'var(--color-text-accent)' }}>
                @{r.username}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        key: 'email',
        header: t('admin.user.colEmail'),
        render: (r) => r.email,
      },
      {
        key: 'phone',
        header: t('admin.user.colPhone'),
        numeric: true,
        render: (r) => r.phone || '—',
      },
      {
        key: 'branch',
        header: t('admin.user.colBranch'),
        render: (r) => r.branch || '—',
      },
      {
        key: 'lastLogin',
        header: t('admin.user.colLastLogin'),
        numeric: true,
        render: (r) => (r.last_login ? formatJakartaDateTime(r.last_login, locale) : '—'),
      },
      {
        key: 'status',
        header: t('admin.user.colStatus'),
        render: (r) => (
          <Badge tone={r.status === 'Blocked' ? 'danger' : 'success'}>{r.status}</Badge>
        ),
      },
      {
        key: 'actions',
        header: t('admin.user.colActions'),
        align: 'right',
        render: (r) => (
          <div className="inline-flex items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="subtle"
              leftIcon={<Eye className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={() => setSelectedUser(r)}
            >
              {t('admin.user.detailBtn')}
            </Button>
            {isOwner ? (
              <Button
                size="sm"
                variant={r.status === 'Blocked' ? 'outline' : 'danger'}
                loading={togglingId === r.id}
                onClick={() => void handleToggleBlock(r)}
              >
                {r.status === 'Blocked'
                  ? t('admin.user.unblockBtn')
                  : t('admin.user.blockBtn')}
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isOwner, locale, t, togglingId],
  );

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('admin.user.subtitle')}
        </p>

        {isOwner ? (
          <Button
            size="sm"
            variant="primary"
            leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            onClick={() => {
              setAddError(null);
              setAddOpen(true);
            }}
          >
            {t('admin.user.addBtn')}
          </Button>
        ) : (
          <Badge tone="neutral">{t('common.readOnlyStaff')}</Badge>
        )}
      </div>

      <Card className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2">
          <Input
            type="search"
            aria-label={t('admin.user.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('admin.user.searchPlaceholder')}
            leftAdornment={<Search className="w-4 h-4" aria-hidden="true" />}
          />
        </div>
        <Select
          aria-label={t('admin.user.colStatus')}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | UserStatus)}
        >
          <option value="ALL">{t('admin.user.allStatus')}</option>
          <option value="Aktif">{t('admin.user.statusActive')}</option>
          <option value="Blocked">{t('admin.user.statusBlocked')}</option>
        </Select>
      </Card>

      {usersQuery.isLoading ? (
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : usersQuery.error ? (
        <ErrorState
          title={t('common.errorTitle')}
          description={usersQuery.error.message}
          retryLabel={t('common.retry')}
          onRetry={() => void usersQuery.refresh(true)}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Users className="w-5 h-5" aria-hidden="true" />}
          title={t('admin.user.emptyTitle')}
          description={t('admin.user.emptyDesc')}
        />
      ) : (
        <ResponsiveTable
          ariaLabel={t('admin.user.title')}
          columns={columns}
          rows={filtered}
          getRowKey={(r) => r.id}
          renderMobileCard={(r) => (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-[14px] truncate">{r.name}</div>
                  {r.username ? (
                    <div className="text-[12px]" style={{ color: 'var(--color-text-accent)' }}>
                      @{r.username}
                    </div>
                  ) : null}
                </div>
                <Badge tone={r.status === 'Blocked' ? 'danger' : 'success'}>{r.status}</Badge>
              </div>
              <div className="text-[12px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
                {r.email}
                {r.phone ? ` · ${r.phone}` : ''}
              </div>
              <div className="flex items-center justify-end gap-2 pt-1.5 border-t border-[var(--color-border-subtle)]">
                <Button size="sm" variant="outline" onClick={() => setSelectedUser(r)}>
                  {t('admin.user.detailBtn')}
                </Button>
                {isOwner ? (
                  <Button
                    size="sm"
                    variant={r.status === 'Blocked' ? 'outline' : 'danger'}
                    loading={togglingId === r.id}
                    onClick={() => void handleToggleBlock(r)}
                  >
                    {r.status === 'Blocked'
                      ? t('admin.user.unblockBtn')
                      : t('admin.user.blockBtn')}
                  </Button>
                ) : null}
              </div>
            </div>
          )}
        />
      )}

      {/* Member Details Sheet */}
      <Sheet
        open={Boolean(selectedUser)}
        onClose={() => setSelectedUser(null)}
        side="right"
        title={t('admin.user.detailTitle')}
        closeLabel={t('common.close')}
      >
        {selectedUser ? (
          <div className="flex flex-col gap-4 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[16px] font-extrabold m-0">{selectedUser.name}</h3>
                {selectedUser.username ? (
                  <div className="text-[12px]" style={{ color: 'var(--color-text-accent)' }}>
                    @{selectedUser.username}
                  </div>
                ) : null}
              </div>
              <Badge tone={selectedUser.status === 'Blocked' ? 'danger' : 'success'}>
                {selectedUser.status}
              </Badge>
            </div>

            <div
              className="p-3 rounded-[var(--radius-element)] flex flex-col gap-1.5"
              style={{ backgroundColor: 'var(--color-bg-muted)' }}
            >
              <div>
                <strong>Email:</strong> {selectedUser.email}
              </div>
              <div>
                <strong>WhatsApp:</strong> {selectedUser.phone || '—'}
              </div>
              <div>
                <strong>{t('admin.user.colBranch')}:</strong> {selectedUser.branch || '—'}
              </div>
              <div className="ax-tabular">
                <strong>{t('admin.user.colLastLogin')}:</strong>{' '}
                {selectedUser.last_login
                  ? formatJakartaDateTime(selectedUser.last_login, locale)
                  : '—'}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="font-bold">
                {t('admin.user.savedAddressesLabel', {
                  count: selectedUser.saved_addresses?.length ?? 0,
                })}
              </div>
              {!selectedUser.saved_addresses || selectedUser.saved_addresses.length === 0 ? (
                <p className="m-0 text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                  {selectedUser.address || t('admin.user.noAddresses')}
                </p>
              ) : (
                selectedUser.saved_addresses.map((addr) => (
                  <div
                    key={addr.id}
                    className="p-2.5 rounded-[var(--radius-element)]"
                    style={{ border: '1px solid var(--color-border-subtle)' }}
                  >
                    <div className="flex items-center gap-1.5 font-bold">
                      <span>{addr.label}</span>
                      {addr.is_default ? (
                        <Badge tone="sunflare">{t('addresses.defaultBadge')}</Badge>
                      ) : null}
                    </div>
                    <div className="text-[12px] mt-0.5">{addr.address}</div>
                  </div>
                ))
              )}
            </div>

            {isOwner ? (
              <Button
                variant={selectedUser.status === 'Blocked' ? 'primary' : 'danger'}
                fullWidth
                loading={togglingId === selectedUser.id}
                leftIcon={
                  selectedUser.status === 'Blocked' ? (
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                  )
                }
                onClick={() => void handleToggleBlock(selectedUser)}
              >
                {selectedUser.status === 'Blocked'
                  ? t('admin.user.unblockBtn')
                  : t('admin.user.blockBtn')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </Sheet>

      {/* Add Customer Dialog (Owner Only) */}
      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t('admin.user.modalAddTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={adding}
              onClick={(e) => void handleAddCustomer(e as unknown as React.FormEvent)}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleAddCustomer(e)} className="flex flex-col gap-3">
          <Field label={t('account.nameLabel')} required>
            {({ id }) => (
              <Input id={id} value={newName} onChange={(e) => setNewName(e.target.value)} />
            )}
          </Field>
          <Field label={t('account.emailLabel')} required>
            {({ id }) => (
              <Input
                id={id}
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
              />
            )}
          </Field>
          <Field label={t('account.phoneLabel')}>
            {({ id }) => (
              <Input
                id={id}
                type="tel"
                inputMode="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
              />
            )}
          </Field>
          <Field label={t('account.branchLabel')}>
            {({ id }) => (
              <Input id={id} value={newBranch} onChange={(e) => setNewBranch(e.target.value)} />
            )}
          </Field>
          {addError ? (
            <p role="alert" className="text-[12px] font-medium m-0" style={{ color: 'var(--color-error)' }}>
              {addError}
            </p>
          ) : null}
        </form>
      </Dialog>
    </div>
  );
}
