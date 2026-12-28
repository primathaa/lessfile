import { apiRequest } from './api';
import type {
  CashierLoginResponse,
  CashierMeResponse,
  CashierPinItem,
  CashierPollResponse,
  CashierSession,
  OrderLifecycleStatus,
  PublicOutletStatus,
  TransactionItem,
} from './types';

export const CASHIER_SESSION_KEY = 'lessfile.cashier.session';

export interface StoredCashierSession {
  token: string;
  expires_at: string;
  session: CashierSession;
}

export function getCashierSession(): StoredCashierSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CASHIER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCashierSession>;
    if (
      !parsed.token ||
      !parsed.token.startsWith('lfs_') ||
      !parsed.expires_at ||
      !parsed.session?.outlet_id
    ) {
      window.localStorage.removeItem(CASHIER_SESSION_KEY);
      return null;
    }
    const expMs = Date.parse(parsed.expires_at);
    if (!Number.isFinite(expMs) || expMs <= Date.now()) {
      window.localStorage.removeItem(CASHIER_SESSION_KEY);
      return null;
    }
    return parsed as StoredCashierSession;
  } catch {
    return null;
  }
}

export function getCashierToken(): string | null {
  return getCashierSession()?.token ?? null;
}

export function saveCashierSession(data: StoredCashierSession): void {
  if (typeof window === 'undefined') return;
  if (!data.token.startsWith('lfs_')) return;
  try {
    window.localStorage.setItem(CASHIER_SESSION_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota failures
  }
}

export function clearCashierSessionLocal(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CASHIER_SESSION_KEY);
  } catch {
    // Ignore storage failures
  }
}

/* ========================== Public Outlet & Customer Order APIs ========================== */

export async function getPublicOutletsStatus(): Promise<{
  outlets: PublicOutletStatus[];
  server_time: string;
}> {
  return apiRequest<{ outlets: PublicOutletStatus[]; server_time: string }>('/outlets/status', {
    method: 'GET',
    authScope: 'public',
  });
}

export async function customerExtendOrderWait(
  orderId: string,
  options: { contact?: string; memberToken?: string | null },
): Promise<{ item: TransactionItem }> {
  return apiRequest<{ item: TransactionItem }>(
    `/orders/${encodeURIComponent(orderId)}/extend-wait`,
    {
      method: 'POST',
      token: options.memberToken ?? undefined,
      authScope: options.memberToken ? 'member' : 'public',
      body: options.contact ? { contact: options.contact } : {},
      skipRetry: true,
    },
  );
}

/* ========================== Cashier Auth & POS Order APIs ========================== */

export async function cashierLogin(payload: {
  outlet_id: string;
  pin: string;
  client_id?: string;
}): Promise<CashierLoginResponse> {
  return apiRequest<CashierLoginResponse>('/cashier/login', {
    method: 'POST',
    authScope: 'public',
    body: payload,
    skipRetry: true,
  });
}

export async function cashierMe(token: string): Promise<CashierMeResponse> {
  return apiRequest<CashierMeResponse>('/cashier/me', {
    method: 'GET',
    token,
    authScope: 'cashier',
  });
}

export async function cashierLogout(token: string): Promise<void> {
  try {
    await apiRequest('/cashier/logout', {
      method: 'POST',
      token,
      authScope: 'cashier',
      skipRetry: true,
      timeoutMs: 8000,
    });
  } catch {
    // Best-effort server revoke; always clear local cashier session
  } finally {
    clearCashierSessionLocal();
  }
}

export async function cashierPollOrders(
  token: string,
  sinceVersion?: string,
): Promise<CashierPollResponse> {
  return apiRequest<CashierPollResponse>('/cashier/orders/poll', {
    method: 'POST',
    token,
    authScope: 'cashier',
    body: sinceVersion ? { since_version: sinceVersion } : {},
    skipRetry: true,
  });
}

export async function cashierUpdateOrderStatus(
  orderId: string,
  token: string,
  payload: {
    order_status: Extract<
      OrderLifecycleStatus,
      'confirmed' | 'cooking' | 'ready' | 'completed' | 'cancelled'
    >;
    cancel_reason?: string;
  },
): Promise<{ item: TransactionItem }> {
  return apiRequest<{ item: TransactionItem }>(
    `/cashier/orders/${encodeURIComponent(orderId)}/status`,
    {
      method: 'PUT',
      token,
      authScope: 'cashier',
      body: payload,
      skipRetry: true,
    },
  );
}

