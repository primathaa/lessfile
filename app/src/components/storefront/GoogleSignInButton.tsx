import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Skeleton, useTheme, useToast } from '@/components/ui';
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
const GIS_MIN_WIDTH = 200;
const GIS_MAX_WIDTH = 400;
const RESIZE_DEBOUNCE_MS = 150;
const RESIZE_MIN_DELTA_PX = 12;
const READY_FALLBACK_MS = 380;

let gisLoadPromise: Promise<void> | null = null;
let initializedClientId: string | null = null;
let activeCredentialHandler: ((response: GoogleCredentialResponse) => void) | null = null;

function clampGisWidth(rawWidth: number): number {
  return Math.max(GIS_MIN_WIDTH, Math.min(GIS_MAX_WIDTH, Math.floor(rawWidth)));
}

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

  const slotRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const lastRenderSigRef = useRef<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [btnWidth, setBtnWidth] = useState<number | null>(null);

  const branchRef = useRef(branch);
  branchRef.current = branch;

  const tRef = useRef(t);
  tRef.current = t;

  const onCredentialRef = useRef<(response: GoogleCredentialResponse) => void>(() => {});
  onCredentialRef.current = (response: GoogleCredentialResponse) => {
    const idToken = String(response.credential ?? '').trim();
    if (!idToken) return;
    setError(null);
    setSubmitting(true);

    void apiRequest<{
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
    })
      .then((res) => {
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
      })
      .catch((err: unknown) => {
        if (mountedRef.current) {
          setError(err instanceof ApiError ? err.message : t('common.networkError'));
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setSubmitting(false);
        }
      });
  };

  // Keep module-level GIS callback trampoline pointing to latest mounted component ref
  useEffect(() => {
    mountedRef.current = true;
    const handler = (resp: GoogleCredentialResponse) => {
      onCredentialRef.current(resp);
    };
    activeCredentialHandler = handler;

    return () => {
      mountedRef.current = false;
      if (activeCredentialHandler === handler) {
        activeCredentialHandler = null;
      }
    };
  }, []);

  // Measure slot width synchronously before first paint + debounce ResizeObserver (~150ms, >=12px delta)
  useLayoutEffect(() => {
    if (!clientId || !slotRef.current) return;
    const el = slotRef.current;

    const commitWidth = (measuredRaw: number) => {
      if (measuredRaw <= 0) return;
      const clamped = clampGisWidth(measuredRaw);
      setBtnWidth((prev) => {
        if (prev === null) return clamped;
        return Math.abs(clamped - prev) >= RESIZE_MIN_DELTA_PX ? clamped : prev;
      });
    };

    const initialRect = el.getBoundingClientRect();
    const initialMeasured = initialRect.width || el.clientWidth;
    if (initialMeasured > 0) {
      commitWidth(initialMeasured);
    }

    if (typeof ResizeObserver === 'undefined') {
      if (initialMeasured <= 0) {
        commitWidth(280);
      }
      return;
    }

    let debounceTimer: number | null = null;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const nextWidth = entry ? entry.contentRect.width : el.clientWidth;
      if (nextWidth <= 0) return;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        commitWidth(nextWidth);
      }, RESIZE_DEBOUNCE_MS);
    });
    observer.observe(el);

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      observer.disconnect();
    };
  }, [clientId]);

  // Render GIS button cleanly: single initialize per clientId, deduped by signature, smooth fade-in
  useEffect(() => {
    if (!clientId || btnWidth === null) return;

    const gsiTheme: 'filled_black' | 'outline' = theme === 'Dark' ? 'filled_black' : 'outline';
    const gsiText: 'signup_with' | 'signin_with' = mode === 'signup' ? 'signup_with' : 'signin_with';
    const gsiLocale = locale === 'en' ? 'en' : 'id';
    const nextSig = `${gsiTheme}|${btnWidth}|${gsiText}|${gsiLocale}`;

    if (
      lastRenderSigRef.current === nextSig &&
      mountRef.current &&
      mountRef.current.childElementCount > 0
    ) {
      return;
    }

    let cancelled = false;
    let fallbackTimer: number | null = null;
    let attachedIframe: HTMLIFrameElement | null = null;

    const markReady = () => {
      if (cancelled) return;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      setReady(true);
    };

    setReady(false);
    setError(null);

    void loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !mountRef.current || !window.google?.accounts?.id) return;

        const gsi = window.google.accounts.id;
        if (initializedClientId !== clientId) {
          gsi.initialize({
            client_id: clientId,
            callback: (resp) => {
              activeCredentialHandler?.(resp);
            },
            ux_mode: 'popup',
          });
          initializedClientId = clientId;
        }

        const container = mountRef.current;
        container.replaceChildren();

        gsi.renderButton(container, {
          type: 'standard',
          theme: gsiTheme,
          size: 'large',
          text: gsiText,
          shape: 'pill',
          width: btnWidth,
          locale: gsiLocale,
        });

        lastRenderSigRef.current = nextSig;

        const iframe = container.querySelector('iframe');
        if (iframe) {
          iframe.style.colorScheme = 'light';
          iframe.style.background = 'transparent';
          attachedIframe = iframe;
          iframe.addEventListener('load', markReady, { once: true });
        }

        fallbackTimer = window.setTimeout(markReady, READY_FALLBACK_MS);
      })
      .catch(() => {
        if (!cancelled) {
          lastRenderSigRef.current = null;
          setReady(false);
          setError(tRef.current('account.googleLoadError'));
        }
      });

    return () => {
      cancelled = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
      }
      if (attachedIframe) {
        attachedIframe.removeEventListener('load', markReady);
      }
    };
  }, [btnWidth, clientId, locale, mode, theme]);

  // Clear DOM & render signature on unmount so StrictMode or fast navigation never leaves stale iframes
  useEffect(() => {
    const mountEl = mountRef.current;
    return () => {
      lastRenderSigRef.current = null;
      mountEl?.replaceChildren();
    };
  }, []);

  if (!clientId) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2.5 w-full">
      <div ref={slotRef} className="ax-gis-slot">
        {!ready && !error ? (
          <Skeleton
            className="absolute h-[40px] rounded-full pointer-events-none"
            style={{
              width: `${btnWidth ?? 280}px`,
              maxWidth: '100%',
            }}
          />
        ) : null}

        <div
          ref={mountRef}
          className={`ax-gis-mount ${
            !ready
              ? 'opacity-0 pointer-events-none'
              : disabled || submitting
                ? 'opacity-60 pointer-events-none'
                : 'opacity-100'
          }`}
          aria-busy={submitting || !ready}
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
