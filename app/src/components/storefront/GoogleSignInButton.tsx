import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import { useTheme, useToast } from '@/components/ui';
import { ApiError, apiRequest } from '@/lib/api';
import { saveMemberSession } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useStorefrontData } from '@/lib/storefront-data';
import type { MemberUser } from '@/lib/types';

interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
}

interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  ux_mode?: 'popup' | 'redirect';
  auto_select?: boolean;
  context?: 'signin' | 'signup' | 'use';
}

interface GoogleButtonConfiguration {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  width?: number;
  locale?: string;
}

interface GoogleIdentityGlobal {
  accounts?: {
    id?: {
      initialize: (config: GoogleIdConfiguration) => void;
      renderButton: (parent: HTMLElement, options: GoogleButtonConfiguration) => void;
      cancel?: () => void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentityGlobal;
  }
}

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
let gisLoadPromise: Promise<void> | null = null;

export function getConfiguredGoogleClientId(): string {
  return String(import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
}

export function isGoogleLoginConfigured(): boolean {
  return getConfiguredGoogleClientId().length >= 12;
}

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('No browser DOM'));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`,
    );
    if (existing) {
      if (window.google?.accounts?.id) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisLoadPromise = null;
          reject(new Error('Failed to load Google Identity Services'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.id) {
        resolve();
      } else {
        gisLoadPromise = null;
        reject(new Error('Google Identity API unavailable'));
      }
    };
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

interface GoogleSignInButtonProps {
  mode: 'signin' | 'signup';
  disabled?: boolean;
  branch?: string;
}

export function GoogleSignInButton({ mode, disabled, branch }: GoogleSignInButtonProps) {
  const clientId = getConfiguredGoogleClientId();
  const { t, locale } = useI18n();
  const { theme } = useTheme();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const { setMemberUserOptimistic, refreshAnnouncements } = useStorefrontData();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [btnWidth, setBtnWidth] = useState<number>(280);

  const branchRef = useRef(branch);
  branchRef.current = branch;

  useEffect(() => {
    if (!clientId || !containerRef.current) return;
    const el = containerRef.current;

    const updateWidth = () => {
      const measured = Math.floor(el.clientWidth || 280);
      setBtnWidth(Math.max(200, Math.min(400, measured)));
    };
    updateWidth();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [clientId]);

  useEffect(() => {
    if (!clientId || disabled) return;
    let cancelled = false;

    const handleCredential = async (response: GoogleCredentialResponse) => {
      const idToken = String(response.credential ?? '').trim();
      if (!idToken) return;
      setError(null);
      setSubmitting(true);
      try {
        const res = await apiRequest<{
          token: string;
          user: MemberUser;
          expires_at: string;
          is_new_user?: boolean;
          needs_phone?: boolean;
        }>('/auth/user/google', {
          method: 'POST',
          authScope: 'public',
          body: {
            id_token: idToken,
            branch: branchRef.current?.trim() ?? '',
          },
        });
        saveMemberSession({ token: res.token, expires_at: res.expires_at });
        setMemberUserOptimistic(res.user);
        void refreshAnnouncements();
        pushToast(
          res.is_new_user
            ? t('account.googleNewSuccess', { name: res.user.name })
            : t('account.loginSuccess', { name: res.user.name }),
          'success',
        );
        navigate('/akun', {
          replace: true,
          state: { needsPhone: Boolean(res.needs_phone) },
        });
      } catch (err) {
        setError(err instanceof ApiError ? err.message : t('common.networkError'));
      } finally {
        if (!cancelled) setSubmitting(false);
      }
    };

    void loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.google?.accounts?.id) return;
        const gsi = window.google.accounts.id;
        gsi.initialize({
          client_id: clientId,
          callback: (resp) => {
            void handleCredential(resp);
          },
          ux_mode: 'popup',
          context: mode === 'signup' ? 'signup' : 'signin',
        });
        containerRef.current.innerHTML = '';
        gsi.renderButton(containerRef.current, {
          type: 'standard',
          theme: theme === 'Dark' ? 'filled_black' : 'outline',
          size: 'large',
          text: mode === 'signup' ? 'signup_with' : 'signin_with',
          shape: 'pill',
          width: btnWidth,
          locale: locale === 'en' ? 'en' : 'id',
        });
      })
      .catch(() => {
        if (!cancelled) {
          setError(t('account.googleLoadError'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    btnWidth,
    clientId,
    disabled,
    locale,
    mode,
    navigate,
    pushToast,
    refreshAnnouncements,
    setMemberUserOptimistic,
    t,
    theme,
  ]);

  if (!clientId) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2.5 w-full">
      <div className="relative flex justify-center w-full min-h-[44px]">
        <div
          ref={containerRef}
          className={`flex justify-center w-full overflow-hidden ${disabled || submitting ? 'opacity-60 pointer-events-none' : ''}`}
          aria-busy={submitting}
        />
        {submitting ? (
          <div
            className="absolute inset-0 flex items-center justify-center gap-2 rounded-full text-[13px] font-semibold"
            style={{
              backgroundColor: 'var(--color-bg-card)',
              color: 'var(--color-text-primary)',
            }}
          >
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>{t('account.googleSigningIn')}</span>
          </div>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="p-2.5 rounded-2xl md:rounded-[var(--radius-element)] flex items-start gap-2 text-[12px] font-medium"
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
    </div>
  );
}
