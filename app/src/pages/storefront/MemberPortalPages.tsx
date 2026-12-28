import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronRight,
  Clock,
  LogOut,
  MapPin,
  Pencil,
  Phone,
  Plus,
  SlidersHorizontal,
  Star,
  Ticket,
  Trash2,
  User,
} from 'lucide-react';
import {
  OrderLifecycleTracker,
  getLifecycleBadgeTone,
  getLifecycleLabelKey,
  isOrderLifecycleActive,
} from '@/components/storefront/OrderLifecycleTracker';
import { StorefrontShell } from '@/components/storefront/StorefrontShell';
import { getOrderLifecycleStatus } from '@/lib/pos-receipt';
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
  Sheet,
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

function MemberPortalNav({ title, mobileBackTo }: { title: string; mobileBackTo?: string }) {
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
    <div className="flex flex-col gap-1.5 md:gap-3">
      {mobileBackTo ? (
        <div className="md:hidden">
          <Link
            to={mobileBackTo}
            className="ax-mobile-tap-icon inline-flex items-center gap-1.5 min-h-[40px] -ml-1 px-1 text-[13px] font-semibold no-underline"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('account.backToAccount')}</span>
          </Link>
        </div>
      ) : null}

      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="hidden md:flex items-center gap-2 mb-1">
            <Badge tone="accent">{t('account.portalBadge')}</Badge>
            {memberUser?.username ? <Badge tone="sunflare">@{memberUser.username}</Badge> : null}
          </div>
          <h1 className="text-[22px] md:text-[29px] font-extrabold m-0 leading-tight">{title}</h1>
        </div>
        <div className="hidden md:block shrink-0">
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
      </div>

      <div className="hidden md:flex items-center gap-2 overflow-x-auto ax-no-scrollbar pb-1">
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

interface ProfileFormFieldsProps {
  name: string;
  username: string;
  email: string;
  phone: string;
  branch: string;
  address: string;
  branches: string[];
  error: string | null;
  saving: boolean;
  isMaintenance: boolean;
  phoneInputRef?: React.RefObject<HTMLInputElement | null>;
  onNameChange: (value: string) => void;
  onUsernameChange: (value: string) => void;
  onPhoneChange: (value: string) => void;
  onBranchChange: (value: string) => void;
  onAddressChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

function ProfileFormFields({
  name,
  username,
  email,
  phone,
  branch,
  address,
  branches,
  error,
  saving,
  isMaintenance,
  phoneInputRef,
  onNameChange,
  onUsernameChange,
  onPhoneChange,
  onBranchChange,
  onAddressChange,
  onSubmit,
}: ProfileFormFieldsProps) {
  const { t } = useI18n();

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3.5">
      <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
        {t('account.profileSubtitle')}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <Field label={t('account.nameLabel')} required>
          {({ id }) => (
            <Input
              id={id}
              autoComplete="name"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
            />
          )}
        </Field>

        <Field label={t('account.usernameLabel')} required>
          {({ id }) => (
            <Input
              id={id}
              autoComplete="username"
              value={username}
              onChange={(e) => onUsernameChange(e.target.value)}
            />
          )}
        </Field>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <Field label={t('account.emailLabel')}>
          {({ id }) => <Input id={id} type="email" value={email} disabled />}
        </Field>

        <Field label={t('account.phoneLabel')}>
          {({ id }) => (
            <Input
              ref={phoneInputRef}
              id={id}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => onPhoneChange(e.target.value)}
              placeholder={t('account.phonePlaceholder')}
            />
          )}
        </Field>
      </div>

