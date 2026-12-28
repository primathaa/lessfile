import { useCallback, useEffect, useRef, useState } from 'react';

export interface SwrPolicy {
  freshMs: number;
  staleMs: number;
  persistPublicSessionStorage?: boolean;
}

export const SWR_POLICIES = {
  products: { freshMs: 45_000, staleMs: 300_000, persistPublicSessionStorage: true },
  settings: { freshMs: 60_000, staleMs: 300_000, persistPublicSessionStorage: true },
  outletsStatus: { freshMs: 20_000, staleMs: 180_000, persistPublicSessionStorage: true },
  announcementsGuest: { freshMs: 30_000, staleMs: 180_000, persistPublicSessionStorage: true },
  announcementsMember: { freshMs: 30_000, staleMs: 180_000, persistPublicSessionStorage: false },
  adminProducts: { freshMs: 45_000, staleMs: 300_000, persistPublicSessionStorage: false },
  adminTransactions: { freshMs: 30_000, staleMs: 180_000, persistPublicSessionStorage: false },
  adminUsers: { freshMs: 45_000, staleMs: 300_000, persistPublicSessionStorage: false },
  adminSchedules: { freshMs: 45_000, staleMs: 300_000, persistPublicSessionStorage: false },
  adminAnnouncements: { freshMs: 30_000, staleMs: 180_000, persistPublicSessionStorage: false },
  adminSettings: { freshMs: 60_000, staleMs: 300_000, persistPublicSessionStorage: false },
  adminAudit: { freshMs: 20_000, staleMs: 120_000, persistPublicSessionStorage: false },
  session: { freshMs: 60_000, staleMs: 60_000, persistPublicSessionStorage: false },
} as const satisfies Record<string, SwrPolicy>;

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const PUBLIC_CACHE_PREFIX = 'lessfile.cache.v2.';
const memoryCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();
const keySubscribers = new Map<string, Set<() => void>>();

function notifySubscribers(key: string): void {
  const subs = keySubscribers.get(key);
  if (!subs) return;
  for (const fn of subs) {
    fn();
  }
}

function subscribeKey(key: string, fn: () => void): () => void {
  let subs = keySubscribers.get(key);
  if (!subs) {
    subs = new Set();
    keySubscribers.set(key, subs);
  }
  subs.add(fn);
  return () => {
    subs?.delete(fn);
  };
}

function readCachedEntry<T>(key: string, policy: SwrPolicy): CacheEntry<T> | null {
  const mem = memoryCache.get(key) as CacheEntry<T> | undefined;
  if (mem) {
    if (Date.now() - mem.fetchedAt <= policy.staleMs) {
      return mem;
    }
    memoryCache.delete(key);
  }

  if (policy.persistPublicSessionStorage && typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(`${PUBLIC_CACHE_PREFIX}${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as CacheEntry<T>;
        if (parsed && typeof parsed.fetchedAt === 'number') {
          if (Date.now() - parsed.fetchedAt <= policy.staleMs) {
            memoryCache.set(key, parsed as CacheEntry<unknown>);
            return parsed;
          }
          window.sessionStorage.removeItem(`${PUBLIC_CACHE_PREFIX}${key}`);
        }
      }
    } catch {
      // Ignore storage read issues
    }
  }

  return null;
}

export function writeSwrCache<T>(key: string, data: T, policy: SwrPolicy): void {
  const entry: CacheEntry<T> = { data, fetchedAt: Date.now() };
  memoryCache.set(key, entry as CacheEntry<unknown>);

  if (policy.persistPublicSessionStorage && typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(`${PUBLIC_CACHE_PREFIX}${key}`, JSON.stringify(entry));
    } catch {
      // Ignore quota errors
    }
  }

  notifySubscribers(key);
}

export function readSwrSnapshot<T>(key: string, policy: SwrPolicy): T | undefined {
  return readCachedEntry<T>(key, policy)?.data;
}

export function invalidateSwrKey(key: string): void {
  memoryCache.delete(key);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(`${PUBLIC_CACHE_PREFIX}${key}`);
    } catch {
      // Ignore storage errors
    }
  }
  notifySubscribers(key);
}

export function clearSwrCaches(scope: 'all' | 'admin' | 'member' = 'all'): void {
  if (scope === 'all') {
    memoryCache.clear();
    inflightRequests.clear();
    if (typeof window !== 'undefined') {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.sessionStorage.length; i++) {
          const k = window.sessionStorage.key(i);
          if (k && k.startsWith(PUBLIC_CACHE_PREFIX)) {
            keysToRemove.push(k);
          }
        }
        for (const k of keysToRemove) {
          window.sessionStorage.removeItem(k);
        }
      } catch {
        // Ignore storage errors
      }
    }
    for (const key of keySubscribers.keys()) {
      notifySubscribers(key);
    }
    return;
  }

  const prefix = scope === 'admin' ? 'admin:' : 'member:';
  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
      notifySubscribers(key);
    }
  }
}

export function fetchWithCoalescing<T>(
  key: string,
  fetcher: () => Promise<T>,
  policy: SwrPolicy,
  force = false,
): Promise<T> {
  if (!force) {
    const cached = readCachedEntry<T>(key, policy);
    if (cached && Date.now() - cached.fetchedAt <= policy.freshMs) {
      return Promise.resolve(cached.data);
    }
  }

  const existing = inflightRequests.get(key) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }

  const promise = fetcher()
    .then((result) => {
      writeSwrCache(key, result, policy);
      return result;
    })
    .finally(() => {
      inflightRequests.delete(key);
    });

  inflightRequests.set(key, promise as Promise<unknown>);
  return promise;
}

export interface UseSwrResult<T> {
  data: T | undefined;
  error: Error | null;
  isLoading: boolean;
  isValidating: boolean;
  refresh: (force?: boolean) => Promise<T | undefined>;
  mutate: (nextData: T) => void;
}

export function useSwrQuery<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  policy: SwrPolicy,
): UseSwrResult<T> {
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const [data, setData] = useState<T | undefined>(() =>
    key ? readCachedEntry<T>(key, policy)?.data : undefined,
  );
  const [error, setError] = useState<Error | null>(null);
  const [isValidating, setIsValidating] = useState<boolean>(false);

  useEffect(() => {
    if (!key) {
      setData(undefined);
      setError(null);
      return;
    }
    const snap = readCachedEntry<T>(key, policy);
    setData(snap?.data);

    return subscribeKey(key, () => {
      const updated = readCachedEntry<T>(key, policy);
      setData(updated?.data);
    });
  }, [key, policy]);

  const refresh = useCallback(
    async (force = true): Promise<T | undefined> => {
      if (!key) return undefined;
      setIsValidating(true);
      setError(null);
      try {
        const res = await fetchWithCoalescing<T>(key, () => fetcherRef.current(), policy, force);
        setData(res);
        return res;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to load data'));
        return undefined;
      } finally {
        setIsValidating(false);
      }
    },
    [key, policy],
  );

  useEffect(() => {
    if (!key) return;
    const cached = readCachedEntry<T>(key, policy);
    if (!cached) {
      void refresh(true);
    } else if (Date.now() - cached.fetchedAt > policy.freshMs) {
      void refresh(true);
    }
  }, [key, policy, refresh]);

  const mutate = useCallback(
    (nextData: T) => {
      if (!key) return;
      writeSwrCache(key, nextData, policy);
      setData(nextData);
    },
    [key, policy],
  );

  return {
    data,
    error,
    isLoading: Boolean(key) && data === undefined && (isValidating || error === null),
    isValidating,
    refresh,
    mutate,
  };
}
