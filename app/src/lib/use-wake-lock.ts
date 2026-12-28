import { useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
}

interface WakeLockApiLike {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>;
}

function getWakeLockApi(): WakeLockApiLike | null {
  if (typeof navigator === 'undefined') return null;
  const candidate = (navigator as unknown as { wakeLock?: WakeLockApiLike }).wakeLock;
  if (!candidate || typeof candidate.request !== 'function') return null;
  return candidate;
}

export interface WakeLockState {
  supported: boolean;
  active: boolean;
}

/**
 * Keeps the tablet/mobile screen awake during active cashier shifts using
 * the Screen Wake Lock API, re-acquiring automatically on visibilitychange.
 */
export function useWakeLock(enabled: boolean): WakeLockState {
  const supported = getWakeLockApi() !== null;

  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  useEffect(() => {
    if (!supported || !enabled) {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      if (current && !current.released) {
        void current.release().catch(() => {});
      }
      setActive(false);
      return;
    }

    let cancelled = false;

    const releaseHandler = () => {
      if (!cancelled) {
        setActive(false);
      }
    };

    const requestLock = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      const wakeLockApi = getWakeLockApi();
      if (!wakeLockApi) return;
      try {
        if (sentinelRef.current && !sentinelRef.current.released) {
          setActive(true);
          return;
        }
        const sentinel = await wakeLockApi.request('screen');
        if (cancelled) {
          void sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
        sentinel.addEventListener('release', releaseHandler);
        setActive(true);
      } catch {
        if (!cancelled) {
          setActive(false);
        }
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestLock();
      }
    };

    void requestLock();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      const current = sentinelRef.current;
      sentinelRef.current = null;
      if (current) {
        current.removeEventListener?.('release', releaseHandler);
        if (!current.released) {
          void current.release().catch(() => {});
        }
      }
      setActive(false);
    };
  }, [enabled, supported]);

  return { supported, active };
}