      <Field label={t('account.branchLabel')}>
        {({ id }) => (
          <Select id={id} value={branch} onChange={(e) => onBranchChange(e.target.value)}>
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
            onChange={(e) => onAddressChange(e.target.value)}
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
          className="w-full md:w-auto rounded-full md:rounded-[var(--radius-element)]"
        >
          {t('account.saveProfileBtn')}
        </Button>
      </div>
    </form>
  );
}

export function MemberProfilePage() {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const {
    business,
    announcements,
    redeemedVoucherCodes,
    setMemberUserOptimistic,
    isMaintenance,
  } = useStorefrontData();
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
  const [mobileEditOpen, setMobileEditOpen] = useState(false);
  const [openNotifSignal, setOpenNotifSignal] = useState(0);
  const [openPrefsSignal, setOpenPrefsSignal] = useState(0);
  const [mobileLoggingOut, setMobileLoggingOut] = useState(false);
  const [phonePromptDismissed, setPhonePromptDismissed] = useState(false);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);

  const navState = location.state as { needsPhone?: boolean } | null;
  const showPhonePrompt = Boolean(
    !phonePromptDismissed &&
      memberUser &&
      !String(memberUser.phone || '').trim() &&
      (navState?.needsPhone || memberUser.auth_provider === 'google'),
  );