/* ========================== Outlet Operational Controls (Cashier / Admin) ========================== */

export async function cashierConfirmOpen(
  outletId: string,
  token: string,
  options?: { close_time_override?: string; authScope?: 'cashier' | 'admin' },
): Promise<{ outlet: PublicOutletStatus; server_time: string }> {
  return apiRequest<{ outlet: PublicOutletStatus; server_time: string }>(
    `/outlets/${encodeURIComponent(outletId)}/open`,
    {
      method: 'POST',
      token,
      authScope: options?.authScope ?? 'cashier',
      body: options?.close_time_override
        ? { close_time_override: options.close_time_override }
        : {},
      skipRetry: true,
    },
  );
}

export async function cashierSetHoliday(
  outletId: string,
  token: string,
  payload: { holiday_reason: string; holiday_date?: string },
  authScope: 'cashier' | 'admin' = 'cashier',
): Promise<{ outlet: PublicOutletStatus; server_time: string }> {
  return apiRequest<{ outlet: PublicOutletStatus; server_time: string }>(
    `/outlets/${encodeURIComponent(outletId)}/holiday`,
    {
      method: 'POST',
      token,
      authScope,
      body: payload,
      skipRetry: true,
    },
  );
}

export async function cashierCloseOutlet(
  outletId: string,
  token: string,
  authScope: 'cashier' | 'admin' = 'cashier',
): Promise<{ outlet: PublicOutletStatus; server_time: string }> {
  return apiRequest<{ outlet: PublicOutletStatus; server_time: string }>(
    `/outlets/${encodeURIComponent(outletId)}/close`,
    {
      method: 'POST',
      token,
      authScope,
      body: {},
      skipRetry: true,
    },
  );
}

export async function updateOutletSchedule(
  outletId: string,
  token: string,
  payload: { open_time: string; close_time: string },
  authScope: 'cashier' | 'admin' = 'cashier',
): Promise<{ outlet: PublicOutletStatus; server_time: string }> {
  return apiRequest<{ outlet: PublicOutletStatus; server_time: string }>(
    `/outlets/${encodeURIComponent(outletId)}/schedule`,
    {
      method: 'PUT',
      token,
      authScope,
      body: payload,
      skipRetry: true,
    },
  );
}

/* ========================== Admin Cashier PIN Management APIs ========================== */

export async function adminListCashierPins(
  adminToken: string,
): Promise<{ items: CashierPinItem[] }> {
  return apiRequest<{ items: CashierPinItem[] }>('/admin/cashier-pins', {
    method: 'GET',
    token: adminToken,
    authScope: 'admin',
  });
}

export async function adminUpsertCashierPin(
  adminToken: string,
  payload: {
    pin_id?: string;
    outlet_id: string;
    staff_name: string;
    pin?: string;
    is_active?: boolean;
  },
): Promise<{ item: CashierPinItem }> {
  return apiRequest<{ item: CashierPinItem }>('/admin/cashier-pins', {
    method: 'POST',
    token: adminToken,
    authScope: 'admin',
    body: payload,
    skipRetry: true,
  });
}

export async function adminToggleCashierPin(
  adminToken: string,
  pinId: string,
  payload: { is_active?: boolean; staff_name?: string; pin?: string },
): Promise<{ item: CashierPinItem }> {
  return apiRequest<{ item: CashierPinItem }>(
    `/admin/cashier-pins/${encodeURIComponent(pinId)}`,
    {
      method: 'PUT',
      token: adminToken,
      authScope: 'admin',
      body: payload,
      skipRetry: true,
    },
  );
}

export async function adminDeleteCashierPin(
  adminToken: string,
  pinId: string,
): Promise<void> {
  await apiRequest(`/admin/cashier-pins/${encodeURIComponent(pinId)}`, {
    method: 'DELETE',
    token: adminToken,
    authScope: 'admin',
    skipRetry: true,
  });
}
