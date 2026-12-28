import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, ToastProvider } from '@/components/ui';
import { setApiUrlForTesting } from '@/lib/api';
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
  'Brown Cheesy — Original 25K (0002) | Spicy 26K (0010)',
  'Mentai — Original 25K (0013) | Spicy 26K (0001)',
  'Nashville — Spicy 25K (Original tidak tersedia) (0003)',
].join('\n');

const SAMPLE_BIZ_TXT = [
  'Chicken LessFille Solo – Informasi Lengkap 2026',
  'Daftar Cabang Resmi (2026)',
  '1. LessFille 1 – Colomadu',
  '- Ruko Harlin, Colomadu',
].join('\n');

describe('Menu variant grouping & unified UI cards', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearSwrCaches();
    setApiUrlForTesting(null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setApiUrlForTesting(null);
  });

  it('groups Original & Spicy variants with Original first, keeps single items separate, and auto-selects available or search-preferred variant', () => {
    const items: CatalogMenuItem[] = [
      // Deliberately put Spicy before Original to verify deterministic Original-left ordering
      makeCatalogItem({ code: '0010', name: 'Brown Cheesy', variant: 'Spicy', price: 26000 }),
      makeCatalogItem({ code: '0002', name: 'Brown Cheesy', variant: 'Original', price: 25000 }),
      makeCatalogItem({
        code: '0003',
        name: 'Nashville',
        variant: 'Spicy',
        price: 25000,
        descriptionNote: 'Original tidak tersedia',
      }),
      makeCatalogItem({
        code: '0048',
        name: 'Magma Burger',
        categoryKey: 'burger',
        categoryTitle: 'CHICKEN BURGER BY LESSFILLE',
        variant: '',
        price: 23000,
      }),
      makeCatalogItem({ code: '0005', name: 'Original', groupName: 'Original', variant: '', price: 20000 }),
      makeCatalogItem({ code: '0006', name: 'Spicy', groupName: 'Spicy', variant: '', price: 21000 }),
    ];

    const groups = groupMenuVariants(items);
    expect(groups).toHaveLength(4);

    const brownCheesy = groups.find((g) => g.baseName === 'Brown Cheesy')!;
    expect(brownCheesy.hasMultipleVariants).toBe(true);
    expect(brownCheesy.variants.map((v) => v.label)).toEqual(['Original', 'Spicy']);
    expect(getDefaultVariantCode(brownCheesy)).toBe('0002');
    expect(getDefaultVariantCode(brownCheesy, detectSearchVariantPreference('spicy'))).toBe('0010');

    // Out-of-stock Original automatically defaults to available Spicy
    const oosBrownCheesy = groupMenuVariants([
      makeCatalogItem({ code: '0002', name: 'Brown Cheesy', variant: 'Original', stock: 0 }),
      makeCatalogItem({ code: '0010', name: 'Brown Cheesy', variant: 'Spicy', stock: 12 }),
    ])[0];
    expect(oosBrownCheesy.variants[0].available).toBe(false);
    expect(getDefaultVariantCode(oosBrownCheesy)).toBe('0010');

    // Standalone Original + Spicy pair merges into Original / Spicy
    const plainPair = groups.find((g) => g.baseName === 'Original / Spicy')!;
    expect(plainPair.variants.map((v) => v.item.code)).toEqual(['0005', '0006']);

    // Search matching works for base name, variant keyword, and multi-token query
    expect(matchesMenuGroupSearch(brownCheesy, 'brown cheesy')).toBe(true);
    expect(matchesMenuGroupSearch(brownCheesy, 'spicy')).toBe(true);
    expect(matchesMenuGroupSearch(brownCheesy, 'brown spicy')).toBe(true);
    expect(matchesMenuGroupSearch(brownCheesy, 'mentai')).toBe(false);
  });

  it('renders unified card, toggles price Original <-> Spicy, adds both variants separately to cart, and auto-selects Spicy on search', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('lessfilemenu.txt')) {
        return new Response(SAMPLE_MENU_TXT, { status: 200 });
      }
      if (url.includes('Chicken%20LessFille%20Solo.txt')) {
        return new Response(SAMPLE_BIZ_TXT, { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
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

    // Wait for menu to load: desktop grid should have exactly ONE Brown Cheesy <article> card
    await waitFor(() => {
      expect(screen.getAllByRole('heading', { name: 'Brown Cheesy' }).length).toBeGreaterThan(0);
    });

    const desktopArticles = screen
      .getAllByRole('article')
      .filter((art) => within(art).queryByRole('heading', { name: 'Brown Cheesy' }));
    expect(desktopArticles).toHaveLength(1);

    const card = desktopArticles[0];
    // Default selected is Original (#0002, Rp 25.000)
    expect(within(card).getByText('#0002')).toBeTruthy();
    expect(within(card).getByText('Rp 25.000')).toBeTruthy();

    // Add Original variant to cart
    fireEvent.click(within(card).getByRole('button', { name: /Tambah/i }));

    // Toggle to Spicy inside the same unified card -> price immediately updates to Rp 26.000 & #0010
    fireEvent.click(within(card).getByRole('radio', { name: /Spicy/i }));
    expect(within(card).getByText('#0010')).toBeTruthy();
    expect(within(card).getByText('Rp 26.000')).toBeTruthy();

    // Add Spicy variant to cart as well -> both #0002 (Original) & #0010 (Spicy) exist separately in cart
    fireEvent.click(within(card).getByRole('button', { name: /Tambah/i }));

    const cartState = JSON.parse(screen.getByTestId('cart-probe').textContent || '[]') as Array<{
      code: string;
      name: string;
      variant: string;
      unitPrice: number;
      qty: number;
    }>;
    expect(cartState).toEqual([
      { code: '0002', name: 'Brown Cheesy', variant: 'Original', unitPrice: 25000, qty: 1 },
      { code: '0010', name: 'Brown Cheesy', variant: 'Spicy', unitPrice: 26000, qty: 1 },
    ]);

    // Total in-cart badge reflects both variants combined (2 di keranjang)
    expect(within(card).getByText('2 di keranjang')).toBeTruthy();

    // Search "spicy" -> auto-activates Spicy pill on Mentai card showing Rp 26.000 (#0001)
    const searchInputs = screen.getAllByRole('searchbox');
    fireEvent.change(searchInputs[0], { target: { value: 'spicy' } });

    await waitFor(() => {
      const mentaiCards = screen
        .getAllByRole('article')
        .filter((art) => within(art).queryByRole('heading', { name: 'Mentai' }));
      expect(mentaiCards).toHaveLength(1);
      const mentaiCard = mentaiCards[0];
      expect(within(mentaiCard).getByText('#0001')).toBeTruthy();
      expect(within(mentaiCard).getByText('Rp 26.000')).toBeTruthy();
      expect(
        within(mentaiCard).getByRole('radio', { name: /Spicy/i }).getAttribute('aria-checked'),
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

    render(
      <MemoryRouter initialEntries={['/']}>
        <ThemeProvider>
          <I18nProvider>
            <ToastProvider placement="storefront">
              <CartProvider>
                <StorefrontDataProvider>
                  <HomePage />
                </StorefrontDataProvider>
              </CartProvider>
            </ToastProvider>
          </I18nProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      const bcCards = screen
        .getAllByRole('article')
        .filter((art) => within(art).queryByRole('heading', { name: 'Brown Cheesy' }));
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
