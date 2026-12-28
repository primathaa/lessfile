import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, ToastProvider } from '@/components/ui';
import {
  resetRateLimiterForTesting,
  setApiUrlForTesting,
  setRateLimitMsForTesting,
  setRetryScaleForTesting,
} from '@/lib/api';
import { I18nProvider } from '@/lib/i18n';
import {
  CASHIER_SESSION_KEY,
  clearCashierSessionLocal,
  saveCashierSession,
} from '@/lib/pos-api';
import {
  buildWhatsAppReceiptUrl,
  formatDigitalReceiptText,
  parseOrderMeta,
} from '@/lib/pos-receipt';
import type { PublicOutletStatus, TransactionItem } from '@/lib/types';
import { CashierPage } from '@/pages/pos/CashierPage';

function renderCashier(pollIntervalMs = 60_000) {
  return render(
    <ThemeProvider>
      <I18nProvider>
        <ToastProvider placement="admin">
          <CashierPage pollIntervalMs={pollIntervalMs} />
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

function makeOutlet(overrides: Partial<PublicOutletStatus> = {}): PublicOutletStatus {
  return {
    outlet_id: 'colomadu',
    name: 'LessFille 1 – Colomadu',
    effective_status: 'open',
    open_time: '10:00',
    close_time: '03:00',
    session_open_until: '2099-01-01T20:00:00.000Z',
    opened_at: '2026-12-28T03:00:00.000Z',
    opened_by: 'Kasir Ani',
    is_holiday: false,
    holiday_reason: '',
    holiday_date: '',
    updated_at: '2026-12-28T03:00:00.000Z',
    updated_by: 'Kasir Ani',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<TransactionItem> = {}): TransactionItem {
  return {
    id: 'TX-20261228-AB12CD',
    timestamp: '2026-12-28T04:15:00.000Z',
    user_name: 'Budi Santoso',
    user_email: 'budi@example.com',
    user_phone: '08123456789',
    description:
      'Magma Burger (Spicy) +Paket x1 [Dine-In] | Catatan: Saus pisah ya kak',
    category: 'Penjualan Menu',
    type: 'IN',
    amount: 24000,
    subtotal: 29000,
    discount_idr: 5000,
    voucher_code: 'HEMAT5K',
    status: 'Proses',
    branch: 'LessFille 1 – Colomadu',
    order_status: 'confirmed',
    confirm_deadline: new Date(Date.now() + 240_000).toISOString(),
    confirm_extended_count: 0,
    items: [
      {
        code: '0048',
        name: 'Magma Burger',
        variant: 'Spicy',
        qty: 1,
        unit_price: 25000,
        upgrade: true,
        upgrade_price: 4000,
        line_total: 29000,
      },
    ],
    ...overrides,
  };
}

function mockGasFetch(
  handler: (req: {
    endpoint: string;
    method: string;
    body?: Record<string, unknown>;
    token?: string;
  }) => { ok: boolean; code?: number; error?: string; meta?: Record<string, unknown>; [k: string]: unknown },
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const raw = typeof init?.body === 'string' ? init.body : '{}';
    const parsed = JSON.parse(raw) as {
      endpoint: string;
      method: string;
      body?: Record<string, unknown>;
      token?: string;
    };
    const payload = handler(parsed);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

describe('Cashier POS UI (Tahap 2)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearCashierSessionLocal();
    setApiUrlForTesting('https://script.google.com/macros/s/test-pos/exec');
    setRateLimitMsForTesting(0);
    setRetryScaleForTesting(0);
    resetRateLimiterForTesting();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setApiUrlForTesting(null);
    setRateLimitMsForTesting(null);
    setRetryScaleForTesting(null);
  });

  it('logs in via PIN keypad, shows mandatory Shift Gate modal for non-open overnight outlet, and confirms open', async () => {
    // Seed an existing member token to ensure cashier login keeps storage isolated
    window.localStorage.setItem('lessfile.member.session', JSON.stringify({ token: 'lfs_member.keep' }));

    let outletState = makeOutlet({
      effective_status: 'preparing',
      session_open_until: '',
      open_time: '10:00',
      close_time: '03:00',
    });

    const apiCalls: Array<{ endpoint: string; method: string; body?: Record<string, unknown> }> = [];
    mockGasFetch((req) => {
      apiCalls.push({ endpoint: req.endpoint, method: req.method, body: req.body });
      if (req.endpoint === '/cashier/login') {
        return {
          ok: true,
          code: 200,
          token: 'lfs_cashier01.sig',
          expires_at: '2099-01-01T00:00:00.000Z',
          session: {
            role: 'cashier',
            outlet_id: 'colomadu',
            outlet_name: 'LessFille 1 – Colomadu',
            staff_name: 'Kasir Ani',
            pin_id: 'PIN-01',
            expires_at: '2099-01-01T00:00:00.000Z',
          },
        };
      }
      if (req.endpoint === '/cashier/me') {
        return {
          ok: true,
          code: 200,
          session: {
            role: 'cashier',
            outlet_id: 'colomadu',
            outlet_name: 'LessFille 1 – Colomadu',
            staff_name: 'Kasir Ani',
            pin_id: 'PIN-01',
            expires_at: '2099-01-01T00:00:00.000Z',
          },
          outlet_status: outletState,
          server_time: '2026-12-28T04:00:00.000Z',
        };
      }
      if (req.endpoint === '/cashier/orders/poll') {
        return {
          ok: true,
          code: 200,
          unchanged: false,
          version: 'v1',
          server_time: '2026-12-28T04:00:00.000Z',
          outlet_status: outletState,
          pending_confirmation: [],
          active: [],
          recent_completed: [],
          recent_cancelled: [],
        };
      }
      if (req.endpoint === '/outlets/colomadu/open' && req.method === 'POST') {
        outletState = makeOutlet({
          effective_status: 'open',
          open_time: '10:00',
          close_time: '03:00',
          session_open_until: '2026-12-28T20:00:00.000Z', // 03:00 WIB next day
        });
        return {
          ok: true,
          code: 200,
          outlet: outletState,
          server_time: '2026-12-28T04:01:00.000Z',
        };
      }
      return { ok: true, code: 200 };
    });

    renderCashier();

    // Enter 6-digit PIN using touchscreen keypad buttons
    for (const d of ['1', '2', '3', '4', '5', '6']) {
      fireEvent.click(screen.getByRole('button', { name: d }));
    }

    fireEvent.click(screen.getByRole('button', { name: /Masuk Shift & Aktifkan Suara/i }));

    // Mandatory Shift Gate Modal should appear because outlet is 'preparing'
    await waitFor(() => {
      expect(screen.getByText(/Konfirmasi Status Operasional Cabang/i)).toBeTruthy();
    });

    // Shows overnight schedule warning (03:00 tomorrow WIB)
    expect(screen.getByText(/03:00 besok/i)).toBeTruthy();

    // Verify member session was untouched and cashier session stored separately
    expect(window.localStorage.getItem('lessfile.member.session')).toContain('lfs_member.keep');
    expect(window.localStorage.getItem(CASHIER_SESSION_KEY)).toContain('lfs_cashier01.sig');

    // Verify custom holiday reason input retains focus while typing char-by-char
    const holidayInput = screen.getByPlaceholderText(/Contoh: Hari Buruh/i) as HTMLInputElement;
    act(() => {
      holidayInput.focus();
    });
    fireEvent.change(holidayInput, { target: { value: 'H' } });
    expect(document.activeElement).toBe(holidayInput);
    fireEvent.change(holidayInput, { target: { value: 'Hari Buruh' } });
    expect(document.activeElement).toBe(holidayInput);

    // Click "Siap Buka Outlet" button
    fireEvent.click(screen.getByRole('button', { name: /Siap Buka Outlet/i }));

    await waitFor(() => {
      expect(apiCalls.some((c) => c.endpoint === '/outlets/colomadu/open')).toBe(true);
    });

    await waitFor(() => {
      expect(screen.getByText(/BUKA · Tutup 03:00 besok/i)).toBeTruthy();
    });
  });

  it('locks Confirm button on ORDER_EXPIRED (409) and when confirm_deadline has elapsed', async () => {
    saveCashierSession({
      token: 'lfs_cashier02.sig',
      expires_at: '2099-01-01T00:00:00.000Z',
      session: {
        role: 'cashier',
        outlet_id: 'colomadu',
        outlet_name: 'LessFille 1 – Colomadu',
        staff_name: 'Kasir Budi',
        pin_id: 'PIN-02',
        expires_at: '2099-01-01T00:00:00.000Z',
      },
    });

    const pendingOrder = makeOrder({
      id: 'TX-20261228-EX9999',
      order_status: 'pending_confirmation',
      confirm_deadline: new Date(Date.now() + 30_000).toISOString(),
    });

    let expiredOnServer = false;
    mockGasFetch((req) => {
      if (req.endpoint === '/cashier/me') {
        return {
          ok: true,
          code: 200,
          session: {
            role: 'cashier',
            outlet_id: 'colomadu',
            outlet_name: 'LessFille 1 – Colomadu',
            staff_name: 'Kasir Budi',
            pin_id: 'PIN-02',
            expires_at: '2099-01-01T00:00:00.000Z',
          },
          outlet_status: makeOutlet(),
          server_time: new Date().toISOString(),
        };
      }
      if (req.endpoint === '/cashier/orders/poll') {
        return {
          ok: true,
          code: 200,
          unchanged: false,
          version: expiredOnServer ? 'v2' : 'v1',
          server_time: new Date().toISOString(),
          outlet_status: makeOutlet(),
          pending_confirmation: [
            expiredOnServer
              ? { ...pendingOrder, confirm_deadline: new Date(Date.now() - 5000).toISOString() }
              : pendingOrder,
          ],
          active: [],
          recent_completed: [],
          recent_cancelled: [],
        };
      }
      if (req.endpoint.includes('/cashier/orders/TX-20261228-EX9999/status')) {
        expiredOnServer = true;
        return {
          ok: false,
          code: 409,
          error: 'Pesanan sudah melewati batas waktu konfirmasi dan telah kedaluwarsa',
          meta: { error_code: 'ORDER_EXPIRED' },
        };
      }
      return { ok: true, code: 200 };
    });

    renderCashier();

    // Incoming order popup & pending queue appear
    await waitFor(() => {
      expect(screen.getAllByText(/#EX9999/i).length).toBeGreaterThan(0);
    });

    // Click Confirm -> server responds 409 ORDER_EXPIRED
    const confirmButtons = screen.getAllByRole('button', { name: /Konfirmasi Pesanan/i });
    fireEvent.click(confirmButtons[0]);

    // Anti-kitchen-drama banner appears and Confirm button becomes disabled
    await waitFor(() => {
      expect(screen.getAllByText(/Waktu konfirmasi habis/i).length).toBeGreaterThan(0);
    });

    const lockedConfirmButtons = screen.getAllByRole('button', { name: /Konfirmasi Pesanan/i });
    for (const btn of lockedConfirmButtons) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('executes 1-tap active order transitions (confirmed -> cooking -> ready -> completed) and renders Digital Receipt with WA link', async () => {
    saveCashierSession({
      token: 'lfs_cashier03.sig',
      expires_at: '2099-01-01T00:00:00.000Z',
      session: {
        role: 'cashier',
        outlet_id: 'colomadu',
        outlet_name: 'LessFille 1 – Colomadu',
        staff_name: 'Kasir Citra',
        pin_id: 'PIN-03',
        expires_at: '2099-01-01T00:00:00.000Z',
      },
    });

    let currentStatus: 'confirmed' | 'cooking' | 'ready' | 'completed' = 'confirmed';
    let versionNum = 1;
    const transitionsSent: string[] = [];

    mockGasFetch((req) => {
      if (req.endpoint === '/cashier/me') {
        return {
          ok: true,
          code: 200,
          session: {
            role: 'cashier',
            outlet_id: 'colomadu',
            outlet_name: 'LessFille 1 – Colomadu',
            staff_name: 'Kasir Citra',
            pin_id: 'PIN-03',
            expires_at: '2099-01-01T00:00:00.000Z',
          },
          outlet_status: makeOutlet(),
          server_time: '2026-12-28T04:15:00.000Z',
        };
      }
      if (req.endpoint === '/cashier/orders/poll') {
        const ord = makeOrder({
          order_status: currentStatus,
          status: currentStatus === 'completed' ? 'Selesai' : 'Proses',
        });
        return {
          ok: true,
          code: 200,
          unchanged: false,
          version: `v${versionNum}`,
          server_time: '2026-12-28T04:16:00.000Z',
          outlet_status: makeOutlet(),
          pending_confirmation: [],
          active: currentStatus === 'completed' ? [] : [ord],
          recent_completed: currentStatus === 'completed' ? [ord] : [],
          recent_cancelled: [],
        };
      }
      if (req.endpoint === '/cashier/orders/TX-20261228-AB12CD/status' && req.method === 'PUT') {
        const next = String(req.body?.order_status || '') as
          | 'cooking'
          | 'ready'
          | 'completed';
        transitionsSent.push(next);
        currentStatus = next;
        versionNum += 1;
        return {
          ok: true,
          code: 200,
          item: makeOrder({
            order_status: currentStatus,
            status: currentStatus === 'completed' ? 'Selesai' : 'Proses',
          }),
        };
      }
      return { ok: true, code: 200 };
    });

    renderCashier();

    // 1. Confirmed -> Cooking
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Mulai Masak \/ Proses/i })).toBeTruthy();
    });
    // Verify refresh button uses translated label ("Muat Ulang"), never raw "common.refresh"
    expect(screen.getByRole('button', { name: /Muat Ulang/i })).toBeTruthy();
    expect(screen.queryByText('common.refresh')).toBeNull();

    // Also verify Digital Receipt modal from an active card + body-level print portal
    fireEvent.click(screen.getByRole('button', { name: /Struk Digital/i }));
    await waitFor(() => {
      expect(screen.getAllByText('CHICKEN LESSFILLE SOLO').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText(/Ruko Harlin, Jl. Adi Sumarmo No.C2/i).length).toBeGreaterThan(0);
    const printPortal = document.body.querySelector('.ax-pos-print-portal .ax-pos-receipt-print-area');
    expect(printPortal).not.toBeNull();
    expect(printPortal?.textContent).toContain('TX-20261228-AB12CD');
    expect(printPortal?.textContent).toContain('Magma Burger');
    expect(printPortal?.textContent).toContain('Rp 24.000');
    expect(printPortal?.textContent).toContain('Terima kasih sudah memesan');
    const waLink = screen.getByRole('link', { name: /Kirim via WhatsApp/i }) as HTMLAnchorElement;
    expect(waLink.href).toMatch(/^https:\/\/wa\.me\/628123456789\?text=/);
    expect(decodeURIComponent(waLink.href)).toContain('TX-20261228-AB12CD');
    expect(decodeURIComponent(waLink.href)).toContain('Magma Burger');
    expect(screen.getByRole('button', { name: /Cetak Struk/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Salin Teks Nota/i })).toBeTruthy();

    // Close receipt modal
    fireEvent.click(screen.getByRole('button', { name: /Tutup/i }));

    // Transition: confirmed -> cooking
    fireEvent.click(screen.getByRole('button', { name: /Mulai Masak \/ Proses/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Siap Diambil \/ Sajikan/i })).toBeTruthy();
    });

    // Transition: cooking -> ready
    fireEvent.click(screen.getByRole('button', { name: /Siap Diambil \/ Sajikan/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Tandai Selesai/i })).toBeTruthy();
    });

    // Transition: ready -> completed
    fireEvent.click(screen.getByRole('button', { name: /Tandai Selesai/i }));
    await waitFor(() => {
      expect(screen.getByText(/Belum ada pesanan aktif/i)).toBeTruthy();
    });

    expect(transitionsSent).toEqual(['cooking', 'ready', 'completed']);
  });

  it('formats Digital Receipt text and WhatsApp URL accurately (including phone-less fallback)', () => {
    const order = makeOrder();
    const meta = parseOrderMeta(order);
    expect(meta.orderType).toBe('Dine-In');
    expect(meta.customerNote).toBe('Saus pisah ya kak');

    const textId = formatDigitalReceiptText(order, 'colomadu', 'id');
    expect(textId).toContain('CHICKEN LESSFILLE SOLO');
    expect(textId).toContain('LessFille 1 – Colomadu');
    expect(textId).toContain('HEMAT5K');
    expect(textId).toContain('Saus pisah ya kak');

    const wa = buildWhatsAppReceiptUrl('0812-3456-789', textId);
    expect(wa).not.toBeNull();
    expect(wa?.startsWith('https://wa.me/628123456789?text=')).toBe(true);

    expect(buildWhatsAppReceiptUrl('', textId)).toBeNull();
  });
});
