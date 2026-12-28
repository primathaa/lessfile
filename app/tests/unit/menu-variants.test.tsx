import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, ToastProvider } from '@/components/ui';
import { setApiUrlForTesting, setRateLimitMsForTesting } from '@/lib/api';
import { CartProvider, useCartStore } from '@/lib/cart-store';
import { I18nProvider } from '@/lib/i18n';
import {
  detectSearchVariantPreference,
  getDefaultVariantCode,
  groupMenuVariants,
  matchesMenuGroupSearch,
} from '@/lib/menu-variants';
import { StorefrontDataProvider, type CatalogMenuItem } from '@/lib/storefront-data';
import { clearSwrCaches } from '@/lib/swr';
import { HomePage } from '@/pages/storefront/HomePage';

function makeCatalogItem(overrides: Partial<CatalogMenuItem>): CatalogMenuItem {
  return {
    code: '0002',
    name: 'Brown Cheesy',
    groupName: 'Brown Cheesy',
    descriptionNote: '',
    categoryKey: 'ekonomis',
    categoryTitle: 'LESSFILLE EKONOMIS',
    variant: 'Original',
    price: 25000,
    upgradeEligible: false,
    isDenseAddon: false,
    stock: 20,
    active: true,
    ...overrides,
  };
}

function CartInspectorProbe() {
  const { items } = useCartStore();
  return (
    <output data-testid="cart-probe">
      {JSON.stringify(
        items.map((i) => ({
          code: i.code,
          name: i.name,
          variant: i.variant,
          unitPrice: i.unitPrice,
          qty: i.qty,
        })),
      )}
    </output>
  );
}

const SAMPLE_MENU_TXT = [
  'menu :',
  '',
  'CHICKEN BURGER BY LESSFILLE (Best Seller)',
  'Magma Burger — 23K (0048)',
  '',
  'LESSFILLE EKONOMIS',
  'Original — 20K (0005)',
  'Spicy — 21K (0006)',
  'Hot Magma — Original 23K (0011) | Spicy 24K (0012)',
  'Honey — Original 24K (0007) | Spicy 25K (0004)',
  'Brown Cheesy — Original 25K (0002) | Spicy 26K (0010)',
  'Mentai — Original 25K (0013) | Spicy 26K (0001)',
  'Nashville — Spicy 25K (Original tidak tersedia) (0003)',
].join('\n');

// Mirrors real Google Sheets /products payload (imported from lessfille-catalog.csv),
// including variant="Regular" on plain Original (0005) & Spicy (0006)
const SAMPLE_SHEETS_PRODUCTS = [
  { id: 'P48', code: '0048', name: 'Magma Burger', category: 'CHICKEN BURGER BY LESSFILLE', variant: 'Regular', price: 23000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P05', code: '0005', name: 'Original', category: 'LESSFILLE EKONOMIS', variant: 'Regular', price: 20000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P06', code: '0006', name: 'Spicy', category: 'LESSFILLE EKONOMIS', variant: 'Regular', price: 21000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P11', code: '0011', name: 'Hot Magma', category: 'LESSFILLE EKONOMIS', variant: 'Original', price: 23000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P12', code: '0012', name: 'Hot Magma', category: 'LESSFILLE EKONOMIS', variant: 'Spicy', price: 24000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P07', code: '0007', name: 'Honey', category: 'LESSFILLE EKONOMIS', variant: 'Original', price: 24000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P04', code: '0004', name: 'Honey', category: 'LESSFILLE EKONOMIS', variant: 'Spicy', price: 25000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P02', code: '0002', name: 'Brown Cheesy', category: 'LESSFILLE EKONOMIS', variant: 'Original', price: 25000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P10', code: '0010', name: 'Brown Cheesy', category: 'LESSFILLE EKONOMIS', variant: 'Spicy', price: 26000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P13', code: '0013', name: 'Mentai', category: 'LESSFILLE EKONOMIS', variant: 'Original', price: 25000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P01', code: '0001', name: 'Mentai', category: 'LESSFILLE EKONOMIS', variant: 'Spicy', price: 26000, stock: 50, status: 'Aktif', updated_at: '' },
  { id: 'P03', code: '0003', name: 'Nashville', category: 'LESSFILLE EKONOMIS', variant: 'Spicy', price: 25000, stock: 50, status: 'Aktif', updated_at: '' },
];

