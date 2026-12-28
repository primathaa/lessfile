import { formatIdr, formatJakartaDateTime, normalizePhone } from './format';
import { DEFAULT_OUTLET_CATALOG, parseHhMm, resolveOutletId } from './pos-schedule';
import type { Locale } from './i18n';
import type { OrderLifecycleStatus, TransactionItem } from './types';

export interface PosBranchDirectoryEntry {
  outlet_id: string;
  name: string;
  address: string;
  open_time: string;
  close_time: string;
}

export const POS_BRANCH_DIRECTORY: readonly PosBranchDirectoryEntry[] = [
  {
    outlet_id: 'colomadu',
    name: 'LessFille 1 – Colomadu',
    address: 'Ruko Harlin, Jl. Adi Sumarmo No.C2, Klagen, Malangjiwan, Kec. Colomadu, Karanganyar',
    open_time: DEFAULT_OUTLET_CATALOG[0].open_time,
    close_time: DEFAULT_OUTLET_CATALOG[0].close_time,
  },
  {
    outlet_id: 'kartasura',
    name: 'LessFille 2 – Kartasura',
    address: 'Jl. Joko Tingkir, Demangan (Dusun I), Makamhaji, Kec. Kartasura, Sukoharjo',
    open_time: DEFAULT_OUTLET_CATALOG[1].open_time,
    close_time: DEFAULT_OUTLET_CATALOG[1].close_time,
  },
  {
    outlet_id: 'baturan',
    name: 'LessFille 3 – Baturan',
    address: 'Jl. Baturan Raya No.33, Bonangan, Baturan, Kec. Colomadu, Karanganyar',
    open_time: DEFAULT_OUTLET_CATALOG[2].open_time,
    close_time: DEFAULT_OUTLET_CATALOG[2].close_time,
  },
] as const;

export function getPosBranchInfo(branchOrOutletId: string): PosBranchDirectoryEntry {
  const resolvedId = resolveOutletId(branchOrOutletId);
  const hit = POS_BRANCH_DIRECTORY.find((b) => b.outlet_id === resolvedId);
  if (hit) return hit;
  return {
    outlet_id: resolvedId || 'colomadu',
    name: branchOrOutletId || POS_BRANCH_DIRECTORY[0].name,
    address: 'Surakarta / Solo Raya',
    open_time: '10:00',
    close_time: '22:00',
  };
}

export function isOvernightSchedule(openTime: string, closeTime: string): boolean {
  const open = parseHhMm(openTime);
  const close = parseHhMm(closeTime);
  if (!open || !close) return false;
  return close.totalMinutes <= open.totalMinutes;
}

export function getOrderLifecycleStatus(tx: TransactionItem): OrderLifecycleStatus {
  if (tx.order_status) return tx.order_status;
  if (tx.status === 'Selesai') return 'completed';
  if (tx.status === 'Batal') return 'cancelled';
  return 'confirmed';
}

export function formatShortOrderCode(orderId: string): string {
  const raw = String(orderId || '').trim();
  if (!raw) return '—';
  const parts = raw.split('-');
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1];
    return tail.length >= 4 ? tail.slice(-6).toUpperCase() : raw.toUpperCase();
  }
  return raw.slice(-6).toUpperCase();
}

export interface ParsedOrderMeta {
  orderType: 'Dine-In' | 'Take-Away';
  address: string;
  customerNote: string;
}

export function parseOrderMeta(tx: TransactionItem): ParsedOrderMeta {
  const desc = String(tx.description ?? '');
  let orderType: 'Dine-In' | 'Take-Away' = 'Take-Away';
  if (/\[Dine-In\]/i.test(desc)) {
    orderType = 'Dine-In';
  } else if (/\[Take-Away\]/i.test(desc)) {
    orderType = 'Take-Away';
  }

  let address = '';
  let customerNote = '';

  const segments = desc.split('|').map((s) => s.trim());
  for (const seg of segments) {
    if (/^Alamat\s*:/i.test(seg)) {
      address = seg.replace(/^Alamat\s*:\s*/i, '').trim();
    } else if (/^Catatan\s*:/i.test(seg)) {
      customerNote = seg.replace(/^Catatan\s*:\s*/i, '').trim();
    }
  }

  return { orderType, address, customerNote };
}

