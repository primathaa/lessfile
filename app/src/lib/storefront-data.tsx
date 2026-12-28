import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiRequest, getConfiguredApiUrl, onApiUnauthorized } from './api';
import {
  clearMemberSessionLocal,
  readMemberSession,
  subscribeMemberSession,
} from './auth';
import { useCartStore } from './cart-store';
import {
  isUpgradeEligibleCategory,
  normalizeMenuCode,
  resolveVoucherStatus,
} from './format';
import { parseBusinessTxt, parseMenuTxt } from './menu-parser';
import { getPublicOutletsStatus } from './pos-api';
import { POS_BRANCH_DIRECTORY } from './pos-receipt';
import { resolveOutletId } from './pos-schedule';
import { SWR_POLICIES, invalidateSwrKey, useSwrQuery } from './swr';
import type {
  AnnouncementItem,
  MemberUser,
  ParsedBusinessProfile,
  ParsedMenuCategory,
  ParsedMenuItem,
  ProductItem,
  PublicOutletStatus,
  PublicSettings,
} from './types';

export interface CatalogMenuItem extends ParsedMenuItem {
  stock: number | null;
  active: boolean;
}

export interface CatalogCategory extends Omit<ParsedMenuCategory, 'items'> {
  items: CatalogMenuItem[];
}

export interface StorefrontDataContextValue {
  categories: CatalogCategory[];
  allItems: CatalogMenuItem[];
  business: ParsedBusinessProfile | null;
  staticLoading: boolean;
  staticError: string | null;
  reloadStatic: () => Promise<void>;
  settings: PublicSettings;
  isMaintenance: boolean;
  announcements: AnnouncementItem[];
  redeemedVoucherCodes: ReadonlySet<string>;
  markVoucherRedeemedOptimistic: (code: string) => void;
  refreshProducts: () => Promise<void>;
  refreshAnnouncements: () => Promise<void>;
  memberToken: string | null;
  memberUser: MemberUser | null;
  memberLoading: boolean;
  refreshMemberProfile: () => Promise<void>;
  setMemberUserOptimistic: (user: MemberUser) => void;
  outletsStatus: PublicOutletStatus[];
  outletsLoaded: boolean;
  refreshOutletsStatus: () => Promise<void>;
  selectedBranch: string;
  setSelectedBranch: (branchNameOrId: string) => void;
  activeOutletStatus: PublicOutletStatus | null;
  openOutlets: PublicOutletStatus[];
  getOutletStatusForBranch: (branchNameOrId: string) => PublicOutletStatus | null;
}

const SELECTED_BRANCH_STORAGE_KEY = 'lessfile.selected_branch';