  // Share the exact same SWR key & endpoint as MemberHistoryPage (zero new endpoints)
  const ordersSummaryQuery = useSwrQuery<TransactionItem[]>(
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

  const activeVoucherCount = useMemo(
    () =>
      announcements.filter(
        (ann) =>
          Boolean(ann.voucher_code) &&
          !redeemedVoucherCodes.has(String(ann.voucher_code).trim().toUpperCase()),
      ).length,
    [announcements, redeemedVoucherCodes],
  );
  const savedAddressCount = memberUser?.saved_addresses?.length ?? 0;
  const totalOrderCount = ordersSummaryQuery.data?.length ?? 0;

  const memberInitials = useMemo(() => {
    const raw = (memberUser?.name || memberUser?.username || 'LF').trim();
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return raw.slice(0, 2).toUpperCase();
  }, [memberUser?.name, memberUser?.username]);

  const lastSyncedUserSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (!memberUser) return;
    const sig = JSON.stringify([
      memberUser.id || '',
      memberUser.name || '',
      memberUser.username || '',
      memberUser.phone || '',
      memberUser.branch || '',
      memberUser.address || '',
    ]);
    if (lastSyncedUserSigRef.current === sig) return;
    lastSyncedUserSigRef.current = sig;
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
      setMobileEditOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.networkError'));
    } finally {
      setSaving(false);
    }
  };

  const handleMobileLogout = async () => {
    setMobileLoggingOut(true);
    await logoutMemberSession();
    pushToast(t('account.logoutSuccess'), 'info');
    navigate('/akun/masuk', { replace: true });
  };

  if (!memberToken) return null;

  return (
    <StorefrontShell
      openNotifSignal={openNotifSignal}
      openPrefsSignal={openPrefsSignal}
    >
      <div className="max-w-2xl mx-auto flex flex-col gap-4">
        {/* Mobile-Only Native Profile Hub (< 768px) */}
        <div className="md:hidden flex flex-col gap-4">
          {memberLoading && !memberUser ? (
            <div className="flex flex-col items-center gap-3 py-4">
              <Skeleton className="w-20 h-20 rounded-full" />
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-28" />
              <div className="grid grid-cols-3 gap-2.5 w-full mt-2">
                <Skeleton className="h-20 rounded-2xl" />
                <Skeleton className="h-20 rounded-2xl" />
                <Skeleton className="h-20 rounded-2xl" />
              </div>
            </div>
          ) : (
            <>
              {/* Centered Avatar + Member Identity */}
              <div className="flex flex-col items-center text-center gap-1.5 pt-2">
                <div
                  className="w-20 h-20 rounded-full flex items-center justify-center text-[24px] font-extrabold select-none"
                  style={{
                    backgroundColor: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                    border: '3px solid var(--color-bg-surface)',
                    boxShadow: 'var(--shadow-medium)',
                  }}
                >
                  {memberInitials}
                </div>
                <h2
                  className="text-[20px] font-extrabold m-0 mt-1 leading-tight"
                  style={{ color: 'var(--color-text-primary)' }}
                >
                  {memberUser?.name || t('account.profileTitle')}
                </h2>
                <div className="flex items-center justify-center gap-1.5 flex-wrap">
                  {memberUser?.username ? (
                    <Badge tone="sunflare">@{memberUser.username}</Badge>
                  ) : null}
                  {memberUser?.email ? (
                    <span
                      className="text-[12px] truncate max-w-[240px]"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {memberUser.email}
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Dismissible Phone Prompt (e.g., after Google Login) */}
              {showPhonePrompt ? (
                <div
                  className="p-3.5 rounded-3xl flex flex-col gap-2.5"
                  style={{
                    backgroundColor: 'var(--color-accent-muted)',
                    border: '1px solid var(--color-accent)',
                  }}
                >
                  <div className="flex items-start gap-2.5">
                    <Phone
                      className="w-4 h-4 mt-0.5 shrink-0"
                      style={{ color: 'var(--color-text-accent)' }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold m-0" style={{ color: 'var(--color-text-primary)' }}>
                        {t('account.completePhoneTitle')}
                      </p>
                      <p className="text-[12px] m-0 mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                        {t('account.completePhoneDesc')}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="subtle"
                      size="sm"
                      onClick={() => setPhonePromptDismissed(true)}
                    >
                      {t('account.completePhoneDismiss')}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => setMobileEditOpen(true)}
                    >
                      {t('account.completePhoneAction')}
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* 3-Column Summary Stat Cards */}
              <div
                className="grid grid-cols-3 gap-2.5 p-3 rounded-3xl"
                style={{
                  backgroundColor: 'var(--color-bg-card)',
                  border: '1px solid var(--color-border-subtle)',
                  boxShadow: 'var(--shadow-low)',
                }}
              >
                <Link
                  to="/akun/riwayat"
                  className="ax-mobile-tap-card flex flex-col items-center justify-center gap-0.5 py-2.5 px-1.5 rounded-2xl no-underline min-h-[68px]"
                  style={{ backgroundColor: 'var(--color-bg-muted)' }}
                >
                  <span
                    className="ax-tabular text-[20px] font-extrabold leading-tight"
                    style={{ color: 'var(--color-text-primary)' }}
                  >
                    {totalOrderCount}
                  </span>
                  <span
                    className="text-[11px] font-semibold truncate max-w-full"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {t('account.statOrders')}
                  </span>
                </Link>

                <button
                  type="button"
                  onClick={() => setOpenNotifSignal((n) => n + 1)}
                  className="ax-mobile-tap-card flex flex-col items-center justify-center gap-0.5 py-2.5 px-1.5 rounded-2xl border-0 cursor-pointer min-h-[68px]"
                  style={{ backgroundColor: 'var(--color-accent-muted)' }}
                >
                  <span
                    className="ax-tabular text-[20px] font-extrabold leading-tight"
                    style={{ color: 'var(--color-text-accent)' }}
                  >
                    {activeVoucherCount}
                  </span>
                  <span
                    className="text-[11px] font-semibold truncate max-w-full"
                    style={{ color: 'var(--color-text-accent)' }}
                  >
                    {t('account.statVouchers')}
                  </span>
                </button>

                <Link
                  to="/akun/alamat"
                  className="ax-mobile-tap-card flex flex-col items-center justify-center gap-0.5 py-2.5 px-1.5 rounded-2xl no-underline min-h-[68px]"
                  style={{ backgroundColor: 'var(--color-bg-muted)' }}
                >
                  <span
                    className="ax-tabular text-[20px] font-extrabold leading-tight"
                    style={{ color: 'var(--color-text-primary)' }}
                  >
                    {savedAddressCount}
                  </span>
                  <span
                    className="text-[11px] font-semibold truncate max-w-full"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {t('account.statAddresses')}
                  </span>
                </Link>
              </div>

              {/* Grouped Native Account Menu Rows */}
              <div
                className="rounded-3xl overflow-hidden"
                style={{
                  backgroundColor: 'var(--color-bg-card)',
                  border: '1px solid var(--color-border-subtle)',
                  boxShadow: 'var(--shadow-low)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setMobileEditOpen(true)}
                  className="ax-mobile-tap-card w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 bg-transparent border-0 cursor-pointer text-left"
                  style={{
                    color: 'var(--color-text-primary)',
                    borderBottom: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                      style={{
                        backgroundColor: 'var(--color-bg-muted)',
                        color: 'var(--color-text-accent)',
                      }}
                    >
                      <Pencil className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-[14px] font-bold truncate">
                      {t('account.menuEditProfile')}
                    </span>
                  </span>
                  <ChevronRight
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--color-text-secondary)' }}
                    aria-hidden="true"
                  />
                </button>

                <Link
                  to="/akun/alamat"
                  className="ax-mobile-tap-card w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 no-underline"
                  style={{
                    color: 'var(--color-text-primary)',
                    borderBottom: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                      style={{
                        backgroundColor: 'var(--color-bg-muted)',
                        color: 'var(--color-text-accent)',
                      }}
                    >
                      <MapPin className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-[14px] font-bold truncate">{t('nav.addresses')}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span
                      className="ax-tabular text-[12px] font-semibold"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {savedAddressCount}
                    </span>
                    <ChevronRight
                      className="w-4 h-4 shrink-0"
                      style={{ color: 'var(--color-text-secondary)' }}
                      aria-hidden="true"
                    />
                  </span>
                </Link>

                <Link
                  to="/akun/riwayat"
                  className="ax-mobile-tap-card w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 no-underline"
                  style={{
                    color: 'var(--color-text-primary)',
                    borderBottom: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                      style={{
                        backgroundColor: 'var(--color-bg-muted)',
                        color: 'var(--color-text-accent)',
                      }}
                    >
                      <Clock className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-[14px] font-bold truncate">{t('nav.history')}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span
                      className="ax-tabular text-[12px] font-semibold"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {totalOrderCount}
                    </span>
                    <ChevronRight
                      className="w-4 h-4 shrink-0"
                      style={{ color: 'var(--color-text-secondary)' }}
                      aria-hidden="true"
                    />
                  </span>
                </Link>

                <button
                  type="button"
                  onClick={() => setOpenNotifSignal((n) => n + 1)}
                  className="ax-mobile-tap-card w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 bg-transparent border-0 cursor-pointer text-left"
                  style={{
                    color: 'var(--color-text-primary)',
                    borderBottom: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                      style={{
                        backgroundColor: 'var(--color-accent-muted)',
                        color: 'var(--color-text-accent)',
                      }}
                    >
                      <Ticket className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-[14px] font-bold truncate">
                      {t('account.menuMyVouchers')}
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {activeVoucherCount > 0 ? (
                      <Badge tone="secondary">{activeVoucherCount}</Badge>
                    ) : null}
                    <ChevronRight
                      className="w-4 h-4 shrink-0"
                      style={{ color: 'var(--color-text-secondary)' }}
                      aria-hidden="true"
                    />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setOpenPrefsSignal((n) => n + 1)}
                  className="ax-mobile-tap-card w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 bg-transparent border-0 cursor-pointer text-left"
                  style={{
                    color: 'var(--color-text-primary)',
                    borderBottom: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                      style={{
                        backgroundColor: 'var(--color-bg-muted)',
                        color: 'var(--color-text-accent)',
                      }}
                    >
                      <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-[14px] font-bold truncate">
                      {t('account.menuPreferences')}
                    </span>
                  </span>
                  <ChevronRight
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--color-text-secondary)' }}
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  disabled={mobileLoggingOut}
                  onClick={() => void handleMobileLogout()}
                  className="ax-mobile-tap-card w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 bg-transparent border-0 cursor-pointer text-left disabled:opacity-50"
                  style={{ color: 'var(--color-error)' }}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                      style={{
                        backgroundColor: 'var(--color-error-muted)',
                        color: 'var(--color-error)',
                      }}
                    >
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-[14px] font-bold truncate">{t('account.logoutBtn')}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 shrink-0 opacity-75" aria-hidden="true" />
                </button>
              </div>
            </>
          )}

          {/* Mobile Edit Profile Bottom Sheet */}
          <Sheet
            open={mobileEditOpen}
            onClose={() => setMobileEditOpen(false)}
            side="bottom"
            title={t('account.menuEditProfile')}
            closeLabel={t('common.close')}
          >
            <ProfileFormFields
              name={name}
              username={username}
              email={memberUser?.email ?? ''}
              phone={phone}
              branch={branch}
              address={address}
              branches={branches}
              error={error}
              saving={saving}
              isMaintenance={isMaintenance}
              onNameChange={setName}
              onUsernameChange={setUsername}
              onPhoneChange={setPhone}
              onBranchChange={setBranch}
              onAddressChange={setAddress}
              onSubmit={(e) => void handleSave(e)}
            />
          </Sheet>
        </div>

        {/* Tablet & Desktop Profile View (>= 768px — 100% preserved) */}
        <div className="hidden md:flex flex-col gap-4">
          <MemberPortalNav title={t('account.profileTitle')} />

          {showPhonePrompt ? (
            <div
              className="p-3.5 rounded-[var(--radius-container)] flex items-center justify-between gap-3 flex-wrap"
              style={{
                backgroundColor: 'var(--color-accent-muted)',
                border: '1px solid var(--color-accent)',
              }}
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <Phone
                  className="w-4 h-4 mt-0.5 shrink-0"
                  style={{ color: 'var(--color-text-accent)' }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-bold m-0" style={{ color: 'var(--color-text-primary)' }}>
                    {t('account.completePhoneTitle')}
                  </p>
                  <p className="text-[12px] m-0 mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                    {t('account.completePhoneDesc')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  onClick={() => setPhonePromptDismissed(true)}
                >
                  {t('account.completePhoneDismiss')}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => phoneInputRef.current?.focus()}
                >
                  {t('account.completePhoneAction')}
                </Button>
              </div>
            </div>
          ) : null}

          {memberLoading && !memberUser ? (
            <Card className="flex flex-col gap-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-24 w-full" />
            </Card>
          ) : (
            <Card>
              <ProfileFormFields
                name={name}
                username={username}
                email={memberUser?.email ?? ''}
                phone={phone}
                branch={branch}
                address={address}
                branches={branches}
                error={error}
                saving={saving}
                isMaintenance={isMaintenance}
                phoneInputRef={phoneInputRef}
                onNameChange={setName}
                onUsernameChange={setUsername}
                onPhoneChange={setPhone}
                onBranchChange={setBranch}
                onAddressChange={setAddress}
                onSubmit={(e) => void handleSave(e)}
              />
            </Card>
          )}
        </div>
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
      <div className="w-full min-w-0 max-w-2xl mx-auto flex flex-col gap-3.5 md:gap-4">
        <MemberPortalNav title={t('addresses.title')} mobileBackTo="/akun" />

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
                    autoComplete="tel"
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
  const navigate = useNavigate();
  const { memberToken } = useRequireMemberAuth();
  const { settings } = useStorefrontData();
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransactionStatus>('ALL');
  const filterStripRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (filterStripRef.current) {
      filterStripRef.current.scrollLeft = 0;
    }
  }, []);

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
  const activeLiveOrders = useMemo(
    () => orders.filter((o) => isOrderLifecycleActive(o)),
    [orders],
  );
  const hasActiveLiveOrders = activeLiveOrders.length > 0;

  // Lightweight 7s polling ONLY when member has at least one active order
  useEffect(() => {
    if (!memberToken || !hasActiveLiveOrders) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void historyQuery.refresh(true);
    }, 7000);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasActiveLiveOrders, historyQuery, memberToken]);

  const handleActiveOrderUpdated = (updated: TransactionItem) => {
    historyQuery.mutate(orders.map((o) => (o.id === updated.id ? updated : o)));
  };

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
        render: (row) => {
          const lc = getOrderLifecycleStatus(row);
          return (
            <Badge tone={row.order_status ? getLifecycleBadgeTone(lc) : statusTone(row.status)}>
              {row.order_status ? t(getLifecycleLabelKey(lc)) : row.status}
            </Badge>
          );
        },
      },
    ],
    [locale, t],
  );

  if (!memberToken) return null;

  return (
    <StorefrontShell>
      <div className="w-full min-w-0 max-w-4xl mx-auto flex flex-col gap-3 md:gap-4">
        <MemberPortalNav title={t('history.title')} />

        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('history.subtitle')}
        </p>

        {activeLiveOrders.length > 0 ? (
          <div className="flex flex-col gap-3">
            {activeLiveOrders.slice(0, 3).map((ord) => {
              const lc = getOrderLifecycleStatus(ord);
              return (
                <Card key={ord.id} elevated className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="min-w-0">
                      <div className="font-mono text-[13px] font-extrabold">{ord.id}</div>
                      <div
                        className="text-[12px] truncate"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        {ord.branch || '—'} · {formatIdr(ord.amount)}
                      </div>
                    </div>
                    <Badge tone={getLifecycleBadgeTone(lc)}>
                      {t(getLifecycleLabelKey(lc))}
                    </Badge>
                  </div>
                  <OrderLifecycleTracker
                    order={ord}
                    memberToken={memberToken}
                    branchWhatsapp={settings.whatsapp_admin}
                    isLivePolling
                    onOrderUpdated={handleActiveOrderUpdated}
                  />
                </Card>
              );
            })}
          </div>
        ) : null}

        <div
          ref={filterStripRef}
          role="group"
          aria-label={t('history.title')}
          className="flex flex-nowrap items-center justify-start gap-2 -mx-3 px-3 sm:-mx-5 sm:px-5 md:mx-0 md:px-0 overflow-x-auto ax-no-scrollbar scroll-px-3 sm:scroll-px-5 md:scroll-px-0 pb-1"
        >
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
            actionLabel={t('history.browseMenu')}
            onAction={() => navigate('/')}
          />
        ) : (
          <ResponsiveTable
            ariaLabel={t('history.title')}
            columns={columns}
            rows={filtered}
            getRowKey={(r) => r.id}
            renderMobileCard={(row) => {
              const lc = getOrderLifecycleStatus(row);
              return (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] font-bold">{row.id}</span>
                    <Badge tone={row.order_status ? getLifecycleBadgeTone(lc) : statusTone(row.status)}>
                      {row.order_status ? t(getLifecycleLabelKey(lc)) : row.status}
                    </Badge>
                  </div>
                  <div className="text-[13px] font-medium break-words">
                    {row.items && row.items.length > 0
                      ? row.items.map((it) => `${it.qty}x ${it.name}`).join(', ')
                      : row.description}
                  </div>
                  {row.cancel_reason ? (
                    <div
                      className="text-[12px] font-semibold"
                      style={{ color: 'var(--color-error)' }}
                    >
                      {t('pos.orderCancelReasonLabel')}: {row.cancel_reason}
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-2 text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                    <span className="ax-tabular">{formatJakartaDateTime(row.timestamp, locale)}</span>
                    <span className="ax-tabular text-[14px] font-extrabold" style={{ color: 'var(--color-text-accent)' }}>
                      {formatIdr(row.amount)}
                    </span>
                  </div>
                </div>
              );
            }}
          />
        )}
      </div>
    </StorefrontShell>
  );
}
