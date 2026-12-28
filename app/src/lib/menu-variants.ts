import type { CatalogMenuItem } from './storefront-data';

export type VariantKind = 'original' | 'spicy' | 'other';

export interface MenuVariantOption {
  item: CatalogMenuItem;
  label: string;
  kind: VariantKind;
  available: boolean;
}

export interface MenuVariantGroup {
  groupKey: string;
  baseName: string;
  categoryKey: string;
  categoryTitle: string;
  variants: MenuVariantOption[];
  hasMultipleVariants: boolean;
}

export function normalizeVariantKind(label: string): VariantKind {
  const clean = String(label || '').trim().toLowerCase();
  if (!clean) return 'other';
  if (/\bspicy\b|\bpedas\b/.test(clean)) return 'spicy';
  if (/\boriginal\b|\bori\b/.test(clean)) return 'original';
  return 'other';
}

export function isVariantAvailable(item: CatalogMenuItem): boolean {
  if (item.active === false) return false;
  if (item.stock !== null && item.stock <= 0) return false;
  return true;
}

function variantSortRank(opt: MenuVariantOption): number {
  if (opt.kind === 'original') return 0;
  if (opt.kind === 'spicy') return 1;
  return 2;
}

interface ExtractedVariantMeta {
  groupSlug: string;
  baseName: string;
  variantLabel: string;
}

function isGenericVariantPlaceholder(raw: string): boolean {
  const clean = String(raw || '').trim().toLowerCase();
  return (
    clean === '' ||
    clean === 'regular' ||
    clean === 'reguler' ||
    clean === 'standard' ||
    clean === 'standar' ||
    clean === 'normal' ||
    clean === 'plain' ||
    clean === 'default' ||
    clean === '-'
  );
}

function canonicalVariantLabel(raw: string, fallbackKind: VariantKind): string {
  const kind = normalizeVariantKind(raw);
  if (kind === 'spicy') return 'Spicy';
  if (kind === 'original') return 'Original';
  if (fallbackKind === 'spicy') return 'Spicy';
  if (fallbackKind === 'original') return 'Original';
  return raw.trim();
}

function extractVariantMeta(item: CatalogMenuItem): ExtractedVariantMeta {
  const rawName = String(item.name || '').replace(/\s+/g, ' ').trim();
  const rawVariant = String(item.variant || '').replace(/\s+/g, ' ').trim();
  const rawGroup = String(item.groupName || '').replace(/\s+/g, ' ').trim();

  const lowerName = rawName.toLowerCase();
  const lowerGroup = rawGroup.toLowerCase();
  const nameKind = normalizeVariantKind(rawName);
  const variantKind = normalizeVariantKind(rawVariant);

  // Pattern B: Plain/Regular "Original" & "Spicy" pairs within a category
  // Handles both static txt (variant="") and Google Sheets CSV (variant="Regular") as well as "Original / Spicy"
  const isPlainPair =
    lowerName === 'original' ||
    lowerName === 'spicy' ||
    lowerName === 'pedas' ||
    lowerName === 'original / spicy' ||
    lowerGroup === 'original / spicy';

  if (
    isPlainPair &&
    (isGenericVariantPlaceholder(rawVariant) ||
      variantKind === 'original' ||
      variantKind === 'spicy')
  ) {
    const label =
      variantKind !== 'other'
        ? canonicalVariantLabel(rawVariant, variantKind)
        : canonicalVariantLabel(rawName, nameKind);
    return {
      groupSlug: 'original-spicy',
      baseName: 'Original / Spicy',
      variantLabel: label,
    };
  }

  // Pattern A (explicit Original / Spicy variant field): e.g. Hot Magma + Original / Spicy, Honey + Original / Spicy
  if (variantKind === 'original' || variantKind === 'spicy') {
    const strippedName = rawName
      .replace(/(?:\s*[-–—(]\s*|\s+)(?:Original|Spicy|Pedas)\s*\)?$/i, '')
      .trim();
    const cleanBase = strippedName.length >= 2 ? strippedName : rawName;
    return {
      groupSlug: cleanBase.toLowerCase(),
      baseName: cleanBase,
      variantLabel: canonicalVariantLabel(rawVariant, variantKind),
    };
  }

  // Pattern A (variant keyword embedded in name, even when Sheets variant field is empty or "Regular")
  const suffixMatch = /^(.*?)(?:\s*[-–—(]\s*|\s+)(Original|Spicy|Pedas)\s*\)?$/i.exec(rawName);
  if (suffixMatch && suffixMatch[1].trim().length >= 2) {
    const base = suffixMatch[1].trim();
    const matchedKind = normalizeVariantKind(suffixMatch[2]);
    return {
      groupSlug: base.toLowerCase(),
      baseName: base,
      variantLabel: canonicalVariantLabel(suffixMatch[2], matchedKind),
    };
  }

  // Other non-generic custom variant label (if added via Admin)
  if (rawVariant && !isGenericVariantPlaceholder(rawVariant)) {
    return {
      groupSlug: rawName.toLowerCase(),
      baseName: rawName,
      variantLabel: rawVariant,
    };
  }

  // Single item without variants (ignore generic "Regular" placeholder badge)
  return {
    groupSlug: `single:${item.code}`,
    baseName: rawName,
    variantLabel: '',
  };
}