function readStoredBranch(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(SELECTED_BRANCH_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function writeStoredBranch(branchName: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (branchName) {
      window.localStorage.setItem(SELECTED_BRANCH_STORAGE_KEY, branchName);
    } else {
      window.localStorage.removeItem(SELECTED_BRANCH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  store_name: 'Chicken LessFille Solo',
  maintenance_mode: 'false',
  maintenance_message:
    'Situs sedang dalam pemeliharaan terjadwal. Pemesanan baru sementara dinonaktifkan.',
  whatsapp_admin: '6285641037428',
  open_hours: '10:00 - 21:30 WIB',
};

const StorefrontDataContext = createContext<StorefrontDataContextValue | null>(null);

function redeemedStorageKey(memberToken: string | null): string {
  return `lessfile_redeemed_vouchers_v1:${memberToken ? memberToken.slice(0, 12) : 'guest'}`;
}

function readRedeemedVoucherCodes(memberToken: string | null): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(redeemedStorageKey(memberToken));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((c) => String(c ?? '').trim().toUpperCase())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function writeRedeemedVoucherCodes(memberToken: string | null, codes: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(redeemedStorageKey(memberToken), JSON.stringify(codes));
  } catch {
    // Ignore storage quota errors
  }
}

function slugCategoryFromServer(categoryName: string): string {
  const upper = categoryName.toUpperCase();
  if (upper.includes('BURGER')) return 'burger';
  if (upper.includes('EKONOMIS')) return 'ekonomis';
  if (upper.includes('REGULER')) return 'reguler';
  if (upper.includes('ALACARTE')) return 'alacarte';
  if (upper.includes('ADD-ON')) return 'addon';
  return 'other';
}

export function StorefrontDataProvider({ children }: { children: React.ReactNode }) {
  const { syncCatalogPrices } = useCartStore();
  const [rawCategories, setRawCategories] = useState<ParsedMenuCategory[]>([]);
  const [business, setBusiness] = useState<ParsedBusinessProfile | null>(null);
  const [staticLoading, setStaticLoading] = useState(true);
  const [staticError, setStaticError] = useState<string | null>(null);

  const [memberToken, setMemberToken] = useState<string | null>(
    () => readMemberSession()?.token ?? null,
  );
  const [redeemedList, setRedeemedList] = useState<string[]>(() =>
    readRedeemedVoucherCodes(readMemberSession()?.token ?? null),
  );
  const [selectedBranchState, setSelectedBranchState] = useState<string>(readStoredBranch);
  const lastOutletVisibilityRefreshRef = useRef<number>(0);

  useEffect(() => {
    setRedeemedList(readRedeemedVoucherCodes(memberToken));
  }, [memberToken]);

  const redeemedVoucherCodes = useMemo<ReadonlySet<string>>(
    () => new Set(redeemedList),
    [redeemedList],
  );

  useEffect(() => {
    const syncAuth = () => {
      setMemberToken(readMemberSession()?.token ?? null);
    };
    const unsubStore = subscribeMemberSession(syncAuth);
    const unsub401 = onApiUnauthorized((scope) => {
      if (scope === 'member') {
        clearMemberSessionLocal();
      }
    });
    return () => {
      unsubStore();
      unsub401();
    };
  }, []);

  const loadStaticFiles = useCallback(async () => {
    setStaticLoading(true);
    setStaticError(null);
    try {
      const base = import.meta.env.BASE_URL || '/lessfile/';
      const [menuRes, bizRes] = await Promise.all([
        fetch(`${base}data/lessfilemenu.txt`),
        fetch(`${base}data/Chicken%20LessFille%20Solo.txt`),
      ]);
      if (!menuRes.ok || !bizRes.ok) {
        throw new Error('Failed to fetch official menu/business text files');
      }
      const [menuTxt, bizTxt] = await Promise.all([menuRes.text(), bizRes.text()]);
      setRawCategories(parseMenuTxt(menuTxt));
      setBusiness(parseBusinessTxt(bizTxt));
    } catch (err) {
      setStaticError(err instanceof Error ? err.message : 'Static load failed');
    } finally {
      setStaticLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStaticFiles();
  }, [loadStaticFiles]);

  const hasApi = Boolean(getConfiguredApiUrl());

  const productsQuery = useSwrQuery<ProductItem[]>(
    hasApi ? 'products' : null,
    async () => {
      const res = await apiRequest<{ items: ProductItem[] }>('/products', {
        method: 'GET',
        authScope: 'public',
      });
      return Array.isArray(res.items) ? res.items : [];
    },
    SWR_POLICIES.products,
  );

  const settingsQuery = useSwrQuery<PublicSettings>(
    hasApi ? 'settings' : null,
    async () => {
      const res = await apiRequest<{ settings: Partial<PublicSettings> }>('/settings', {
        method: 'GET',
        authScope: 'public',
      });
      return {
        ...DEFAULT_PUBLIC_SETTINGS,
        ...(res.settings ?? {}),
      };
    },
    SWR_POLICIES.settings,
  );

  const outletsQuery = useSwrQuery<PublicOutletStatus[]>(
    hasApi ? 'outlets:status' : null,
    async () => {
      const res = await getPublicOutletsStatus();
      return Array.isArray(res.outlets) ? res.outlets : [];
    },
    SWR_POLICIES.outletsStatus,
  );

  const announcementsKey = hasApi
    ? memberToken
      ? `member:announcements:${memberToken.slice(0, 12)}`
      : 'announcements:guest'
    : null;

  const announcementsQuery = useSwrQuery<AnnouncementItem[]>(
    announcementsKey,
    async () => {
      interface RawPublicAnnouncement extends Partial<AnnouncementItem> {
        voucher?: {
          code?: string;
          discount_type?: 'fixed' | 'percent';
          discount_value?: number;
          max_discount?: number;
          min_order?: number;
          max_uses?: number;
          used_count?: number;
          per_user_limit?: number;
          expires_at?: string;
          terms?: string;
          status?: AnnouncementItem['voucher_status'];
        } | null;
      }
      const res = await apiRequest<{ items: RawPublicAnnouncement[] }>('/announcements', {
        method: 'GET',
        token: memberToken,
        authScope: 'public',
      });
      const list = Array.isArray(res.items) ? res.items : [];
      return list.map((raw): AnnouncementItem => {
        const v = raw.voucher;
        const audience = raw.audience === 'specific' ? 'specific' : 'all';
        const maxDiscount = Number(v?.max_discount ?? raw.max_discount) || 0;
        const maxUses = Number(v?.max_uses ?? raw.max_uses) || 0;
        const usedCount = Number(v?.used_count ?? raw.used_count) || 0;
        const rawPerUser = v?.per_user_limit ?? raw.per_user_limit;
        const perUserLimit =
          rawPerUser === undefined || rawPerUser === null || Number.isNaN(Number(rawPerUser))
            ? 1
            : Math.max(0, Number(rawPerUser));
        return {
          id: String(raw.id ?? ''),
          title: String(raw.title ?? ''),
          message: String(raw.message ?? ''),
          category: raw.category ?? 'info',
          audience,
          voucher_code: String(v?.code ?? raw.voucher_code ?? '')
            .trim()
            .toUpperCase(),
          discount_type:
            (v?.discount_type ?? raw.discount_type) === 'percent' ? 'percent' : 'fixed',
          discount_value: Number(v?.discount_value ?? raw.discount_value) || 0,
          max_discount: maxDiscount,
          min_order: Number(v?.min_order ?? raw.min_order) || 0,
          max_uses: maxUses,
          used_count: usedCount,
          per_user_limit: perUserLimit,
          expires_at: String(v?.expires_at ?? raw.expires_at ?? ''),
          terms: String(v?.terms ?? raw.terms ?? ''),
          voucher_status: v?.status ?? raw.voucher_status,
          active: raw.active !== undefined ? Boolean(raw.active) : true,
          created_at: String(raw.created_at ?? ''),
          is_personal: Boolean(raw.is_personal || audience === 'specific'),
        };
      });
    },
    memberToken ? SWR_POLICIES.announcementsMember : SWR_POLICIES.announcementsGuest,
  );

  const memberProfileQuery = useSwrQuery<MemberUser>(
    hasApi && memberToken ? `member:profile:${memberToken.slice(0, 12)}` : null,
    async () => {
      try {
        const res = await apiRequest<{ user: MemberUser }>('/auth/user/profile', {
          method: 'GET',
          token: memberToken,
          authScope: 'member',
        });
        return res.user;
      } catch (err) {
        if (err instanceof ApiError && (err.code === 401 || err.code === 403)) {
          clearMemberSessionLocal();
        }
        throw err;
      }
    },
    SWR_POLICIES.session,
  );

  const categories = useMemo<CatalogCategory[]>(() => {
    const serverProducts = productsQuery.data;
    const hasServerOverlay = Array.isArray(serverProducts) && serverProducts.length > 0;
    const serverByCode = new Map<string, ProductItem>();

    if (hasServerOverlay) {
      for (const p of serverProducts) {
        const code = normalizeMenuCode(p.code);
        if (code) serverByCode.set(code, p);
      }
    }

    const usedCodes = new Set<string>();
    const mapped: CatalogCategory[] = rawCategories.map((cat) => {
      const items: CatalogMenuItem[] = [];
      for (const item of cat.items) {
        usedCodes.add(item.code);
        if (!hasServerOverlay) {
          items.push({
            ...item,
            stock: null,
            active: true,
          });
          continue;
        }
        const srv = serverByCode.get(item.code);
        if (!srv) {
          // Product was deactivated or removed on server
          continue;
        }
        items.push({
          ...item,
          name: srv.name || item.name,
          variant: srv.variant !== undefined ? srv.variant : item.variant,
          price: typeof srv.price === 'number' ? srv.price : item.price,
          stock: typeof srv.stock === 'number' ? srv.stock : null,
          active: srv.status === 'Aktif',
        });
      }
      return {
        ...cat,
        items,
      };
    });

    // Append any active custom server products created in Admin that weren't in static .txt
    if (hasServerOverlay) {
      for (const [code, srv] of serverByCode.entries()) {
        if (usedCodes.has(code) || srv.status !== 'Aktif') continue;
        const catKey = slugCategoryFromServer(srv.category);
        let targetCat = mapped.find((c) => c.key === catKey);
        if (!targetCat) {
          targetCat = {
            key: catKey,
            title: srv.category,
            badge: '',
            note: '',
            upgradeEligible: isUpgradeEligibleCategory(srv.category),
            isDenseList: catKey === 'addon',
            items: [],
          };
          mapped.push(targetCat);
        }
        targetCat.items.push({
          code,
          name: srv.name,
          groupName: srv.name,
          descriptionNote: '',
          categoryKey: targetCat.key,
          categoryTitle: srv.category,
          variant: srv.variant || '',
          price: srv.price,
          upgradeEligible: isUpgradeEligibleCategory(srv.category),
          isDenseAddon: targetCat.isDenseList,
          stock: srv.stock,
          active: true,
        });
      }
    }

    return mapped.filter((c) => c.items.length > 0);
  }, [productsQuery.data, rawCategories]);

  const allItems = useMemo(
    () => categories.flatMap((c) => c.items),
    [categories],
  );

  useEffect(() => {
    if (allItems.length === 0) return;
    const map = new Map<
      string,
      { price: number; name: string; variant: string; category: string }
    >();
    for (const it of allItems) {
      map.set(it.code, {
        price: it.price,
        name: it.name,
        variant: it.variant,
        category: it.categoryTitle,
      });
    }
    syncCatalogPrices(map);
  }, [allItems, syncCatalogPrices]);

  const settings = settingsQuery.data ?? DEFAULT_PUBLIC_SETTINGS;
  const isMaintenance = String(settings.maintenance_mode).toLowerCase() === 'true';

  const visibleAnnouncements = useMemo<AnnouncementItem[]>(() => {
    const raw = announcementsQuery.data ?? [];
    return raw.filter((ann) => {
      if (!ann.voucher_code) return true;
      const code = ann.voucher_code.trim().toUpperCase();
      if (redeemedVoucherCodes.has(code)) return false;
      if (resolveVoucherStatus(ann) !== 'Aktif') return false;
      return true;
    });
  }, [announcementsQuery.data, redeemedVoucherCodes]);

  const markVoucherRedeemedOptimistic = useCallback(
    (code: string) => {
      const clean = code.trim().toUpperCase();
      if (!clean) return;
      setRedeemedList((prev) => {
        if (prev.includes(clean)) return prev;
        const next = [...prev, clean];
        writeRedeemedVoucherCodes(memberToken, next);
        return next;
      });
      const current = announcementsQuery.data ?? [];
      if (current.length > 0) {
        announcementsQuery.mutate(
          current.filter((a) => (a.voucher_code || '').trim().toUpperCase() !== clean),
        );
      }
      if (announcementsKey) {
        invalidateSwrKey(announcementsKey);
      }
    },
    [announcementsKey, announcementsQuery, memberToken],
  );

  const refreshProducts = useCallback(async () => {
    await productsQuery.refresh(true);
  }, [productsQuery]);

  const refreshAnnouncements = useCallback(async () => {
    await announcementsQuery.refresh(true);
  }, [announcementsQuery]);

  const refreshMemberProfile = useCallback(async () => {
    await memberProfileQuery.refresh(true);
  }, [memberProfileQuery]);

  const setMemberUserOptimistic = useCallback(
    (user: MemberUser) => {
      memberProfileQuery.mutate(user);
    },
    [memberProfileQuery],
  );

  const outletsStatus = useMemo(
    () => (Array.isArray(outletsQuery.data) ? outletsQuery.data : []),
    [outletsQuery.data],
  );
  const outletsLoaded = outletsQuery.data !== undefined;

  const refreshOutletsStatus = useCallback(async () => {
    if (!hasApi) return;
    await outletsQuery.refresh(true);
  }, [hasApi, outletsQuery]);

  // Gently refresh live outlet status when window regains visibility (throttled >= 15s)
  useEffect(() => {
    if (!hasApi || typeof document === 'undefined') return;
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastOutletVisibilityRefreshRef.current < 15_000) return;
      lastOutletVisibilityRefreshRef.current = now;
      void outletsQuery.refresh(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hasApi, outletsQuery]);

  const defaultBranchName = useMemo(() => {
    if (memberProfileQuery.data?.branch) return memberProfileQuery.data.branch;
    if (business && business.branches.length > 0) return business.branches[0].name;
    if (outletsStatus.length > 0) {
      const openHit = outletsStatus.find((o) => o.effective_status === 'open');
      return openHit?.name || outletsStatus[0].name;
    }
    return POS_BRANCH_DIRECTORY[0].name;
  }, [business, memberProfileQuery.data?.branch, outletsStatus]);

  const selectedBranch = selectedBranchState || defaultBranchName;

  const setSelectedBranch = useCallback(
    (branchNameOrId: string) => {
      const trimmed = String(branchNameOrId || '').trim();
      if (!trimmed) return;
      const resolvedId = resolveOutletId(trimmed);
      const matchedFromBiz = business?.branches.find(
        (b) => resolveOutletId(b.name) === resolvedId || b.name === trimmed,
      );
      const matchedFromOutlets = outletsStatus.find(
        (o) => o.outlet_id === resolvedId || o.name === trimmed,
      );
      const canonicalName = matchedFromBiz?.name || matchedFromOutlets?.name || trimmed;
      setSelectedBranchState(canonicalName);
      writeStoredBranch(canonicalName);
      if (hasApi) {
        void outletsQuery.refresh(true);
      }
    },
    [business?.branches, hasApi, outletsQuery, outletsStatus],
  );

  const getOutletStatusForBranch = useCallback(
    (branchNameOrId: string): PublicOutletStatus | null => {
      if (outletsStatus.length === 0) return null;
      const clean = String(branchNameOrId || '').trim().toLowerCase();
      if (!clean) return null;
      const resolvedId = resolveOutletId(branchNameOrId);
      return (
        outletsStatus.find(
          (o) =>
            (resolvedId && o.outlet_id.toLowerCase() === resolvedId) ||
            o.outlet_id.toLowerCase() === clean ||
            o.name.toLowerCase() === clean,
        ) ?? null
      );
    },
    [outletsStatus],
  );

  const activeOutletStatus = useMemo(
    () => getOutletStatusForBranch(selectedBranch),
    [getOutletStatusForBranch, selectedBranch],
  );

  const openOutlets = useMemo(
    () => outletsStatus.filter((o) => o.effective_status === 'open'),
    [outletsStatus],
  );

  const value = useMemo<StorefrontDataContextValue>(
    () => ({
      categories,
      allItems,
      business,
      staticLoading,
      staticError,
      reloadStatic: loadStaticFiles,
      settings,
      isMaintenance,
      announcements: visibleAnnouncements,
      redeemedVoucherCodes,
      markVoucherRedeemedOptimistic,
      refreshProducts,
      refreshAnnouncements,
      memberToken,
      memberUser: memberToken ? (memberProfileQuery.data ?? null) : null,
      memberLoading: Boolean(memberToken) && memberProfileQuery.isLoading,
      refreshMemberProfile,
      setMemberUserOptimistic,
      outletsStatus,
      outletsLoaded,
      refreshOutletsStatus,
      selectedBranch,
      setSelectedBranch,
      activeOutletStatus,
      openOutlets,
      getOutletStatusForBranch,
    }),
    [
      categories,
      allItems,
      business,
      staticLoading,
      staticError,
      loadStaticFiles,
      settings,
      isMaintenance,
      visibleAnnouncements,
      redeemedVoucherCodes,
      markVoucherRedeemedOptimistic,
      refreshProducts,
      refreshAnnouncements,
      memberToken,
      memberProfileQuery.data,
      memberProfileQuery.isLoading,
      refreshMemberProfile,
      setMemberUserOptimistic,
      outletsStatus,
      outletsLoaded,
      refreshOutletsStatus,
      selectedBranch,
      setSelectedBranch,
      activeOutletStatus,
      openOutlets,
      getOutletStatusForBranch,
    ],
  );

  return <StorefrontDataContext.Provider value={value}>{children}</StorefrontDataContext.Provider>;
}

export function useStorefrontData(): StorefrontDataContextValue {
  const ctx = useContext(StorefrontDataContext);
  if (!ctx) {
    throw new Error('useStorefrontData must be used within StorefrontDataProvider');
  }
  return ctx;
}
