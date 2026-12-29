import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminKasirOpsTab from '@/components/admin/AdminKasirOpsTab';
import { OrderLifecycleTracker } from '@/components/storefront/OrderLifecycleTracker';
import { ThemeProvider, ToastProvider } from '@/components/ui';
import { AdminAuthProvider } from '@/lib/admin-auth-context';
import {
  resetRateLimiterForTesting,
  setApiUrlForTesting,
  setRateLimitMsForTesting,
  setRetryScaleForTesting,
} from '@/lib/api';
import { saveAdminSession } from '@/lib/auth';
import { CartProvider } from '@/lib/cart-store';
import { I18nProvider } from '@/lib/i18n';
import { StorefrontDataProvider } from '@/lib/storefront-data';
import { clearSwrCaches } from '@/lib/swr';
import type { CashierPinItem, PublicOutletStatus, TransactionItem } from '@/lib/types';
import { CartPage } from '@/pages/storefront/CartPage';
import { TrackOrderPage } from '@/pages/storefront/TrackOrderPage';

const OUTLET_HOLIDAY: PublicOutletStatus = {
  outlet_id: 'colomadu',
  name: 'LessFille 1 – Colomadu',
  effective_status: 'holiday',
  open_time: '10:00',
  close_time: '22:00',
  session_open_until: '',
  opened_at: '',
  opened_by: '',
  is_holiday: true,
  holiday_reason: 'Hari Buruh',
  holiday_date: '2026-12-28',
  updated_at: '2026-12-28T03:00:00.000Z',
  updated_by: 'Kasir Ani',
};

const OUTLET_PREPARING: PublicOutletStatus = {
  outlet_id: 'kartasura',
  name: 'LessFille 2 – Kartasura',
  effective_status: 'preparing',
  open_time: '10:00',
  close_time: '22:00',
  session_open_until: '',
  opened_at: '',
  opened_by: '',
  is_holiday: false,
  holiday_reason: '',
  holiday_date: '',
  updated_at: '2026-12-28T03:00:00.000Z',
  updated_by: 'system',
};

const OUTLET_OPEN_OVERNIGHT: PublicOutletStatus = {
  outlet_id: 'baturan',
  name: 'LessFille 3 – Baturan',
  effective_status: 'open',
  open_time: '10:00',
  close_time: '03:00',
  session_open_until: '2026-12-28T20:00:00.000Z', // 03:00 WIB next day
  opened_at: '2026-12-28T03:00:00.000Z',
  opened_by: 'Kasir Citra',
  is_holiday: false,
  holiday_reason: '',
  holiday_date: '',
  updated_at: '2026-12-28T03:00:00.000Z',
  updated_by: 'Kasir Citra',
};

function makeOrder(overrides: Partial<TransactionItem> = {}): TransactionItem {
  return {
    id: 'TX-20261228-TRK001',
    timestamp: '2026-12-28T04:00:00.000Z',
    user_name: 'Rina',
    user_email: 'rina@example.com',
    user_phone: '08123456789',
    description: 'Magma Burger (Spicy) x1 [Take-Away]',
    category: 'Penjualan Menu',
    type: 'IN',
    amount: 25000,
    subtotal: 25000,
    discount_idr: 0,
    voucher_code: '',
    status: 'Proses',
    branch: 'LessFille 1 – Colomadu',
    order_status: 'pending_confirmation',
    confirm_deadline: new Date(Date.now() + 45_000).toISOString(),
    confirm_extended_count: 0,
    items: [
      {
        code: '0048',
        name: 'Magma Burger',
        variant: 'Spicy',
        qty: 1,
        unit_price: 25000,
        upgrade: false,
        upgrade_price: 0,
        line_total: 25000,
      },
    ],
    ...overrides,
  };
}

