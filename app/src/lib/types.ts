export type ProductStatus = 'Aktif' | 'Nonaktif';

export interface ProductItem {
  id: string;
  code: string;
  name: string;
  category: string;
  variant: string;
  price: number;
  stock: number;
  status: ProductStatus;
  updated_at: string;
}

export interface OrderLineItem {
  code: string;
  name: string;
  variant: string;
  qty: number;
  unit_price: number;
  upgrade: boolean;
  upgrade_price: number;
  line_total: number;
}

export type TransactionType = 'IN' | 'OUT';
export type TransactionStatus = 'Proses' | 'Selesai' | 'Batal';

export interface TransactionItem {
  id: string;
  timestamp: string;
  user_name: string;
  user_email?: string;
  user_phone?: string;
  description?: string;
  category: string;
  type: TransactionType;
  amount: number;
  subtotal: number;
  discount_idr: number;
  voucher_code: string;
  status: TransactionStatus;
  branch: string;
  items: OrderLineItem[];
  stock_restored?: boolean;
}

export interface ScheduleItem {
  id: string;
  date: string;
  shift: string;
  start_time: string;
  end_time: string;
  duration_hours: number;
  staff: string;
  branch: string;
  active: boolean;
}

export interface SavedAddress {
  id: string;
  label: string;
  recipient: string;
  phone: string;
  address: string;
  branch: string;
  is_default: boolean;
}

export type UserStatus = 'Aktif' | 'Blocked';

export interface MemberUser {
  id: string;
  name: string;
  email: string;
  username: string;
  phone: string;
  address: string;
  saved_addresses: SavedAddress[];
  branch: string;
  status: UserStatus;
  last_login: string;
  auth_provider?: string;
}

export type AdminRole = 'owner' | 'staff';

export interface AdminAccount {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  updated_at: string;
}

export type AnnouncementCategory =
  | 'info'
  | 'update'
  | 'promo'
  | 'voucher'
  | 'maintenance'
  | 'milestone';

export type AnnouncementAudience = 'all' | 'specific';
export type DiscountType = 'fixed' | 'percent';
export type VoucherStatus = 'Aktif' | 'Nonaktif' | 'Kadaluarsa' | 'Habis';

export interface AnnouncementItem {
  id: string;
  title: string;
  message: string;
  category: AnnouncementCategory;
  audience: AnnouncementAudience;
  target_emails?: string;
  voucher_code: string;
  discount_type: DiscountType;
  discount_value: number;
  max_discount?: number;
  min_order: number;
  max_uses?: number;
  used_count?: number;
  per_user_limit?: number;
  expires_at: string;
  terms?: string;
  voucher_status?: VoucherStatus;
  active: boolean;
  created_at: string;
  created_by?: string;
  is_personal?: boolean;
}

export interface PublicSettings {
  store_name: string;
  maintenance_mode: string;
  maintenance_message: string;
  whatsapp_admin: string;
  open_hours: string;
}

export interface AdminSettings extends PublicSettings {
  low_stock_threshold: string;
  notif_new_tx: string;
  notif_low_stock: string;
  notif_shift: string;
}

export interface AuditItem {
  id?: string;
  timestamp: string;
  admin: string;
  action: string;
  target: string;
  status: string;
  details?: string;
  detail?: string;
}

export interface ParsedMenuItem {
  code: string;
  name: string;
  groupName: string;
  descriptionNote: string;
  categoryKey: string;
  categoryTitle: string;
  variant: string;
  price: number;
  upgradeEligible: boolean;
  isDenseAddon: boolean;
}

export interface ParsedMenuCategory {
  key: string;
  title: string;
  badge: string;
  note: string;
  upgradeEligible: boolean;
  isDenseList: boolean;
  items: ParsedMenuItem[];
}

export interface PackageTierInfo {
  name: string;
  priceHint: string;
  bullets: string[];
}

export interface BranchInfo {
  number: number;
  name: string;
  address: string;
  mapUrl: string;
}

export interface ParsedBusinessProfile {
  headline: string;
  intro: string;
  packages: PackageTierInfo[];
  sauceHeading: string;
  sauces: string[];
  experience: string[];
  branches: BranchInfo[];
  notes: string[];
  contacts: {
    email: string;
    instagram: string;
    instagramUrl: string;
    tiktok: string;
    tiktokUrl: string;
    linktreeUrl: string;
  };
  summary: string;
}
