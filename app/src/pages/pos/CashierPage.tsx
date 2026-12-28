import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  ChefHat,
  History,
  LayoutGrid,
  Loader2,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  Smartphone,
  Sun,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  SegmentedControl,
  Skeleton,
  useTheme,
  useToast,
  type BadgeTone,
} from '@/components/ui';
import { CashierPinLogin } from '@/components/pos/CashierPinLogin';
import {
  CancelOrderModal,
  DigitalReceiptModal,
  IncomingOrderPopup,
  OutletControlModal,
  ShiftGateModal,
} from '@/components/pos/PosModals';
import {
  ActiveOrderCard,
  HistoryOrderCard,
  PendingOrderCard,
} from '@/components/pos/PosOrderCards';
import { ApiError, onApiUnauthorized } from '@/lib/api';
import { useI18n, type Locale } from '@/lib/i18n';
import {
  cashierCloseOutlet,
  cashierConfirmOpen,
  cashierLogin,
  cashierLogout,
  cashierMe,
  cashierPollOrders,
  cashierSetHoliday,
  cashierUpdateOrderStatus,
  clearCashierSessionLocal,
  getCashierSession,
  saveCashierSession,
  updateOutletSchedule,
  type StoredCashierSession,
} from '@/lib/pos-api';
import { playOrderChime, playTestChime, unlockPosAudio } from '@/lib/pos-audio';
import {
  formatShortOrderCode,
  formatWibTimeOnly,
  getOrderLifecycleStatus,
  getPosBranchInfo,
  isOvernightSchedule,
} from '@/lib/pos-receipt';
import { useWakeLock } from '@/lib/use-wake-lock';
import type { PublicOutletStatus, TransactionItem } from '@/lib/types';

const DEFAULT_POLL_INTERVAL_MS = 6000;
const SOUND_PREF_KEY = 'lessfile.pos.sound_enabled';
const CLIENT_ID_KEY = 'lessfile.pos.client_id';

type ConnectionStatus = 'connected' | 'syncing' | 'offline';
type MainTab = 'active' | 'history';
type HistoryFilter = 'all' | 'completed' | 'cancelled' | 'expired';
type MobileStageFilter = 'all' | 'confirmed' | 'cooking' | 'ready';

