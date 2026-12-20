import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  UPGRADE_COMBO_PRICE_IDR,
  computeVoucherDiscount,
  isUpgradeEligibleCategory,
  normalizeMenuCode,
  todayJakartaYmd,
} from './format';
import type { AnnouncementItem } from './types';

export const CART_STORAGE_KEY = 'lessfile.cart.v2';

export interface CartEntry {
  key: string;
  code: string;
  name: string;
  category: string;
  variant: string;
  unitPrice: number;
  qty: number;
  upgrade: boolean;
  note: string;
}

interface StoredCartPayload {
  items: CartEntry[];
  orderType: 'Dine-In' | 'Take-Away';
  voucherCode: string;
}

export interface EvaluatedVoucher {
  code: string;
  discountIdr: number;
  announcement: AnnouncementItem | null;
  errorReason: 'notFound' | 'expired' | 'notEligible' | 'minOrder' | null;
  minOrderRequired: number;
}

export interface CartContextValue {
  items: CartEntry[];
  orderType: 'Dine-In' | 'Take-Away';
  voucherCode: string;
  totalQty: number;
  subtotal: number;
  setOrderType: (next: 'Dine-In' | 'Take-Away') => void;
  setVoucherCode: (code: string) => void;
  addItem: (input: {
    code: string;
    name: string;
    category: string;
    variant: string;
    unitPrice: number;
    upgrade?: boolean;
    maxStock?: number;
  }) => boolean;
  setItemQty: (key: string, nextQty: number, maxStock?: number) => void;
  toggleItemUpgrade: (key: string) => void;
  setItemNote: (key: string, note: string) => void;
  removeItem: (key: string) => void;
  clearCart: () => void;
  syncCatalogPrices: (priceByCode: Map<string, { price: number; name: string; variant: string; category: string }>) => void;
  evaluateVoucher: (
    announcements: AnnouncementItem[],
    isMemberSignedIn: boolean,
  ) => EvaluatedVoucher | null;
}

function makeCartKey(code: string, upgrade: boolean): string {
  return `${code}:${upgrade ? '1' : '0'}`;
}

