import { isUpgradeEligibleCategory, normalizeMenuCode } from './format';
import type {
  BranchInfo,
  PackageTierInfo,
  ParsedBusinessProfile,
  ParsedMenuCategory,
  ParsedMenuItem,
} from './types';

function cleanLine(raw: string): string {
  return raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
}

function slugifyCategory(title: string): string {
  const upper = title.toUpperCase();
  if (upper.includes('BURGER')) return 'burger';
  if (upper.includes('EKONOMIS')) return 'ekonomis';
  if (upper.includes('REGULER')) return 'reguler';
  if (upper.includes('ALACARTE')) return 'alacarte';
  if (upper.includes('ADD-ON')) return 'addon';
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function parsePriceK(raw: string): number | null {
  const match = /(\d+(?:[.,]\d+)?)\s*K\b/i.exec(raw);
  if (!match) return null;
  const val = Number.parseFloat(match[1].replace(',', '.'));
  if (!Number.isFinite(val)) return null;
  return Math.round(val * 1000);
}

function isCategoryHeading(line: string): { title: string; badge: string } | null {
  if (!line || line.includes('—') || line.startsWith('-') || /^menu\s*:/i.test(line)) {
    return null;
  }
  if (/\(\d{4,5}\)/.test(line)) return null;

  let badge = '';
  let base = line;
  const badgeMatch = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(line);
  if (badgeMatch) {
    base = badgeMatch[1].trim();
    badge = badgeMatch[2].trim();
  }
  if (!/[A-Z]/.test(base) || /[a-z]/.test(base)) {
    return null;
  }
  return { title: base, badge };
}

export function parseMenuTxt(rawText: string): ParsedMenuCategory[] {
  const lines = rawText.split(/\r?\n/);
  const categories: ParsedMenuCategory[] = [];
  let current: ParsedMenuCategory | null = null;
  let pendingGroupPrice: { groupName: string; price: number } | null = null;

  for (const rawLine of lines) {
    const line = cleanLine(rawLine);
    if (!line || /^menu\s*:/i.test(line)) continue;

    const heading = isCategoryHeading(line);
    if (heading) {
      const key = slugifyCategory(heading.title);
      current = {
        key,
        title: heading.title,
        badge: heading.badge,
        note: '',
        upgradeEligible: isUpgradeEligibleCategory(heading.title),
        isDenseList: key === 'addon',
        items: [],
      };
      categories.push(current);
      pendingGroupPrice = null;
      continue;
    }

    if (!current) continue;

    // Sub-bullet under group price (e.g. "- Saus Keju Alakarte (0040)" under "All Sauce — 6K")
    if (line.startsWith('-') && pendingGroupPrice) {
      const subMatch = /^-\s*(.+?)\s*\((\d{3,5})\)\s*$/.exec(line);
      if (subMatch) {
        const subName = subMatch[1].trim();
        const code = normalizeMenuCode(subMatch[2]);
        if (code) {
          current.items.push({
            code,
            name: subName,
            groupName: pendingGroupPrice.groupName,
            descriptionNote: '',
            categoryKey: current.key,
            categoryTitle: current.title,
            variant: '',
            price: pendingGroupPrice.price,
            upgradeEligible: current.upgradeEligible,
            isDenseAddon: current.isDenseList,
          });
          continue;
        }
      }
    }

    // Group header with price but no item code (e.g. "All Sauce — 6K")
    if (line.includes('—') && !/\(\d{3,5}\)/.test(line)) {
      const [left, right] = line.split('—').map((s) => s.trim());
      const price = parsePriceK(right);
      if (left && price !== null) {
        pendingGroupPrice = { groupName: left, price };
        continue;
      }
    }

    // Standard item line with "—" and one or more "(0001)" segments separated by "|"
    if (line.includes('—') && /\(\d{3,5}\)/.test(line)) {
      pendingGroupPrice = null;
      const dashIdx = line.indexOf('—');
      const rawLeft = line.slice(0, dashIdx).trim();
      const rawRight = line.slice(dashIdx + 1).trim();

      let baseName = rawLeft;
      let flavorHint = '';
      const hintMatch = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(rawLeft);
      if (hintMatch) {
        baseName = hintMatch[1].trim();
        flavorHint = hintMatch[2].trim();
      }

      const segments = rawRight.split('|').map((s) => s.trim());
      for (const seg of segments) {
        const codeMatch = /\((\d{3,5})\)\s*$/.exec(seg);
        if (!codeMatch) continue;
        const code = normalizeMenuCode(codeMatch[1]);
        const price = parsePriceK(seg);
        if (!code || price === null) continue;

        let withoutCode = seg.slice(0, codeMatch.index).trim();
        let extraNote = '';
        const extraNoteMatch = /\(([^)]+)\)\s*$/.exec(withoutCode);
        if (extraNoteMatch) {
          extraNote = extraNoteMatch[1].trim();
          withoutCode = withoutCode.slice(0, extraNoteMatch.index).trim();
        }

        const variant = withoutCode.replace(/\d+(?:[.,]\d+)?\s*K\b/gi, '').trim();
        const combinedNote = [flavorHint, extraNote].filter(Boolean).join(' · ');

        let displayName = baseName;
        if (baseName === 'Original / Spicy' && variant) {
          displayName = variant;
        }

        current.items.push({
          code,
          name: displayName,
          groupName: baseName,
          descriptionNote: combinedNote,
          categoryKey: current.key,
          categoryTitle: current.title,
          variant: baseName === 'Original / Spicy' ? '' : variant,
          price,
          upgradeEligible: current.upgradeEligible,
          isDenseAddon: current.isDenseList,
        });
      }
      continue;
    }

    // Category descriptive note line (e.g. "Upgrade ke Paket (+4K)..." or "Sudah termasuk Nasi...")
    pendingGroupPrice = null;
    current.note = current.note ? `${current.note} ${line}` : line;
  }

  return categories;
}