function TrackerStatefulHarness({ initialOrder }: { initialOrder: TransactionItem }) {
  const [order, setOrder] = useState<TransactionItem>(initialOrder);
  return (
    <MemoryRouter>
      <ThemeProvider>
        <I18nProvider>
          <ToastProvider placement="storefront">
            <OrderLifecycleTracker
              order={order}
              contact="08123456789"
              branchWhatsapp="6285641037428"
              isLivePolling
              onOrderUpdated={setOrder}
            />
          </ToastProvider>
        </I18nProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

describe('Tahap 3 POS Customer & Admin Integrations', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearSwrCaches();
    setApiUrlForTesting('https://script.google.com/macros/s/test-tahap3/exec');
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

  it('locks checkout for holiday/preparing branches, displays holiday reason, and unlocks via 1-click switch to open branch', async () => {
    // Seed 1 cart item + selected branch = Colomadu (holiday)
    window.localStorage.setItem(
      'lessfile.cart.v2',
      JSON.stringify({
        items: [
          {
            key: '0048:reg',
            code: '0048',
            name: 'Magma Burger',
            categoryTitle: 'CHICKEN BURGER BY LESSFILLE',
            variant: 'Spicy',
            unitPrice: 25000,
            upgrade: false,
            upgradeEligible: true,
            qty: 1,
            note: '',
          },
        ],
        orderType: 'Take-Away',
        voucherCode: '',
      }),
    );
    window.localStorage.setItem('lessfile.selected_branch', 'LessFille 1 – Colomadu');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('lessfilemenu.txt')) {
        return new Response('CHICKEN BURGER BY LESSFILLE\n0048. Magma Burger Spicy - Rp 25.000', {
          status: 200,
        });
      }
      if (url.includes('Chicken%20LessFille%20Solo.txt')) {
        return new Response(
          [
            'Daftar Cabang Resmi (2026)',
            '1. LessFille 1 – Colomadu',
            '- Ruko Harlin, Colomadu',
            '2. LessFille 2 – Kartasura',
            '- Jl. Joko Tingkir, Kartasura',
            '3. LessFille 3 – Baturan',
            '- Jl. Baturan Raya, Baturan',
          ].join('\n'),
          { status: 200 },
        );
      }

      const raw = typeof init?.body === 'string' ? init.body : '{}';
      const req = JSON.parse(raw) as { endpoint: string };
      if (req.endpoint === '/outlets/status') {
        return new Response(
          JSON.stringify({
            ok: true,
            code: 200,
            outlets: [OUTLET_HOLIDAY, OUTLET_PREPARING, OUTLET_OPEN_OVERNIGHT],
            server_time: '2026-12-28T04:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (req.endpoint === '/settings') {
        return new Response(
          JSON.stringify({ ok: true, code: 200, settings: { maintenance_mode: 'false' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, code: 200, items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MemoryRouter initialEntries={['/cart']}>
        <ThemeProvider>
          <I18nProvider>
            <ToastProvider placement="storefront">
              <CartProvider>
                <StorefrontDataProvider>
                  <CartPage />
                </StorefrontDataProvider>
              </CartProvider>
            </ToastProvider>
          </I18nProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    // Holiday banner (and sidebar card) shows reason ("Hari Buruh") and submit button is disabled
    await waitFor(() => {
      expect(screen.getAllByText(/Sedang libur dikarenakan Hari Buruh/i).length).toBeGreaterThan(0);
    });
    const lockedSubmit = screen.getByRole('button', {
      name: /Checkout dikunci — cabang ini belum buka/i,
    }) as HTMLButtonElement;
    expect(lockedSubmit.disabled).toBe(true);

    // Switch to preparing branch (Kartasura) -> still locked with preparing banner
    const branchSelect = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(branchSelect, { target: { value: 'LessFille 2 – Kartasura' } });
    await waitFor(() => {
      expect(screen.getByText(/LessFille 2 – Kartasura sedang persiapan buka/i)).toBeTruthy();
    });
    expect(
      (
        screen.getByRole('button', {
          name: /Checkout dikunci — cabang ini belum buka/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // Shows open overnight branch ("Buka sampai 03:00 besok") with 1-click switch button
    expect(screen.getByText(/Buka sampai 03:00 besok/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Pindah ke Cabang Ini/i }));

    // After switching to open branch Baturan, checkout button unlocks!
    await waitFor(() => {
      const unlockedBtn = screen.getByRole('button', {
        name: /Konfirmasi & Kirim WhatsApp/i,
      }) as HTMLButtonElement;
      expect(unlockedBtn.disabled).toBe(false);
    });
  });

  it('handles 5-min pending countdown, 1x extend-wait (+3 min) hiding button after use, and expired state with WA + Order Again', async () => {
    const extendCalls: Array<{ endpoint: string; body?: Record<string, unknown> }> = [];
    const extendedDeadline = new Date(Date.now() + 210_000).toISOString();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const raw = typeof init?.body === 'string' ? init.body : '{}';
      const req = JSON.parse(raw) as { endpoint: string; body?: Record<string, unknown> };
      extendCalls.push({ endpoint: req.endpoint, body: req.body });
      return new Response(
        JSON.stringify({
          ok: true,
          code: 200,
          item: makeOrder({
            confirm_deadline: extendedDeadline,
            confirm_extended_count: 1,
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(<TrackerStatefulHarness initialOrder={makeOrder()} />);

    expect(screen.getByText(/Menunggu Konfirmasi Resto/i)).toBeTruthy();
    const extendBtn = screen.getByRole('button', {
      name: /Perpanjang Waktu Tunggu \(\+3 Menit\)/i,
    });
    fireEvent.click(extendBtn);

    await waitFor(() => {
      expect(extendCalls.some((c) => c.endpoint === '/orders/TX-20261228-TRK001/extend-wait')).toBe(
        true,
      );
    });

    // After 1x extension, button disappears and final-extension notice appears
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: /Perpanjang Waktu Tunggu/i }),
      ).toBeNull();
    });
    expect(screen.getByText(/Ini adalah perpanjangan terakhir/i)).toBeTruthy();

    // Now verify expired state (already extended or past grace)
    cleanup();
    render(
      <TrackerStatefulHarness
        initialOrder={makeOrder({
          order_status: 'expired',
          status: 'Batal',
          confirm_deadline: new Date(Date.now() - 120_000).toISOString(),
          confirm_extended_count: 1,
        })}
      />,
    );

    expect(screen.getByText(/Pesanan Tidak Dikonfirmasi \/ Kedaluwarsa/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Pesan Lagi/i })).toBeTruthy();
    const waLink = screen
      .getByRole('button', { name: /Hubungi WhatsApp Cabang/i })
      .closest('a') as HTMLAnchorElement;
    expect(waLink).not.toBeNull();
    expect(waLink.href).toMatch(/^https:\/\/wa\.me\/6285641037428\?text=/);
    expect(decodeURIComponent(waLink.href)).toContain('TX-20261228-TRK001');
  });

  it('renders post-confirmation progress stepper, cancelled reason, and legacy orders without crashing', () => {
    // 1. Cooking progress stepper with timestamps
    const { rerender } = render(
      <MemoryRouter>
        <ThemeProvider>
          <I18nProvider>
            <ToastProvider placement="storefront">
              <OrderLifecycleTracker
                order={makeOrder({
                  order_status: 'cooking',
                  confirmed_at: '2026-12-28T04:02:00.000Z',
                  cooking_at: '2026-12-28T04:05:00.000Z',
                })}
              />
            </ToastProvider>
          </I18nProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText('Dikonfirmasi')).toBeTruthy();
    expect(screen.getByText('Sedang Dimasak')).toBeTruthy();
    expect(screen.getByText('Siap Diambil')).toBeTruthy();
    expect(screen.getByText('Selesai')).toBeTruthy();
    expect(screen.getByText('11:02 WIB')).toBeTruthy();
    expect(screen.getByText('11:05 WIB')).toBeTruthy();

    // 2. Cancelled with cashier cancel_reason
    rerender(
      <MemoryRouter>
        <ThemeProvider>
          <I18nProvider>
            <ToastProvider placement="storefront">
              <OrderLifecycleTracker
                order={makeOrder({
                  order_status: 'cancelled',
                  status: 'Batal',
                  cancel_reason: 'Stok Habis',
                })}
              />
            </ToastProvider>
          </I18nProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText(/Pesanan Dibatalkan/i)).toBeTruthy();
    expect(screen.getByText(/Stok Habis/i)).toBeTruthy();

    // 3. Legacy order without order_status renders cleanly
    const legacyOrder = makeOrder({ status: 'Selesai' });
    delete legacyOrder.order_status;
    delete legacyOrder.confirm_deadline;
    rerender(
      <MemoryRouter>
        <ThemeProvider>
          <I18nProvider>
            <ToastProvider placement="storefront">
              <OrderLifecycleTracker order={legacyOrder} />
            </ToastProvider>
          </I18nProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('Selesai')).toBeTruthy();
  });

  it('adds and toggles cashier PINs in Admin Kasir & Operasional tab without exposing plaintext PIN or losing input focus', async () => {
    saveAdminSession({
      token: 'lfs_owner01.sig',
      admin: {
        id: 'ADM-01',
        email: 'owner@lessfile.id',
        name: 'Owner QA',
        role: 'owner',
        updated_at: '2026-12-28T00:00:00.000Z',
      },
      expires_at: '2099-01-01T00:00:00.000Z',
    });

    let pinsStore: CashierPinItem[] = [
      {
        pin_id: 'PIN-01',
        outlet_id: 'colomadu',
        outlet_name: 'LessFille 1 – Colomadu',
        staff_name: 'Kasir Awal',
        is_active: true,
        created_at: '2026-12-28T03:00:00.000Z',
        updated_at: '2026-12-28T03:00:00.000Z',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const raw = typeof init?.body === 'string' ? init.body : '{}';
      const req = JSON.parse(raw) as {
        endpoint: string;
        method: string;
        body?: Record<string, unknown>;
      };

      if (req.endpoint === '/auth/session') {
        return new Response(
          JSON.stringify({
            ok: true,
            code: 200,
            admin: {
              id: 'ADM-01',
              email: 'owner@lessfile.id',
              name: 'Owner QA',
              role: 'owner',
              updated_at: '2026-12-28T00:00:00.000Z',
            },
            expires_at: '2099-01-01T00:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (req.endpoint === '/outlets/status') {
        return new Response(
          JSON.stringify({
            ok: true,
            code: 200,
            outlets: [OUTLET_HOLIDAY, OUTLET_PREPARING, OUTLET_OPEN_OVERNIGHT],
            server_time: '2026-12-28T04:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (req.endpoint === '/admin/cashier-pins' && req.method === 'GET') {
        return new Response(JSON.stringify({ ok: true, code: 200, items: pinsStore }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (req.endpoint === '/admin/cashier-pins' && req.method === 'POST') {
        const created: CashierPinItem = {
          pin_id: 'PIN-02',
          outlet_id: String(req.body?.outlet_id || 'colomadu'),
          outlet_name: 'LessFille 1 – Colomadu',
          staff_name: String(req.body?.staff_name || ''),
          is_active: true,
          created_at: '2026-12-28T04:10:00.000Z',
          updated_at: '2026-12-28T04:10:00.000Z',
        };
        pinsStore = [created, ...pinsStore];
        return new Response(JSON.stringify({ ok: true, code: 200, item: created }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (req.endpoint === '/admin/cashier-pins/PIN-02' && req.method === 'PUT') {
        pinsStore = pinsStore.map((p) =>
          p.pin_id === 'PIN-02' ? { ...p, is_active: Boolean(req.body?.is_active) } : p,
        );
        const updated = pinsStore.find((p) => p.pin_id === 'PIN-02')!;
        return new Response(JSON.stringify({ ok: true, code: 200, item: updated }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, code: 200 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MemoryRouter>
        <ThemeProvider>
          <I18nProvider>
            <ToastProvider placement="admin">
              <AdminAuthProvider>
                <AdminKasirOpsTab />
              </AdminAuthProvider>
            </ToastProvider>
          </I18nProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Kasir Awal').length).toBeGreaterThan(0);
    });

    // Type staff name char-by-char and verify focus stability
    const staffInput = screen.getByPlaceholderText(/Contoh: Kasir Dinda/i) as HTMLInputElement;
    act(() => {
      staffInput.focus();
    });
    fireEvent.change(staffInput, { target: { value: 'K' } });
    expect(document.activeElement).toBe(staffInput);
    fireEvent.change(staffInput, { target: { value: 'Kasir Dinda' } });
    expect(document.activeElement).toBe(staffInput);

    const pinInput = screen.getByPlaceholderText(/Masukkan 4–6 digit/i) as HTMLInputElement;
    fireEvent.change(pinInput, { target: { value: '654321' } });

    fireEvent.click(screen.getByRole('button', { name: /Simpan PIN Kasir/i }));

    await waitFor(() => {
      expect(screen.getAllByText('Kasir Dinda').length).toBeGreaterThan(0);
    });

    // Plaintext PIN must NEVER appear anywhere in rendered DOM
    expect(document.body.textContent).not.toContain('654321');

    // Toggle newly created PIN to Inactive
    const activeToggles = screen.getAllByRole('button', { name: 'Aktif' });
    fireEvent.click(activeToggles[0]);

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Nonaktif' }).length).toBeGreaterThan(0);
    });
  });

  it('guest TrackOrderPage renders live countdown, 1x extend button, and stepper directly from /transactions/lookup POS payload', async () => {
    const initialDeadline = new Date(Date.now() + 45_000).toISOString();
    const extendedDeadline = new Date(Date.now() + 180_000).toISOString();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('lessfilemenu.txt')) {
        return new Response('menu :\n', { status: 200 });
      }
      if (url.includes('Chicken%20LessFille%20Solo.txt')) {
        return new Response('Chicken LessFille Solo\n', { status: 200 });
      }
      const raw = typeof init?.body === 'string' ? init.body : '{}';
      const req = JSON.parse(raw) as { endpoint: string; method: string; body?: Record<string, unknown> };

      if (req.endpoint === '/transactions/lookup' && req.method === 'POST') {
        // Exact safe lookup payload (POS fields included, no user_phone/user_email/description)
        return new Response(
          JSON.stringify({
            ok: true,
            code: 200,
            item: {
              id: 'TX-GUEST-POS-001',
              timestamp: '2026-12-29T04:00:00.000Z',
              status: 'Proses',
              type: 'IN',
              amount: 26000,
              subtotal: 26000,
              discount_idr: 0,
              voucher_code: '',
              items: [
                {
                  code: '0047',
                  name: 'Brown Melt Burger',
                  variant: 'Regular',
                  qty: 1,
                  unit_price: 26000,
                  upgrade: false,
                  upgrade_price: 0,
                  line_total: 26000,
                },
              ],
              user_name: 'Tamu Solo',
              branch: 'LessFille 1 – Colomadu',
              category: 'Penjualan Menu',
              order_status: 'pending_confirmation',
              confirm_deadline: initialDeadline,
              confirm_extended_count: 0,
              confirmed_at: '',
              cooking_at: '',
              ready_at: '',
              completed_at: '',
              cancelled_at: '',
              cancel_reason: '',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (req.endpoint === '/orders/TX-GUEST-POS-001/extend-wait' && req.method === 'POST') {
        expect(req.body?.contact).toBe('081234569999');
        return new Response(
          JSON.stringify({
            ok: true,
            code: 200,
            item: {
              id: 'TX-GUEST-POS-001',
              timestamp: '2026-12-29T04:00:00.000Z',
              status: 'Proses',
              type: 'IN',
              amount: 26000,
              subtotal: 26000,
              discount_idr: 0,
              voucher_code: '',
              items: [],
              user_name: 'Tamu Solo',
              branch: 'LessFille 1 – Colomadu',
              category: 'Penjualan Menu',
              order_status: 'pending_confirmation',
              confirm_deadline: extendedDeadline,
              confirm_extended_count: 1,
              confirmed_at: '',
              cooking_at: '',
              ready_at: '',
              completed_at: '',
              cancelled_at: '',
              cancel_reason: '',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ ok: true, code: 200, items: [], outlets: [], settings: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MemoryRouter initialEntries={['/lacak-pesanan?id=TX-GUEST-POS-001&contact=081234569999']}>
        <ThemeProvider>
          <I18nProvider>
            <ToastProvider placement="storefront">
              <CartProvider>
                <StorefrontDataProvider>
                  <TrackOrderPage />
                </StorefrontDataProvider>
              </CartProvider>
            </ToastProvider>
          </I18nProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    // Guest lookup immediately renders pending confirmation countdown & 1x extend button
    await waitFor(() => {
      expect(screen.getAllByText(/Menunggu Konfirmasi Resto/i).length).toBeGreaterThan(0);
      expect(
        screen.getByRole('button', { name: /Perpanjang Waktu Tunggu \(\+3 Menit\)/i }),
      ).toBeTruthy();
    });

    // Clicking extend passes guest contact to /orders/:id/extend-wait and hides extend button afterward
    fireEvent.click(screen.getByRole('button', { name: /Perpanjang Waktu Tunggu \(\+3 Menit\)/i }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Perpanjang Waktu Tunggu/i })).toBeNull();
    });
  });
});