const SAMPLE_BIZ_TXT = [
  'Chicken LessFille Solo – Informasi Lengkap 2026',
  'Daftar Cabang Resmi (2026)',
  '1. LessFille 1 – Colomadu',
  '- Ruko Harlin, Colomadu',
].join('\n');

function renderHomeWithProbe() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <ThemeProvider>
        <I18nProvider>
          <ToastProvider placement="storefront">
            <CartProvider>
              <StorefrontDataProvider>
                <HomePage />
                <CartInspectorProbe />
              </StorefrontDataProvider>
            </CartProvider>
          </ToastProvider>
        </I18nProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('Menu variant grouping & unified UI cards', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearSwrCaches();
    // Explicitly disable default env API & remove GAS rate-limit sleep so tests behave identically in CI
    setApiUrlForTesting('');
    setRateLimitMsForTesting(0);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setApiUrlForTesting(null);
    setRateLimitMsForTesting(null);
  });

  it('groups Pattern A (Hot Magma/Honey/Brown Cheesy) and Pattern B (Original/Spicy with variant="Regular"), keeping Original left and Spicy right', () => {
    const items: CatalogMenuItem[] = [
      // Pattern A: Spicy listed before Original to verify deterministic Original-left sorting
      makeCatalogItem({ code: '0012', name: 'Hot Magma', variant: 'Spicy', price: 24000 }),
      makeCatalogItem({ code: '0011', name: 'Hot Magma', variant: 'Original', price: 23000 }),
      makeCatalogItem({ code: '0004', name: 'Honey', variant: 'Spicy', price: 25000 }),
      makeCatalogItem({ code: '0007', name: 'Honey', variant: 'Original', price: 24000 }),
      makeCatalogItem({ code: '0010', name: 'Brown Cheesy', variant: 'Spicy', price: 26000 }),
      makeCatalogItem({ code: '0002', name: 'Brown Cheesy', variant: 'Original', price: 25000 }),
      // Pattern A single-variant item
      makeCatalogItem({
        code: '0003',
        name: 'Nashville',
        variant: 'Spicy',
        price: 25000,
        descriptionNote: 'Original tidak tersedia',
      }),
      // Single burger item with Google Sheets placeholder variant="Regular"
      makeCatalogItem({
        code: '0048',
        name: 'Magma Burger',
        categoryKey: 'burger',
        categoryTitle: 'CHICKEN BURGER BY LESSFILLE',
        variant: 'Regular',
        price: 23000,
      }),
      // Pattern B: Plain Original & Spicy with Google Sheets variant="Regular"
      makeCatalogItem({ code: '0005', name: 'Original', groupName: 'Original', variant: 'Regular', price: 20000 }),
      makeCatalogItem({ code: '0006', name: 'Spicy', groupName: 'Spicy', variant: 'Regular', price: 21000 }),
      // Pattern A with suffix inside name & variant="Regular"
      makeCatalogItem({ code: '9001', name: 'Samyang Original', groupName: 'Samyang Original', variant: 'Regular', price: 25000 }),
      makeCatalogItem({ code: '9002', name: 'Samyang Spicy', groupName: 'Samyang Spicy', variant: 'Regular', price: 26000 }),
    ];

    const groups = groupMenuVariants(items);
    expect(groups).toHaveLength(7);

    const hotMagma = groups.find((g) => g.baseName === 'Hot Magma')!;
    expect(hotMagma.hasMultipleVariants).toBe(true);
    expect(hotMagma.variants.map((v) => `${v.label}:${v.item.code}`)).toEqual([
      'Original:0011',
      'Spicy:0012',
    ]);

    const honey = groups.find((g) => g.baseName === 'Honey')!;
    expect(honey.hasMultipleVariants).toBe(true);
    expect(honey.variants.map((v) => `${v.label}:${v.item.code}`)).toEqual([
      'Original:0007',
      'Spicy:0004',
    ]);

    const brownCheesy = groups.find((g) => g.baseName === 'Brown Cheesy')!;
    expect(brownCheesy.variants.map((v) => v.label)).toEqual(['Original', 'Spicy']);
    expect(getDefaultVariantCode(brownCheesy)).toBe('0002');
    expect(getDefaultVariantCode(brownCheesy, detectSearchVariantPreference('spicy'))).toBe('0010');

    // Pattern B plain pair merges cleanly despite variant="Regular" from Sheets
    const plainPair = groups.find((g) => g.baseName === 'Original / Spicy')!;
    expect(plainPair.hasMultipleVariants).toBe(true);
    expect(plainPair.variants.map((v) => `${v.label}:${v.item.code}`)).toEqual([
      'Original:0005',
      'Spicy:0006',
    ]);

    // Name-suffix pair also merges even with variant="Regular"
    const samyang = groups.find((g) => g.baseName === 'Samyang')!;
    expect(samyang.hasMultipleVariants).toBe(true);
    expect(samyang.variants.map((v) => v.label)).toEqual(['Original', 'Spicy']);

    // Out-of-stock Original automatically defaults to available Spicy
    const oosBrownCheesy = groupMenuVariants([
      makeCatalogItem({ code: '0002', name: 'Brown Cheesy', variant: 'Original', stock: 0 }),
      makeCatalogItem({ code: '0010', name: 'Brown Cheesy', variant: 'Spicy', stock: 12 }),
    ])[0];
    expect(oosBrownCheesy.variants[0].available).toBe(false);
    expect(getDefaultVariantCode(oosBrownCheesy)).toBe('0010');

    // Search matching works for base name, variant keyword, and multi-token query
    expect(matchesMenuGroupSearch(brownCheesy, 'brown cheesy')).toBe(true);
    expect(matchesMenuGroupSearch(brownCheesy, 'spicy')).toBe(true);
    expect(matchesMenuGroupSearch(brownCheesy, 'brown spicy')).toBe(true);
    expect(matchesMenuGroupSearch(brownCheesy, 'mentai')).toBe(false);
    expect(matchesMenuGroupSearch(plainPair, 'regular')).toBe(true);
  });

  it('renders unified cards for Hot Magma, Honey, and Regular Original/Spicy across BOTH Desktop grid and Mobile list with live Google Sheets overlay, and syncs sidebar count', async () => {
    setApiUrlForTesting('https://script.google.com/macros/s/test-sheets-overlay/exec');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('lessfilemenu.txt')) {
        return new Response(SAMPLE_MENU_TXT, { status: 200 });
      }
      if (url.includes('Chicken%20LessFille%20Solo.txt')) {
        return new Response(SAMPLE_BIZ_TXT, { status: 200 });
      }
      const raw = typeof init?.body === 'string' ? init.body : '{}';
      const req = JSON.parse(raw) as { endpoint: string };
      if (req.endpoint === '/products') {
        return new Response(
          JSON.stringify({ ok: true, code: 200, items: SAMPLE_SHEETS_PRODUCTS }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, code: 200, items: [], outlets: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    renderHomeWithProbe();

    // Wait for both static txt and Google Sheets overlay to render unified cards
    await waitFor(() => {
      expect(screen.getAllByTestId('desktop-menu-card').length).toBe(7);
      expect(screen.getAllByTestId('mobile-menu-card').length).toBe(7);
    });

    // Verify Desktop Sidebar category count for LESSFILLE EKONOMIS reflects 6 unified cards (NOT 11 raw SKUs)
    const sidebarNav = screen.getByRole('navigation', { name: /Kategori Menu/i });
    const ekonomisSidebarBtn = within(sidebarNav).getByRole('button', {
      name: /LESSFILLE EKONOMIS/i,
    });
    expect(within(ekonomisSidebarBtn).getByText('6')).toBeTruthy();

    // 1. Desktop & Mobile: Hot Magma renders as EXACTLY 1 card each (not 2)
    const desktopHotMagma = screen
      .getAllByTestId('desktop-menu-card')
      .filter((el) => within(el).queryByRole('heading', { name: 'Hot Magma' }));
    const mobileHotMagma = screen
      .getAllByTestId('mobile-menu-card')
      .filter((el) => within(el).queryByRole('heading', { name: 'Hot Magma' }));
    expect(desktopHotMagma).toHaveLength(1);
    expect(mobileHotMagma).toHaveLength(1);

    // Toggle Hot Magma Original (Rp 23.000, #0011) <-> Spicy (Rp 24.000, #0012) on Desktop card
    const hotMagmaDesktopCard = desktopHotMagma[0];
    expect(within(hotMagmaDesktopCard).getByText('#0011')).toBeTruthy();
    expect(within(hotMagmaDesktopCard).getByText('Rp 23.000')).toBeTruthy();
    fireEvent.click(within(hotMagmaDesktopCard).getByRole('radio', { name: /Spicy/i }));
    expect(within(hotMagmaDesktopCard).getByText('#0012')).toBeTruthy();
    expect(within(hotMagmaDesktopCard).getByText('Rp 24.000')).toBeTruthy();
    // Mobile card stays in sync with same groupKey
    expect(within(mobileHotMagma[0]).getByText('Rp 24.000')).toBeTruthy();
    fireEvent.click(within(hotMagmaDesktopCard).getByRole('button', { name: /Tambah/i }));

    // 2. Desktop & Mobile: Honey renders as EXACTLY 1 card each (Rp 24.000 <-> Rp 25.000)
    const desktopHoney = screen
      .getAllByTestId('desktop-menu-card')
      .filter((el) => within(el).queryByRole('heading', { name: 'Honey' }));
    const mobileHoney = screen
      .getAllByTestId('mobile-menu-card')
      .filter((el) => within(el).queryByRole('heading', { name: 'Honey' }));
    expect(desktopHoney).toHaveLength(1);
    expect(mobileHoney).toHaveLength(1);

    // Toggle Honey on Mobile card -> price changes Rp 24.000 -> Rp 25.000 & adds #0004 Spicy
    expect(within(mobileHoney[0]).getByText('Rp 24.000')).toBeTruthy();
    fireEvent.click(within(mobileHoney[0]).getByRole('radio', { name: /Spicy/i }));
    expect(within(mobileHoney[0]).getByText('Rp 25.000')).toBeTruthy();
    fireEvent.click(within(mobileHoney[0]).getByRole('button', { name: /Tambah/i }));

    // 3. Desktop & Mobile: Plain Regular Original (0005) + Spicy (0006) renders as EXACTLY 1 card each
    const desktopPlain = screen
      .getAllByTestId('desktop-menu-card')
      .filter((el) => within(el).queryByRole('heading', { name: 'Original / Spicy' }));
    const mobilePlain = screen
      .getAllByTestId('mobile-menu-card')
      .filter((el) => within(el).queryByRole('heading', { name: 'Original / Spicy' }));
    expect(desktopPlain).toHaveLength(1);
    expect(mobilePlain).toHaveLength(1);
    // No redundant static "Regular" badge above title
    expect(within(desktopPlain[0]).queryByText(/^Regular$/i)).toBeNull();
    // Default Original (#0005, Rp 20.000) -> add to cart, then switch to Spicy (#0006, Rp 21.000) -> add to cart
    expect(within(desktopPlain[0]).getByText('#0005')).toBeTruthy();
    expect(within(desktopPlain[0]).getByText('Rp 20.000')).toBeTruthy();
    fireEvent.click(within(desktopPlain[0]).getByRole('button', { name: /Tambah/i }));
    fireEvent.click(within(desktopPlain[0]).getByRole('radio', { name: /Spicy/i }));
    expect(within(desktopPlain[0]).getByText('#0006')).toBeTruthy();
    expect(within(desktopPlain[0]).getByText('Rp 21.000')).toBeTruthy();
    fireEvent.click(within(desktopPlain[0]).getByRole('button', { name: /Tambah/i }));

    const cartState = JSON.parse(screen.getByTestId('cart-probe').textContent || '[]') as Array<{
      code: string;
      name: string;
      variant: string;
      unitPrice: number;
      qty: number;
    }>;
    expect(cartState).toEqual([
      { code: '0012', name: 'Hot Magma', variant: 'Spicy', unitPrice: 24000, qty: 1 },
      { code: '0004', name: 'Honey', variant: 'Spicy', unitPrice: 25000, qty: 1 },
      { code: '0005', name: 'Original', variant: 'Regular', unitPrice: 20000, qty: 1 },
      { code: '0006', name: 'Spicy', variant: 'Regular', unitPrice: 21000, qty: 1 },
    ]);

    // Total in-cart badge on Original / Spicy desktop card reflects both variants combined
    expect(within(desktopPlain[0]).getByText('2 di keranjang')).toBeTruthy();

    // Search "spicy" -> auto-activates Spicy pill on Mentai card showing Rp 26.000 (#0001)
    const searchInputs = screen.getAllByRole('searchbox');
    fireEvent.change(searchInputs[0], { target: { value: 'spicy' } });

    await waitFor(() => {
      const mentaiCards = screen
        .getAllByTestId('desktop-menu-card')
        .filter((el) => within(el).queryByRole('heading', { name: 'Mentai' }));
      expect(mentaiCards).toHaveLength(1);
      expect(within(mentaiCards[0]).getByText('#0001')).toBeTruthy();
      expect(within(mentaiCards[0]).getByText('Rp 26.000')).toBeTruthy();
      expect(
        within(mentaiCards[0]).getByRole('radio', { name: /Spicy/i }).getAttribute('aria-checked'),
      ).toBe('true');
    });
  });

  it('disables out-of-stock Original variant pill and auto-selects Spicy in UI', async () => {
    setApiUrlForTesting('https://script.google.com/macros/s/test-oos-variant/exec');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('lessfilemenu.txt')) {
        return new Response(SAMPLE_MENU_TXT, { status: 200 });
      }
      if (url.includes('Chicken%20LessFille%20Solo.txt')) {
        return new Response(SAMPLE_BIZ_TXT, { status: 200 });
      }
      const raw = typeof init?.body === 'string' ? init.body : '{}';
      const req = JSON.parse(raw) as { endpoint: string };
      if (req.endpoint === '/products') {
        return new Response(
          JSON.stringify({
            ok: true,
            code: 200,
            items: [
              {
                id: 'P1',
                code: '0002',
                name: 'Brown Cheesy',
                category: 'LESSFILLE EKONOMIS',
                variant: 'Original',
                price: 25000,
                stock: 0,
                status: 'Aktif',
                updated_at: '',
              },
              {
                id: 'P2',
                code: '0010',
                name: 'Brown Cheesy',
                category: 'LESSFILLE EKONOMIS',
                variant: 'Spicy',
                price: 26000,
                stock: 15,
                status: 'Aktif',
                updated_at: '',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, code: 200, items: [], outlets: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    renderHomeWithProbe();

    await waitFor(() => {
      const bcCards = screen
        .getAllByTestId('desktop-menu-card')
        .filter((el) => within(el).queryByRole('heading', { name: 'Brown Cheesy' }));
      expect(bcCards).toHaveLength(1);
      const card = bcCards[0];
      const oriRadio = within(card).getByRole('radio', { name: /Original/i }) as HTMLButtonElement;
      const spicyRadio = within(card).getByRole('radio', { name: /Spicy/i }) as HTMLButtonElement;
      expect(oriRadio.disabled).toBe(true);
      expect(oriRadio.textContent).toContain('(Habis)');
      expect(spicyRadio.getAttribute('aria-checked')).toBe('true');
      expect(within(card).getByText('Rp 26.000')).toBeTruthy();
    });
  });
});
