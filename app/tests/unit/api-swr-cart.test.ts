import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiRequest,
  onApiUnauthorized,
  resetRateLimiterForTesting,
  setApiUrlForTesting,
  setRateLimitMsForTesting,
  setRetryScaleForTesting,
} from '@/lib/api';
import { CartProvider, useCartStore } from '@/lib/cart-store';
import { SWR_POLICIES, clearSwrCaches, fetchWithCoalescing } from '@/lib/swr';
import type { AnnouncementItem } from '@/lib/types';

describe('API client rate limiter, retry backoff, 401 handling, SWR coalescing, and Cart store', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearSwrCaches('all');
    resetRateLimiterForTesting();
    setApiUrlForTesting('https://mock.lessfille.test/exec');
    setRateLimitMsForTesting(0);
    setRetryScaleForTesting(0.01);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setApiUrlForTesting(null);
    setRateLimitMsForTesting(null);
    setRetryScaleForTesting(null);
  });

  it('retries 500 errors with exponential backoff and succeeds, without retrying 401', async () => {
    let calls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      calls += 1;
      if (calls <= 2) {
        return new Response(JSON.stringify({ ok: false, code: 500, error: 'Server busy' }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ ok: true, code: 200, items: ['ok'] }), {
        status: 200,
      });
    });

    const data = await apiRequest<{ items: string[] }>('/products');
    expect(data.items).toEqual(['ok']);
    expect(calls).toBe(3);

    // 401 must NOT retry and MUST fire unauthorized callback (zero local fallback)
    const unauthorizedScopes: string[] = [];
    const unsub = onApiUnauthorized((scope) => {
      unauthorizedScopes.push(scope);
    });

    let authCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      authCalls += 1;
      return new Response(JSON.stringify({ ok: false, code: 401, error: 'Expired' }), {
        status: 200,
      });
    });

    await expect(
      apiRequest('/admin/products', { authScope: 'admin', token: 'lfs_expired.sig' }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(authCalls).toBe(1);
    expect(unauthorizedScopes).toEqual(['admin']);
    unsub();
  });

  it('spaces consecutive FIFO requests according to configured rate limit and coalesces concurrent GETs', async () => {
    setRateLimitMsForTesting(60);
    const dispatchTimes: number[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      dispatchTimes.push(Date.now());
      return new Response(JSON.stringify({ ok: true, code: 200, items: [1, 2] }), {
        status: 200,
      });
    });

    // Two concurrent identical SWR GETs must coalesce into 1 network fetch
    const [r1, r2] = await Promise.all([
      fetchWithCoalescing(
        'products',
        () => apiRequest<{ items: number[] }>('/products'),
        SWR_POLICIES.products,
        true,
      ),
      fetchWithCoalescing(
        'products',
        () => apiRequest<{ items: number[] }>('/products'),
        SWR_POLICIES.products,
        true,
      ),
    ]);
    expect(r1.items).toEqual([1, 2]);
    expect(r2.items).toEqual([1, 2]);
    expect(dispatchTimes).toHaveLength(1);

    // Two distinct requests must be spaced by >= 55ms by the FIFO queue
    await Promise.all([apiRequest('/settings'), apiRequest('/announcements')]);
    expect(dispatchTimes).toHaveLength(3);
    expect(dispatchTimes[2] - dispatchTimes[1]).toBeGreaterThanOrEqual(50);
  });

  it('enforces Burger-only +4K combo upgrade and evaluates vouchers accurately in CartProvider', () => {
    const { result } = renderHook(() => useCartStore(), {
      wrapper: CartProvider,
    });

    act(() => {
      result.current.addItem({
        code: '0047',
        name: 'Brown Melt Burger',
        category: 'CHICKEN BURGER BY LESSFILLE',
        variant: '',
        unitPrice: 26000,
        upgrade: true,
      });
      result.current.addItem({
        code: '0036',
        name: 'Bayam Goreng',
        category: 'LESSFILLE ADD-ON',
        variant: '',
        unitPrice: 3000,
        upgrade: true, // Must be ignored for non-Burger category!
      });
    });

    expect(result.current.totalQty).toBe(2);
    // Burger (26000 + 4000) + Bayam Goreng (3000 + 0) = 33000
    expect(result.current.subtotal).toBe(33000);
    expect(result.current.items[1].upgrade).toBe(false);

    const announcements: AnnouncementItem[] = [
      {
        id: 'ANN-1',
        title: 'Promo Hemat',
        message: 'Potongan 5K',
        category: 'voucher',
        audience: 'all',
        voucher_code: 'HEMAT5K',
        discount_type: 'fixed',
        discount_value: 5000,
        min_order: 20000,
        expires_at: '2099-12-31',
        active: true,
        created_at: new Date().toISOString(),
      },
    ];

    act(() => {
      result.current.setVoucherCode('hemat5k');
    });
    expect(result.current.voucherCode).toBe('HEMAT5K');

    const evaluated = result.current.evaluateVoucher(announcements, false);
    expect(evaluated?.errorReason).toBeNull();
    expect(evaluated?.discountIdr).toBe(5000);
  });
});