export function flattenParsedMenu(categories: ParsedMenuCategory[]): ParsedMenuItem[] {
  const result: ParsedMenuItem[] = [];
  for (const cat of categories) {
    for (const item of cat.items) {
      result.push(item);
    }
  }
  return result;
}

export function parseBusinessTxt(rawText: string): ParsedBusinessProfile {
  const lines = rawText.split(/\r?\n/).map(cleanLine);

  const profile: ParsedBusinessProfile = {
    headline: lines.find((l) => l.length > 0) ?? 'Chicken LessFille Solo',
    intro: '',
    packages: [],
    sauceHeading: 'Varian Saus',
    sauces: [],
    experience: [],
    branches: [],
    notes: [],
    contacts: {
      email: '',
      instagram: '',
      instagramUrl: '',
      tiktok: '',
      tiktokUrl: '',
      linktreeUrl: '',
    },
    summary: '',
  };

  let section = 'header';
  let currentPackage: PackageTierInfo | null = null;
  let currentBranch: BranchInfo | null = null;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || /^_+$/.test(line)) continue;

    if (/^(?:\d+\.\s*)?profil singkat/i.test(line)) {
      section = 'intro';
      continue;
    }
    if (/^(?:\d+\.\s*)?varian\s*&\s*harga/i.test(line)) {
      section = 'packages';
      continue;
    }
    if (/^(?:\d+\.\s*)?pengalaman makan/i.test(line)) {
      section = 'experience';
      currentPackage = null;
      continue;
    }
    if (/^(?:\d+\.\s*)?daftar cabang/i.test(line)) {
      section = 'branches';
      continue;
    }
    if (/^(?:\d+\.\s*)?kontak\s*&\s*media sosial/i.test(line)) {
      section = 'contacts';
      currentBranch = null;
      continue;
    }
    if (/^(?:\d+\.\s*)?catatan tambahan/i.test(line)) {
      section = 'notes';
      currentBranch = null;
      continue;
    }
    if (/^rangkuman\b/i.test(line)) {
      section = 'summary';
      continue;
    }

    if (section === 'intro') {
      profile.intro = profile.intro ? `${profile.intro} ${line}` : line;
      continue;
    }

    if (section === 'packages') {
      if (/^varian saus/i.test(line)) {
        section = 'sauces';
        profile.sauceHeading = line.replace(/:$/, '').trim();
        currentPackage = null;
        continue;
      }
      const pkgHeader = /^(Paket\s+[^(]+?)(?:\s*\(([^)]+)\))?:?\s*$/i.exec(line);
      if (pkgHeader && !/^[•\-*]/.test(line)) {
        currentPackage = {
          name: pkgHeader[1].trim(),
          priceHint: (pkgHeader[2] ?? '').trim(),
          bullets: [],
        };
        profile.packages.push(currentPackage);
        continue;
      }
      if (currentPackage && /^[•\-*]/.test(line)) {
        const bullet = line.replace(/^[•\-*]\s*/, '').trim();
        const priceBullet = /^harga\s*:\s*(.+)$/i.exec(bullet);
        if (priceBullet) {
          currentPackage.priceHint = priceBullet[1].trim();
        } else {
          currentPackage.bullets.push(bullet);
        }
      }
      continue;
    }

    if (section === 'sauces') {
      if (/^[•\-*]/.test(line)) {
        profile.sauces.push(line.replace(/^[•\-*]\s*/, '').trim());
      }
      continue;
    }

    if (section === 'experience') {
      if (/^[•\-*]/.test(line)) {
        profile.experience.push(line.replace(/^[•\-*]\s*/, '').trim());
      }
      continue;
    }

    if (section === 'branches') {
      const numberedBranch = /^(\d+)\.\s*(.+)$/.exec(line);
      const namedBranch = /^Cabang\s+(\d+)\s*[–—-]\s*(.+)$/i.exec(line);
      const match = numberedBranch ?? namedBranch;
      if (match) {
        currentBranch = {
          number: Number.parseInt(match[1], 10),
          name: match[2].trim(),
          address: '',
          mapUrl: '',
        };
        profile.branches.push(currentBranch);
        continue;
      }
      if (currentBranch) {
        const cleanAddr = line.replace(/^[•\-*]\s*/, '').trim();
        const urlMatch = /(https:\/\/\S+)/i.exec(cleanAddr);
        if (urlMatch) {
          currentBranch.mapUrl = urlMatch[1].trim();
        } else if (!/^map\s*:/i.test(cleanAddr)) {
          currentBranch.address = currentBranch.address
            ? `${currentBranch.address}, ${cleanAddr}`
            : cleanAddr;
          if (!currentBranch.mapUrl) {
            currentBranch.mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
              `${currentBranch.name} ${currentBranch.address}`,
            )}`;
          }
        }
      }
      continue;
    }

    if (section === 'notes') {
      if (/^[•\-*]/.test(line)) {
        profile.notes.push(line.replace(/^[•\-*]\s*/, '').trim());
      }
      continue;
    }

    if (section === 'contacts') {
      const clean = line.replace(/^[•\-*]\s*/, '').trim();
      if (/^email\s*:/i.test(clean)) {
        profile.contacts.email = clean.split(':').slice(1).join(':').trim();
      } else if (/^instagram\s*:/i.test(clean)) {
        const val = clean.replace(/^instagram\s*:\s*/i, '').trim();
        const urlMatch = /\((https:\/\/[^)]+)\)/.exec(val);
        const handle = val.replace(/\s*\(https:\/\/[^)]+\)/, '').trim();
        profile.contacts.instagram = handle;
        profile.contacts.instagramUrl = urlMatch
          ? urlMatch[1]
          : `https://www.instagram.com/${handle.replace(/^@/, '')}`;
      } else if (/^tiktok\s*:/i.test(clean)) {
        const val = clean.replace(/^tiktok\s*:\s*/i, '').trim();
        const urlMatch = /\((https:\/\/[^)]+)\)/.exec(val);
        const handle = val.replace(/\s*\(https:\/\/[^)]+\)/, '').trim();
        profile.contacts.tiktok = handle;
        profile.contacts.tiktokUrl = urlMatch
          ? urlMatch[1]
          : `https://www.tiktok.com/@${handle.replace(/^@/, '')}`;
      } else if (/linktr\.ee/i.test(clean)) {
        const urlMatch = /((?:https?:\/\/)?linktr\.ee\/\S+)/i.exec(clean);
        if (urlMatch) {
          const rawLink = urlMatch[1];
          profile.contacts.linktreeUrl = rawLink.startsWith('http')
            ? rawLink
            : `https://${rawLink}`;
        }
      }
      continue;
    }

    if (section === 'summary') {
      profile.summary = profile.summary ? `${profile.summary} ${line}` : line;
    }
  }

  return profile;
}
