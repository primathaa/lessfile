import { formatIdr, normalizePhone } from './format';
import type { TransactionItem } from './types';

export interface WhatsAppHandoffParams {
  adminPhone: string;
  transaction: TransactionItem;
  customerName: string;
  branch: string;
  orderType: 'Dine-In' | 'Take-Away';
  paymentMethod: string;
  address?: string;
  notes?: string;
  itemNotes?: Record<string, string>;
  labels: {
    greeting: string;
    orderId: string;
    branch: string;
    customer: string;
    orderType: string;
    payment: string;
    address: string;
    items: string;
    subtotal: string;
    discount: string;
    total: string;
    notes: string;
    upgradeTag: string;
  };
}

export function buildWhatsAppOrderMessage(params: WhatsAppHandoffParams): string {
  const { transaction, labels } = params;
  const lines: string[] = [
    labels.greeting,
    '',
    `*${labels.orderId}:* ${transaction.id}`,
    `*${labels.customer}:* ${params.customerName}`,
    `*${labels.branch}:* ${params.branch}`,
    `*${labels.orderType}:* ${params.orderType}`,
    `*${labels.payment}:* ${params.paymentMethod}`,
  ];

  if (params.address && params.address.trim()) {
    lines.push(`*${labels.address}:* ${params.address.trim()}`);
  }

  lines.push('', `*${labels.items}:*`);
  for (const item of transaction.items) {
    const variantPart = item.variant ? ` (${item.variant})` : '';
    const upgradePart = item.upgrade ? ` [${labels.upgradeTag}]` : '';
    const lineKey = `${item.code}:${item.upgrade ? '1' : '0'}`;
    const itemNote = params.itemNotes?.[lineKey]?.trim();
    lines.push(
      `- ${item.qty}x ${item.name}${variantPart}${upgradePart} — ${formatIdr(item.line_total)}`,
    );
    if (itemNote) {
      lines.push(`  (${itemNote})`);
    }
  }

  lines.push('');
  if (transaction.discount_idr > 0) {
    lines.push(`${labels.subtotal}: ${formatIdr(transaction.subtotal)}`);
    lines.push(
      `${labels.discount}${transaction.voucher_code ? ` (${transaction.voucher_code})` : ''}: -${formatIdr(
        transaction.discount_idr,
      )}`,
    );
  }
  lines.push(`*${labels.total}: ${formatIdr(transaction.amount)}*`);

  if (params.notes && params.notes.trim()) {
    lines.push('', `*${labels.notes}:* ${params.notes.trim()}`);
  }

  return lines.join('\n');
}

export function buildWhatsAppUrl(rawAdminPhone: string, message: string): string | null {
  const cleanPhone = normalizePhone(rawAdminPhone);
  if (!cleanPhone) return null;
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}
