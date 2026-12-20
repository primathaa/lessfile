import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Eye, EyeOff, LogIn, Moon, Sun } from 'lucide-react';
import {
  Button,
  Field,
  IconButton,
  Input,
  LoginSplit,
  SegmentedControl,
  useTheme,
} from '@/components/ui';
import { useAdminAuth } from '@/lib/admin-auth-context';
import { ApiError, apiRequest } from '@/lib/api';
import { validateEmail } from '@/lib/format';
import { useI18n, type Locale } from '@/lib/i18n';
import type { AdminAccount } from '@/lib/types';

export function AdminLoginPage() {
  const { t, locale, setLocale } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { session, isVerifying, establishSession } = useAdminAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [authError, setAuthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loginSucceeded, setLoginSucceeded] = useState(false);

  if (typeof document !== 'undefined') {
    document.title = t('admin.login.pageTitle');
  }

  useEffect(() => {
    if (!isVerifying && session && !loginSucceeded) {
      navigate('/admin/dashboard', { replace: true });
    }
  }, [isVerifying, loginSucceeded, navigate, session]);

  const reasonParam = searchParams.get('reason');
  const reasonBanner =
    reasonParam === 'idle'
      ? t('admin.idleExpired')
      : reasonParam === 'expired'
        ? t('admin.sessionExpired')
        : reasonParam === 'password_changed'
          ? t('admin.pengaturan.pwdChangedRelogin')
          : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const nextErrs: { email?: string; password?: string } = {};
    const cleanEmail = validateEmail(email);
    if (!cleanEmail) {
      nextErrs.email = t('admin.login.validationEmail');
    }
    if (!password) {
      nextErrs.password = t('admin.login.validationPassword');
    }
    setFieldErrors(nextErrs);
    if (Object.keys(nextErrs).length > 0 || !cleanEmail) {
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{
        token: string;
        admin: AdminAccount;
        expires_at: string;
      }>('/auth/login', {
        method: 'POST',
        authScope: 'public',
        body: {
          email: cleanEmail,
          password,
        },
      });

      setLoginSucceeded(true);
      establishSession({
        token: res.token,
        admin: res.admin,
        expires_at: res.expires_at,
      });

      window.setTimeout(() => {
        navigate('/admin/dashboard', { replace: true });
      }, 700);
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : t('common.networkError'));
    } finally {
      setSubmitting(false);
    }
  };

  const logoSrc = `${import.meta.env.BASE_URL}img/lessfille-logo.jpg`;

  return (
    <div
      className="ax-min-h-dvh flex flex-col justify-between px-3 sm:px-6 py-5"
      style={{ backgroundColor: 'var(--color-bg-body)' }}
    >
      <header className="w-full max-w-[1000px] mx-auto flex items-center justify-between gap-2 mb-4 min-w-0">
        <a
          href={import.meta.env.BASE_URL}
          className="inline-flex items-center gap-1.5 min-h-[40px] min-w-0 overflow-hidden px-2.5 rounded-[var(--radius-element)] text-[13px] font-semibold no-underline"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{t('admin.login.backToStorefront')}</span>
        </a>

        <div className="flex items-center gap-2 shrink-0">
          <SegmentedControl<Locale>
            ariaLabel={t('lang.label')}
            size="sm"
            value={locale}
            onChange={setLocale}
            options={[
              { value: 'id', label: t('lang.shortId') },
              { value: 'en', label: t('lang.shortEn') },
            ]}
          />
          <IconButton
            aria-label={t('theme.toggleAria')}
            variant="outline"
            onClick={toggleTheme}
          >
            {theme === 'Dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </IconButton>
        </div>
      </header>

      <main className="w-full my-auto">
        <LoginSplit
          badgeText={t('admin.panelBadge')}
          title={t('admin.login.title')}
          subtitle={t('admin.login.subtitle')}
          visualTitle={t('admin.login.visualTitle')}
          visualSubtitle={t('admin.login.visualSubtitle')}
          visualPoints={[
            t('admin.login.point1'),
            t('admin.login.point2'),
            t('admin.login.point3'),
          ]}
          logoSrc={logoSrc}
          logoAlt={t('admin.brandTitle')}
          isSuccess={loginSucceeded}
          successTitle={t('admin.login.successTitle')}
          successDescription={t('admin.login.successDesc')}
        >
          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-3.5">
            {reasonBanner && !authError ? (
              <div
                role="alert"
                className="p-3 rounded-[var(--radius-element)] flex items-start gap-2 text-[13px] font-medium"
                style={{
                  backgroundColor: 'var(--color-warning-muted)',
                  color: 'var(--color-warning)',
                  border: '1px solid var(--color-warning)',
                }}
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{reasonBanner}</span>
              </div>
            ) : null}

            <Field label={t('admin.login.emailLabel')} required error={fieldErrors.email}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="email"
                  autoComplete="email"
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, email: undefined }));
                  }}
                  placeholder={t('admin.login.emailPlaceholder')}
                />
              )}
            </Field>

            <Field label={t('admin.login.passwordLabel')} required error={fieldErrors.password}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }}
                  placeholder={t('admin.login.passwordPlaceholder')}
                  rightAdornment={
                    <button
                      type="button"
                      aria-label={
                        showPwd
                          ? t('admin.login.hidePasswordAria')
                          : t('admin.login.showPasswordAria')
                      }
                      onClick={() => setShowPwd((prev) => !prev)}
                      className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] cursor-pointer"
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

            {authError ? (
              <div
                role="alert"
                className="p-3 rounded-[var(--radius-element)] flex items-start gap-2 text-[13px] font-medium"
                style={{
                  backgroundColor: 'var(--color-error-muted)',
                  color: 'var(--color-error)',
                  border: '1px solid var(--color-error)',
                }}
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{authError}</span>
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              fullWidth
              loading={submitting}
              leftIcon={<LogIn className="w-4 h-4" aria-hidden="true" />}
            >
              {t('admin.login.submitBtn')}
            </Button>
          </form>
        </LoginSplit>
      </main>

      <footer
        className="w-full max-w-[1000px] mx-auto mt-6 text-center text-[12px]"
        style={{ color: 'var(--color-text-secondary)' }}
      >
        © {new Date().getFullYear()} Chicken LessFille Solo
      </footer>
    </div>
  );
}
