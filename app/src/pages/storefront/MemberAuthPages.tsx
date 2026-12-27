import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  AtSign,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  Phone,
  RefreshCw,
  User,
  UserPlus,
} from 'lucide-react';
import {
  GoogleSignInButton,
  isGoogleLoginConfigured,
} from '@/components/storefront/GoogleSignInButton';
import { StorefrontShell } from '@/components/storefront/StorefrontShell';
import { Badge, Button, Card, Field, Input, Select, Textarea, useToast } from '@/components/ui';
import { ApiError, apiRequest } from '@/lib/api';
import { saveMemberSession } from '@/lib/auth';
import { normalizePhone, validateEmail, validateUsername } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useStorefrontData } from '@/lib/storefront-data';
import type { MemberUser } from '@/lib/types';

function AuthDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 my-1" aria-hidden="true">
      <span className="flex-1 h-px" style={{ backgroundColor: 'var(--color-border-subtle)' }} />
      <span
        className="text-[12px] font-semibold uppercase tracking-wide shrink-0"
        style={{ color: 'var(--color-text-muted)' }}
      >
        {label}
      </span>
      <span className="flex-1 h-px" style={{ backgroundColor: 'var(--color-border-subtle)' }} />
    </div>
  );
}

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
  const hasGoogle = isGoogleLoginConfigured();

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
          <div className="flex flex-col gap-4 md:gap-3.5">
            {hasGoogle ? (
              <>
                <GoogleSignInButton mode="signin" />
                <AuthDivider label={t('account.orUseEmail')} />
              </>
            ) : null}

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
          </div>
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

  const [step, setStep] = useState<'form' | 'otp'>('form');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [branch, setBranch] = useState('');
  const [address, setAddress] = useState('');
  const [showPwd, setShowPwd] = useState(false);

  const [otpCode, setOtpCode] = useState('');
  const [cooldownSec, setCooldownSec] = useState(0);
  const [remainingSends, setRemainingSends] = useState<number | null>(null);
  const [resending, setResending] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const otpInputRef = useRef<HTMLInputElement | null>(null);
  const hasGoogle = isGoogleLoginConfigured();

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSec]);

  useEffect(() => {
    if (step === 'otp') {
      const id = window.setTimeout(() => {
        otpInputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(id);
    }
  }, [step]);

  const branches =
    business && business.branches.length > 0
      ? business.branches.map((b) => b.name)
      : ['Solo Baru / Pabelan', 'UNS / Kentingan', 'Kota Barat / Manahan'];

  const validateStep1 = (): { cleanUser: string; cleanEmail: string } | null => {
    const errs: Record<string, string> = {};
    if (name.trim().length < 2) errs.name = t('account.errRequired');
    const cleanUser = validateUsername(username);
    if (!cleanUser) errs.username = t('account.errUsername');
    const cleanEmail = validateEmail(email);
    if (!cleanEmail) errs.email = t('account.errEmail');
    if (phone.trim() && !normalizePhone(phone)) errs.phone = t('account.errPhone');
    if (password.length < 8) errs.password = t('account.errPasswordLen');

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0 || !cleanUser || !cleanEmail) return null;
    return { cleanUser, cleanEmail };
  };

  const requestOtp = async (isResend: boolean) => {
    setSubmitError(null);
    const validated = validateStep1();
    if (!validated) return;

    if (isResend) {
      setResending(true);
    } else {
      setLoading(true);
    }

    try {
      const res = await apiRequest<{
        sent: boolean;
        expires_in_sec: number;
        cooldown_sec: number;
        remaining_sends: number;
      }>('/auth/user/register/request-otp', {
        method: 'POST',
        authScope: 'public',
        body: {
          name: name.trim(),
          username: validated.cleanUser,
          email: validated.cleanEmail,
          phone: phone.trim() ? normalizePhone(phone) : '',
          password,
        },
      });
      setCooldownSec(Math.max(0, Number(res.cooldown_sec) || 60));
      setRemainingSends(typeof res.remaining_sends === 'number' ? res.remaining_sends : null);
      setOtpCode('');
      setStep('otp');
      pushToast(t('account.otpSentToast'), 'success');
    } catch (err) {
      if (err instanceof ApiError) {
        setSubmitError(err.message);
        const meta = err.details?.meta as { retry_after_sec?: number } | undefined;
        if (err.code === 429 && meta && typeof meta.retry_after_sec === 'number' && meta.retry_after_sec > 0) {
          setCooldownSec(Math.ceil(meta.retry_after_sec));
        }
      } else {
        setSubmitError(t('common.networkError'));
      }
    } finally {
      setLoading(false);
      setResending(false);
    }
  };

  const handleRequestOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await requestOtp(false);
  };

  const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const validated = validateStep1();
    if (!validated) {
      setStep('form');
      return;
    }

    const cleanOtp = otpCode.replace(/\D/g, '').trim();
    if (cleanOtp.length !== 6) {
      setSubmitError(t('account.otpErrFormat'));
      return;
    }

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
          username: validated.cleanUser,
          email: validated.cleanEmail,
          phone: phone.trim() ? normalizePhone(phone) : '',
          password,
          branch: branch.trim(),
          address: address.trim(),
          otp_code: cleanOtp,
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
            {step === 'otp' ? t('account.otpStepTitle') : t('account.registerTitle')}
          </h1>
          <p className="text-[13px] m-0 mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            {step === 'otp'
              ? t('account.otpStepSubtitle', { email: email.trim().toLowerCase() })
              : t('account.registerSubtitle')}
          </p>
        </div>

        <Card className="rounded-3xl md:rounded-[var(--radius-container)] p-5 md:p-4">
          {step === 'form' ? (
            <div className="flex flex-col gap-4 md:gap-3.5">
              {hasGoogle ? (
                <>
                  <GoogleSignInButton mode="signup" disabled={isMaintenance} branch={branch} />
                  <AuthDivider label={t('account.orUseEmail')} />
                </>
              ) : null}

              <form onSubmit={(e) => void handleRequestOtpSubmit(e)} noValidate className="flex flex-col gap-4 md:gap-3.5">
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
                  leftIcon={<Mail className="w-4 h-4" aria-hidden="true" />}
                  className="rounded-full md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[42px]"
                >
                  {t('account.sendOtpBtn')}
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
            </div>
          ) : (
            <form onSubmit={(e) => void handleVerifyOtpSubmit(e)} noValidate className="flex flex-col gap-4">
              <div
                className="p-3 rounded-2xl md:rounded-[var(--radius-element)] flex items-center justify-between gap-2 flex-wrap"
                style={{
                  backgroundColor: 'var(--color-bg-muted)',
                  border: '1px solid var(--color-border-subtle)',
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Mail className="w-4 h-4 shrink-0" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
                  <span className="text-[13px] font-semibold truncate">{email.trim().toLowerCase()}</span>
                </div>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  leftIcon={<ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                  onClick={() => {
                    setSubmitError(null);
                    setStep('form');
                  }}
                >
                  {t('account.otpChangeEmailBtn')}
                </Button>
              </div>

              <Field label={t('account.otpInputLabel')} required>
                {({ id }) => (
                  <Input
                    ref={otpInputRef}
                    id={id}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder={t('account.otpInputPlaceholder')}
                    leftAdornment={<KeyRound className="w-4 h-4" aria-hidden="true" />}
                    className="ax-tabular text-center text-[20px] font-extrabold tracking-[0.35em] rounded-2xl md:rounded-[var(--radius-element)] min-h-[52px]"
                  />
                )}
              </Field>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[12px]" style={{ color: 'var(--color-text-secondary)' }}>
                  {remainingSends !== null
                    ? t('account.otpRemainingSends', { count: remainingSends })
                    : ''}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={resending}
                  disabled={cooldownSec > 0 || (remainingSends !== null && remainingSends <= 0)}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
                  onClick={() => void requestOtp(true)}
                >
                  {cooldownSec > 0
                    ? t('account.otpResendCountdown', { sec: cooldownSec })
                    : t('account.otpResendBtn')}
                </Button>
              </div>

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
                disabled={isMaintenance || otpCode.length < 6}
                leftIcon={<UserPlus className="w-4 h-4" aria-hidden="true" />}
                className="rounded-full md:rounded-[var(--radius-element)] min-h-[48px] md:min-h-[42px]"
              >
                {t('account.verifyOtpBtn')}
              </Button>
            </form>
          )}
        </Card>
      </div>
    </StorefrontShell>
  );
}
