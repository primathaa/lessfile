import React, {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest, onApiUnauthorized } from './api';
import {
  ADMIN_IDLE_TIMEOUT_MS,
  clearAdminSessionLocal,
  logoutAdminSession,
  readAdminSession,
  saveAdminSession,
  type StoredAdminSession,
} from './auth';
import type { AdminAccount } from './types';

export interface AdminAuthContextValue {
  session: StoredAdminSession | null;
  admin: AdminAccount | null;
  token: string | null;
  isOwner: boolean;
  isVerifying: boolean;
  establishSession: (next: StoredAdminSession) => void;
  updateAdminAccount: (nextAdmin: AdminAccount) => void;
  signOut: (reason?: 'manual' | 'idle' | 'expired' | 'password_changed') => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const [session, setSessionState] = useState<StoredAdminSession | null>(() => readAdminSession());
  const [isVerifying, setIsVerifying] = useState<boolean>(() => Boolean(readAdminSession()));
  const signingOutRef = useRef(false);

  const establishSession = useCallback((next: StoredAdminSession) => {
    saveAdminSession(next);
    setSessionState(next);
    setIsVerifying(false);
  }, []);

  const updateAdminAccount = useCallback((nextAdmin: AdminAccount) => {
    setSessionState((prev) => {
      if (!prev) return prev;
      const updated: StoredAdminSession = { ...prev, admin: nextAdmin };
      saveAdminSession(updated);
      return updated;
    });
  }, []);

  const signOut = useCallback(
    async (reason: 'manual' | 'idle' | 'expired' | 'password_changed' = 'manual') => {
      if (signingOutRef.current) return;
      signingOutRef.current = true;
      try {
        if (reason === 'manual' || reason === 'idle') {
          await logoutAdminSession();
        } else {
          clearAdminSessionLocal();
        }
        const query =
          reason === 'idle'
            ? '?reason=idle'
            : reason === 'expired'
              ? '?reason=expired'
              : reason === 'password_changed'
                ? '?reason=password_changed'
                : '';
        navigate(`/admin${query}`, { replace: true });
        startTransition(() => {
          setSessionState(null);
        });
      } finally {
        signingOutRef.current = false;
      }
    },
    [navigate],
  );

  // Verify stored admin session with backend on initial boot
  useEffect(() => {
    const initial = readAdminSession();
    if (!initial) {
      setIsVerifying(false);
      return;
    }
    let cancelled = false;
    setIsVerifying(true);
    apiRequest<{ admin: AdminAccount; expires_at: string }>('/auth/session', {
      method: 'GET',
      token: initial.token,
      authScope: 'admin',
    })
      .then((res) => {
        if (cancelled) return;
        const refreshed: StoredAdminSession = {
          token: initial.token,
          admin: res.admin,
          expires_at: res.expires_at || initial.expires_at,
        };
        saveAdminSession(refreshed);
        setSessionState(refreshed);
      })
      .catch(() => {
        if (cancelled) return;
        clearAdminSessionLocal();
        setSessionState(null);
      })
      .finally(() => {
        if (!cancelled) setIsVerifying(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Global 401 listener (zero local fallback)
  useEffect(() => {
    return onApiUnauthorized((scope) => {
      if (scope === 'admin') {
        clearAdminSessionLocal();
        navigate('/admin?reason=expired', { replace: true });
        startTransition(() => {
          setSessionState(null);
        });
      }
    });
  }, [navigate]);

  // 30-minute user-activity idle monitor (PRD 11.2)
  useEffect(() => {
    if (!session?.token) return;

    let lastActivityAt = Date.now();
    let lastThrottleAt = 0;

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastThrottleAt < 1000) return;
      lastThrottleAt = now;
      lastActivityAt = now;
    };

    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    for (const ev of events) {
      window.addEventListener(ev, recordActivity, { passive: true });
    }

    const timer = window.setInterval(() => {
      const expMs = session.expires_at ? Date.parse(session.expires_at) : Infinity;
      if (Number.isFinite(expMs) && expMs <= Date.now()) {
        void signOut('expired');
        return;
      }
      if (Date.now() - lastActivityAt >= ADMIN_IDLE_TIMEOUT_MS) {
        void signOut('idle');
      }
    }, 15_000);

    return () => {
      window.clearInterval(timer);
      for (const ev of events) {
        window.removeEventListener(ev, recordActivity);
      }
    };
  }, [session?.expires_at, session?.token, signOut]);

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      session,
      admin: session?.admin ?? null,
      token: session?.token ?? null,
      isOwner: session?.admin?.role === 'owner',
      isVerifying,
      establishSession,
      updateAdminAccount,
      signOut,
    }),
    [session, isVerifying, establishSession, updateAdminAccount, signOut],
  );

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used within AdminAuthProvider');
  }
  return ctx;
}