function getOrCreatePosClientId(): string {
  if (typeof window === 'undefined') return 'pos-browser';
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
    const next = `pos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(CLIENT_ID_KEY, next);
    return next;
  } catch {
    return 'pos-browser';
  }
}

function readSoundPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(SOUND_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

function isOrderExpiredError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.code !== 409) return false;
  const details = err.details;
  const directCode =
    details && typeof details.error_code === 'string' ? details.error_code : '';
  const nestedMeta =
    details && typeof details.meta === 'object' && details.meta !== null
      ? (details.meta as Record<string, unknown>)
      : null;
  const metaCode =
    nestedMeta && typeof nestedMeta.error_code === 'string' ? nestedMeta.error_code : '';
  return (
    directCode === 'ORDER_EXPIRED' ||
    metaCode === 'ORDER_EXPIRED' ||
    /kedaluwarsa|expired/i.test(err.message)
  );
}

export interface CashierPageProps {
  pollIntervalMs?: number;
}

export function CashierPage({ pollIntervalMs = DEFAULT_POLL_INTERVAL_MS }: CashierPageProps) {
  const { t, locale, setLocale } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { pushToast } = useToast();

  if (typeof document !== 'undefined') {
    document.title = t('pos.pageTitle');
  }

  // Auth & Boot State
  const [storedSession, setStoredSession] = useState<StoredCashierSession | null>(() =>
    getCashierSession(),
  );
  const [booting, setBooting] = useState<boolean>(() => Boolean(getCashierSession()));
  const [isLocked, setIsLocked] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Operational & Queue State
  const [outletStatus, setOutletStatus] = useState<PublicOutletStatus | null>(null);
  const [pendingOrders, setPendingOrders] = useState<TransactionItem[]>([]);
  const [activeOrders, setActiveOrders] = useState<TransactionItem[]>([]);
  const [historyOrders, setHistoryOrders] = useState<TransactionItem[]>([]);
  const [expiredOrderIds, setExpiredOrderIds] = useState<Record<string, boolean>>({});
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('syncing');
  const [lastSyncIso, setLastSyncIso] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Sound & UI State
  const [soundEnabled, setSoundEnabled] = useState<boolean>(readSoundPref);
  const [mainTab, setMainTab] = useState<MainTab>('active');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [mobileStageFilter, setMobileStageFilter] = useState<MobileStageFilter>('all');

  // Modals & Busy States
  const [shiftGateOpen, setShiftGateOpen] = useState(false);
  const [outletModalOpen, setOutletModalOpen] = useState(false);
  const [outletBusyAction, setOutletBusyAction] = useState<
    'open' | 'close' | 'holiday' | 'schedule' | null
  >(null);
  const [incomingPopupOrderId, setIncomingPopupOrderId] = useState<string | null>(null);
  const [cancelTargetOrder, setCancelTargetOrder] = useState<TransactionItem | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<TransactionItem | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [busyOrderIds, setBusyOrderIds] = useState<Record<string, boolean>>({});

  // Refs for stable polling & anti-overlap
  const versionRef = useRef<string>('');
  const pollInFlightRef = useRef<boolean>(false);
  const seenPendingIdsRef = useRef<Set<string>>(new Set());
  const initialPollDoneRef = useRef<boolean>(false);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const isShiftActive = Boolean(storedSession && !booting && !isLocked);
  const wakeLock = useWakeLock(isShiftActive);

  const token = storedSession?.token ?? null;
  const sessionInfo = storedSession?.session ?? null;
  const branchInfo = getPosBranchInfo(
    outletStatus?.name || sessionInfo?.outlet_name || sessionInfo?.outlet_id || 'colomadu',
  );

  // Persist sound preference
  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (next) {
      unlockPosAudio();
    }
    try {
      window.localStorage.setItem(SOUND_PREF_KEY, next ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
  };

  const handleTestSound = () => {
    playTestChime();
    pushToast(t('pos.soundTestToast'), 'info');
  };

  const resetShiftRuntimeState = useCallback(() => {
    versionRef.current = '';
    pollInFlightRef.current = false;
    seenPendingIdsRef.current = new Set();
    initialPollDoneRef.current = false;
    setPendingOrders([]);
    setActiveOrders([]);
    setHistoryOrders([]);
    setExpiredOrderIds({});
    setIncomingPopupOrderId(null);
    setCancelTargetOrder(null);
    setReceiptOrder(null);
    setShiftGateOpen(false);
    setOutletModalOpen(false);
    setOutletStatus(null);
  }, []);

  // Poll function (lightweight with since_version & anti-overlap)
  const runPoll = useCallback(
    async (activeToken: string, options?: { forceFull?: boolean; showSyncing?: boolean }) => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      if (options?.showSyncing) {
        setConnectionStatus('syncing');
      }

      try {
        const sinceVer = options?.forceFull ? undefined : versionRef.current || undefined;
        const res = await cashierPollOrders(activeToken, sinceVer);

        setConnectionStatus('connected');
        setLastSyncIso(res.server_time || new Date().toISOString());

        if (res.outlet_status) {
          setOutletStatus(res.outlet_status);
        }

        if (res.unchanged) {
          return;
        }

        versionRef.current = res.version || '';
        const nextPending = res.pending_confirmation ?? [];
        const nextActive = res.active ?? [];
        const nextCompleted = res.recent_completed ?? [];
        const nextCancelled = res.recent_cancelled ?? [];

        const combinedHistory = [...nextCompleted, ...nextCancelled].sort((a, b) =>
          (b.timestamp || '').localeCompare(a.timestamp || ''),
        );

        // Detect brand-new incoming pending orders
        const newlyArrived: TransactionItem[] = [];
        for (const ord of nextPending) {
          if (!seenPendingIdsRef.current.has(ord.id)) {
            seenPendingIdsRef.current.add(ord.id);
            newlyArrived.push(ord);
          }
        }

        setPendingOrders(nextPending);
        setActiveOrders(nextActive);
        setHistoryOrders(combinedHistory);

        if (initialPollDoneRef.current && newlyArrived.length > 0) {
          if (soundEnabledRef.current) {
            playOrderChime();
          }
          setIncomingPopupOrderId(newlyArrived[0].id);
        } else if (!initialPollDoneRef.current && newlyArrived.length > 0) {
          // On fresh shift entry with pending orders already waiting, surface alert popup
          if (soundEnabledRef.current) {
            playOrderChime();
          }
          setIncomingPopupOrderId(newlyArrived[0].id);
        }

        initialPollDoneRef.current = true;
      } catch (err) {
        if (err instanceof ApiError && err.code === 401) {
          return; // Handled by global onApiUnauthorized('cashier') listener
        }
        setConnectionStatus('offline');
      } finally {
        pollInFlightRef.current = false;
      }
    },
    [],
  );

  // Global 401 listener for cashier scope
  useEffect(() => {
    return onApiUnauthorized((scope) => {
      if (scope !== 'cashier') return;
      clearCashierSessionLocal();
      setStoredSession(null);
      setIsLocked(false);
      setBooting(false);
      resetShiftRuntimeState();
      pushToast(t('pos.sessionExpiredToast'), 'warning');
    });
  }, [pushToast, resetShiftRuntimeState, t]);

  // Initial session boot verification (cashierMe + initial poll)
  useEffect(() => {
    const existing = getCashierSession();
    if (!existing) {
      setBooting(false);
      return;
    }

    let cancelled = false;
    setBooting(true);

    void (async () => {
      try {
        const me = await cashierMe(existing.token);
        if (cancelled) return;
        const refreshed: StoredCashierSession = {
          token: existing.token,
          expires_at: me.session.expires_at || existing.expires_at,
          session: me.session,
        };
        saveCashierSession(refreshed);
        setStoredSession(refreshed);
        if (me.outlet_status) {
          setOutletStatus(me.outlet_status);
          if (me.outlet_status.effective_status !== 'open') {
            setShiftGateOpen(true);
          }
        }
        await runPoll(existing.token, { forceFull: true, showSyncing: true });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === 401) {
          clearCashierSessionLocal();
          setStoredSession(null);
          resetShiftRuntimeState();
        } else {
          // Keep session and show offline indicator so cashier can retry without losing shift
          setConnectionStatus('offline');
        }
      } finally {
        if (!cancelled) {
          setBooting(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resetShiftRuntimeState, runPoll]);

  // 6-second polling loop while shift is active
  useEffect(() => {
    if (!token || booting || isLocked) return;
    const id = window.setInterval(() => {
      void runPoll(token, { forceFull: false, showSyncing: false });
    }, pollIntervalMs);

    return () => {
      window.clearInterval(id);
    };
  }, [booting, isLocked, pollIntervalMs, runPoll, token]);

  // 1-second local countdown tick ONLY when pending orders exist
  useEffect(() => {
    if (pendingOrders.length === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [pendingOrders.length]);

  // Login / Unlock handler
  const handlePinAuthSubmit = async (selectedOutletId: string, pin: string) => {
    setAuthSubmitting(true);
    setAuthError(null);
    unlockPosAudio();

    try {
      const loginRes = await cashierLogin({
        outlet_id: selectedOutletId,
        pin,
        client_id: getOrCreatePosClientId(),
      });
      const nextStored: StoredCashierSession = {
        token: loginRes.token,
        expires_at: loginRes.expires_at,
        session: loginRes.session,
      };
      saveCashierSession(nextStored);
      setStoredSession(nextStored);

      if (isLocked) {
        setIsLocked(false);
        void runPoll(loginRes.token, { forceFull: true, showSyncing: true });
        return;
      }

      resetShiftRuntimeState();
      setBooting(true);
      try {
        const me = await cashierMe(loginRes.token);
        if (me.outlet_status) {
          setOutletStatus(me.outlet_status);
          if (me.outlet_status.effective_status !== 'open') {
            setShiftGateOpen(true);
          }
        }
        await runPoll(loginRes.token, { forceFull: true, showSyncing: true });
        pushToast(t('pos.loginSuccessToast'), 'success');
      } finally {
        setBooting(false);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 429) {
        setAuthError(err.message || t('pos.loginRateLimited'));
      } else if (err instanceof ApiError) {
        setAuthError(err.message);
      } else {
        setAuthError(t('common.networkError'));
      }
    } finally {
      setAuthSubmitting(false);
    }
  };

  // End Shift / Logout
  const handleConfirmLogout = async () => {
    if (!token) return;
    setLoggingOut(true);
    try {
      await cashierLogout(token);
      setStoredSession(null);
      setIsLocked(false);
      setLogoutConfirmOpen(false);
      resetShiftRuntimeState();
      pushToast(t('pos.logoutSuccessToast'), 'info');
    } finally {
      setLoggingOut(false);
    }
  };

  // Outlet Operational Actions
  const handleConfirmOpenOutlet = async (closeTimeOverride?: string) => {
    if (!token || !sessionInfo) return;
    setOutletBusyAction('open');
    try {
      const res = await cashierConfirmOpen(sessionInfo.outlet_id, token, {
        close_time_override: closeTimeOverride,
      });
      setOutletStatus(res.outlet);
      setShiftGateOpen(false);
      setOutletModalOpen(false);
      pushToast(t('pos.outletOpenedToast'), 'success');
      void runPoll(token, { forceFull: true, showSyncing: false });
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setOutletBusyAction(null);
    }
  };

  const handleSetOutletHoliday = async (reason: string) => {
    if (!token || !sessionInfo) return;
    setOutletBusyAction('holiday');
    try {
      const res = await cashierSetHoliday(sessionInfo.outlet_id, token, {
        holiday_reason: reason,
      });
      setOutletStatus(res.outlet);
      setShiftGateOpen(false);
      setOutletModalOpen(false);
      pushToast(t('pos.outletHolidayToast'), 'warning');
      void runPoll(token, { forceFull: true, showSyncing: false });
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setOutletBusyAction(null);
    }
  };

  const handleCloseOutletManual = async () => {
    if (!token || !sessionInfo) return;
    setOutletBusyAction('close');
    try {
      const res = await cashierCloseOutlet(sessionInfo.outlet_id, token);
      setOutletStatus(res.outlet);
      setOutletModalOpen(false);
      pushToast(t('pos.outletClosedToast'), 'info');
      void runPoll(token, { forceFull: true, showSyncing: false });
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setOutletBusyAction(null);
    }
  };

  const handleUpdateOutletSchedule = async (openTime: string, closeTime: string) => {
    if (!token || !sessionInfo) return;
    setOutletBusyAction('schedule');
    try {
      const res = await updateOutletSchedule(sessionInfo.outlet_id, token, {
        open_time: openTime,
        close_time: closeTime,
      });
      setOutletStatus(res.outlet);
      pushToast(t('pos.outletScheduleSavedToast'), 'success');
      void runPoll(token, { forceFull: true, showSyncing: false });
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setOutletBusyAction(null);
    }
  };

  // Order Lifecycle Actions
  const setOrderBusy = (orderId: string, busy: boolean) => {
    setBusyOrderIds((prev) => {
      if (busy) return { ...prev, [orderId]: true };
      const copy = { ...prev };
      delete copy[orderId];
      return copy;
    });
  };

  const handleConfirmPendingOrder = async (order: TransactionItem) => {
    if (!token) return;
    setOrderBusy(order.id, true);
    try {
      await cashierUpdateOrderStatus(order.id, token, { order_status: 'confirmed' });
      if (incomingPopupOrderId === order.id) {
        setIncomingPopupOrderId(null);
      }
      pushToast(
        t('pos.orderStatusUpdatedToast', {
          id: formatShortOrderCode(order.id),
          status: t('pos.statusLabelConfirmed'),
        }),
        'success',
      );
      await runPoll(token, { forceFull: true, showSyncing: false });
    } catch (err) {
      if (isOrderExpiredError(err)) {
        setExpiredOrderIds((prev) => ({ ...prev, [order.id]: true }));
        pushToast(t('pos.orderExpiredBanner'), 'error');
        await runPoll(token, { forceFull: true, showSyncing: false });
      } else {
        pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
      }
    } finally {
      setOrderBusy(order.id, false);
    }
  };

  const handleAdvanceActiveOrder = async (
    order: TransactionItem,
    nextStatus: 'cooking' | 'ready' | 'completed',
  ) => {
    if (!token) return;
    setOrderBusy(order.id, true);
    try {
      await cashierUpdateOrderStatus(order.id, token, { order_status: nextStatus });
      const label =
        nextStatus === 'cooking'
          ? t('pos.statusLabelCooking')
          : nextStatus === 'ready'
            ? t('pos.statusLabelReady')
            : t('pos.statusLabelCompleted');
      pushToast(
        t('pos.orderStatusUpdatedToast', {
          id: formatShortOrderCode(order.id),
          status: label,
        }),
        'success',
      );
      await runPoll(token, { forceFull: true, showSyncing: false });
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
    } finally {
      setOrderBusy(order.id, false);
    }
  };

  const handleConfirmCancelOrder = async (order: TransactionItem, reason: string) => {
    if (!token) return;
    setOrderBusy(order.id, true);
    try {
      await cashierUpdateOrderStatus(order.id, token, {
        order_status: 'cancelled',
        cancel_reason: reason,
      });
      setCancelTargetOrder(null);
      if (incomingPopupOrderId === order.id) {
        setIncomingPopupOrderId(null);
      }
      pushToast(
        t('pos.orderCancelledToast', { id: formatShortOrderCode(order.id) }),
        'warning',
      );
      await runPoll(token, { forceFull: true, showSyncing: false });
    } catch (err) {
      if (isOrderExpiredError(err)) {
        setExpiredOrderIds((prev) => ({ ...prev, [order.id]: true }));
        setCancelTargetOrder(null);
        pushToast(t('pos.orderExpiredBanner'), 'error');
        await runPoll(token, { forceFull: true, showSyncing: false });
      } else {
        pushToast(err instanceof ApiError ? err.message : t('common.networkError'), 'error');
      }
    } finally {
      setOrderBusy(order.id, false);
    }
  };

  // Derived active columns
  const confirmedOrders = useMemo(
    () => activeOrders.filter((o) => getOrderLifecycleStatus(o) === 'confirmed'),
    [activeOrders],
  );
  const cookingOrders = useMemo(
    () => activeOrders.filter((o) => getOrderLifecycleStatus(o) === 'cooking'),
    [activeOrders],
  );
  const readyOrders = useMemo(
    () => activeOrders.filter((o) => getOrderLifecycleStatus(o) === 'ready'),
    [activeOrders],
  );

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'all') return historyOrders;
    return historyOrders.filter((o) => getOrderLifecycleStatus(o) === historyFilter);
  }, [historyFilter, historyOrders]);

  const incomingPopupOrder = useMemo(
    () =>
      incomingPopupOrderId
        ? pendingOrders.find((o) => o.id === incomingPopupOrderId) ?? null
        : null,
    [incomingPopupOrderId, pendingOrders],
  );

  // 1. Loading Screen during session boot
  if (booting) {
    return (
      <div className="ax-pos-shell items-center justify-center p-6">
        <div className="w-full max-w-[420px] flex flex-col items-center text-center gap-4">
          <div
            className="w-14 h-14 rounded-full flex items-center justify-center"
            style={{
              backgroundColor: 'var(--color-accent-muted)',
              color: 'var(--color-text-accent)',
            }}
          >
            <Loader2 className="w-7 h-7 animate-spin" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-[20px] font-extrabold m-0">{t('pos.loadingSessionTitle')}</h1>
            <p
              className="text-[13px] m-0 mt-1"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {t('pos.loadingSessionDesc')}
            </p>
          </div>
          <div className="w-full flex flex-col gap-2.5 pt-2">
            <Skeleton className="h-[72px] w-full" />
            <Skeleton className="h-[110px] w-full" />
          </div>
        </div>
      </div>
    );
  }

  // 2. Unauthenticated -> PIN Login Screen
  if (!storedSession || !sessionInfo) {
    return (
      <CashierPinLogin
        mode="login"
        submitting={authSubmitting}
        errorMessage={authError}
        onSubmit={handlePinAuthSubmit}
      />
    );
  }

  // 3. Locked Screen Overlay -> Quick PIN unlock for same branch
  if (isLocked) {
    return (
      <CashierPinLogin
        mode="lock"
        initialOutletId={sessionInfo.outlet_id}
        lockedOutletName={branchInfo.name}
        submitting={authSubmitting}
        errorMessage={authError}
        onSubmit={handlePinAuthSubmit}
        onSwitchAccount={() => {
          setIsLocked(false);
          setLogoutConfirmOpen(true);
        }}
      />
    );
  }

  // Outlet status badge calculation
  const effectiveStatus = outletStatus?.effective_status ?? 'closed';
  const closeDisplayTime = outletStatus?.session_open_until
    ? formatWibTimeOnly(outletStatus.session_open_until)
    : outletStatus?.close_time || '22:00';
  const openIsOvernight = outletStatus
    ? isOvernightSchedule(outletStatus.open_time, closeDisplayTime)
    : false;

  const statusBadgeTone: BadgeTone =
    effectiveStatus === 'open'
      ? 'success'
      : effectiveStatus === 'preparing'
        ? 'warning'
        : effectiveStatus === 'holiday'
          ? 'danger'
          : 'neutral';

  const statusBadgeLabel =
    effectiveStatus === 'open'
      ? openIsOvernight
        ? t('pos.statusOpenOvernight', { time: closeDisplayTime })
        : t('pos.statusOpen', { time: closeDisplayTime })
      : effectiveStatus === 'preparing'
        ? t('pos.statusPreparing')
        : effectiveStatus === 'holiday'
          ? t('pos.statusHoliday')
          : t('pos.statusClosed');

  const logoSrc = `${import.meta.env.BASE_URL}img/lessfille-logo.jpg`;

  return (
    <div className="ax-pos-shell">
      {/* Sticky Operational Top Bar */}
      <header className="ax-pos-topbar ax-pos-no-print px-3 sm:px-5 py-2.5">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2.5">
          {/* Left: Brand, Branch, Staff & Clickable Outlet Status Badge */}
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
            <img
              src={logoSrc}
              alt={t('pos.brandTitle')}
              width={36}
              height={36}
              className="w-9 h-9 rounded-full object-cover shrink-0"
              style={{ border: '2px solid var(--color-accent)' }}
            />
            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-[16px] font-extrabold leading-tight m-0 truncate">
                {branchInfo.name}
              </h1>
              <div
                className="text-[12px] font-medium truncate"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('pos.shiftStaffLabel')}: <strong style={{ color: 'var(--color-text-primary)' }}>{sessionInfo.staff_name}</strong>
              </div>
            </div>

            <button
              type="button"
              aria-label={t('pos.statusBtnAria')}
              onClick={() => setOutletModalOpen(true)}
              className="ax-pressable inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-[var(--radius-full)] cursor-pointer border-0 bg-transparent p-0"
            >
              <Badge tone={statusBadgeTone} className="text-[12px] px-3 py-1">
                {effectiveStatus === 'open' ? (
                  <span
                    className="inline-block w-2 h-2 rounded-full mr-1"
                    style={{ backgroundColor: 'var(--color-success)' }}
                    aria-hidden="true"
                  />
                ) : null}
                {statusBadgeLabel}
              </Badge>
            </button>
          </div>

          {/* Right: Connection Status, Wake Lock, Audio, Theme/Lang, Lock, Logout */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            {/* Real-time Connection Indicator */}
            <div
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-[var(--radius-element)] text-[12px] font-semibold"
              style={{
                backgroundColor:
                  connectionStatus === 'offline'
                    ? 'var(--color-error-muted)'
                    : connectionStatus === 'syncing'
                      ? 'var(--color-warning-muted)'
                      : 'var(--color-success-muted)',
                color:
                  connectionStatus === 'offline'
                    ? 'var(--color-error)'
                    : connectionStatus === 'syncing'
                      ? 'var(--color-warning)'
                      : 'var(--color-success)',
              }}
            >
              {connectionStatus === 'offline' ? (
                <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : connectionStatus === 'syncing' ? (
                <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Wifi className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="ax-tabular">
                {connectionStatus === 'offline'
                  ? t('pos.connOffline')
                  : connectionStatus === 'syncing'
                    ? t('pos.connSyncing')
                    : t('pos.connConnected', {
                        time: lastSyncIso ? formatWibTimeOnly(lastSyncIso) : '--:--',
                      })}
              </span>
              {connectionStatus === 'offline' && token ? (
                <button
                  type="button"
                  onClick={() => void runPoll(token, { forceFull: true, showSyncing: true })}
                  className="ml-1 underline font-bold cursor-pointer bg-transparent border-0 p-0 text-inherit"
                >
                  {t('pos.connRetryBtn')}
                </button>
              ) : null}
            </div>

            {/* Screen Wake Lock Indicator */}
            <span
              className="hidden sm:inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-[var(--radius-element)] text-[11px] font-semibold"
              style={{
                backgroundColor: wakeLock.active
                  ? 'var(--color-success-muted)'
                  : 'var(--color-bg-muted)',
                color: wakeLock.active
                  ? 'var(--color-success)'
                  : 'var(--color-text-secondary)',
              }}
              title={wakeLock.active ? t('pos.wakeLockActive') : t('pos.wakeLockUnsupported')}
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{wakeLock.active ? t('pos.wakeLockActive') : t('pos.wakeLockUnsupported')}</span>
            </span>

            {/* Sound Toggle + Test Chime */}
            <Button
              variant={soundEnabled ? 'secondary' : 'outline'}
              size="sm"
              leftIcon={
                soundEnabled ? (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                )
              }
              onClick={handleToggleSound}
            >
              {soundEnabled ? t('pos.soundOn') : t('pos.soundOff')}
            </Button>

            <IconButton
              aria-label={t('pos.soundTestAria')}
              variant="outline"
              onClick={handleTestSound}
              title={t('pos.soundTestBtn')}
            >
              <BellRing className="w-4 h-4" aria-hidden="true" />
            </IconButton>

            {/* Locale & Theme */}
            <div className="hidden md:flex items-center gap-1.5">
              <SegmentedControl<Locale>
                ariaLabel={t('common.language')}
                value={locale}
                onChange={setLocale}
                options={[
                  { value: 'id', label: 'ID' },
                  { value: 'en', label: 'EN' },
                ]}
              />
            </div>
            <IconButton
              aria-label={theme === 'Dark' ? t('common.lightMode') : t('common.darkMode')}
              variant="outline"
              onClick={toggleTheme}
            >
              {theme === 'Dark' ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </IconButton>

            {/* Lock Screen */}
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Lock className="w-4 h-4" aria-hidden="true" />}
              onClick={() => {
                setAuthError(null);
                setIsLocked(true);
              }}
            >
              {t('pos.lockScreenBtn')}
            </Button>

            {/* End Shift */}
            <Button
              variant="subtle"
              size="sm"
              leftIcon={<LogOut className="w-4 h-4" aria-hidden="true" />}
              onClick={() => setLogoutConfirmOpen(true)}
              style={{ color: 'var(--color-error)' }}
            >
              {t('pos.logoutShiftBtn')}
            </Button>
          </div>
        </div>
      </header>

      {/* Main POS Workspace */}
      <main className="ax-pos-no-print flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-5 py-4 flex flex-col gap-5">
        {/* Top Mode Tabs: Active Board vs Today's Shift History */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant={mainTab === 'active' ? 'primary' : 'outline'}
              size="md"
              leftIcon={<LayoutGrid className="w-4 h-4" aria-hidden="true" />}
              onClick={() => setMainTab('active')}
            >
              {t('pos.tabActiveBoard')} ({activeOrders.length + pendingOrders.length})
            </Button>
            <Button
              variant={mainTab === 'history' ? 'primary' : 'outline'}
              size="md"
              leftIcon={<History className="w-4 h-4" aria-hidden="true" />}
              onClick={() => setMainTab('history')}
            >
              {t('pos.tabHistory')} ({historyOrders.length})
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Badge tone="neutral" className="ax-tabular">
              {t('pos.ordersCountSummary', {
                active: activeOrders.length,
                pending: pendingOrders.length,
              })}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={() => {
                if (token) void runPoll(token, { forceFull: true, showSyncing: true });
              }}
            >
              {t('common.refresh')}
            </Button>
          </div>
        </div>

        {mainTab === 'active' ? (
          <>
            {/* SECTION 1: Pending Confirmation Strip (Separated from Kitchen Active Queue) */}
            {pendingOrders.length > 0 ? (
              <section
                aria-labelledby="pos-pending-heading"
                className="p-3.5 sm:p-4 rounded-[var(--radius-container)] flex flex-col gap-3"
                style={{
                  backgroundColor: 'var(--color-accent-muted)',
                  border: '1px solid var(--color-accent)',
                }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <h2
                      id="pos-pending-heading"
                      className="text-[16px] sm:text-[17px] font-extrabold m-0 flex items-center gap-2"
                    >
                      <BellRing
                        className="w-5 h-5 shrink-0"
                        style={{ color: 'var(--color-text-accent)' }}
                        aria-hidden="true"
                      />
                      <span>{t('pos.pendingSectionTitle')}</span>
                    </h2>
                    <p
                      className="text-[12px] m-0 mt-0.5"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {t('pos.pendingSectionSubtitle')}
                    </p>
                  </div>
                  <Badge tone="sunflare" className="ax-tabular text-[13px] px-3 py-1">
                    {t('pos.pendingCountBadge', { count: pendingOrders.length })}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {pendingOrders.map((order) => (
                    <PendingOrderCard
                      key={order.id}
                      order={order}
                      nowMs={nowMs}
                      serverExpired={Boolean(expiredOrderIds[order.id])}
                      busy={Boolean(busyOrderIds[order.id])}
                      onConfirm={(ord) => void handleConfirmPendingOrder(ord)}
                      onRequestCancel={(ord) => setCancelTargetOrder(ord)}
                    />
                  ))}
                </div>
              </section>
            ) : null}

            {/* SECTION 2: Active Kitchen Board */}
            <section aria-label={t('pos.tabActiveBoard')} className="flex flex-col gap-3">
              {/* Mobile/Portrait Stage Filter Pills (< 1024px) */}
              <div className="flex lg:hidden items-center gap-2 overflow-x-auto pb-1">
                {(
                  [
                    { key: 'all', label: `${t('pos.historyFilterAll')} (${activeOrders.length})` },
                    { key: 'confirmed', label: `${t('pos.colConfirmed')} (${confirmedOrders.length})` },
                    { key: 'cooking', label: `${t('pos.colCooking')} (${cookingOrders.length})` },
                    { key: 'ready', label: `${t('pos.colReady')} (${readyOrders.length})` },
                  ] as Array<{ key: MobileStageFilter; label: string }>
                ).map((pill) => {
                  const selected = mobileStageFilter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setMobileStageFilter(pill.key)}
                      className="ax-pressable shrink-0 min-h-[38px] px-3.5 rounded-[var(--radius-full)] text-[13px] font-bold cursor-pointer"
                      style={
                        selected
                          ? {
                              backgroundColor: 'var(--color-accent)',
                              color: 'var(--color-on-accent)',
                              border: '1px solid transparent',
                            }
                          : {
                              backgroundColor: 'var(--color-bg-surface)',
                              color: 'var(--color-text-secondary)',
                              border: '1px solid var(--color-border-default)',
                            }
                      }
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              {activeOrders.length === 0 ? (
                <EmptyState
                  icon={<ChefHat className="w-6 h-6" aria-hidden="true" />}
                  title={t('pos.activeBoardEmptyTitle')}
                  description={t('pos.activeBoardEmptyDesc')}
                />
              ) : (
                <div className="ax-pos-kanban">
                  {/* Column 1: Confirmed */}
                  <div
                    className={`flex flex-col gap-3 p-3 rounded-[var(--radius-container)] ${
                      mobileStageFilter !== 'all' && mobileStageFilter !== 'confirmed'
                        ? 'hidden lg:flex'
                        : 'flex'
                    }`}
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      border: '1px solid var(--color-border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 pb-2" style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                      <h2 className="text-[15px] font-extrabold m-0 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true" />
                        <span>{t('pos.colConfirmed')}</span>
                      </h2>
                      <Badge tone="accent" className="ax-tabular">
                        {confirmedOrders.length}
                      </Badge>
                    </div>
                    {confirmedOrders.length === 0 ? (
                      <p className="text-[13px] m-0 py-6 text-center" style={{ color: 'var(--color-text-secondary)' }}>
                        {t('pos.colEmpty')}
                      </p>
                    ) : (
                      confirmedOrders.map((order) => (
                        <ActiveOrderCard
                          key={order.id}
                          order={order}
                          busy={Boolean(busyOrderIds[order.id])}
                          onAdvance={(ord, next) => void handleAdvanceActiveOrder(ord, next)}
                          onRequestCancel={(ord) => setCancelTargetOrder(ord)}
                          onOpenReceipt={(ord) => setReceiptOrder(ord)}
                        />
                      ))
                    )}
                  </div>

                  {/* Column 2: Cooking */}
                  <div
                    className={`flex flex-col gap-3 p-3 rounded-[var(--radius-container)] ${
                      mobileStageFilter !== 'all' && mobileStageFilter !== 'cooking'
                        ? 'hidden lg:flex'
                        : 'flex'
                    }`}
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      border: '1px solid var(--color-border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 pb-2" style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                      <h2 className="text-[15px] font-extrabold m-0 flex items-center gap-2">
                        <ChefHat className="w-4 h-4" style={{ color: 'var(--color-warning)' }} aria-hidden="true" />
                        <span>{t('pos.colCooking')}</span>
                      </h2>
                      <Badge tone="warning" className="ax-tabular">
                        {cookingOrders.length}
                      </Badge>
                    </div>
                    {cookingOrders.length === 0 ? (
                      <p className="text-[13px] m-0 py-6 text-center" style={{ color: 'var(--color-text-secondary)' }}>
                        {t('pos.colEmpty')}
                      </p>
                    ) : (
                      cookingOrders.map((order) => (
                        <ActiveOrderCard
                          key={order.id}
                          order={order}
                          busy={Boolean(busyOrderIds[order.id])}
                          onAdvance={(ord, next) => void handleAdvanceActiveOrder(ord, next)}
                          onRequestCancel={(ord) => setCancelTargetOrder(ord)}
                          onOpenReceipt={(ord) => setReceiptOrder(ord)}
                        />
                      ))
                    )}
                  </div>

                  {/* Column 3: Ready for Pickup */}
                  <div
                    className={`flex flex-col gap-3 p-3 rounded-[var(--radius-container)] ${
                      mobileStageFilter !== 'all' && mobileStageFilter !== 'ready'
                        ? 'hidden lg:flex'
                        : 'flex'
                    }`}
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      border: '1px solid var(--color-border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 pb-2" style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                      <h2 className="text-[15px] font-extrabold m-0 flex items-center gap-2">
                        <UtensilsCrossed className="w-4 h-4" style={{ color: 'var(--color-success)' }} aria-hidden="true" />
                        <span>{t('pos.colReady')}</span>
                      </h2>
                      <Badge tone="success" className="ax-tabular">
                        {readyOrders.length}
                      </Badge>
                    </div>
                    {readyOrders.length === 0 ? (
                      <p className="text-[13px] m-0 py-6 text-center" style={{ color: 'var(--color-text-secondary)' }}>
                        {t('pos.colEmpty')}
                      </p>
                    ) : (
                      readyOrders.map((order) => (
                        <ActiveOrderCard
                          key={order.id}
                          order={order}
                          busy={Boolean(busyOrderIds[order.id])}
                          onAdvance={(ord, next) => void handleAdvanceActiveOrder(ord, next)}
                          onRequestCancel={(ord) => setCancelTargetOrder(ord)}
                          onOpenReceipt={(ord) => setReceiptOrder(ord)}
                        />
                      ))
                    )}
                  </div>
                </div>
              )}
            </section>
          </>
        ) : (
          /* SECTION 3: Today's Shift History */
          <section aria-label={t('pos.tabHistory')} className="flex flex-col gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              {(
                [
                  { key: 'all', label: t('pos.historyFilterAll') },
                  { key: 'completed', label: t('pos.historyFilterCompleted') },
                  { key: 'cancelled', label: t('pos.historyFilterCancelled') },
                  { key: 'expired', label: t('pos.historyFilterExpired') },
                ] as Array<{ key: HistoryFilter; label: string }>
              ).map((f) => {
                const selected = historyFilter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setHistoryFilter(f.key)}
                    className="ax-pressable min-h-[38px] px-3.5 rounded-[var(--radius-full)] text-[13px] font-bold cursor-pointer"
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--color-accent)',
                            color: 'var(--color-on-accent)',
                            border: '1px solid transparent',
                          }
                        : {
                            backgroundColor: 'var(--color-bg-surface)',
                            color: 'var(--color-text-secondary)',
                            border: '1px solid var(--color-border-default)',
                          }
                    }
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            {filteredHistory.length === 0 ? (
              <EmptyState
                icon={<History className="w-6 h-6" aria-hidden="true" />}
                title={t('pos.historyEmptyTitle')}
                description={t('pos.historyEmptyDesc')}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredHistory.map((order) => (
                  <HistoryOrderCard
                    key={order.id}
                    order={order}
                    onOpenReceipt={(ord) => setReceiptOrder(ord)}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Mandatory Shift Gate Modal (when outlet is not open on shift start) */}
      <ShiftGateModal
        open={shiftGateOpen}
        outlet={outletStatus}
        branchName={branchInfo.name}
        busyAction={
          outletBusyAction === 'open' || outletBusyAction === 'holiday'
            ? outletBusyAction
            : null
        }
        onConfirmOpen={handleConfirmOpenOutlet}
        onSetHoliday={handleSetOutletHoliday}
        onClose={() => setShiftGateOpen(false)}
      />

      {/* Outlet Control & Schedule Modal */}
      <OutletControlModal
        open={outletModalOpen}
        outlet={outletStatus}
        branchName={branchInfo.name}
        busyAction={outletBusyAction}
        onCloseModal={() => setOutletModalOpen(false)}
        onConfirmOpen={handleConfirmOpenOutlet}
        onCloseOutlet={handleCloseOutletManual}
        onSetHoliday={handleSetOutletHoliday}
        onUpdateSchedule={handleUpdateOutletSchedule}
      />

      {/* Incoming New Order Alert Popup */}
      <IncomingOrderPopup
        order={incomingPopupOrder}
        nowMs={nowMs}
        serverExpired={Boolean(incomingPopupOrder && expiredOrderIds[incomingPopupOrder.id])}
        busy={Boolean(incomingPopupOrder && busyOrderIds[incomingPopupOrder.id])}
        onDismiss={() => setIncomingPopupOrderId(null)}
        onConfirm={(ord) => void handleConfirmPendingOrder(ord)}
        onRequestCancel={(ord) => {
          setIncomingPopupOrderId(null);
          setCancelTargetOrder(ord);
        }}
      />

      {/* Cancel Order Reason Modal */}
      <CancelOrderModal
        order={cancelTargetOrder}
        submitting={Boolean(cancelTargetOrder && busyOrderIds[cancelTargetOrder.id])}
        onClose={() => setCancelTargetOrder(null)}
        onConfirmCancel={handleConfirmCancelOrder}
      />

      {/* Digital Receipt Modal (WhatsApp + Thermal 58mm/80mm Print) */}
      <DigitalReceiptModal
        order={receiptOrder}
        branchName={branchInfo.name}
        onClose={() => setReceiptOrder(null)}
      />

      {/* End Shift Confirmation */}
      <Dialog
        open={logoutConfirmOpen}
        onClose={() => setLogoutConfirmOpen(false)}
        title={t('pos.logoutConfirmTitle')}
        description={t('pos.logoutConfirmDesc')}
        closeLabel={t('common.close')}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              onClick={() => setLogoutConfirmOpen(false)}
              disabled={loggingOut}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              size="md"
              loading={loggingOut}
              onClick={() => void handleConfirmLogout()}
            >
              {t('pos.logoutShiftBtn')}
            </Button>
          </>
        }
      >
        <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {t('pos.logoutConfirmDesc')}
        </p>
      </Dialog>
    </div>
  );
}