function readInitialCart(): StoredCartPayload {
  if (typeof window === 'undefined') {
    return { items: [], orderType: 'Take-Away', voucherCode: '' };
  }
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return { items: [], orderType: 'Take-Away', voucherCode: '' };
    const parsed = JSON.parse(raw) as Partial<StoredCartPayload>;
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const items: CartEntry[] = [];
    for (const it of rawItems) {
      const code = normalizeMenuCode(it?.code);
      const qty = Math.min(99, Math.max(0, Math.floor(Number(it?.qty) || 0)));
      const unitPrice = Math.max(0, Math.floor(Number(it?.unitPrice) || 0));
      if (!code || qty <= 0) continue;
      const category = String(it?.category ?? '');
      const upgrade = Boolean(it?.upgrade) && isUpgradeEligibleCategory(category);
      items.push({
        key: makeCartKey(code, upgrade),
        code,
        name: String(it?.name ?? ''),
        category,
        variant: String(it?.variant ?? ''),
        unitPrice,
        qty,
        upgrade,
        note: String(it?.note ?? '').slice(0, 140),
      });
    }
    const orderType = parsed.orderType === 'Dine-In' ? 'Dine-In' : 'Take-Away';
    const voucherCode = String(parsed.voucherCode ?? '')
      .trim()
      .toUpperCase();
    return { items, orderType, voucherCode };
  } catch {
    return { items: [], orderType: 'Take-Away', voucherCode: '' };
  }
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [state, setStateRaw] = useState<StoredCartPayload>(readInitialCart);

  const setState = useCallback(
    (updater: (prev: StoredCartPayload) => StoredCartPayload) => {
      setStateRaw((prev) => {
        const next = updater(prev);
        if (next !== prev) {
          try {
            window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage quota errors
          }
        }
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === CART_STORAGE_KEY) {
        setStateRaw(readInitialCart());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const totalQty = useMemo(
    () => state.items.reduce((acc, it) => acc + it.qty, 0),
    [state.items],
  );

  const subtotal = useMemo(
    () =>
      state.items.reduce(
        (acc, it) =>
          acc + (it.unitPrice + (it.upgrade ? UPGRADE_COMBO_PRICE_IDR : 0)) * it.qty,
        0,
      ),
    [state.items],
  );

  const setOrderType = useCallback((next: 'Dine-In' | 'Take-Away') => {
    setState((prev) => ({ ...prev, orderType: next }));
  }, [setState]);

  const setVoucherCode = useCallback((rawCode: string) => {
    const clean = rawCode.trim().toUpperCase();
    setState((prev) => ({ ...prev, voucherCode: clean }));
  }, [setState]);

  const addItem = useCallback(
    (input: {
      code: string;
      name: string;
      category: string;
      variant: string;
      unitPrice: number;
      upgrade?: boolean;
      maxStock?: number;
    }): boolean => {
      const code = normalizeMenuCode(input.code);
      if (!code) return false;
      const upgrade = Boolean(input.upgrade) && isUpgradeEligibleCategory(input.category);
      const key = makeCartKey(code, upgrade);

      let added = true;
      setState((prev) => {
        const totalForCode = prev.items
          .filter((i) => i.code === code)
          .reduce((sum, i) => sum + i.qty, 0);
        if (typeof input.maxStock === 'number' && totalForCode >= input.maxStock) {
          added = false;
          return prev;
        }
        const idx = prev.items.findIndex((i) => i.key === key);
        if (idx >= 0) {
          const nextItems = [...prev.items];
          nextItems[idx] = {
            ...nextItems[idx],
            qty: Math.min(99, nextItems[idx].qty + 1),
            unitPrice: input.unitPrice,
          };
          return { ...prev, items: nextItems };
        }
        return {
          ...prev,
          items: [
            ...prev.items,
            {
              key,
              code,
              name: input.name,
              category: input.category,
              variant: input.variant,
              unitPrice: input.unitPrice,
              qty: 1,
              upgrade,
              note: '',
            },
          ],
        };
      });
      return added;
    },
    [setState],
  );

  const setItemQty = useCallback((key: string, nextQty: number, maxStock?: number) => {
    setState((prev) => {
      if (nextQty <= 0) {
        return { ...prev, items: prev.items.filter((i) => i.key !== key) };
      }
      const target = prev.items.find((i) => i.key === key);
      if (!target) return prev;
      let clamped = Math.min(99, Math.floor(nextQty));
      if (typeof maxStock === 'number') {
        const otherQty = prev.items
          .filter((i) => i.code === target.code && i.key !== key)
          .reduce((sum, i) => sum + i.qty, 0);
        clamped = Math.min(clamped, Math.max(0, maxStock - otherQty));
      }
      if (clamped <= 0) {
        return { ...prev, items: prev.items.filter((i) => i.key !== key) };
      }
      return {
        ...prev,
        items: prev.items.map((i) => (i.key === key ? { ...i, qty: clamped } : i)),
      };
    });
  }, [setState]);

  const toggleItemUpgrade = useCallback((key: string) => {
    setState((prev) => {
      const target = prev.items.find((i) => i.key === key);
      if (!target || !isUpgradeEligibleCategory(target.category)) return prev;
      const nextUpgrade = !target.upgrade;
      const nextKey = makeCartKey(target.code, nextUpgrade);
      const existingSibling = prev.items.find((i) => i.key === nextKey);
      if (existingSibling) {
        return {
          ...prev,
          items: prev.items
            .filter((i) => i.key !== key)
            .map((i) =>
              i.key === nextKey ? { ...i, qty: Math.min(99, i.qty + target.qty) } : i,
            ),
        };
      }
      return {
        ...prev,
        items: prev.items.map((i) =>
          i.key === key ? { ...i, key: nextKey, upgrade: nextUpgrade } : i,
        ),
      };
    });
  }, [setState]);

  const setItemNote = useCallback((key: string, note: string) => {
    setState((prev) => ({
      ...prev,
      items: prev.items.map((i) => (i.key === key ? { ...i, note: note.slice(0, 140) } : i)),
    }));
  }, [setState]);

  const removeItem = useCallback((key: string) => {
    setState((prev) => ({
      ...prev,
      items: prev.items.filter((i) => i.key !== key),
    }));
  }, [setState]);

  const clearCart = useCallback(() => {
    setState((prev) => ({ ...prev, items: [], voucherCode: '' }));
  }, [setState]);

  const syncCatalogPrices = useCallback(
    (
      priceByCode: Map<
        string,
        { price: number; name: string; variant: string; category: string }
      >,
    ) => {
      setState((prev) => {
        let changed = false;
        const nextItems = prev.items.map((it) => {
          const hit = priceByCode.get(it.code);
          if (!hit) return it;
          const allowedUpgrade = it.upgrade && isUpgradeEligibleCategory(hit.category);
          if (
            hit.price !== it.unitPrice ||
            hit.category !== it.category ||
            allowedUpgrade !== it.upgrade
          ) {
            changed = true;
            return {
              ...it,
              key: makeCartKey(it.code, allowedUpgrade),
              unitPrice: hit.price,
              category: hit.category,
              upgrade: allowedUpgrade,
            };
          }
          return it;
        });
        return changed ? { ...prev, items: nextItems } : prev;
      });
    },
    [setState],
  );

  const evaluateVoucher = useCallback(
    (announcements: AnnouncementItem[], isMemberSignedIn: boolean): EvaluatedVoucher | null => {
      const code = state.voucherCode;
      if (!code) return null;
      const matches = announcements.filter(
        (a) => String(a.voucher_code ?? '').trim().toUpperCase() === code,
      );
      if (matches.length === 0) {
        return {
          code,
          discountIdr: 0,
          announcement: null,
          errorReason: isMemberSignedIn ? 'notFound' : 'notFound',
          minOrderRequired: 0,
        };
      }
      const today = todayJakartaYmd();
      for (const ann of matches) {
        if (!ann.active) continue;
        if (ann.expires_at && ann.expires_at < today) {
          return {
            code,
            discountIdr: 0,
            announcement: ann,
            errorReason: 'expired',
            minOrderRequired: 0,
          };
        }
        if (ann.audience === 'specific' && !isMemberSignedIn) {
          return {
            code,
            discountIdr: 0,
            announcement: ann,
            errorReason: 'notEligible',
            minOrderRequired: 0,
          };
        }
        const minOrder = Math.max(0, Number(ann.min_order) || 0);
        if (subtotal < minOrder) {
          return {
            code,
            discountIdr: 0,
            announcement: ann,
            errorReason: 'minOrder',
            minOrderRequired: minOrder,
          };
        }
        const discountIdr = computeVoucherDiscount(ann, subtotal);
        return {
          code,
          discountIdr,
          announcement: ann,
          errorReason: null,
          minOrderRequired: minOrder,
        };
      }
      return {
        code,
        discountIdr: 0,
        announcement: null,
        errorReason: 'notFound',
        minOrderRequired: 0,
      };
    },
    [state.voucherCode, subtotal],
  );

  const value = useMemo<CartContextValue>(
    () => ({
      items: state.items,
      orderType: state.orderType,
      voucherCode: state.voucherCode,
      totalQty,
      subtotal,
      setOrderType,
      setVoucherCode,
      addItem,
      setItemQty,
      toggleItemUpgrade,
      setItemNote,
      removeItem,
      clearCart,
      syncCatalogPrices,
      evaluateVoucher,
    }),
    [
      state.items,
      state.orderType,
      state.voucherCode,
      totalQty,
      subtotal,
      setOrderType,
      setVoucherCode,
      addItem,
      setItemQty,
      toggleItemUpgrade,
      setItemNote,
      removeItem,
      clearCart,
      syncCatalogPrices,
      evaluateVoucher,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCartStore(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCartStore must be used within CartProvider');
  }
  return ctx;
}
