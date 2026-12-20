import { normalizePhone } from './format';

export {
  UPGRADE_COMBO_PRICE_IDR,
  computeVoucherDiscount,
  formatIdr,
  formatJakartaDate,
  formatJakartaDateTime,
  generateClientOrderId,
  isUpgradeEligibleCategory,
  menuImageSrc,
  normalizeMenuCode,
  normalizePhone,
  todayJakartaYmd,
  validateEmail,
  validateUsername,
} from './format';

export function buildWhatsAppUrlSafePhone(rawPhone: string): string | null {
  const clean = normalizePhone(rawPhone);
  if (!clean) return null;
  return `https://wa.me/${clean}`;
}