export function formatCountdownMmSs(remainingMs: number): string {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatWibTimeOnly(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '--:--';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatReceiptStatusLabel(status: OrderLifecycleStatus, locale: Locale): string {
  const mapId: Record<OrderLifecycleStatus, string> = {
    pending_confirmation: 'Menunggu Konfirmasi',
    confirmed: 'Dikonfirmasi',
    cooking: 'Sedang Dimasak',
    ready: 'Siap Diambil',
    completed: 'Selesai',
    cancelled: 'Dibatalkan',
    expired: 'Kedaluwarsa',
  };
  const mapEn: Record<OrderLifecycleStatus, string> = {
    pending_confirmation: 'Pending Confirmation',
    confirmed: 'Confirmed',
    cooking: 'Cooking',
    ready: 'Ready for Pickup',
    completed: 'Completed',
    cancelled: 'Cancelled',
    expired: 'Expired',
  };
  return locale === 'en' ? mapEn[status] : mapId[status];
}

export function formatDigitalReceiptText(
  tx: TransactionItem,
  branchNameOrId: string,
  locale: Locale = 'id',
): string {
  const branch = getPosBranchInfo(tx.branch || branchNameOrId);
  const meta = parseOrderMeta(tx);
  const lifecycle = getOrderLifecycleStatus(tx);
  const timeStr = formatJakartaDateTime(tx.timestamp, locale);
  const isEn = locale === 'en';

  const lines: string[] = [
    '*CHICKEN LESSFILLE SOLO*',
    branch.name,
    branch.address,
    '--------------------------------',
    `${isEn ? 'Order No.' : 'No. Pesanan'}: ${tx.id}`,
    `${isEn ? 'Time' : 'Waktu'}: ${timeStr} WIB`,
    `${isEn ? 'Customer' : 'Pelanggan'}: ${tx.user_name || '-'}`,
  ];

  if (tx.user_phone) {
    lines.push(`WhatsApp: ${tx.user_phone}`);
  }
  lines.push(`${isEn ? 'Type' : 'Tipe'}: ${meta.orderType}`);
  lines.push(`${isEn ? 'Status' : 'Status'}: ${formatReceiptStatusLabel(lifecycle, locale)}`);
  lines.push('--------------------------------');

  if (tx.items && tx.items.length > 0) {
    for (const item of tx.items) {
      const variantPart = item.variant ? ` (${item.variant})` : '';
      const upgradePart = item.upgrade ? (isEn ? ' +Combo' : ' +Paket') : '';
      lines.push(
        `${item.qty}x ${item.name}${variantPart}${upgradePart} — ${formatIdr(item.line_total)}`,
      );
    }
  } else if (tx.description) {
    lines.push(tx.description);
  }

  if (meta.customerNote) {
    lines.push(`${isEn ? 'Notes' : 'Catatan'}: ${meta.customerNote}`);
  }
  if (meta.address) {
    lines.push(`${isEn ? 'Address' : 'Alamat'}: ${meta.address}`);
  }

  lines.push('--------------------------------');
  const subtotal = tx.subtotal > 0 ? tx.subtotal : tx.amount + (tx.discount_idr || 0);
  lines.push(`${isEn ? 'Subtotal' : 'Subtotal'}: ${formatIdr(subtotal)}`);
  if (tx.discount_idr > 0) {
    const voucherTag = tx.voucher_code ? ` (${tx.voucher_code})` : '';
    lines.push(
      `${isEn ? 'Discount' : 'Diskon'}${voucherTag}: -${formatIdr(tx.discount_idr)}`,
    );
  }
  lines.push(`*${isEn ? 'TOTAL DUE' : 'TOTAL BAYAR'}: ${formatIdr(tx.amount)}*`);
  lines.push('--------------------------------');
  lines.push(
    isEn
      ? 'Thank you for ordering from Chicken LessFille Solo!'
      : 'Terima kasih sudah memesan di Chicken LessFille Solo!',
  );

  return lines.join('\n');
}

/**
 * Generates a https://wa.me/62... URL with the formatted digital receipt text.
 * Returns null if the customer phone number is missing or invalid.
 */
export function buildWhatsAppReceiptUrl(
  rawPhone: string | null | undefined,
  receiptText: string,
): string | null {
  const normalized = normalizePhone(rawPhone);
  if (!normalized) return null;
  const international = normalized.startsWith('0') ? `62${normalized.slice(1)}` : normalized;
  return `https://wa.me/${international}?text=${encodeURIComponent(receiptText)}`;
}
