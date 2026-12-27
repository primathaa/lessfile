import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AtSign,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  Mail,
  Phone,
  User,
  UserPlus,
} from 'lucide-react';
import { StorefrontShell } from '@/components/storefront/StorefrontShell';
import { Badge, Button, Card, Field, Input, Select, Textarea, useToast } from '@/components/ui';
import { ApiError, apiRequest } from '@/lib/api';
import { saveMemberSession } from '@/lib/auth';
import { normalizePhone, validateEmail, validateUsername } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useStorefrontData } from '@/lib/storefront-data';
import type { MemberUser } from '@/lib/types';

export function MemberLoginPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { memberToken, setMemberUserOptimistic, refreshAnnouncements } = useStorefrontData();

  if (typeof document !== 'undefined') {
    document.title = t('meta.loginTitle');
  }

  useEffect(() => {
    if (memberToken) {
      navigate('/akun', { replace: true });
    }
  }, [memberToken, navigate]);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!identifier.trim() || !password) {
      setError(t('account.errRequired'));
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{
        token: string;
        user: MemberUser;
        expires_at: string;
      }>('/auth/user/login', {
        method: 'POST',
        authScope: 'public',
        body: {
          identifier: identifier.trim(),
          password,
        },
      });
      saveMemberSession({ token: res.token, expires_at: res.expires_at });
      setMemberUserOptimistic(res.user);
      void refreshAnnouncements();
      pushToast(t('account.loginSuccess', { name: res.user.name }), 'success');
      navigate('/akun', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.networkError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <StorefrontShell>
      <div className="max-w-lg mx-auto flex flex-col gap-4">
        <div>
          <Badge tone="accent" className="mb-2">
            {t('account.portalBadge')}
          </Badge>
          <h1 className="text-[24px] font-extrabold m-0 leading-tight">
            {t('account.loginTitle')}
          </h1>
          <p className="text-[13px] m-0 mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            {t('account.loginSubtitle')}
          </p>
        </div>

        <Card className="rounded-3xl md:rounded-[var(--radius-container)] p-5 md:p-4">
          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-4 md:gap-3.5">
            <Field label={t('account.identifierLabel')} required>
              {({ id }) => (
                <Input
                  id={id}
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={t('account.identifierPlaceholder')}
                  leftAdornment={<Mail className="w-4 h-4" aria-hidden="true" />}
                  mobileOnlyLeftAdornment
                  className="rounded-2xl md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[40px]"
                />
              )}
            </Field>

            <Field label={t('account.passwordLabel')} required>
              {({ id }) => (
                <Input
                  id={id}
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('account.passwordPlaceholder')}
                  leftAdornment={<Lock className="w-4 h-4" aria-hidden="true" />}
                  mobileOnlyLeftAdornment
                  className="rounded-2xl md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[40px]"
                  rightAdornment={
                    <button
                      type="button"
                      aria-label={
                        showPwd
                          ? t('admin.login.hidePasswordAria')
                          : t('admin.login.showPasswordAria')
                      }
                      onClick={() => setShowPwd((p) => !p)}
                      className="ax-mobile-tap-icon inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] cursor-pointer"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {showPwd ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  }
                />
              )}
            </Field>

            {error ? (
              <div
                role="alert"
                className="p-3 rounded-2xl md:rounded-[var(--radius-element)] flex items-start gap-2 text-[13px] font-medium"
                style={{
                  backgroundColor: 'var(--color-error-muted)',
                  color: 'var(--color-error)',
                  border: '1px solid var(--color-error)',
                }}
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={loading}
              leftIcon={<LogIn className="w-4 h-4" aria-hidden="true" />}
              className="rounded-full md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[42px]"
            >
              {t('account.submitLogin')}
            </Button>

            <div className="pt-2 text-center text-[13px]" style={{ color: 'var(--color-text-secondary)' }}>
              {t('account.noAccountPrompt')}{' '}
              <Link
                to="/akun/daftar"
                className="inline-flex items-center min-h-[40px] px-1.5 font-bold underline"
                style={{ color: 'var(--color-text-accent)' }}
              >
                {t('account.registerBtn')}
              </Link>
            </div>
          </form>
        </Card>

        <Card className="flex flex-col gap-2">
          <h2 className="text-[14px] font-bold m-0">{t('account.perksTitle')}</h2>
          {[t('account.perk1'), t('account.perk2'), t('account.perk3')].map((perk) => (
            <div
              key={perk}
              className="flex items-start gap-2 text-[13px]"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <CheckCircle2
                className="w-4 h-4 mt-0.5 shrink-0"
                style={{ color: 'var(--color-success)' }}
                aria-hidden="true"
              />
              <span>{perk}</span>
            </div>
          ))}
        </Card>
      </div>
    </StorefrontShell>
  );
}

export function MemberRegisterPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const {
    business,
    memberToken,
    isMaintenance,
    setMemberUserOptimistic,
    refreshAnnouncements,
  } = useStorefrontData();

  if (typeof document !== 'undefined') {
    document.title = t('meta.registerTitle');
  }

  useEffect(() => {
    if (memberToken) {
      navigate('/akun', { replace: true });
    }
  }, [memberToken, navigate]);

  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [branch, setBranch] = useState('');
  const [address, setAddress] = useState('');
  const [showPwd, setShowPwd] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const branches =
    business && business.branches.length > 0
      ? business.branches.map((b) => b.name)
      : ['Solo Baru / Pabelan', 'UNS / Kentingan', 'Kota Barat / Manahan'];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const errs: Record<string, string> = {};
    if (name.trim().length < 2) errs.name = t('account.errRequired');
    const cleanUser = validateUsername(username);
    if (!cleanUser) errs.username = t('account.errUsername');
    const cleanEmail = validateEmail(email);
    if (!cleanEmail) errs.email = t('account.errEmail');
    if (phone.trim() && !normalizePhone(phone)) errs.phone = t('account.errPhone');
    if (password.length < 8) errs.password = t('account.errPasswordLen');

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0 || !cleanUser || !cleanEmail) return;

    setLoading(true);
    try {
      const res = await apiRequest<{
        token: string;
        user: MemberUser;
        expires_at: string;
      }>('/auth/user/register', {
        method: 'POST',
        authScope: 'public',
        body: {
          name: name.trim(),
          username: cleanUser,
          email: cleanEmail,
          phone: phone.trim() ? normalizePhone(phone) : '',
          password,
          branch: branch.trim(),
          address: address.trim(),
        },
      });
      saveMemberSession({ token: res.token, expires_at: res.expires_at });
      setMemberUserOptimistic(res.user);
      void refreshAnnouncements();
      pushToast(t('account.registerSuccess'), 'success');
      navigate('/akun', { replace: true });
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : t('common.networkError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <StorefrontShell>
      <div className="max-w-xl mx-auto flex flex-col gap-4">
        <div>
          <Badge tone="sunflare" className="mb-2">
            {t('account.portalBadge')}
          </Badge>
          <h1 className="text-[24px] font-extrabold m-0 leading-tight">
            {t('account.registerTitle')}
          </h1>
          <p className="text-[13px] m-0 mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            {t('account.registerSubtitle')}
          </p>
        </div>

        <Card className="rounded-3xl md:rounded-[var(--radius-container)] p-5 md:p-4">
          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-4 md:gap-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <Field label={t('account.nameLabel')} required error={fieldErrors.name}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('account.namePlaceholder')}
                    leftAdornment={<User className="w-4 h-4" aria-hidden="true" />}
                    mobileOnlyLeftAdornment
                    className="rounded-2xl md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[40px]"
                  />
                )}
              </Field>

              <Field label={t('account.usernameLabel')} required error={fieldErrors.username}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t('account.usernamePlaceholder')}
                    leftAdornment={<AtSign className="w-4 h-4" aria-hidden="true" />}
                    mobileOnlyLeftAdornment
                    className="rounded-2xl md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[40px]"
                  />
                )}
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <Field label={t('account.emailLabel')} required error={fieldErrors.email}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    type="email"
                    aria-describedby={describedBy}
                    invalid={invalid}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('account.emailPlaceholder')}
                    leftAdornment={<Mail className="w-4 h-4" aria-hidden="true" />}
                    mobileOnlyLeftAdornment
                    className="rounded-2xl md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[40px]"
                  />
                )}
              </Field>

              <Field label={t('account.phoneLabel')} error={fieldErrors.phone}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    type="tel"
                    inputMode="tel"
                    aria-describedby={describedBy}
                    invalid={invalid}
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={t('account.phonePlaceholder')}
                    leftAdornment={<Phone className="w-4 h-4" aria-hidden="true" />}
                    mobileOnlyLeftAdornment
                    className="rounded-2xl md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[40px]"
                  />
                )}
              </Field>
            </div>

            <Field label={t('account.passwordLabel')} required error={fieldErrors.password}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type={showPwd ? 'text' : 'password'}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('account.passwordPlaceholder')}
                  leftAdornment={<Lock className="w-4 h-4" aria-hidden="true" />}
                  mobileOnlyLeftAdornment
                  className="rounded-2xl md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[40px]"
                  rightAdornment={
                    <button
                      type="button"
                      aria-label={
                        showPwd
                          ? t('admin.login.hidePasswordAria')
                          : t('admin.login.showPasswordAria')
                      }
                      onClick={() => setShowPwd((p) => !p)}
                      className="ax-mobile-tap-icon inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] cursor-pointer"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {showPwd ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  }
                />
              )}
            </Field>

            <Field label={t('account.branchLabel')}>
              {({ id }) => (
                <Select
                  id={id}
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className="rounded-2xl md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[40px]"
                >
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
                  className="rounded-2xl md:rounded-[var(--radius-element)]"
                />
              )}
            </Field>

            {submitError ? (
              <div
                role="alert"
                className="p-3 rounded-2xl md:rounded-[var(--radius-element)] flex items-start gap-2 text-[13px] font-medium"
                style={{
                  backgroundColor: 'var(--color-error-muted)',
                  color: 'var(--color-error)',
                  border: '1px solid var(--color-error)',
                }}
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={loading}
              disabled={isMaintenance}
              leftIcon={<UserPlus className="w-4 h-4" aria-hidden="true" />}
              className="rounded-full md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[42px]"
            >
              {t('account.submitRegister')}
            </Button>

            <div className="pt-2 text-center text-[13px]" style={{ color: 'var(--color-text-secondary)' }}>
              {t('account.haveAccountPrompt')}{' '}
              <Link
                to="/akun/masuk"
                className="inline-flex items-center min-h-[40px] px-1.5 font-bold underline"
                style={{ color: 'var(--color-text-accent)' }}
              >
                {t('account.signInBtn')}
              </Link>
            </div>
          </form>
        </Card>
      </div>
    </StorefrontShell>
  );
}
