import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { getAstryxExitDurationMs, type PresenceState } from '@/lib/use-presence';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

interface ToastRecord extends ToastItem {
  state: PresenceState;
}

interface ToastContextValue {
  pushToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({
  children,
  placement = 'storefront',
  closeLabel = 'Close notification',
}: {
  children: React.ReactNode;
  placement?: 'storefront' | 'admin';
  closeLabel?: string;
}) {
  const [items, setItems] = useState<ToastRecord[]>([]);
  const seqRef = useRef(0);
  const autoTimersRef = useRef<Map<string, number>>(new Map());
  const exitTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const autoTimers = autoTimersRef.current;
    const exitTimers = exitTimersRef.current;
    return () => {
      autoTimers.forEach((timerId) => window.clearTimeout(timerId));
      autoTimers.clear();
      exitTimers.forEach((timerId) => window.clearTimeout(timerId));
      exitTimers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const autoTimer = autoTimersRef.current.get(id);
    if (autoTimer !== undefined) {
      window.clearTimeout(autoTimer);
      autoTimersRef.current.delete(id);
    }

    if (exitTimersRef.current.has(id)) {
      return;
    }

    const exitMs = getAstryxExitDurationMs(175);
    if (exitMs <= 0) {
      setItems((prev) => prev.filter((item) => item.id !== id));
      return;
    }

    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, state: 'closing' } : item)),
    );

    const exitTimer = window.setTimeout(() => {
      exitTimersRef.current.delete(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, exitMs);

    exitTimersRef.current.set(id, exitTimer);
  }, []);

  const pushToast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      seqRef.current += 1;
      const id = `toast-${Date.now()}-${seqRef.current}`;
      setItems((prev) => [...prev.slice(-3), { id, message, tone, state: 'entering' }]);

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setItems((prev) =>
            prev.map((item) =>
              item.id === id && item.state === 'entering'
                ? { ...item, state: 'open' }
                : item,
            ),
          );
        });
      });

      const autoTimer = window.setTimeout(() => {
        autoTimersRef.current.delete(id);
        dismissToast(id);
      }, 4200);
      autoTimersRef.current.set(id, autoTimer);
    },
    [dismissToast],
  );

  const value = useMemo(() => ({ pushToast, dismissToast }), [pushToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className={
          placement === 'admin' ? 'ax-toast-stack-admin' : 'ax-toast-stack-storefront'
        }
      >
        {items.map((item) => {
          const borderColor =
            item.tone === 'error'
              ? 'var(--color-error)'
              : item.tone === 'success'
                ? 'var(--color-success)'
                : item.tone === 'warning'
                  ? 'var(--color-warning)'
                  : 'var(--color-border-default)';
          const IconComp =
            item.tone === 'error' || item.tone === 'warning'
              ? AlertCircle
              : item.tone === 'success'
                ? CheckCircle2
                : Info;

          return (
            <div
              key={item.id}
              data-state={item.state}
              role={item.tone === 'error' ? 'alert' : 'status'}
              className="ax-toast-item pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-[var(--radius-container)]"
              style={{
                backgroundColor: 'var(--color-bg-popover)',
                color: 'var(--color-text-primary)',
                border: `1px solid ${borderColor}`,
                boxShadow: 'var(--shadow-high)',
              }}
            >
              <IconComp
                className="w-4 h-4 mt-0.5 shrink-0"
                style={{ color: borderColor }}
                aria-hidden="true"
              />
              <p className="text-[13px] font-medium leading-snug m-0 flex-1 min-w-0 break-words">
                {item.message}
              </p>
              <button
                type="button"
                aria-label={closeLabel}
                onClick={() => dismissToast(item.id)}
                className="ax-pressable inline-flex items-center justify-center min-w-[40px] min-h-[40px] -my-1.5 -mr-2 rounded-[var(--radius-element)] cursor-pointer hover:opacity-80"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}
