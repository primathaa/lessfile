import { apiRequest } from './api';
import { clearSwrCaches } from './swr';
import type { AdminAccount } from './types';

export const ADMIN_SESSION_KEY = 'lessfile.admin.session';
export const MEMBER_SESSION_KEY = 'lessfile.member.session';
export const ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export interface StoredAdminSession {
  token: string;
  admin: AdminAccount;
  expires_at: string;
}

export interface StoredMemberSession {
  token: string;
  expires_at: string;
}

const LEGACY_LOCAL_KEYS = [
  'lessfile_sheets_db_v1',
  'lessfile_admin_session',
  'lessfile_user_session',
  'lessfile_api_base',
];

export function cleanupLegacyStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of LEGACY_LOCAL_KEYS) {
      window.localStorage.removeItem(key);
    }
    const extra: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && (k.startsWith('lessfile_cache_v2::') || k.startsWith('lessfile_wasm_'))) {
        extra.push(k);
      }
    }
    for (const k of extra) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function restoreSpaRedirect(): void {
  if (typeof window === 'undefined') return;
  try {
    const target = window.sessionStorage.getItem('lessfile.spa.redirect');
    if (!target) return;
    window.sessionStorage.removeItem('lessfile.spa.redirect');
    if (target.startsWith('/lessfile/') && !target.startsWith('//')) {
      window.history.replaceState(null, '', target);
    }
  } catch {
    // Ignore sessionStorage read errors
  }
}

/* ========================== Admin Session (sessionStorage ONLY) ========================== */

export function readAdminSession(): StoredAdminSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ADMIN_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAdminSession;
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token.startsWith('lfs_')) {
      window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
      return null;
    }
    if (parsed.expires_at) {
      const expMs = Date.parse(parsed.expires_at);
      if (Number.isFinite(expMs) && expMs <= Date.now()) {
        window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveAdminSession(session: StoredAdminSession): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(session));
}

export function clearAdminSessionLocal(): void {
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  clearSwrCaches('admin');
}

export async function logoutAdminSession(): Promise<{ networkFailed: boolean }> {
  const current = readAdminSession();
  let networkFailed = false;
  if (current?.token) {
    try {
      await apiRequest('/auth/logout', {
        method: 'POST',
        token: current.token,
        timeoutMs: 5000,
        skipRetry: true,
      });
    } catch {
      networkFailed = true;
    }
  }
  clearAdminSessionLocal();
  return { networkFailed };
}

/* ========================== Member Session (opaque token in localStorage, 0 PII) ========================== */

const memberAuthSubscribers = new Set<() => void>();

function notifyMemberAuth(): void {
  for (const fn of memberAuthSubscribers) {
    fn();
  }
}

export function subscribeMemberSession(fn: () => void): () => void {
  memberAuthSubscribers.add(fn);
  return () => {
    memberAuthSubscribers.delete(fn);
  };
}

export function readMemberSession(): StoredMemberSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MEMBER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredMemberSession;
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token.startsWith('lfs_')) {
      window.localStorage.removeItem(MEMBER_SESSION_KEY);
      return null;
    }
    if (parsed.expires_at) {
      const expMs = Date.parse(parsed.expires_at);
      if (Number.isFinite(expMs) && expMs <= Date.now()) {
        window.localStorage.removeItem(MEMBER_SESSION_KEY);
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveMemberSession(session: StoredMemberSession): void {
  if (typeof window === 'undefined') return;
  // Strictly store opaque token + expiry only (zero PII in localStorage)
  const sanitized: StoredMemberSession = {
    token: session.token,
    expires_at: session.expires_at,
  };
  window.localStorage.setItem(MEMBER_SESSION_KEY, JSON.stringify(sanitized));
  clearSwrCaches('member');
  notifyMemberAuth();
}

export function clearMemberSessionLocal(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(MEMBER_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  clearSwrCaches('member');
  notifyMemberAuth();
}

export async function logoutMemberSession(): Promise<{ networkFailed: boolean }> {
  const current = readMemberSession();
  let networkFailed = false;
  if (current?.token) {
    try {
      await apiRequest('/auth/logout', {
        method: 'POST',
        token: current.token,
        timeoutMs: 5000,
        skipRetry: true,
      });
    } catch {
      networkFailed = true;
    }
  }
  clearMemberSessionLocal();
  return { networkFailed };
}