/**
 * Groups menu items sharing the same base name & category (e.g. Original + Spicy)
 * into unified UI card groups while preserving original CatalogMenuItem payloads
 * (code/SKU, price, full name, variant) for cart and backend compatibility.
 */
export function groupMenuVariants(items: CatalogMenuItem[]): MenuVariantGroup[] {
  const order: string[] = [];
  const buckets = new Map<
    string,
    {
      baseName: string;
      categoryKey: string;
      categoryTitle: string;
      variants: MenuVariantOption[];
    }
  >();

  for (const item of items) {
    const meta = extractVariantMeta(item);
    const key = `${item.categoryKey}::${meta.groupSlug}`;
    const option: MenuVariantOption = {
      item,
      label: meta.variantLabel,
      kind: normalizeVariantKind(meta.variantLabel),
      available: isVariantAvailable(item),
    };

    const existing = buckets.get(key);
    if (existing) {
      existing.variants.push(option);
    } else {
      order.push(key);
      buckets.set(key, {
        baseName: meta.baseName,
        categoryKey: item.categoryKey,
        categoryTitle: item.categoryTitle,
        variants: [option],
      });
    }
  }

  return order.map((groupKey) => {
    const bucket = buckets.get(groupKey)!;
    const sortedVariants = [...bucket.variants].sort((a, b) => {
      const rankDiff = variantSortRank(a) - variantSortRank(b);
      if (rankDiff !== 0) return rankDiff;
      return a.label.localeCompare(b.label);
    });
    const hasMultipleVariants = sortedVariants.length > 1;
    // Single-item groups keep their exact original item name (e.g. lone "Original" stays "Original")
    const baseName = hasMultipleVariants ? bucket.baseName : sortedVariants[0].item.name;

    return {
      groupKey,
      baseName,
      categoryKey: bucket.categoryKey,
      categoryTitle: bucket.categoryTitle,
      variants: sortedVariants,
      hasMultipleVariants,
    };
  });
}

export function detectSearchVariantPreference(rawQuery: string): 'original' | 'spicy' | null {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return null;
  if (/\bspicy\b|\bpedas\b/.test(q)) return 'spicy';
  if (/\boriginal\b|\bori\b/.test(q)) return 'original';
  return null;
}

export function getDefaultVariantCode(
  group: MenuVariantGroup,
  preferredKind?: 'original' | 'spicy' | null,
): string {
  if (preferredKind) {
    const preferredAvailable = group.variants.find(
      (v) => v.kind === preferredKind && v.available,
    );
    if (preferredAvailable) return preferredAvailable.item.code;
  }

  const firstAvailable = group.variants.find((v) => v.available);
  if (firstAvailable) return firstAvailable.item.code;

  if (preferredKind) {
    const preferredAny = group.variants.find((v) => v.kind === preferredKind);
    if (preferredAny) return preferredAny.item.code;
  }

  return group.variants[0]?.item.code ?? '';
}

export function matchesMenuGroupSearch(group: MenuVariantGroup, rawQuery: string): boolean {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return true;

  const tokens = q.split(/\s+/).filter(Boolean);
  const haystack = [
    group.baseName,
    group.categoryTitle,
    ...group.variants.flatMap((v) => [
      v.label,
      v.item.name,
      v.item.variant,
      v.item.code,
      v.item.descriptionNote,
      v.item.groupName,
    ]),
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((tok) => haystack.includes(tok));
}
