/**
 * Chicken LessFille Solo — Google Sheets API Backend v2 (Google Apps Script Web App)
 *
 * Manual Setup (jalankan di editor Apps Script, bukan lewat HTTP):
 * 1. setupSecrets()                                       — buat TOKEN_SECRET di ScriptProperties
 * 2. migrateSchemas()                                     — buat 8 sheet & tambah kolom aditif Transactions
 * 3. setupInitialAdmin(email, password, name)             — buat akun owner pertama (password 8-128 karakter)
 * 4. createAdminAccount(email, password, name, role)      — tambah akun admin baru ("owner" atau "staff")
 * 5. resetAdminPassword(email, newPassword)               — pemulihan password admin & hanguskan sesi lama
 */

const SHEET_SCHEMAS = {
  AdminAuth: ["id", "email", "name", "password_hash", "role", "updated_at"],
  Products: ["id", "code", "name", "category", "variant", "price", "stock", "status", "updated_at"],
  Transactions: [
    "id",
    "timestamp",
    "user_name",
    "user_email",
    "description",
    "category",
    "type",
    "amount",
    "status",
    "branch",
    "user_phone",
    "subtotal",
    "discount_idr",
    "voucher_code",
    "items_json",
    "stock_restored",
    "order_status",
    "confirm_deadline",
    "confirm_extended_count",
    "confirmed_at",
    "confirmed_by",
    "cooking_at",
    "ready_at",
    "completed_at",
    "cancelled_at",
    "cancel_reason",
  ],
  Schedules: ["id", "date", "shift", "start_time", "end_time", "duration_hours", "staff", "branch", "active"],
  Users: [
    "id",
    "name",
    "email",
    "username",
    "password_hash",
    "phone",
    "address",
    "saved_addresses",
    "branch",
    "status",
    "last_login",
    "auth_provider",
    "google_sub",
  ],
  Announcements: [
    "id",
    "title",
    "message",
    "category",
    "audience",
    "target_emails",
    "voucher_code",
    "discount_type",
    "discount_value",
    "max_discount",
    "min_order",
    "max_uses",
    "used_count",
    "per_user_limit",
    "expires_at",
    "terms",
    "voucher_status",
    "active",
    "created_at",
    "created_by",
  ],
  Vouchers: [
    "code",
    "title",
    "type",
    "value",
    "max_discount",
    "min_order",
    "max_uses",
    "used_count",
    "per_user_limit",
    "expires_at",
    "terms",
    "status",
    "audience",
    "target_emails",
    "announcement_id",
    "updated_at",
  ],
  VoucherRedemptions: ["id", "voucher_code", "announcement_id", "order_id", "customer_key", "redeemed_at"],
  OutletOps: [
    "outlet_id",
    "open_time",
    "close_time",
    "session_open_until",
    "opened_at",
    "opened_by",
    "is_holiday",
    "holiday_reason",
    "holiday_date",
    "updated_at",
    "updated_by",
  ],
  CashierPins: [
    "pin_id",
    "outlet_id",
    "staff_name",
    "pin_hash",
    "pin_salt",
    "is_active",
    "created_at",
    "updated_at",
  ],
  Sessions: ["jti", "typ", "email", "role", "pwd_ver", "iat", "exp", "revoked_at", "outlet_id", "staff_name", "pin_id"],
  Settings: ["key", "value"],
  AuditLog: ["id", "timestamp", "admin", "action", "target", "status", "details"],
};

const SCHEMA_VERSION = "7";
const UPGRADE_PRICE_IDR = 4000;
const PASSWORD_HASH_ITERATIONS = 2000;
const DUMMY_PASSWORD_HASH =
  "pbkdf2_sha256$" +
  PASSWORD_HASH_ITERATIONS +
  "$0123456789abcdef0123456789abcdef$0000000000000000000000000000000000000000000000000000000000000000";
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const MAX_PAYLOAD_LENGTH = 512000; // 512 KB
const ADMIN_SESSION_TTL_SEC = 604800; // 7 hari
const MEMBER_SESSION_TTL_SEC = 2592000; // 30 hari
const CASHIER_SESSION_TTL_SEC = 57600; // 16 jam (aman untuk shift lintas tengah malam)
const SESSION_CACHE_TTL_SEC = 21600; // 6 jam (batas aman CacheService)
const MAX_SESSION_ROWS = 500;
const MAX_SESSIONS_PER_ACCOUNT = 5;
const REVOKED_MARKER_TTL_SEC = 600; // 10 menit anti zombie session
const CASHIER_LOGIN_RL_WINDOW_SEC = 900; // 15 menit (per client & per cabang)
const CASHIER_LOGIN_RL_MAX_FAILS = 5; // maks 5 gagal per (outlet, client) / 15 menit
const CASHIER_LOGIN_OUTLET_RL_MAX_FAILS = 15; // maks 15 gagal per cabang / 15 menit (anti bypass client_id)
const CASHIER_LOGIN_GLOBAL_RL_WINDOW_SEC = 60; // 1 menit (lintas cabang)
const CASHIER_LOGIN_GLOBAL_RL_MAX_FAILS = 30; // maks 30 gagal global kasir / 1 menit
const PUBLIC_OUTLETS_CACHE_TTL_SEC = 20; // 20 detik cache status outlet publik
const OUTLET_VERSION_TTL_SEC = 21600; // 6 jam cache versi polling & konfigurasi outlet cabang
const ORDER_CONFIRM_TIMEOUT_SEC = 300; // 5 menit batas konfirmasi kasir
const ORDER_EXTEND_DURATION_SEC = 180; // +3 menit perpanjangan pelanggan
const ORDER_EXTEND_GRACE_SEC = 60; // 60 detik masa tenggang pasca-expired
const ORDER_EXTEND_MAX_COUNT = 1;
const EXTEND_WAIT_RL_WINDOW_SEC = 900; // 15 menit anti probing /extend-wait
const EXTEND_WAIT_RL_MAX_ATTEMPTS = 10; // maks 10 percobaan per orderId & per kontak / 15 menit
const DEFAULT_OUTLETS = [
  {
    outlet_id: "colomadu",
    name: "LessFille 1 – Colomadu",
    open_time: "10:00",
    close_time: "22:00",
  },
  {
    outlet_id: "kartasura",
    name: "LessFille 2 – Kartasura",
    open_time: "10:00",
    close_time: "22:00",
  },
  {
    outlet_id: "baturan",
    name: "LessFille 3 – Baturan",
    open_time: "10:00",
    close_time: "22:00",
  },
];
const VALID_ORDER_TRANSITIONS = {
  pending_confirmation: ["confirmed", "cancelled"],
  confirmed: ["cooking", "cancelled"],
  cooking: ["ready", "cancelled"],
  ready: ["completed"],
};
const LOGIN_RL_WINDOW_SEC = 900; // 15 menit
const LOGIN_RL_MAX_FAILS = 5;
const LOGIN_SUCCESS_RL_WINDOW_SEC = 900; // 15 menit
const LOGIN_SUCCESS_RL_MAX = 20; // cegah spam tulis sheet Sessions
const LOGIN_GLOBAL_RL_WINDOW_SEC = 60; // 1 menit (anti credential stuffing lintas akun)
const LOGIN_GLOBAL_ADMIN_MAX_FAILS = 15;
const LOGIN_GLOBAL_MEMBER_MAX_FAILS = 30;
const GOOGLE_LOGIN_RL_WINDOW_SEC = 60; // 1 menit
const GOOGLE_LOGIN_RL_GLOBAL_MAX = 40;
const OTP_TTL_SEC = 600; // 10 menit
const OTP_RESEND_COOLDOWN_SEC = 60; // 60 detik
const OTP_MAX_SENDS_PER_EMAIL_DAY = 3; // maks 3x kirim per email per 24 jam
const OTP_MAX_VERIFY_ATTEMPTS = 5; // maks 5x salah sebelum hangus
const OTP_DAILY_GLOBAL_LIMIT = 85; // cadangan aman dari limit gratis MailApp 100/hari
const OTP_PROPS_PRUNE_INTERVAL_SEC = 21600; // 6 jam throttle pembersihan ScriptProperties OTP
const OTP_REQ_RL_WINDOW_SEC = 60; // 1 menit (batas global request OTP)
const OTP_REQ_RL_GLOBAL_MAX = 10; // maks 10 permintaan OTP/menit global
const OTP_REQ_RL_KEY_WINDOW_SEC = 300; // 5 menit (batas per email/HP anti enumeration)
const OTP_REQ_RL_KEY_MAX = 5; // maks 5 permintaan per email/HP dalam 5 menit
const LOOKUP_RL_WINDOW_SEC = 900; // 15 menit (anti brute-force lookup gagal)
const LOOKUP_RL_MAX_ATTEMPTS = 10; // maks 10x lookup gagal per kontak & per orderId / 15 menit
const LOOKUP_POLL_RL_WINDOW_SEC = 60; // 1 menit (plafon polling wajar)
const LOOKUP_POLL_RL_PAIR_MAX = 30; // maks 30 req/menit per kombinasi (kontak, orderId)
const LOOKUP_POLL_RL_GLOBAL_MAX = 300; // maks 300 req/menit global
const ORDER_RL_WINDOW_SEC = 60; // 1 menit
const ORDER_RL_PHONE_MAX = 8;
const ORDER_RL_GLOBAL_MAX = 60;
const REGISTER_RL_WINDOW_SEC = 300; // 5 menit
const REGISTER_RL_KEY_MAX = 5;
const REGISTER_RL_GLOBAL_MAX = 30;
const VOUCHER_VAL_RL_WINDOW_SEC = 60; // 1 menit
const VOUCHER_VAL_RL_CONTACT_MAX = 15;
const VOUCHER_VAL_RL_GLOBAL_MAX = 90;
const IDEMPOTENCY_TTL_SEC = 600; // 10 menit
const LOCK_TIMEOUT_MS = 15000;
const MAX_AUDIT_ROWS = 500;
const MAX_IMPORT_ROWS = 500;
const MAX_ORDER_ITEMS = 50;
const MAX_ITEM_QTY = 20;
const MAX_ORDER_TOTAL_QTY = 30;
const MAX_SAVED_ADDRESSES = 10;
const MAX_TARGET_EMAILS = 500;

const PUBLIC_SETTING_KEYS = [
  "store_name",
  "maintenance_mode",
  "maintenance_message",
  "whatsapp_admin",
  "open_hours",
];

const DEFAULT_SETTINGS = {
  store_name: "Chicken LessFille Solo",
  maintenance_mode: "false",
  maintenance_message: "Situs sedang dalam pemeliharaan. Terima kasih atas pengertiannya.",
  whatsapp_admin: "6285641037428",
  open_hours: "10:00–22:00",
  notif_new_tx: "true",
  notif_low_stock: "true",
  low_stock_threshold: "10",
  notif_shift: "true",
};

const ALLOWED_ANN_CATEGORIES = ["info", "update", "promo", "voucher", "maintenance", "milestone"];

let _idSeq = 0;

/* ========================== Response & Logging ========================== */

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function ok(payload) {
  return jsonResponse(Object.assign({ ok: true, code: 200 }, payload || {}));
}

function fail(code, error, meta) {
  const out = { ok: false, code: code, error: error };
  if (meta !== undefined) out.meta = meta;
  return jsonResponse(out);
}

function logInternalError(context, err) {
  const errId = "ERR-" + randomHex(4).toUpperCase();
  console.error("[" + errId + "] " + context + ": " + (err && err.message ? err.message : String(err)));
  return errId;
}

/* ========================== Crypto & Encoding ========================== */

function bytesToHex(bytes) {
  return bytes
    .map(function (b) {
      const v = b < 0 ? b + 256 : b;
      return (v < 16 ? "0" : "") + v.toString(16);
    })
    .join("");
}

function bytesToBase64Url(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
}

function sha256Bytes(str) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str), Utilities.Charset.UTF_8);
}

function sha256Hex(str) {
  return bytesToHex(sha256Bytes(str));
}

function hmacSha256Base64Url(data, secret) {
  const sigBytes = Utilities.computeHmacSha256Signature(String(data), String(secret), Utilities.Charset.UTF_8);
  return bytesToBase64Url(sigBytes);
}

function randomBytes(numBytes) {
  const out = [];
  let counter = 0;
  while (out.length < numBytes) {
    const seed = Utilities.getUuid() + ":" + Date.now() + ":" + Math.random() + ":" + counter++;
    const digest = sha256Bytes(seed);
    for (let i = 0; i < digest.length && out.length < numBytes; i++) {
      out.push(digest[i]);
    }
  }
  return out;
}

function randomHex(numBytes) {
  return bytesToHex(randomBytes(numBytes));
}

function randomBase64Url(numBytes) {
  return bytesToBase64Url(randomBytes(numBytes));
}

function constantTimeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function derivePasswordKey(password, salt, iterations) {
  const pwd = String(password);
  let uBytes = Utilities.computeHmacSha256Signature(String(salt) + ":1", pwd, Utilities.Charset.UTF_8);
  const acc = new Array(uBytes.length);
  for (let b = 0; b < uBytes.length; b++) {
    acc[b] = uBytes[b] & 0xff;
  }
  for (let i = 1; i < iterations; i++) {
    uBytes = Utilities.computeHmacSha256Signature(bytesToHex(uBytes), pwd, Utilities.Charset.UTF_8);
    for (let b = 0; b < acc.length; b++) {
      acc[b] = acc[b] ^ (uBytes[b] & 0xff);
    }
  }
  return bytesToHex(acc);
}

function hashPassword(password) {
  const pwd = String(password || "");
  if (pwd.length < MIN_PASSWORD_LENGTH || pwd.length > MAX_PASSWORD_LENGTH) {
    throw new Error("Password harus " + MIN_PASSWORD_LENGTH + "-" + MAX_PASSWORD_LENGTH + " karakter");
  }
  const salt = randomHex(16);
  const hash = derivePasswordKey(pwd, salt, PASSWORD_HASH_ITERATIONS);
  return "pbkdf2_sha256$" + PASSWORD_HASH_ITERATIONS + "$" + salt + "$" + hash;
}

function verifyPassword(password, stored) {
  if (password === null || password === undefined) {
    return { valid: false, needsRehash: false };
  }
  const pwd = String(password);
  if (pwd.length === 0 || pwd.length > MAX_PASSWORD_LENGTH) {
    return { valid: false, needsRehash: false };
  }
  const s = String(stored || "").trim();
  if (!s) return { valid: false, needsRehash: false };

  if (s.indexOf("pbkdf2_sha256$") === 0) {
    const parts = s.split("$");
    if (parts.length !== 4 || !parts[1] || !parts[2] || !parts[3]) {
      return { valid: false, needsRehash: false };
    }
    const iters = toStrictInt(parts[1]);
    if (iters === null || iters < 1000 || iters > 100000) {
      return { valid: false, needsRehash: false };
    }
    const computed = derivePasswordKey(pwd, parts[2], iters);
    const valid = constantTimeEqual(computed, parts[3]);
    return { valid: valid, needsRehash: valid && iters < PASSWORD_HASH_ITERATIONS };
  }

  if (s.indexOf("sha256$") === 0) {
    const parts = s.split("$");
    if (parts.length !== 3 || !parts[1] || !parts[2]) return { valid: false, needsRehash: false };
    const computed = sha256Hex(parts[1] + ":" + pwd);
    const valid = constantTimeEqual(computed, parts[2]);
    return { valid: valid, needsRehash: valid };
  }

  if (/^[0-9a-f]{64}$/i.test(s)) {
    const computed = sha256Hex(pwd);
    const valid = constantTimeEqual(computed, s.toLowerCase());
    return { valid: valid, needsRehash: valid };
  }

  return { valid: false, needsRehash: false };
}

/* ========================== Validation & Sanitization ========================== */

function sanitizeCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date && !isNaN(value.getTime())) return value.toISOString();
  const s = String(value);
  if (/^[=+\-@\t\r\n]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function unsanitizeCell(value) {
  if (
    typeof value === "string" &&
    value.length >= 2 &&
    value.charAt(0) === "'" &&
    /^[=+\-@\t\r\n]/.test(value.charAt(1))
  ) {
    return value.slice(1);
  }
  return value;
}

function safeDecodeSegment(raw) {
  try {
    const decoded = decodeURIComponent(String(raw || "")).trim();
    return decoded || null;
  } catch (e) {
    return null;
  }
}

function cellToYmd(val) {
  if (val === null || val === undefined || val === "") return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "Asia/Jakarta", "yyyy-MM-dd");
  }
  return String(val).trim();
}

function cellToExpiresAt(val) {
  if (val === null || val === undefined || val === "") return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    const hm = Utilities.formatDate(val, "Asia/Jakarta", "HH:mm");
    const ymd = Utilities.formatDate(val, "Asia/Jakarta", "yyyy-MM-dd");
    return hm === "00:00" ? ymd : ymd + " " + hm;
  }
  return String(val).trim();
}

function validateExpiresAtWib(raw) {
  const s = cellToExpiresAt(raw);
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return validateDateYmd(s) || null;
  }
  const dtMatch = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (dtMatch) {
    const validDay = validateDateYmd(dtMatch[1]);
    if (!validDay) return null;
    const hh = parseInt(dtMatch[2], 10);
    const mm = parseInt(dtMatch[3], 10);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return validDay + " " + dtMatch[2] + ":" + dtMatch[3];
  }
  const ms = Date.parse(s);
  if (isNaN(ms)) return null;
  return Utilities.formatDate(new Date(ms), "Asia/Jakarta", "yyyy-MM-dd HH:mm");
}

function parseExpiresAtWibMs(raw) {
  const s = cellToExpiresAt(raw);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const ms = Date.parse(s + "T23:59:59+07:00");
    return isNaN(ms) ? null : ms;
  }
  const dtMatch = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (dtMatch) {
    const sec = dtMatch[4] || "59";
    const ms = Date.parse(dtMatch[1] + "T" + dtMatch[2] + ":" + dtMatch[3] + ":" + sec + "+07:00");
    return isNaN(ms) ? null : ms;
  }
  const isoMs = Date.parse(s);
  return isNaN(isoMs) ? null : isoMs;
}

function isVoucherExpiredWib(raw, nowMs) {
  const expMs = parseExpiresAtWibMs(raw);
  if (expMs === null) return false;
  const current = typeof nowMs === "number" ? nowMs : Date.now();
  return current > expMs;
}

function cellToHm(val) {
  if (val === null || val === undefined || val === "") return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "Asia/Jakarta", "HH:mm");
  }
  return String(val).trim();
}

function cellToIso(val) {
  if (val === null || val === undefined || val === "") return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val).trim();
}

function normalizeMenuCode(raw) {
  const clean = String(raw === null || raw === undefined ? "" : raw).replace(/\s+/g, "");
  if (!/^\d{1,5}$/.test(clean)) return null;
  const num = parseInt(clean, 10);
  if (!Number.isFinite(num) || num < 1 || num > 9999) return null;
  return String(num).padStart(4, "0");
}

function normalizePhone(raw) {
  let digits = String(raw === null || raw === undefined ? "" : raw).replace(/\D+/g, "");
  if (!digits) return null;
  digits = digits.replace(/^0+/, "");
  while (digits.indexOf("62") === 0) {
    digits = digits.slice(2).replace(/^0+/, "");
  }
  if (!digits || digits.indexOf("8") !== 0) return null;
  digits = "0" + digits;
  if (!/^08\d{7,13}$/.test(digits)) return null;
  return digits;
}

function hasDuplicatePhone(users, canonicalPhone, excludeIndex) {
  if (!canonicalPhone) return false;
  for (let i = 0; i < users.length; i++) {
    if (excludeIndex !== undefined && excludeIndex !== null && i === excludeIndex) continue;
    const existingNorm = normalizePhone(users[i].phone);
    if (existingNorm && existingNorm === canonicalPhone) return true;
  }
  return false;
}

function validateEmail(raw) {
  const email = String(raw || "").trim().toLowerCase();
  if (!email || email.length > 120) return null;
  if (!/^[a-z0-9][^\s@]*@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function validateUsername(raw) {
  const uname = String(raw || "").trim().replace(/^@/, "").toLowerCase();
  if (!uname || uname.length < 2 || uname.length > 32) return null;
  if (!/^[a-z0-9][a-z0-9._-]{1,31}$/.test(uname)) return null;
  return uname;
}

function validateDateYmd(raw) {
  const s = cellToYmd(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const parts = s.split("-").map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (
    d.getUTCFullYear() !== parts[0] ||
    d.getUTCMonth() + 1 !== parts[1] ||
    d.getUTCDate() !== parts[2]
  ) {
    return null;
  }
  return s;
}

function parseTimeHm(raw) {
  const s = cellToHm(raw);
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function toStrictInt(raw) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && Number.isInteger(raw) ? raw : null;
  }
  const s = String(raw === null || raw === undefined ? "" : raw).trim();
  if (!/^-?\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

function toBool(raw, fallback) {
  if (typeof raw === "boolean") return raw;
  const s = String(raw === null || raw === undefined ? "" : raw).trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes" || s === "aktif") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  return fallback;
}

function isUpgradeEligible(category) {
  return /^chicken burger/i.test(String(category || "").trim());
}

function todayJakartaYmd() {
  return Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd");
}

function uniqueId(prefix) {
  const ts = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyMMddHHmmss");
  if (prefix === "TX") {
    return prefix + "-" + ts + "-" + randomHex(6).toUpperCase();
  }
  _idSeq = (_idSeq + 1) % 1296;
  const seq = _idSeq.toString(36).toUpperCase().padStart(2, "0");
  return prefix + "-" + ts + "-" + randomHex(4).toUpperCase() + seq;
}

function parseSavedAddresses(raw) {
  if (Array.isArray(raw)) return raw;
  const s = String(raw || "").trim();
  if (!s) return [];
  try {
    const parsed = JSON.parse(s);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function sanitizeSavedAddressesInput(raw) {
  const arr = parseSavedAddresses(raw);
  if (arr.length > MAX_SAVED_ADDRESSES) {
    return { error: "Maksimal " + MAX_SAVED_ADDRESSES + " alamat tersimpan" };
  }
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const a = arr[i] || {};
    const label = String(a.label || "").trim().slice(0, 40);
    const address = String(a.address || "").trim().slice(0, 300);
    if (!label || !address) {
      return { error: "Setiap alamat wajib memiliki label dan alamat lengkap" };
    }
    out.push({
      id: String(a.id || uniqueId("ADR")).slice(0, 40),
      label: label,
      recipient: String(a.recipient || "").trim().slice(0, 80),
      phone: String(a.phone || "").trim().slice(0, 20),
      address: address,
      branch: String(a.branch || "").trim().slice(0, 80),
      is_default: Boolean(a.is_default),
    });
  }
  return { value: out };
}

function sanitizeUser(u) {
  return {
    id: String(u.id || ""),
    name: String(u.name || ""),
    email: String(u.email || "").toLowerCase(),
    username: String(u.username || "").toLowerCase(),
    phone: String(u.phone || ""),
    address: String(u.address || ""),
    saved_addresses: parseSavedAddresses(u.saved_addresses),
    branch: String(u.branch || ""),
    status: String(u.status || "Aktif"),
    last_login: cellToIso(u.last_login),
    auth_provider: String(u.auth_provider || (u.password_hash ? "email" : "")),
  };
}

function sanitizeAdmin(a) {
  return {
    id: String(a.id || ""),
    email: String(a.email || "").toLowerCase(),
    name: String(a.name || ""),
    role: String(a.role || "staff").trim().toLowerCase(),
    updated_at: cellToIso(a.updated_at),
  };
}

function formatProductOut(p) {
  return {
    id: String(p.id || ""),
    code: normalizeMenuCode(p.code) || String(p.code || ""),
    name: String(p.name || ""),
    category: String(p.category || ""),
    variant: String(p.variant || ""),
    price: Number(p.price) || 0,
    stock: Number(p.stock) || 0,
    status: String(p.status || "Aktif"),
    upgrade_eligible: isUpgradeEligible(p.category),
    updated_at: cellToIso(p.updated_at),
  };
}

function formatScheduleOut(s) {
  return {
    id: String(s.id || ""),
    date: cellToYmd(s.date),
    shift: String(s.shift || ""),
    start_time: cellToHm(s.start_time),
    end_time: cellToHm(s.end_time),
    duration_hours: Number(s.duration_hours) || 0,
    staff: String(s.staff || ""),
    branch: String(s.branch || ""),
    active: toBool(s.active, true),
  };
}

function formatAnnouncementAdminOut(a, voucherRow) {
  const code = String(a.voucher_code || "").trim().toUpperCase();
  const v = voucherRow || null;
  const maxDiscount = Math.max(0, Number(v ? v.max_discount : a.max_discount) || 0);
  const maxUses = Math.max(0, Number(v ? v.max_uses : a.max_uses) || 0);
  const usedCount = Math.max(0, Number(v ? v.used_count : a.used_count) || 0);
  const rawPerUser = v && v.per_user_limit !== "" && v.per_user_limit !== undefined
    ? v.per_user_limit
    : a.per_user_limit;
  const perUserLimit = rawPerUser === "" || rawPerUser === null || rawPerUser === undefined
    ? (code ? 1 : 0)
    : Math.max(0, Number(rawPerUser) || 0);
  const expiresAt = cellToExpiresAt(v && v.expires_at ? v.expires_at : a.expires_at);
  const terms = String((v && v.terms !== undefined ? v.terms : a.terms) || "");
  const active = toBool(a.active, false);
  const voucherStatus = code
    ? resolveVoucherEffectiveStatus(
        {
          active: active,
          status: v ? v.status : a.voucher_status,
          expires_at: expiresAt,
          max_uses: maxUses,
          used_count: usedCount,
        },
        Date.now()
      )
    : active
      ? "Aktif"
      : "Nonaktif";

  return {
    id: String(a.id || ""),
    title: String(a.title || ""),
    message: String(a.message || ""),
    category: String(a.category || "info"),
    audience: String(a.audience || "all"),
    target_emails: String(a.target_emails || ""),
    voucher_code: code,
    discount_type: String((v ? v.type : a.discount_type) || "fixed").toLowerCase() === "percent" ? "percent" : "fixed",
    discount_value: Math.max(0, Number(v ? v.value : a.discount_value) || 0),
    max_discount: maxDiscount,
    min_order: Math.max(0, Number(v ? v.min_order : a.min_order) || 0),
    max_uses: maxUses,
    used_count: usedCount,
    per_user_limit: perUserLimit,
    expires_at: expiresAt,
    terms: terms,
    voucher_status: voucherStatus,
    active: active,
    created_at: cellToIso(a.created_at),
    created_by: String(a.created_by || ""),
  };
}

function formatVoucherOut(v) {
  const code = String(v.code || "").trim().toUpperCase();
  const maxUses = Math.max(0, Number(v.max_uses) || 0);
  const usedCount = Math.max(0, Number(v.used_count) || 0);
  const rawPerUser = v.per_user_limit;
  const perUserLimit =
    rawPerUser === "" || rawPerUser === null || rawPerUser === undefined
      ? 1
      : Math.max(0, Number(rawPerUser) || 0);
  const expiresAt = cellToExpiresAt(v.expires_at);
  const effectiveStatus = resolveVoucherEffectiveStatus(
    {
      status: v.status,
      expires_at: expiresAt,
      max_uses: maxUses,
      used_count: usedCount,
    },
    Date.now()
  );
  return {
    code: code,
    title: String(v.title || ""),
    type: String(v.type || "fixed").toLowerCase() === "percent" ? "percent" : "fixed",
    value: Math.max(0, Number(v.value) || 0),
    max_discount: Math.max(0, Number(v.max_discount) || 0),
    min_order: Math.max(0, Number(v.min_order) || 0),
    max_uses: maxUses,
    used_count: usedCount,
    per_user_limit: perUserLimit,
    expires_at: expiresAt,
    terms: String(v.terms || ""),
    status: effectiveStatus,
    audience: String(v.audience || "all"),
    announcement_id: String(v.announcement_id || ""),
    updated_at: cellToIso(v.updated_at),
  };
}

function sanitizeAnnouncementPublic(a, voucherRow) {
  const code = String(a.voucher_code || "").trim().toUpperCase();
  const v = voucherRow || null;
  const dVal = Number(v ? v.value : a.discount_value) || 0;
  const hasVoucher = Boolean(code && dVal > 0);
  const maxDiscount = Math.max(0, Number(v ? v.max_discount : a.max_discount) || 0);
  const maxUses = Math.max(0, Number(v ? v.max_uses : a.max_uses) || 0);
  const usedCount = Math.max(0, Number(v ? v.used_count : a.used_count) || 0);
  const rawPerUser = v && v.per_user_limit !== "" && v.per_user_limit !== undefined
    ? v.per_user_limit
    : a.per_user_limit;
  const perUserLimit = rawPerUser === "" || rawPerUser === null || rawPerUser === undefined
    ? 1
    : Math.max(0, Number(rawPerUser) || 0);
  const expiresAt = cellToExpiresAt(v && v.expires_at ? v.expires_at : a.expires_at);
  const terms = String((v && v.terms !== undefined ? v.terms : a.terms) || "");
  const effectiveStatus = hasVoucher
    ? resolveVoucherEffectiveStatus(
        {
          active: toBool(a.active, true),
          status: v ? v.status : a.voucher_status,
          expires_at: expiresAt,
          max_uses: maxUses,
          used_count: usedCount,
        },
        Date.now()
      )
    : "Aktif";

  return {
    id: String(a.id || ""),
    title: String(a.title || ""),
    message: String(a.message || ""),
    category: String(a.category || "info"),
    audience: String(a.audience || "all"),
    created_at: cellToIso(a.created_at),
    voucher: hasVoucher
      ? {
          code: code,
          title: String((v && v.title) || a.title || ""),
          discount_type: String((v ? v.type : a.discount_type) || "fixed").toLowerCase() === "percent" ? "percent" : "fixed",
          discount_value: dVal,
          max_discount: maxDiscount,
          min_order: Math.max(0, Number(v ? v.min_order : a.min_order) || 0),
          max_uses: maxUses,
          used_count: usedCount,
          per_user_limit: perUserLimit,
          expires_at: expiresAt,
          terms: terms,
          status: effectiveStatus,
        }
      : null,
  };
}

function parseTargetEmailList(raw) {
  const parts = String(raw || "")
    .split(",")
    .map(function (s) {
      return s.trim().toLowerCase();
    })
    .filter(function (s) {
      return Boolean(s);
    });
  const seen = {};
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (!seen[parts[i]]) {
      seen[parts[i]] = true;
      out.push(parts[i]);
    }
  }
  return out;
}

function parseItemsJson(raw) {
  if (Array.isArray(raw)) return raw;
  const s = String(raw || "").trim();
  if (!s) return [];
  try {
    const parsed = JSON.parse(s);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function deriveOrderLifecycleStatus(tx) {
  const explicit = String(tx.order_status || "").trim().toLowerCase();
  if (
    explicit === "pending_confirmation" ||
    explicit === "confirmed" ||
    explicit === "cooking" ||
    explicit === "ready" ||
    explicit === "completed" ||
    explicit === "cancelled" ||
    explicit === "expired"
  ) {
    return explicit;
  }
  const legacy = String(tx.status || "Proses").trim();
  if (legacy === "Selesai") return "completed";
  if (legacy === "Batal") return "cancelled";
  if (tx.confirm_deadline && !tx.confirmed_at) return "pending_confirmation";
  return "confirmed";
}

function formatTransactionOut(tx) {
  const orderStatus = deriveOrderLifecycleStatus(tx);
  return {
    id: String(tx.id || ""),
    timestamp: cellToIso(tx.timestamp),
    user_name: String(tx.user_name || ""),
    user_email: String(tx.user_email || ""),
    user_phone: String(tx.user_phone || ""),
    description: String(tx.description || ""),
    category: String(tx.category || ""),
    type: String(tx.type || "IN"),
    amount: Number(tx.amount) || 0,
    subtotal: tx.subtotal !== "" && tx.subtotal !== undefined ? Number(tx.subtotal) || 0 : Number(tx.amount) || 0,
    discount_idr: Number(tx.discount_idr) || 0,
    voucher_code: String(tx.voucher_code || ""),
    items: parseItemsJson(tx.items_json),
    status: String(tx.status || "Proses"),
    branch: String(tx.branch || ""),
    stock_restored: toBool(tx.stock_restored, false) ? "true" : "",
    order_status: orderStatus,
    confirm_deadline: cellToIso(tx.confirm_deadline),
    confirm_extended_count: Math.max(0, Number(tx.confirm_extended_count) || 0),
    confirmed_at: cellToIso(tx.confirmed_at),
    confirmed_by: String(tx.confirmed_by || ""),
    cooking_at: cellToIso(tx.cooking_at),
    ready_at: cellToIso(tx.ready_at),
    completed_at: cellToIso(tx.completed_at),
    cancelled_at: cellToIso(tx.cancelled_at),
    cancel_reason: String(tx.cancel_reason || ""),
  };
}

function formatAuditOut(a) {
  return {
    id: String(a.id || ""),
    timestamp: cellToIso(a.timestamp),
    admin: String(a.admin || ""),
    action: String(a.action || ""),
    target: String(a.target || ""),
    status: String(a.status || ""),
    details: String(a.details || ""),
  };
}

/* ========================== Spreadsheet Helpers ========================== */

function ensureSheetColumns(sheet, neededCols) {
  if (
    typeof sheet.getMaxColumns === "function" &&
    typeof sheet.insertColumnsAfter === "function"
  ) {
    const maxCols = sheet.getMaxColumns();
    if (maxCols < neededCols) {
      sheet.insertColumnsAfter(maxCols, neededCols - maxCols);
    }
  }
}

function getOrCreateSheet(ss, name) {
  let sheet = ss.getSheetByName(name);
  const headers = SHEET_SCHEMAS[name];
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers) {
      ensureSheetColumns(sheet, headers.length);
      sheet.appendRow(headers);
    }
    if (name === "Settings") {
      Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
        sheet.appendRow([k, sanitizeCell(DEFAULT_SETTINGS[k])]);
      });
    }
  }
  return sheet;
}

function readRows(ss, sheetName) {
  const sheet = getOrCreateSheet(ss, sheetName);
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];
  const headers = values[0].map(function (h) {
    return String(h || "").trim();
  });
  const out = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    let hasData = false;
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      const v = unsanitizeCell(row[c]);
      if (h) obj[h] = v;
      if (v !== null && v !== undefined && String(v).trim() !== "") {
        hasData = true;
      }
    }
    if (hasData) out.push(obj);
  }
  return out;
}

function writeAllRows(ss, sheetName, rows) {
  const sheet = getOrCreateSheet(ss, sheetName);
  const headers = SHEET_SCHEMAS[sheetName];
  ensureSheetColumns(sheet, headers.length);

  const oldLastRow =
    typeof sheet.getLastRow === "function"
      ? sheet.getLastRow()
      : sheet.getDataRange().getValues().length;
  const oldLastCol =
    typeof sheet.getLastColumn === "function"
      ? Math.max(headers.length, sheet.getLastColumn())
      : headers.length;

  const matrix = [headers.slice()];
  const formats = [
    headers.map(function () {
      return "@";
    }),
  ];

  for (let r = 0; r < rows.length; r++) {
    const rowObj = rows[r];
    const rowVals = [];
    const rowFmts = [];
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      const val = sanitizeCell(rowObj[h] !== undefined ? rowObj[h] : "");
      rowVals.push(val);
      rowFmts.push(typeof val === "string" ? "@" : "General");
    }
    matrix.push(rowVals);
    formats.push(rowFmts);
  }

  const nextLastRow = matrix.length;
  const range = sheet.getRange(1, 1, nextLastRow, headers.length);
  if (typeof range.setNumberFormats === "function") {
    range.setNumberFormats(formats);
  }
  range.setValues(matrix);

  if (oldLastRow > nextLastRow) {
    const tailRows = oldLastRow - nextLastRow;
    const tailRange = sheet.getRange(nextLastRow + 1, 1, tailRows, Math.max(headers.length, oldLastCol));
    if (typeof tailRange.clearContent === "function") {
      tailRange.clearContent();
    } else if (typeof tailRange.clearContents === "function") {
      tailRange.clearContents();
    } else {
      const blanks = [];
      const clearCols = Math.max(headers.length, oldLastCol);
      for (let br = 0; br < tailRows; br++) {
        const blankRow = [];
        for (let bc = 0; bc < clearCols; bc++) blankRow.push("");
        blanks.push(blankRow);
      }
      tailRange.setValues(blanks);
    }
  }
}

function readSettingsMap(ss) {
  const rows = readRows(ss, "Settings");
  const map = Object.assign({}, DEFAULT_SETTINGS);
  rows.forEach(function (r) {
    const k = String(r.key || "").trim();
    if (k && Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, k)) {
      map[k] = String(r.value !== undefined && r.value !== null ? r.value : "");
    }
  });
  return map;
}

function isMaintenanceActive(settings) {
  return toBool(settings && settings.maintenance_mode, false);
}

function appendAudit(ss, actor, action, target, status, details) {
  const rows = readRows(ss, "AuditLog");
  rows.unshift({
    id: uniqueId("AUD"),
    timestamp: new Date().toISOString(),
    admin: String(actor || "system").slice(0, 120),
    action: String(action || "INFO").slice(0, 40),
    target: String(target || "-").slice(0, 120),
    status: String(status || "SUCCESS").slice(0, 30),
    details: String(details || "").slice(0, 300),
  });
  writeAllRows(ss, "AuditLog", rows.slice(0, MAX_AUDIT_ROWS));
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) {
    return fail(503, "Server sedang sibuk, coba lagi");
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* ========================== Manual Setup (Editor Only) ========================== */

function setupSecrets() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty("TOKEN_SECRET");
  if (!secret || secret.length < 32) {
    secret = randomHex(32);
    props.setProperty("TOKEN_SECRET", secret);
    return { ok: true, created: true };
  }
  return { ok: true, created: false };
}

function migrateSchemas() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEET_SCHEMAS).forEach(function (name) {
    const sheet = getOrCreateSheet(ss, name);
    const expected = SHEET_SCHEMAS[name];
    const range = sheet.getDataRange();
    const values = range.getValues();
    if (!values || values.length === 0 || (values.length === 1 && values[0].every(function (c) { return c === ""; }))) {
      ensureSheetColumns(sheet, expected.length);
      sheet.getRange(1, 1, 1, expected.length).setValues([expected]);
      return;
    }
    const existing = values[0].map(function (h) {
      return String(h || "").trim();
    });
    while (existing.length > 0 && existing[existing.length - 1] === "") {
      existing.pop();
    }
    const missing = expected.filter(function (col) {
      return existing.indexOf(col) === -1;
    });
    if (missing.length > 0) {
      const nextHeaders = existing.concat(missing);
      ensureSheetColumns(sheet, nextHeaders.length);
      sheet.getRange(1, 1, 1, nextHeaders.length).setValues([nextHeaders]);
    }
  });
  // Idempotent backfill: ensure existing Announcements with voucher_code exist in Vouchers tab
  backfillVouchersFromAnnouncements(ss);
  // Idempotent seed: ensure default branches exist in OutletOps without overwriting existing rows
  seedDefaultOutletOps(ss);
  PropertiesService.getScriptProperties().setProperty("SCHEMA_VERSION", SCHEMA_VERSION);
  return { ok: true, schema_version: SCHEMA_VERSION };
}

function setupInitialCashierPin(outletId, staffName, pin) {
  setupSecrets();
  migrateSchemas();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const resolvedOutlet = resolveOutletId(outletId, readRows(ss, "OutletOps"));
  if (!resolvedOutlet) {
    throw new Error("outlet_id tidak valid. Gunakan salah satu: colomadu, kartasura, baturan");
  }
  const cleanStaff = String(staffName || "").trim().slice(0, 80);
  if (cleanStaff.length < 2) {
    throw new Error("Nama staf kasir minimal 2 karakter");
  }
  const cleanPin = String(pin || "").trim();
  if (!/^\d{4,6}$/.test(cleanPin)) {
    throw new Error("PIN kasir wajib 4-6 digit angka");
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) throw new Error("Gagal memperoleh lock");
  try {
    const rows = readRows(ss, "CashierPins");
    if (hasDuplicateActiveCashierPin(rows, resolvedOutlet, cleanPin, "")) {
      throw new Error("PIN sudah digunakan oleh staf lain di cabang ini");
    }
    const nowIso = new Date().toISOString();
    const salt = randomHex(16);
    const pinHash = hashCashierPin(cleanPin, salt, resolvedOutlet);
    const pinRow = {
      pin_id: uniqueId("PIN"),
      outlet_id: resolvedOutlet,
      staff_name: cleanStaff,
      pin_hash: pinHash,
      pin_salt: salt,
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    };
    rows.unshift(pinRow);
    writeAllRows(ss, "CashierPins", rows);
    appendAudit(ss, "editor", "CREATE", "CashierPins:" + pinRow.pin_id, "SUCCESS", resolvedOutlet + " / " + cleanStaff);
    return { ok: true, pin: sanitizeCashierPin(pinRow) };
  } finally {
    lock.releaseLock();
  }
}

function setupInitialAdmin(email, password, name) {
  setupSecrets();
  migrateSchemas();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cleanEmail = validateEmail(email);
  if (!cleanEmail) throw new Error("Email admin tidak valid");
  const pwdStr = String(password || "");
  if (pwdStr.length < MIN_PASSWORD_LENGTH || pwdStr.length > MAX_PASSWORD_LENGTH) {
    throw new Error("Password admin harus " + MIN_PASSWORD_LENGTH + "-" + MAX_PASSWORD_LENGTH + " karakter");
  }
  const cleanName = String(name || "Owner LessFille").trim().slice(0, 80);
  const pwdHash = hashPassword(pwdStr);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) throw new Error("Gagal memperoleh lock");
  try {
    const admins = readRows(ss, "AdminAuth");
    if (admins.length > 0) {
      throw new Error("AdminAuth sudah memiliki akun. Gunakan createAdminAccount atau resetAdminPassword.");
    }
    const nowIso = new Date().toISOString();
    admins.push({
      id: "ADM-001",
      email: cleanEmail,
      name: cleanName,
      password_hash: pwdHash,
      role: "owner",
      updated_at: nowIso,
    });
    writeAllRows(ss, "AdminAuth", admins);
    appendAudit(ss, cleanEmail, "CREATE", "AdminAuth:ADM-001", "SUCCESS", "Initial owner created");
    return { ok: true, email: cleanEmail, role: "owner" };
  } finally {
    lock.releaseLock();
  }
}

function createAdminAccount(email, password, name, role) {
  setupSecrets();
  migrateSchemas();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cleanEmail = validateEmail(email);
  if (!cleanEmail) throw new Error("Email admin tidak valid");
  const pwdStr = String(password || "");
  if (pwdStr.length < MIN_PASSWORD_LENGTH || pwdStr.length > MAX_PASSWORD_LENGTH) {
    throw new Error("Password harus " + MIN_PASSWORD_LENGTH + "-" + MAX_PASSWORD_LENGTH + " karakter");
  }
  const cleanRole = String(role || "staff").trim().toLowerCase();
  if (cleanRole !== "owner" && cleanRole !== "staff") {
    throw new Error("Role harus owner atau staff");
  }
  const cleanName = String(name || "Staff LessFille").trim().slice(0, 80);
  const pwdHash = hashPassword(pwdStr);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) throw new Error("Gagal memperoleh lock");
  try {
    const admins = readRows(ss, "AdminAuth");
    if (admins.some(function (a) { return String(a.email || "").toLowerCase() === cleanEmail; })) {
      throw new Error("Email admin sudah terdaftar");
    }
    const id = uniqueId("ADM");
    admins.push({
      id: id,
      email: cleanEmail,
      name: cleanName,
      password_hash: pwdHash,
      role: cleanRole,
      updated_at: new Date().toISOString(),
    });
    writeAllRows(ss, "AdminAuth", admins);
    appendAudit(ss, cleanEmail, "CREATE", "AdminAuth:" + id, "SUCCESS", "Admin created (" + cleanRole + ")");
    return { ok: true, id: id, email: cleanEmail, role: cleanRole };
  } finally {
    lock.releaseLock();
  }
}

function resetAdminPassword(email, newPassword) {
  setupSecrets();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cleanEmail = validateEmail(email);
  if (!cleanEmail) throw new Error("Email admin tidak valid");
  const pwdStr = String(newPassword || "");
  if (pwdStr.length < MIN_PASSWORD_LENGTH || pwdStr.length > MAX_PASSWORD_LENGTH) {
    throw new Error("Password baru harus " + MIN_PASSWORD_LENGTH + "-" + MAX_PASSWORD_LENGTH + " karakter");
  }
  const pwdHash = hashPassword(pwdStr);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) throw new Error("Gagal memperoleh lock");
  try {
    const admins = readRows(ss, "AdminAuth");
    const idx = admins.findIndex(function (a) {
      return String(a.email || "").toLowerCase() === cleanEmail;
    });
    if (idx < 0) throw new Error("Akun admin tidak ditemukan");
    admins[idx].password_hash = pwdHash;
    admins[idx].updated_at = new Date().toISOString();
    writeAllRows(ss, "AdminAuth", admins);
    bumpAdminPasswordVersion(cleanEmail);
    appendAudit(ss, cleanEmail, "PASSWORD_CHANGE", "AdminAuth:" + admins[idx].id, "SUCCESS", "Password reset via Apps Script editor");
    return { ok: true, email: cleanEmail };
  } finally {
    lock.releaseLock();
  }
}

/* ========================== Sessions & Rate Limiting ========================== */

function setupGoogleClientId(clientId) {
  const clean = String(clientId || "").trim();
  if (!clean || clean.length < 12) {
    throw new Error("GOOGLE_CLIENT_ID tidak valid");
  }
  PropertiesService.getScriptProperties().setProperty("GOOGLE_CLIENT_ID", clean);
  return { ok: true };
}

function getGoogleClientId() {
  const val = PropertiesService.getScriptProperties().getProperty("GOOGLE_CLIENT_ID");
  const clean = String(val || "").trim();
  return clean.length >= 12 ? clean : null;
}

function getTokenSecret() {
  const secret = PropertiesService.getScriptProperties().getProperty("TOKEN_SECRET");
  return secret && secret.length >= 32 ? secret : null;
}

function getAdminPwdVersionKey(email) {
  return "PWD_VER_" + sha256Hex(String(email || "").trim().toLowerCase());
}

function getAdminPasswordVersion(email) {
  const val = PropertiesService.getScriptProperties().getProperty(getAdminPwdVersionKey(email));
  return val || "0";
}

function bumpAdminPasswordVersion(email) {
  const nextVer = randomHex(8);
  PropertiesService.getScriptProperties().setProperty(getAdminPwdVersionKey(email), nextVer);
  return nextVer;
}

function issueSession(ss, typ, email, role, extra) {
  const secret = getTokenSecret();
  if (!secret) throw new Error("TOKEN_SECRET belum dikonfigurasi");
  const jti = randomBase64Url(16);
  const sig = hmacSha256Base64Url(jti, secret);
  const token = "lfs_" + jti + "." + sig;
  const cleanTyp = String(typ || "").trim().toLowerCase();
  const ttl =
    cleanTyp === "admin"
      ? ADMIN_SESSION_TTL_SEC
      : cleanTyp === "cashier"
        ? CASHIER_SESSION_TTL_SEC
        : MEMBER_SESSION_TTL_SEC;
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + ttl;
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanRole = String(role || "").trim().toLowerCase();
  const pwdVer = cleanTyp === "admin" ? getAdminPasswordVersion(cleanEmail) : "";
  const extraObj = extra && typeof extra === "object" ? extra : {};
  const outletId = String(extraObj.outlet_id || "").trim().toLowerCase();
  const staffName = String(extraObj.staff_name || "").trim().slice(0, 80);
  const pinId = String(extraObj.pin_id || "").trim();

  const sessData = {
    typ: cleanTyp,
    email: cleanEmail,
    role: cleanRole,
    iat: nowSec,
    exp: exp,
  };
  if (cleanTyp === "admin") {
    sessData.pwd_ver = pwdVer;
  }
  if (cleanTyp === "cashier") {
    sessData.outlet_id = outletId;
    sessData.staff_name = staffName;
    sessData.pin_id = pinId;
  }

  const cache = CacheService.getScriptCache();
  const cacheTtl = Math.min(ttl, SESSION_CACHE_TTL_SEC);
  cache.put("sess_" + jti, JSON.stringify(sessData), cacheTtl);

  if (ss) {
    const existing = readRows(ss, "Sessions");
    const newRow = {
      jti: jti,
      typ: cleanTyp,
      email: cleanEmail,
      role: cleanRole,
      pwd_ver: pwdVer,
      iat: nowSec,
      exp: exp,
      revoked_at: "",
      outlet_id: outletId,
      staff_name: staffName,
      pin_id: pinId,
    };

    const activeRows = [newRow];
    const perAccountCounts = {};
    const newAccKey = cleanTyp + ":" + (cleanTyp === "cashier" ? pinId || outletId : cleanEmail);
    perAccountCounts[newAccKey] = 1;

    for (let i = 0; i < existing.length; i++) {
      const r = existing[i];
      const rJti = String(r.jti || "").trim();
      const rExp = Number(r.exp) || 0;
      const rRevoked = String(r.revoked_at || "").trim();
      if (!rJti || rRevoked || rExp <= nowSec) continue;
      const rTyp = String(r.typ || "").trim().toLowerCase();
      const rEmail = String(r.email || "").trim().toLowerCase();
      const rPinId = String(r.pin_id || "").trim();
      const rOutletId = String(r.outlet_id || "").trim().toLowerCase();
      const accKey = rTyp + ":" + (rTyp === "cashier" ? rPinId || rOutletId : rEmail);
      const countForAcc = perAccountCounts[accKey] || 0;
      if (countForAcc >= MAX_SESSIONS_PER_ACCOUNT) {
        cache.remove("sess_" + rJti);
        cache.put("revoked_" + rJti, "1", REVOKED_MARKER_TTL_SEC);
        continue;
      }
      perAccountCounts[accKey] = countForAcc + 1;
      activeRows.push(r);
    }

    // Pertahankan seluruh sesi admin & kasir aktif terlebih dahulu agar tidak pernah tergusur sesi member
    const privilegedRows = [];
    const memberRows = [];
    for (let i = 0; i < activeRows.length; i++) {
      const rowTyp = String(activeRows[i].typ || "").trim().toLowerCase();
      if (rowTyp === "admin" || rowTyp === "cashier") {
        privilegedRows.push(activeRows[i]);
      } else {
        memberRows.push(activeRows[i]);
      }
    }
    const memberCap = Math.max(0, MAX_SESSION_ROWS - privilegedRows.length);
    const trimmedMembers = memberRows.slice(0, memberCap);
    for (let i = memberCap; i < memberRows.length; i++) {
      const evJti = String(memberRows[i].jti || "").trim();
      if (evJti) {
        cache.remove("sess_" + evJti);
        cache.put("revoked_" + evJti, "1", REVOKED_MARKER_TTL_SEC);
      }
    }
    const finalRows = privilegedRows.concat(trimmedMembers);
    writeAllRows(ss, "Sessions", finalRows);
  }

  return { token: token, expires_at: new Date(exp * 1000).toISOString(), jti: jti };
}

function verifySessionDetailed(ss, token, expectedTyp) {
  const raw = String(token || "").trim();
  if (raw.indexOf("lfs_") !== 0) return { session: null, blocked: false };
  const rest = raw.slice(4);
  const parts = rest.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { session: null, blocked: false };
  const jti = parts[0];
  const sig = parts[1];

  const secret = getTokenSecret();
  if (!secret) return { session: null, blocked: false };
  const expectedSig = hmacSha256Base64Url(jti, secret);
  if (!constantTimeEqual(sig, expectedSig)) return { session: null, blocked: false };

  const cache = CacheService.getScriptCache();
  // Anti zombie session: tolak segera bila ada marker pencabutan singkat
  if (cache.get("revoked_" + jti)) {
    return { session: null, blocked: false };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const cachedRaw = cache.get("sess_" + jti);
  let sess = null;
  let fromSheetFallback = false;

  if (cachedRaw) {
    try {
      sess = JSON.parse(cachedRaw);
    } catch (e) {
      sess = null;
    }
  }

  // Fallback ke tab Sessions di Google Sheets saat CacheService miss (> 6 jam / eviction)
  if (!sess && ss) {
    fromSheetFallback = true;
    const rows = readRows(ss, "Sessions");
    const hit = rows.find(function (r) {
      return String(r.jti || "").trim() === jti;
    });
    if (!hit) return { session: null, blocked: false };
    if (String(hit.revoked_at || "").trim() !== "") return { session: null, blocked: false };
    const hitExp = Number(hit.exp) || 0;
    if (hitExp <= nowSec) return { session: null, blocked: false };

    sess = {
      typ: String(hit.typ || "").trim().toLowerCase(),
      email: String(hit.email || "").trim().toLowerCase(),
      role: String(hit.role || "").trim().toLowerCase(),
      iat: Number(hit.iat) || 0,
      exp: hitExp,
    };
    if (sess.typ === "admin") {
      sess.pwd_ver = String(hit.pwd_ver || "0");
    }
    if (sess.typ === "cashier") {
      sess.outlet_id = String(hit.outlet_id || "").trim().toLowerCase();
      sess.staff_name = String(hit.staff_name || "").trim();
      sess.pin_id = String(hit.pin_id || "").trim();
    }

    const remainingSec = Math.floor(hitExp - nowSec);
    if (remainingSec > 0) {
      cache.put(
        "sess_" + jti,
        JSON.stringify(sess),
        Math.min(remainingSec, SESSION_CACHE_TTL_SEC)
      );
    }
  }

  if (!sess || !sess.exp || Number(sess.exp) <= nowSec) return { session: null, blocked: false };
  if (expectedTyp && sess.typ !== expectedTyp) return { session: null, blocked: false };

  if (sess.typ === "cashier") {
    const pinId = String(sess.pin_id || "").trim();
    if (pinId && cache.get("revoked_pin_" + pinId)) {
      return { session: null, blocked: false };
    }
    // Saat fallback dari sheet (cache miss > 6 jam), pastikan PIN kasir masih aktif
    if (fromSheetFallback && pinId && ss) {
      const pins = readRows(ss, "CashierPins");
      const pinRow = pins.find(function (p) {
        return String(p.pin_id || "").trim() === pinId;
      });
      if (!pinRow || !toBool(pinRow.is_active, false)) {
        cache.remove("sess_" + jti);
        cache.put("revoked_" + jti, "1", REVOKED_MARKER_TTL_SEC);
        return { session: null, blocked: false };
      }
    }
    return {
      blocked: false,
      session: {
        typ: "cashier",
        jti: jti,
        role: "cashier",
        outlet_id: String(sess.outlet_id || "").trim().toLowerCase(),
        staff_name: String(sess.staff_name || "").trim(),
        pin_id: pinId,
        email: String(sess.email || "").trim().toLowerCase(),
        expires_at: new Date(Number(sess.exp) * 1000).toISOString(),
      },
    };
  }

  if (sess.typ === "admin") {
    if (String(sess.pwd_ver || "0") !== getAdminPasswordVersion(sess.email)) {
      return { session: null, blocked: false };
    }
    const admins = readRows(ss, "AdminAuth");
    const admin = admins.find(function (a) {
      return String(a.email || "").toLowerCase() === String(sess.email || "").toLowerCase();
    });
    if (!admin) return { session: null, blocked: false };
    return {
      blocked: false,
      session: {
        typ: "admin",
        jti: jti,
        email: String(admin.email).toLowerCase(),
        role: String(admin.role || "staff").trim().toLowerCase(),
        admin: admin,
        expires_at: new Date(Number(sess.exp) * 1000).toISOString(),
      },
    };
  }

  if (sess.typ === "member") {
    const users = readRows(ss, "Users");
    const user = users.find(function (u) {
      return String(u.email || "").toLowerCase() === String(sess.email || "").toLowerCase();
    });
    if (!user) return { session: null, blocked: false };
    if (String(user.status || "") === "Blocked") return { session: null, blocked: true };
    return {
      blocked: false,
      session: {
        typ: "member",
        jti: jti,
        email: String(user.email).toLowerCase(),
        user: user,
        expires_at: new Date(Number(sess.exp) * 1000).toISOString(),
      },
    };
  }

  return { session: null, blocked: false };
}

function verifySession(ss, token, expectedTyp) {
  return verifySessionDetailed(ss, token, expectedTyp).session;
}

function revokeSession(ss, jti) {
  if (!jti) return;
  const cache = CacheService.getScriptCache();
  cache.remove("sess_" + jti);
  cache.put("revoked_" + jti, "1", REVOKED_MARKER_TTL_SEC);
  if (!ss) return;
  const rows = readRows(ss, "Sessions");
  if (rows.length === 0) return;
  const nowSec = Math.floor(Date.now() / 1000);
  let changed = false;
  const kept = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rJti = String(r.jti || "").trim();
    const rExp = Number(r.exp) || 0;
    const rRevoked = String(r.revoked_at || "").trim();
    if (!rJti || rJti === jti || rRevoked || rExp <= nowSec) {
      changed = true;
      continue;
    }
    kept.push(r);
  }
  if (changed) {
    writeAllRows(ss, "Sessions", kept);
  }
}

function checkLoginSuccessRateLimit(typ, email) {
  const key =
    "rl_login_ok_" +
    sha256Hex(String(typ || "").trim().toLowerCase() + ":" + String(email || "").trim().toLowerCase());
  return checkAndIncrementRateLimit(key, LOGIN_SUCCESS_RL_MAX, LOGIN_SUCCESS_RL_WINDOW_SEC);
}

function checkGoogleLoginRateLimit() {
  return checkAndIncrementRateLimit("rl_google_global", GOOGLE_LOGIN_RL_GLOBAL_MAX, GOOGLE_LOGIN_RL_WINDOW_SEC);
}

function generateSixDigitOtp() {
  const bytes = randomBytes(4);
  let n = 0;
  for (let i = 0; i < 4; i++) {
    const b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    n = (n * 256 + b) >>> 0;
  }
  return String(n % 1000000).padStart(6, "0");
}

function otpCacheKeyForEmail(email) {
  return "otp_reg_" + sha256Hex(String(email || "").trim().toLowerCase());
}

function otpCooldownKeyForEmail(email) {
  return "otp_cd_" + sha256Hex(String(email || "").trim().toLowerCase());
}

function otpEmailWindowPropKey(email) {
  return "OTP_EM_" + sha256Hex(String(email || "").trim().toLowerCase()).slice(0, 20);
}

function otpDailyGlobalPropKey(ymd) {
  return "OTP_DAILY_" + ymd;
}

function getOtpEmailRecentSends(email, nowSec) {
  const raw = PropertiesService.getScriptProperties().getProperty(otpEmailWindowPropKey(email));
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const cutoff = nowSec - 86400;
    return arr.filter(function (ts) {
      return typeof ts === "number" && Number.isFinite(ts) && ts > cutoff;
    });
  } catch (e) {
    return [];
  }
}

function recordOtpEmailSend(email, existingSends, nowSec) {
  const next = existingSends.concat([nowSec]).slice(-OTP_MAX_SENDS_PER_EMAIL_DAY);
  PropertiesService.getScriptProperties().setProperty(otpEmailWindowPropKey(email), JSON.stringify(next));
  return next.length;
}

function pruneExpiredOtpProperties(nowSec, todayYmd) {
  const now = nowSec !== undefined ? nowSec : Math.floor(Date.now() / 1000);
  const today = todayYmd || todayJakartaYmd();
  const validToday = validateDateYmd(today);
  let yesterdayYmd = "";
  if (validToday) {
    const parts = validToday.split("-").map(Number);
    const prevDate = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
    const yy = prevDate.getUTCFullYear();
    const mm = String(prevDate.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(prevDate.getUTCDate()).padStart(2, "0");
    yesterdayYmd = yy + "-" + mm + "-" + dd;
  }

  const props = PropertiesService.getScriptProperties();
  const allProps = props.getProperties() || {};
  const keys = Object.keys(allProps);
  const emailCutoff = now - 86400;
  let pruned = 0;

  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k.indexOf("OTP_DAILY_") === 0) {
      const ymd = k.slice("OTP_DAILY_".length);
      if (!validateDateYmd(ymd) || (yesterdayYmd && ymd < yesterdayYmd)) {
        props.deleteProperty(k);
        pruned++;
      }
      continue;
    }
    if (k.indexOf("OTP_EM_") === 0) {
      const raw = allProps[k];
      let hasActiveTs = false;
      try {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          for (let j = 0; j < arr.length; j++) {
            const ts = arr[j];
            if (typeof ts === "number" && Number.isFinite(ts) && ts > emailCutoff) {
              hasActiveTs = true;
              break;
            }
          }
        }
      } catch (e) {
        hasActiveTs = false;
      }
      if (!hasActiveTs) {
        props.deleteProperty(k);
        pruned++;
      }
    }
  }
  return pruned;
}

function verifyRegistrationOtp(email, rawOtpCode) {
  const otpCode = String(rawOtpCode || "").trim();
  if (!/^\d{6}$/.test(otpCode)) {
    return { ok: false, httpCode: 400, message: "Kode OTP wajib 6 digit angka" };
  }
  const secret = getTokenSecret();
  if (!secret) {
    return { ok: false, httpCode: 500, message: "Konfigurasi keamanan server belum lengkap" };
  }
  const cache = CacheService.getScriptCache();
  const key = otpCacheKeyForEmail(email);
  const raw = cache.get(key);
  if (!raw) {
    return {
      ok: false,
      httpCode: 400,
      message: "Kode OTP tidak ditemukan atau sudah kedaluwarsa, silakan minta kode baru",
    };
  }
  let record;
  try {
    record = JSON.parse(raw);
  } catch (e) {
    cache.remove(key);
    return {
      ok: false,
      httpCode: 400,
      message: "Kode OTP tidak ditemukan atau sudah kedaluwarsa, silakan minta kode baru",
    };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!record || !record.hash || Number(record.exp) <= nowSec) {
    cache.remove(key);
    return {
      ok: false,
      httpCode: 400,
      message: "Kode OTP tidak ditemukan atau sudah kedaluwarsa, silakan minta kode baru",
    };
  }

  const expectedHash = sha256Hex(secret + ":" + email + ":" + otpCode);
  if (!constantTimeEqual(expectedHash, String(record.hash))) {
    const nextAttempts = (Number(record.attempts) || 0) + 1;
    if (nextAttempts >= OTP_MAX_VERIFY_ATTEMPTS) {
      cache.remove(key);
      return {
        ok: false,
        httpCode: 429,
        message: "Terlalu banyak percobaan kode salah, silakan minta kode OTP baru",
      };
    }
    record.attempts = nextAttempts;
    const remSec = Math.max(10, Math.floor(Number(record.exp) - nowSec));
    cache.put(key, JSON.stringify(record), remSec);
    return {
      ok: false,
      httpCode: 400,
      message: "Kode OTP tidak sesuai",
      meta: { attempts_left: OTP_MAX_VERIFY_ATTEMPTS - nextAttempts },
    };
  }

  return { ok: true, cacheKey: key };
}

function generateUniqueUsernameFromEmail(email, users) {
  const prefix = String(email || "member").split("@")[0] || "member";
  let base = prefix
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "_")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[._-]+$/, "")
    .slice(0, 22);
  if (base.length < 2) {
    base = "member";
  }
  const taken = {};
  for (let i = 0; i < users.length; i++) {
    const u = String(users[i].username || "").toLowerCase();
    if (u) taken[u] = true;
  }
  if (!taken[base] && validateUsername(base)) {
    return base;
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    const suffix = String(Math.floor(1000 + (parseInt(randomHex(2), 16) % 9000)));
    const candidate = (base.slice(0, 26) + suffix).toLowerCase();
    if (!taken[candidate] && validateUsername(candidate)) {
      return candidate;
    }
  }
  return "member" + randomHex(4);
}

function createWelcomeAnnouncementForUser(ss, usersCount, username, email, nowIso) {
  const anns = readRows(ss, "Announcements");
  const expDate = Utilities.formatDate(new Date(Date.now() + 30 * 86400000), "Asia/Jakarta", "yyyy-MM-dd");
  const welcomeAnn = {
    id: uniqueId("ANN"),
    title:
      usersCount <= 10
        ? "Selamat @" + username + "! Member Awal LessFille"
        : "Selamat Datang @" + username + "!",
    message:
      "Terima kasih sudah bergabung di Chicken LessFille Solo. Pakai voucher WELCOME5K sebelum hangus untuk potongan Rp 5.000!",
    category: "milestone",
    audience: "specific",
    target_emails: email,
    voucher_code: "WELCOME5K",
    discount_type: "fixed",
    discount_value: 5000,
    max_discount: 5000,
    min_order: 15000,
    max_uses: 1,
    used_count: 0,
    per_user_limit: 1,
    expires_at: expDate,
    terms: "Berlaku 1x untuk akun member baru.\nMinimal belanja Rp 15.000.\nTidak dapat digabung dengan promo lain.",
    voucher_status: "Aktif",
    active: true,
    created_at: nowIso,
    created_by: "system",
  };
  if (checkVoucherConflict(anns, welcomeAnn, null)) {
    welcomeAnn.message = "Terima kasih sudah bergabung di Chicken LessFille Solo!";
    welcomeAnn.voucher_code = "";
    welcomeAnn.discount_value = 0;
    welcomeAnn.max_discount = 0;
    welcomeAnn.min_order = 0;
    welcomeAnn.max_uses = 0;
    welcomeAnn.per_user_limit = 0;
    welcomeAnn.terms = "";
  }
  anns.unshift(welcomeAnn);
  writeAllRows(ss, "Announcements", anns);
  if (welcomeAnn.voucher_code) {
    syncVoucherRowFromAnnouncement(ss, welcomeAnn, "");
  }
}

function checkLoginRateLimit(identifier) {
  const key = "rl_login_" + sha256Hex(String(identifier || "").trim().toLowerCase());
  const raw = CacheService.getScriptCache().get(key);
  const count = raw ? Number(raw) || 0 : 0;
  return { key: key, count: count, blocked: count >= LOGIN_RL_MAX_FAILS };
}

function recordLoginFailure(rlKey, prevCount) {
  CacheService.getScriptCache().put(rlKey, String((prevCount || 0) + 1), LOGIN_RL_WINDOW_SEC);
}

function clearLoginRateLimit(rlKey) {
  CacheService.getScriptCache().remove(rlKey);
}

function checkGlobalLoginRateLimit(scope) {
  const key = "rl_login_global_" + scope;
  const maxFails = scope === "admin" ? LOGIN_GLOBAL_ADMIN_MAX_FAILS : LOGIN_GLOBAL_MEMBER_MAX_FAILS;
  const raw = CacheService.getScriptCache().get(key);
  const count = raw ? Number(raw) || 0 : 0;
  return { key: key, count: count, blocked: count >= maxFails };
}

function recordGlobalLoginFailure(rlKey, prevCount) {
  CacheService.getScriptCache().put(rlKey, String((prevCount || 0) + 1), LOGIN_GLOBAL_RL_WINDOW_SEC);
}

function checkLookupFailureRateLimit(normalizedContact, txId) {
  const cache = CacheService.getScriptCache();
  const contactKey = "rl_lookup_fail_c_" + sha256Hex(String(normalizedContact || "").trim().toLowerCase());
  const idKey = "rl_lookup_fail_i_" + sha256Hex(String(txId || "").trim().toUpperCase());
  const cCount = Number(cache.get(contactKey) || "0") || 0;
  const iCount = Number(cache.get(idKey) || "0") || 0;
  return {
    contactKey: contactKey,
    contactCount: cCount,
    idKey: idKey,
    idCount: iCount,
    blocked: cCount >= LOOKUP_RL_MAX_ATTEMPTS || iCount >= LOOKUP_RL_MAX_ATTEMPTS,
  };
}

function recordLookupFailure(failRl) {
  if (!failRl) return;
  const cache = CacheService.getScriptCache();
  cache.put(failRl.contactKey, String((failRl.contactCount || 0) + 1), LOOKUP_RL_WINDOW_SEC);
  cache.put(failRl.idKey, String((failRl.idCount || 0) + 1), LOOKUP_RL_WINDOW_SEC);
}

function checkLookupPollRateLimit(normalizedContact, txId) {
  const cache = CacheService.getScriptCache();
  const globalKey = "rl_lookup_poll_global";
  const gCount = Number(cache.get(globalKey) || "0") || 0;
  if (gCount >= LOOKUP_POLL_RL_GLOBAL_MAX) return false;

  const pairSubj = String(normalizedContact || "").trim().toLowerCase() + ":" + String(txId || "").trim().toUpperCase();
  const pairKey = "rl_lookup_poll_p_" + sha256Hex(pairSubj);
  const pCount = Number(cache.get(pairKey) || "0") || 0;
  if (pCount >= LOOKUP_POLL_RL_PAIR_MAX) return false;

  cache.put(globalKey, String(gCount + 1), LOOKUP_POLL_RL_WINDOW_SEC);
  cache.put(pairKey, String(pCount + 1), LOOKUP_POLL_RL_WINDOW_SEC);
  return true;
}

function checkAndIncrementLookupRateLimit(normalizedContact, txId) {
  const failRl = checkLookupFailureRateLimit(normalizedContact, txId);
  if (failRl.blocked) return false;
  if (!checkLookupPollRateLimit(normalizedContact, txId)) return false;
  return true;
}

function checkOtpRequestRateLimit(email, phone) {
  const cache = CacheService.getScriptCache();
  const globalKey = "rl_otp_req_global";
  const gCount = Number(cache.get(globalKey) || "0") || 0;
  if (gCount >= OTP_REQ_RL_GLOBAL_MAX) return false;

  const emailKey = email ? "rl_otp_req_e_" + sha256Hex(String(email).trim().toLowerCase()) : null;
  const phoneKey = phone ? "rl_otp_req_p_" + sha256Hex(String(phone).trim()) : null;
  const eCount = emailKey ? Number(cache.get(emailKey) || "0") || 0 : 0;
  const pCount = phoneKey ? Number(cache.get(phoneKey) || "0") || 0 : 0;
  if (eCount >= OTP_REQ_RL_KEY_MAX || pCount >= OTP_REQ_RL_KEY_MAX) return false;

  cache.put(globalKey, String(gCount + 1), OTP_REQ_RL_WINDOW_SEC);
  if (emailKey) cache.put(emailKey, String(eCount + 1), OTP_REQ_RL_KEY_WINDOW_SEC);
  if (phoneKey) cache.put(phoneKey, String(pCount + 1), OTP_REQ_RL_KEY_WINDOW_SEC);
  return true;
}

function checkAndIncrementExtendWaitRateLimit(orderId, contactKey) {
  const cache = CacheService.getScriptCache();
  const idKey = "rl_ext_i_" + sha256Hex(String(orderId || "").trim().toUpperCase());
  const cKey = "rl_ext_c_" + sha256Hex(String(contactKey || "anon").trim().toLowerCase());
  const iCount = Number(cache.get(idKey) || "0") || 0;
  const cCount = Number(cache.get(cKey) || "0") || 0;
  if (iCount >= EXTEND_WAIT_RL_MAX_ATTEMPTS || cCount >= EXTEND_WAIT_RL_MAX_ATTEMPTS) return false;
  cache.put(idKey, String(iCount + 1), EXTEND_WAIT_RL_WINDOW_SEC);
  cache.put(cKey, String(cCount + 1), EXTEND_WAIT_RL_WINDOW_SEC);
  return true;
}

function checkAndIncrementRateLimit(cacheKey, maxCount, windowSec) {
  const cache = CacheService.getScriptCache();
  const count = Number(cache.get(cacheKey) || "0") || 0;
  if (count >= maxCount) return false;
  cache.put(cacheKey, String(count + 1), windowSec);
  return true;
}

function checkOrderRateLimit(normPhone) {
  const globalKey = "rl_order_global";
  const phoneKey = "rl_order_p_" + sha256Hex(String(normPhone || ""));
  const cache = CacheService.getScriptCache();
  const gCount = Number(cache.get(globalKey) || "0") || 0;
  const pCount = Number(cache.get(phoneKey) || "0") || 0;
  if (gCount >= ORDER_RL_GLOBAL_MAX || pCount >= ORDER_RL_PHONE_MAX) return false;
  cache.put(globalKey, String(gCount + 1), ORDER_RL_WINDOW_SEC);
  cache.put(phoneKey, String(pCount + 1), ORDER_RL_WINDOW_SEC);
  return true;
}

function checkRegisterRateLimit(email, phone) {
  const cache = CacheService.getScriptCache();
  const globalKey = "rl_reg_global";
  const gCount = Number(cache.get(globalKey) || "0") || 0;
  if (gCount >= REGISTER_RL_GLOBAL_MAX) return false;

  const emailKey = email ? "rl_reg_e_" + sha256Hex(email) : null;
  const phoneKey = phone ? "rl_reg_p_" + sha256Hex(phone) : null;
  const eCount = emailKey ? Number(cache.get(emailKey) || "0") || 0 : 0;
  const pCount = phoneKey ? Number(cache.get(phoneKey) || "0") || 0 : 0;
  if (eCount >= REGISTER_RL_KEY_MAX || pCount >= REGISTER_RL_KEY_MAX) return false;

  cache.put(globalKey, String(gCount + 1), REGISTER_RL_WINDOW_SEC);
  if (emailKey) cache.put(emailKey, String(eCount + 1), REGISTER_RL_WINDOW_SEC);
  if (phoneKey) cache.put(phoneKey, String(pCount + 1), REGISTER_RL_WINDOW_SEC);
  return true;
}

function checkVoucherValidateRateLimit(contactKey) {
  const cache = CacheService.getScriptCache();
  const globalKey = "rl_vval_global";
  const gCount = Number(cache.get(globalKey) || "0") || 0;
  if (gCount >= VOUCHER_VAL_RL_GLOBAL_MAX) return false;

  const cKey = "rl_vval_c_" + sha256Hex(String(contactKey || "anon"));
  const cCount = Number(cache.get(cKey) || "0") || 0;
  if (cCount >= VOUCHER_VAL_RL_CONTACT_MAX) return false;

  cache.put(globalKey, String(gCount + 1), VOUCHER_VAL_RL_WINDOW_SEC);
  cache.put(cKey, String(cCount + 1), VOUCHER_VAL_RL_WINDOW_SEC);
  return true;
}

/* ========================== Domain Helpers ========================== */

function extractCustomerTokens(phones, email) {
  const tokens = [];
  const seen = {};
  const phoneList = Array.isArray(phones) ? phones : [phones];
  for (let i = 0; i < phoneList.length; i++) {
    const normPhone = normalizePhone(phoneList[i]);
    if (normPhone) {
      const pTok = "phone:" + normPhone;
      if (!seen[pTok]) {
        seen[pTok] = true;
        tokens.push(pTok);
      }
    }
  }
  const normEmail = validateEmail(email);
  if (normEmail) {
    const eTok = "email:" + normEmail;
    if (!seen[eTok]) {
      seen[eTok] = true;
      tokens.push(eTok);
    }
  }
  return tokens;
}

function collectVoucherPhones(memberSess, requestPhone) {
  const out = [];
  if (
    memberSess &&
    memberSess.user &&
    memberSess.user.phone !== undefined &&
    memberSess.user.phone !== null &&
    String(memberSess.user.phone).trim() !== ""
  ) {
    out.push(memberSess.user.phone);
  }
  if (requestPhone !== undefined && requestPhone !== null && String(requestPhone).trim() !== "") {
    out.push(requestPhone);
  }
  return out;
}

function buildCustomerKey(phones, email) {
  return extractCustomerTokens(phones, email).join("|");
}

function isCrossAnnouncementPerUserCode(voucherCode) {
  return String(voucherCode || "").trim().toUpperCase() === "WELCOME5K";
}

function parseRedemptionTokens(rawKey) {
  const raw = String(rawKey || "").trim();
  if (!raw) return [];
  const parts = raw.split("|");
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim();
    if (!p) continue;
    if (p.indexOf("phone:") === 0) {
      const np = normalizePhone(p.slice(6));
      if (np) out.push("phone:" + np);
    } else if (p.indexOf("email:") === 0) {
      const ne = validateEmail(p.slice(6));
      if (ne) out.push("email:" + ne);
    } else {
      const ne = validateEmail(p);
      if (ne) {
        out.push("email:" + ne);
      } else {
        const np = normalizePhone(p);
        if (np) out.push("phone:" + np);
        else out.push(p.toLowerCase());
      }
    }
  }
  return out;
}

function countCustomerRedemptions(redemptions, voucherCode, phones, email, announcementId) {
  const code = String(voucherCode || "").trim().toUpperCase();
  if (!code) return 0;
  const annId = String(announcementId || "").trim();
  const ignoreAnnScope = isCrossAnnouncementPerUserCode(code);
  const custTokens = extractCustomerTokens(phones, email);
  if (custTokens.length === 0) return 0;
  let count = 0;
  for (let i = 0; i < redemptions.length; i++) {
    const r = redemptions[i];
    if (String(r.voucher_code || "").trim().toUpperCase() !== code) continue;
    const rAnnId = String(r.announcement_id || "").trim();
    if (!ignoreAnnScope && annId && rAnnId && rAnnId !== annId) continue;
    const rowTokens = parseRedemptionTokens(r.customer_key);
    for (let j = 0; j < custTokens.length; j++) {
      if (rowTokens.indexOf(custTokens[j]) >= 0) {
        count++;
        break;
      }
    }
  }
  return count;
}

function buildVoucherIndex(voucherRows) {
  const byAnnId = {};
  const byCode = {};
  for (let i = 0; i < voucherRows.length; i++) {
    const v = voucherRows[i];
    const code = String(v.code || "").trim().toUpperCase();
    const annId = String(v.announcement_id || "").trim();
    if (annId && code && !byAnnId[annId + "::" + code]) {
      byAnnId[annId + "::" + code] = v;
    }
    if (code && !byCode[code]) {
      byCode[code] = v;
    }
  }
  return { byAnnId: byAnnId, byCode: byCode };
}

function lookupVoucherInIndex(index, ann) {
  const code = String((ann && ann.voucher_code) || "").trim().toUpperCase();
  if (!code || !index) return null;
  const annId = String((ann && ann.id) || "").trim();
  if (annId && index.byAnnId[annId + "::" + code]) {
    return index.byAnnId[annId + "::" + code];
  }
  return index.byCode[code] || null;
}

function cleanupVoucherRedemptionsForAnnouncement(ss, annId, oldCode) {
  const cleanAnnId = String(annId || "").trim();
  const cleanCode = String(oldCode || "").trim().toUpperCase();
  if (!cleanAnnId && !cleanCode) return;
  const redemptions = readRows(ss, "VoucherRedemptions");
  if (redemptions.length === 0) return;
  const kept = redemptions.filter(function (r) {
    const rAnnId = String(r.announcement_id || "").trim();
    const rCode = String(r.voucher_code || "").trim().toUpperCase();
    if (cleanAnnId && rAnnId === cleanAnnId) return false;
    if (cleanCode && !rAnnId && rCode === cleanCode) return false;
    return true;
  });
  if (kept.length !== redemptions.length) {
    writeAllRows(ss, "VoucherRedemptions", kept);
  }
}

function restoreTransactionResources(ss, txRow) {
  if (!txRow) return false;
  if (String(txRow.type || "IN") !== "IN" || toBool(txRow.stock_restored, false)) {
    return false;
  }
  const nowIso = new Date().toISOString();
  const items = parseItemsJson(txRow.items_json);
  if (items.length > 0) {
    const products = readRows(ss, "Products");
    for (let i = 0; i < items.length; i++) {
      const code = normalizeMenuCode(items[i].code);
      const qty = toStrictInt(items[i].qty) || 0;
      if (code && qty > 0) {
        const prod = products.find(function (p) {
          return normalizeMenuCode(p.code) === code;
        });
        if (prod) {
          prod.code = code;
          prod.stock = Math.max(0, Number(prod.stock) || 0) + qty;
          prod.updated_at = nowIso;
        }
      }
    }
    writeAllRows(ss, "Products", products);
  }

  const vCode = String(txRow.voucher_code || "").trim().toUpperCase();
  if (vCode) {
    const txId = String(txRow.id || "").trim();
    const redemptions = readRows(ss, "VoucherRedemptions");
    let matchedAnnId = "";
    let removedCount = 0;
    const keptRedemptions = redemptions.filter(function (r) {
      if (txId && String(r.order_id || "").trim() === txId) {
        if (!matchedAnnId && r.announcement_id) {
          matchedAnnId = String(r.announcement_id).trim();
        }
        removedCount++;
        return false;
      }
      return true;
    });
    if (removedCount > 0) {
      writeAllRows(ss, "VoucherRedemptions", keptRedemptions);
    }

    const nowMs = Date.now();
    const vouchers = readRows(ss, "Vouchers");
    let vRow = null;
    if (matchedAnnId) {
      vRow = vouchers.find(function (v) {
        return String(v.announcement_id || "").trim() === matchedAnnId && String(v.code || "").trim().toUpperCase() === vCode;
      }) || null;
    }
    if (!vRow) {
      vRow = vouchers.find(function (v) {
        return String(v.code || "").trim().toUpperCase() === vCode;
      }) || null;
    }

    if (vRow) {
      const nextUsed = Math.max(0, (Number(vRow.used_count) || 0) - Math.max(1, removedCount));
      const maxUses = Math.max(0, Number(vRow.max_uses) || 0);
      vRow.used_count = nextUsed;
      vRow.updated_at = nowIso;
      if (
        String(vRow.status || "").trim().toLowerCase() === "habis" &&
        (maxUses === 0 || nextUsed < maxUses) &&
        !isVoucherExpiredWib(vRow.expires_at, nowMs)
      ) {
        vRow.status = "Aktif";
      }
      writeAllRows(ss, "Vouchers", vouchers);
      if (!matchedAnnId && vRow.announcement_id) {
        matchedAnnId = String(vRow.announcement_id).trim();
      }
    }

    const anns = readRows(ss, "Announcements");
    let aRow = null;
    if (matchedAnnId) {
      aRow = anns.find(function (a) {
        return String(a.id || "").trim() === matchedAnnId;
      }) || null;
    }
    if (!aRow) {
      aRow = anns.find(function (a) {
        return String(a.voucher_code || "").trim().toUpperCase() === vCode;
      }) || null;
    }
    if (aRow) {
      const nextUsed = vRow
        ? Math.max(0, Number(vRow.used_count) || 0)
        : Math.max(0, (Number(aRow.used_count) || 0) - Math.max(1, removedCount));
      const maxUses = Math.max(0, Number(aRow.max_uses) || 0);
      aRow.used_count = nextUsed;
      if (
        String(aRow.voucher_status || "").trim().toLowerCase() === "habis" &&
        (maxUses === 0 || nextUsed < maxUses) &&
        !isVoucherExpiredWib(aRow.expires_at, nowMs)
      ) {
        aRow.voucher_status = "Aktif";
        aRow.active = true;
      }
      writeAllRows(ss, "Announcements", anns);
    }
  }

  txRow.stock_restored = "true";
  return true;
}

function resolveVoucherEffectiveStatus(v, nowMs) {
  const rawStatus = String((v && v.status) || "").trim().toLowerCase();
  const explicitlyInactive =
    (v && v.active === false) || rawStatus === "nonaktif" || rawStatus === "inactive";
  if (explicitlyInactive) return "Nonaktif";
  const maxUses = Math.max(0, Number(v && v.max_uses) || 0);
  const usedCount = Math.max(0, Number(v && v.used_count) || 0);
  if (rawStatus === "habis" || (maxUses > 0 && usedCount >= maxUses)) return "Habis";
  if (rawStatus === "kadaluarsa" || isVoucherExpiredWib(v && v.expires_at, nowMs)) return "Kadaluarsa";
  return "Aktif";
}

function findVoucherRowForAnnouncement(voucherRows, ann) {
  const code = String((ann && ann.voucher_code) || "").trim().toUpperCase();
  if (!code) return null;
  const annId = String((ann && ann.id) || "");
  if (annId) {
    const byAnn = voucherRows.find(function (v) {
      return String(v.announcement_id || "") === annId && String(v.code || "").trim().toUpperCase() === code;
    });
    if (byAnn) return byAnn;
  }
  return (
    voucherRows.find(function (v) {
      return String(v.code || "").trim().toUpperCase() === code;
    }) || null
  );
}

function buildVoucherRowFromAnnouncement(ann, existingVoucher) {
  const code = String(ann.voucher_code || "").trim().toUpperCase();
  const maxUses = Math.max(0, Number(ann.max_uses) || 0);
  const usedCount = Math.max(
    0,
    Number(existingVoucher ? existingVoucher.used_count : 0) || 0,
    Number(ann.used_count) || 0
  );
  const rawPerUser = ann.per_user_limit;
  const perUserLimit =
    rawPerUser === "" || rawPerUser === null || rawPerUser === undefined
      ? existingVoucher && existingVoucher.per_user_limit !== "" && existingVoucher.per_user_limit !== undefined
        ? Math.max(0, Number(existingVoucher.per_user_limit) || 0)
        : 1
      : Math.max(0, Number(rawPerUser) || 0);
  const expiresAt = cellToExpiresAt(ann.expires_at);
  const active = toBool(ann.active, true);
  const status = resolveVoucherEffectiveStatus(
    {
      active: active,
      expires_at: expiresAt,
      max_uses: maxUses,
      used_count: usedCount,
    },
    Date.now()
  );
  return {
    code: code,
    title: String(ann.title || ""),
    type: String(ann.discount_type || "fixed").toLowerCase() === "percent" ? "percent" : "fixed",
    value: Math.max(0, Number(ann.discount_value) || 0),
    max_discount: Math.max(0, Number(ann.max_discount) || 0),
    min_order: Math.max(0, Number(ann.min_order) || 0),
    max_uses: maxUses,
    used_count: usedCount,
    per_user_limit: perUserLimit,
    expires_at: expiresAt,
    terms: String(ann.terms || ""),
    status: status,
    audience: String(ann.audience || "all"),
    target_emails: String(ann.target_emails || ""),
    announcement_id: String(ann.id || ""),
    updated_at: new Date().toISOString(),
  };
}

function syncVoucherRowFromAnnouncement(ss, ann, prevCode) {
  const vouchers = readRows(ss, "Vouchers");
  const annId = String(ann.id || "");
  const nextCode = String(ann.voucher_code || "").trim().toUpperCase();
  const oldCode = String(prevCode || "").trim().toUpperCase();

  let existingIdx = -1;
  if (annId) {
    existingIdx = vouchers.findIndex(function (v) {
      return String(v.announcement_id || "") === annId;
    });
  }
  if (existingIdx < 0 && oldCode) {
    existingIdx = vouchers.findIndex(function (v) {
      return String(v.code || "").trim().toUpperCase() === oldCode && !v.announcement_id;
    });
  }

  if (!nextCode) {
    if (existingIdx >= 0) {
      vouchers.splice(existingIdx, 1);
      writeAllRows(ss, "Vouchers", vouchers);
    }
    if (oldCode) {
      cleanupVoucherRedemptionsForAnnouncement(ss, annId, oldCode);
    }
    return null;
  }

  const codeChanged = Boolean(oldCode && oldCode !== nextCode);
  const existing = existingIdx >= 0 && !codeChanged ? vouchers[existingIdx] : null;
  const row = buildVoucherRowFromAnnouncement(ann, existing);
  if (codeChanged) {
    row.used_count = 0;
    cleanupVoucherRedemptionsForAnnouncement(ss, annId, oldCode);
  }
  if (existingIdx >= 0) {
    vouchers[existingIdx] = row;
  } else {
    vouchers.unshift(row);
  }
  writeAllRows(ss, "Vouchers", vouchers);
  return row;
}

function backfillVouchersFromAnnouncements(ss) {
  const anns = readRows(ss, "Announcements");
  if (!anns || anns.length === 0) return;
  const vouchers = readRows(ss, "Vouchers");
  let changed = false;
  for (let i = 0; i < anns.length; i++) {
    const a = anns[i];
    const code = String(a.voucher_code || "").trim().toUpperCase();
    if (!code) continue;
    const hit = findVoucherRowForAnnouncement(vouchers, a);
    if (!hit) {
      vouchers.push(buildVoucherRowFromAnnouncement(a, null));
      changed = true;
    }
  }
  if (changed) {
    writeAllRows(ss, "Vouchers", vouchers);
  }
}

function isAnnouncementEligibleFor(ann, memberEmail, nowMs, voucherRow, redemptions, custPhone) {
  if (!toBool(ann.active, false)) return false;
  const v = voucherRow || null;
  const exp = cellToExpiresAt(v && v.expires_at ? v.expires_at : ann.expires_at);
  if (exp && isVoucherExpiredWib(exp, nowMs)) return false;

  const aud = String(ann.audience || "all").trim().toLowerCase();
  if (aud === "specific") {
    if (!memberEmail) return false;
    const targets = parseTargetEmailList(ann.target_emails);
    if (targets.indexOf(memberEmail.toLowerCase()) < 0) return false;
  }

  const code = String(ann.voucher_code || "").trim().toUpperCase();
  if (code) {
    const maxUses = Math.max(0, Number(v ? v.max_uses : ann.max_uses) || 0);
    const usedCount = Math.max(0, Number(v ? v.used_count : ann.used_count) || 0);
    const status = resolveVoucherEffectiveStatus(
      {
        active: true,
        status: v ? v.status : ann.voucher_status,
        expires_at: exp,
        max_uses: maxUses,
        used_count: usedCount,
      },
      nowMs
    );
    if (status !== "Aktif") return false;

    const rawPerUser =
      v && v.per_user_limit !== "" && v.per_user_limit !== undefined
        ? v.per_user_limit
        : ann.per_user_limit;
    const perUserLimit =
      rawPerUser === "" || rawPerUser === null || rawPerUser === undefined
        ? 1
        : Math.max(0, Number(rawPerUser) || 0);
    if (perUserLimit > 0 && Array.isArray(redemptions)) {
      const usedByCustomer = countCustomerRedemptions(
        redemptions,
        code,
        custPhone,
        memberEmail,
        (v && v.announcement_id) || ann.id || ""
      );
      if (usedByCustomer >= perUserLimit) return false;
    }
  }

  return true;
}

function computeVoucherDiscount(ann, subtotal) {
  const dVal = Math.max(0, Number(ann.value !== undefined ? ann.value : ann.discount_value) || 0);
  if (dVal <= 0 || subtotal <= 0) return 0;
  const dType = String(ann.type !== undefined ? ann.type : ann.discount_type || "fixed")
    .trim()
    .toLowerCase();
  if (dType === "percent") {
    const pct = Math.min(100, Math.max(0, dVal));
    let raw = Math.floor((subtotal * pct) / 100);
    const maxDisc = Math.max(0, Number(ann.max_discount) || 0);
    if (maxDisc > 0) {
      raw = Math.min(raw, maxDisc);
    }
    return Math.min(subtotal, raw);
  }
  return Math.min(subtotal, dVal);
}

function evaluateVoucherServer(ss, opts) {
  const code = String((opts && opts.code) || "").trim().toUpperCase();
  const subtotal = Math.max(0, Number(opts && opts.subtotal) || 0);
  const memberSess = (opts && opts.memberSess) || null;
  const custPhones =
    opts && Array.isArray(opts.custPhones)
      ? opts.custPhones
      : collectVoucherPhones(memberSess, (opts && opts.custPhone) || "");
  const custEmail = (opts && opts.custEmail) || (memberSess ? memberSess.email : "");
  const nowMs = Date.now();

  if (!code) {
    return { ok: false, httpCode: 400, reason: "notFound", message: "Kode voucher wajib diisi" };
  }

  const vouchers = readRows(ss, "Vouchers");
  const anns = readRows(ss, "Announcements");
  const redemptions = readRows(ss, "VoucherRedemptions");

  // Build O(1) index of Announcements by ID once before looping over Vouchers
  const annsById = {};
  for (let i = 0; i < anns.length; i++) {
    const aId = String(anns[i].id || "").trim();
    if (aId) annsById[aId] = anns[i];
  }

  // Build candidate entries from Vouchers + any unsynced Announcements rows
  const candidates = [];
  const coveredAnnIds = {};
  for (let i = 0; i < vouchers.length; i++) {
    const v = vouchers[i];
    if (String(v.code || "").trim().toUpperCase() !== code) continue;
    const vAnnId = String(v.announcement_id || "").trim();
    const linkedAnn = vAnnId ? annsById[vAnnId] || null : null;
    if (linkedAnn) coveredAnnIds[String(linkedAnn.id)] = true;
    candidates.push({ voucher: v, ann: linkedAnn });
  }
  for (let i = 0; i < anns.length; i++) {
    const a = anns[i];
    if (String(a.voucher_code || "").trim().toUpperCase() !== code) continue;
    if (coveredAnnIds[String(a.id)]) continue;
    candidates.push({ voucher: null, ann: a });
  }

  if (candidates.length === 0) {
    return { ok: false, httpCode: 400, reason: "notFound", message: "Kode voucher tidak ditemukan" };
  }

  let eligibleCount = 0;
  let eligibleMatch = null;
  let eligibleDiscount = 0;
  let failPriority = 0;
  let failCode = 400;
  let failReason = "notFound";
  let failMessage = "Voucher tidak berlaku";
  let failMinOrder = 0;

  function recordFail(priority, httpCode, reason, message, minOrd) {
    if (priority > failPriority) {
      failPriority = priority;
      failCode = httpCode;
      failReason = reason;
      failMessage = message;
      failMinOrder = minOrd || 0;
    }
  }

  for (let i = 0; i < candidates.length; i++) {
    const entry = candidates[i];
    const v = entry.voucher;
    const a = entry.ann;
    const entryAnnId = String((a && a.id) || (v && v.announcement_id) || "").trim();

    const aud = String((v && v.audience) || (a && a.audience) || "all").trim().toLowerCase();
    const targetEmailsRaw = (v && v.target_emails) || (a && a.target_emails) || "";
    if (aud === "specific") {
      if (!memberSess) {
        recordFail(2, 403, "notEligible", "Voucher khusus member, silakan masuk terlebih dahulu", 0);
        continue;
      }
      const targets = parseTargetEmailList(targetEmailsRaw);
      if (targets.indexOf(memberSess.email) < 0) {
        recordFail(2, 403, "notEligible", "Voucher tidak berlaku untuk akun ini", 0);
        continue;
      }
    }

    const rawActive = a ? toBool(a.active, false) : String((v && v.status) || "Aktif").toLowerCase() !== "nonaktif";
    const rawStatus = String((v && v.status) || (a && a.voucher_status) || (rawActive ? "Aktif" : "Nonaktif"))
      .trim()
      .toLowerCase();
    const maxUses = Math.max(0, Number(v ? v.max_uses : a && a.max_uses) || 0);
    const usedCount = Math.max(0, Number(v ? v.used_count : a && a.used_count) || 0);
    if (rawStatus === "habis" || (maxUses > 0 && usedCount >= maxUses)) {
      recordFail(4, 409, "quotaExhausted", "Kuota voucher sudah habis", 0);
      continue;
    }
    if (!rawActive || rawStatus === "nonaktif" || rawStatus === "inactive") {
      recordFail(1, 400, "inactive", "Voucher tidak aktif", 0);
      continue;
    }

    const exp = cellToExpiresAt((v && v.expires_at) || (a && a.expires_at) || "");
    if (exp && isVoucherExpiredWib(exp, nowMs)) {
      recordFail(3, 400, "expired", "Voucher sudah kedaluwarsa", 0);
      continue;
    }

    const rawPerUser =
      v && v.per_user_limit !== "" && v.per_user_limit !== undefined
        ? v.per_user_limit
        : a && a.per_user_limit;
    const perUserLimit =
      rawPerUser === "" || rawPerUser === null || rawPerUser === undefined
        ? 1
        : Math.max(0, Number(rawPerUser) || 0);
    if (perUserLimit > 0) {
      const userCount = countCustomerRedemptions(redemptions, code, custPhones, custEmail, entryAnnId);
      if (userCount >= perUserLimit) {
        recordFail(5, 409, "alreadyUsed", "Voucher sudah pernah Anda gunakan", 0);
        continue;
      }
    }

    const minOrder = Math.max(0, Number(v ? v.min_order : a && a.min_order) || 0);
    if (subtotal < minOrder) {
      recordFail(6, 400, "minOrder", "Minimal belanja untuk voucher ini adalah Rp " + minOrder, minOrder);
      continue;
    }

    const calcSource = v || a;
    const d = computeVoucherDiscount(calcSource, subtotal);
    if (d <= 0) {
      recordFail(1, 400, "notFound", "Voucher tidak memiliki nilai diskon valid", 0);
      continue;
    }

    eligibleCount++;
    if (eligibleCount === 1) {
      eligibleMatch = entry;
      eligibleDiscount = d;
    }
  }

  if (eligibleCount > 1) {
    logInternalError("voucherConflict", new Error("Duplicate active voucher code: " + code));
    return {
      ok: false,
      httpCode: 409,
      reason: "conflict",
      message: "Konflik konfigurasi voucher, silakan hubungi admin",
    };
  }
  if (eligibleCount === 0 || !eligibleMatch) {
    return {
      ok: false,
      httpCode: failCode,
      reason: failReason,
      message: failMessage,
      min_order: failMinOrder,
    };
  }

  return {
    ok: true,
    code: code,
    discount_idr: eligibleDiscount,
    voucher: eligibleMatch.voucher,
    announcement: eligibleMatch.ann,
    allVouchers: vouchers,
    allAnnouncements: anns,
    allRedemptions: redemptions,
  };
}

function checkVoucherConflict(rows, candidate, excludeId) {
  const code = String(candidate.voucher_code || "").trim().toUpperCase();
  if (!code || !toBool(candidate.active, false)) return false;
  const candAud = String(candidate.audience || "all").toLowerCase();
  const candTargets = parseTargetEmailList(candidate.target_emails);

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (excludeId && String(r.id) === String(excludeId)) continue;
    if (!toBool(r.active, false)) continue;
    if (String(r.voucher_code || "").trim().toUpperCase() !== code) continue;
    const rowAud = String(r.audience || "all").toLowerCase();
    if (candAud === "all" || rowAud === "all") return true;
    const rowTargets = parseTargetEmailList(r.target_emails);
    for (let j = 0; j < candTargets.length; j++) {
      if (rowTargets.indexOf(candTargets[j]) >= 0) return true;
    }
  }
  return false;
}

function validateProductFields(body, isCreate) {
  const out = {};
  if (isCreate || body.code !== undefined) {
    const code = normalizeMenuCode(body.code);
    if (!code) return { error: "Kode barang harus angka 1-9999 (maks 5 digit)" };
    out.code = code;
  }
  if (isCreate || body.name !== undefined) {
    const name = String(body.name || "").trim();
    if (!name || name.length > 120) return { error: "Nama barang wajib diisi (maks 120 karakter)" };
    out.name = name;
  }
  if (isCreate || body.category !== undefined) {
    const category = String(body.category || "").trim();
    if (!category || category.length > 80) return { error: "Kategori wajib diisi (maks 80 karakter)" };
    out.category = category;
  }
  if (body.variant !== undefined) {
    out.variant = String(body.variant || "").trim().slice(0, 60);
  } else if (isCreate) {
    out.variant = "";
  }
  if (isCreate || body.price !== undefined) {
    const price = toStrictInt(body.price);
    if (price === null || price < 0) return { error: "Harga harus bilangan bulat >= 0" };
    out.price = price;
  }
  if (isCreate || body.stock !== undefined) {
    const stock = toStrictInt(body.stock);
    if (stock === null || stock < 0) return { error: "Stok harus bilangan bulat >= 0" };
    out.stock = stock;
  }
  if (isCreate || body.status !== undefined) {
    const status = String(body.status || "Aktif").trim();
    if (status !== "Aktif" && status !== "Nonaktif") return { error: "Status barang harus Aktif atau Nonaktif" };
    out.status = status;
  }
  return { value: out };
}

function validateScheduleFields(body, existing) {
  const date = validateDateYmd(body.date !== undefined ? body.date : existing && existing.date);
  if (!date) return { error: "Format tanggal harus YYYY-MM-DD" };
  const startStr = cellToHm(body.start_time !== undefined ? body.start_time : (existing && existing.start_time) || "");
  const endStr = cellToHm(body.end_time !== undefined ? body.end_time : (existing && existing.end_time) || "");
  const startMin = parseTimeHm(startStr);
  const endMin = parseTimeHm(endStr);
  if (startMin === null || endMin === null || endMin <= startMin) {
    return { error: "Jam selesai harus lebih besar dari jam mulai (format HH:mm)" };
  }
  const shift = String(body.shift !== undefined ? body.shift : (existing && existing.shift) || "").trim();
  if (!shift || shift.length > 40) return { error: "Nama shift wajib diisi (maks 40 karakter)" };
  const staff = String(body.staff !== undefined ? body.staff : (existing && existing.staff) || "").trim();
  if (!staff || staff.length > 80) return { error: "Nama staf wajib diisi (maks 80 karakter)" };
  const branch = String(body.branch !== undefined ? body.branch : (existing && existing.branch) || "").trim().slice(0, 80);
  const active = body.active !== undefined ? toBool(body.active, true) : (existing ? toBool(existing.active, true) : true);
  const durationHours = Math.round(((endMin - startMin) / 60) * 10) / 10;
  return {
    value: {
      date: date,
      shift: shift,
      start_time: startStr,
      end_time: endStr,
      duration_hours: durationHours,
      staff: staff,
      branch: branch,
      active: active,
    },
  };
}

function validateAnnouncementFields(body, existing) {
  const title = String(body.title !== undefined ? body.title : (existing && existing.title) || "").trim();
  if (!title || title.length > 120) return { error: "Judul pengumuman wajib diisi (maks 120 karakter)" };
  const message = String(body.message !== undefined ? body.message : (existing && existing.message) || "").trim();
  if (!message || message.length > 1000) return { error: "Isi pengumuman wajib diisi (maks 1000 karakter)" };
  const category = String(body.category !== undefined ? body.category : (existing && existing.category) || "info")
    .trim()
    .toLowerCase();
  if (ALLOWED_ANN_CATEGORIES.indexOf(category) < 0) {
    return { error: "Kategori pengumuman tidak valid" };
  }
  const audience = String(body.audience !== undefined ? body.audience : (existing && existing.audience) || "all")
    .trim()
    .toLowerCase();
  if (audience !== "all" && audience !== "specific") {
    return { error: "Audience harus all atau specific" };
  }

  let targetEmailsStr = "";
  if (audience === "specific") {
    const rawTargets = body.target_emails !== undefined ? body.target_emails : (existing && existing.target_emails) || "";
    const parsed = parseTargetEmailList(rawTargets);
    if (parsed.length === 0) return { error: "Target email wajib diisi untuk audience specific" };
    if (parsed.length > MAX_TARGET_EMAILS) return { error: "Maksimal " + MAX_TARGET_EMAILS + " target email" };
    for (let i = 0; i < parsed.length; i++) {
      if (!validateEmail(parsed[i])) return { error: "Format target email tidak valid: " + parsed[i] };
    }
    targetEmailsStr = parsed.join(", ");
  }

  const prevVoucherCode = String((existing && existing.voucher_code) || "").trim().toUpperCase();
  const voucherCode = String(
    body.voucher_code !== undefined ? body.voucher_code : (existing && existing.voucher_code) || ""
  )
    .trim()
    .toUpperCase();
  let discountType = "fixed";
  let discountValue = 0;
  let maxDiscount = 0;
  let minOrder = 0;
  let maxUses = 0;
  let usedCount =
    existing && voucherCode && prevVoucherCode === voucherCode
      ? Math.max(0, Number(existing.used_count) || 0)
      : 0;
  let perUserLimit = 0;
  let expiresAt = "";
  let terms = String(body.terms !== undefined ? body.terms : (existing && existing.terms) || "")
    .trim()
    .slice(0, 1500);

  if (voucherCode) {
    if (!/^[A-Z0-9]{3,24}$/.test(voucherCode)) {
      return { error: "Kode voucher harus 3-24 karakter alfanumerik" };
    }
    discountType = String(
      body.discount_type !== undefined ? body.discount_type : (existing && existing.discount_type) || "fixed"
    )
      .trim()
      .toLowerCase();
    if (discountType !== "fixed" && discountType !== "percent") {
      return { error: "Tipe diskon harus fixed atau percent" };
    }
    const dv = toStrictInt(
      body.discount_value !== undefined ? body.discount_value : (existing && existing.discount_value) || 0
    );
    if (dv === null || dv <= 0) return { error: "Nilai diskon harus bilangan bulat > 0" };
    if (discountType === "percent" && dv > 100) return { error: "Diskon persen maksimal 100%" };
    discountValue = dv;

    const md = toStrictInt(
      body.max_discount !== undefined ? body.max_discount : (existing && existing.max_discount) || 0
    );
    if (md === null || md < 0) return { error: "Maksimal diskon harus bilangan bulat >= 0" };
    maxDiscount = md;

    const mo = toStrictInt(
      body.min_order !== undefined ? body.min_order : (existing && existing.min_order) || 0
    );
    if (mo === null || mo < 0) return { error: "Minimal belanja harus bilangan bulat >= 0" };
    minOrder = mo;

    const mu = toStrictInt(
      body.max_uses !== undefined ? body.max_uses : (existing && existing.max_uses) || 0
    );
    if (mu === null || mu < 0) return { error: "Kuota total harus bilangan bulat >= 0" };
    maxUses = mu;

    const rawPerUser =
      body.per_user_limit !== undefined
        ? body.per_user_limit
        : existing && existing.per_user_limit !== "" && existing.per_user_limit !== undefined
          ? existing.per_user_limit
          : 1;
    const pul = toStrictInt(rawPerUser);
    if (pul === null || pul < 0) return { error: "Batas per pelanggan harus bilangan bulat >= 0" };
    perUserLimit = pul;

    if (maxUses === 0 && perUserLimit === 0) {
      return { error: "Voucher wajib memiliki Kuota Total > 0 atau Batas per Pelanggan >= 1" };
    }
  }

  const rawExp = cellToExpiresAt(
    body.expires_at !== undefined ? body.expires_at : (existing && existing.expires_at) || ""
  );
  if (rawExp) {
    const validExp = validateExpiresAtWib(rawExp);
    if (!validExp) return { error: "Format kedaluwarsa harus YYYY-MM-DD atau YYYY-MM-DD HH:mm" };
    expiresAt = validExp;
  }

  const active =
    body.active !== undefined ? toBool(body.active, true) : existing ? toBool(existing.active, true) : true;

  const voucherStatus = voucherCode
    ? resolveVoucherEffectiveStatus(
        {
          active: active,
          expires_at: expiresAt,
          max_uses: maxUses,
          used_count: usedCount,
        },
        Date.now()
      )
    : active
      ? "Aktif"
      : "Nonaktif";

  return {
    value: {
      title: title,
      message: message,
      category: category,
      audience: audience,
      target_emails: targetEmailsStr,
      voucher_code: voucherCode,
      discount_type: discountType,
      discount_value: discountValue,
      max_discount: maxDiscount,
      min_order: minOrder,
      max_uses: maxUses,
      used_count: usedCount,
      per_user_limit: perUserLimit,
      expires_at: expiresAt,
      terms: terms,
      voucher_status: voucherStatus,
      active: active,
    },
  };
}

function validateSettingUpdate(key, rawVal) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
    return { error: "Key pengaturan tidak diizinkan: " + key };
  }
  const val = String(rawVal === null || rawVal === undefined ? "" : rawVal).trim();
  if (key === "store_name") {
    if (!val || val.length > 80) return { error: "Nama toko 1-80 karakter" };
    return { value: val };
  }
  if (key === "maintenance_message") {
    if (!val || val.length > 300) return { error: "Pesan pemeliharaan 1-300 karakter" };
    return { value: val };
  }
  if (key === "open_hours") {
    if (!val || val.length > 100) return { error: "Jam buka 1-100 karakter" };
    return { value: val };
  }
  if (key === "whatsapp_admin") {
    let digits = val.replace(/\D+/g, "");
    if (digits.indexOf("0") === 0) {
      digits = "62" + digits.slice(1);
    } else if (digits.indexOf("8") === 0) {
      digits = "62" + digits;
    }
    if (digits.length < 10 || digits.length > 15) return { error: "Nomor WhatsApp admin 10-15 digit (format 62...)" };
    return { value: digits };
  }
  if (key === "low_stock_threshold") {
    const n = toStrictInt(val);
    if (n === null || n < 0 || n > 1000) return { error: "Batas stok rendah harus 0-1000" };
    return { value: String(n) };
  }
  if (key === "maintenance_mode" || key === "notif_new_tx" || key === "notif_low_stock" || key === "notif_shift") {
    const low = val.toLowerCase();
    if (low !== "true" && low !== "false") return { error: "Nilai " + key + " harus true atau false" };
    return { value: low };
  }
  return { error: "Key pengaturan tidak valid" };
}

/* ========================== POS & Outlet Operations Helpers ========================== */

function parseHhMm(raw) {
  const s = String(raw || "").trim();
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return { h: h, m: min, totalMin: h * 60 + min, formatted: m[1] + ":" + m[2] };
}

function getWibParts(ms) {
  const wib = new Date(ms + 7 * 3600000);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  const hours = wib.getUTCHours();
  const minutes = wib.getUTCMinutes();
  const mm = month < 10 ? "0" + month : String(month);
  const dd = day < 10 ? "0" + day : String(day);
  return {
    year: year,
    month: month,
    day: day,
    hours: hours,
    minutes: minutes,
    totalMin: hours * 60 + minutes,
    ymd: year + "-" + mm + "-" + dd,
  };
}

function isWithinOutletSchedule(openTime, closeTime, nowMs) {
  const open = parseHhMm(openTime);
  const close = parseHhMm(closeTime);
  if (!open || !close) return false;
  if (open.totalMin === close.totalMin) return true;
  const wib = getWibParts(nowMs !== undefined ? nowMs : Date.now());
  if (open.totalMin < close.totalMin) {
    return wib.totalMin >= open.totalMin && wib.totalMin < close.totalMin;
  }
  // Jadwal lintas tengah malam (mis. 10:00 - 03:00 keesokan harinya)
  return wib.totalMin >= open.totalMin || wib.totalMin < close.totalMin;
}

function computeSessionOpenUntil(openTime, closeTime, nowMs, overrideCloseTime) {
  const now = nowMs !== undefined ? nowMs : Date.now();
  const wib = getWibParts(now);

  // Override jam tutup khusus (lembur pada POST /outlets/:id/open): bila <= now, tutup lewat tengah malam besok
  if (overrideCloseTime) {
    const ovClose = parseHhMm(overrideCloseTime);
    if (!ovClose) return null;
    let candidateMs = Date.UTC(wib.year, wib.month - 1, wib.day, ovClose.h, ovClose.m, 0, 0) - 7 * 3600000;
    if (candidateMs <= now) {
      candidateMs += 86400000;
    }
    return new Date(candidateMs).toISOString();
  }

  const open = parseHhMm(openTime);
  const close = parseHhMm(closeTime);
  if (!close) return null;
  const todayCloseMs = Date.UTC(wib.year, wib.month - 1, wib.day, close.h, close.m, 0, 0) - 7 * 3600000;

  // Jadwal normal (open < close): JANGAN melompat +24 jam ke besok bila jam tutup hari ini sudah lewat
  if (open && open.totalMin < close.totalMin) {
    if (todayCloseMs <= now) return null;
    return new Date(todayCloseMs).toISOString();
  }

  // Jadwal lintas tengah malam (close <= open, mis. 10:00 - 03:00): bila <= now, tutup keesokan harinya
  let candidateMs = todayCloseMs;
  if (candidateMs <= now) {
    candidateMs += 86400000;
  }
  return new Date(candidateMs).toISOString();
}

function computeScheduleSyncOpenUntil(openTime, closeTime, nowMs) {
  const now = nowMs !== undefined ? nowMs : Date.now();
  const open = parseHhMm(openTime);
  const close = parseHhMm(closeTime);
  if (!open || !close) return "";
  const wib = getWibParts(now);
  const todayCloseMs = Date.UTC(wib.year, wib.month - 1, wib.day, close.h, close.m, 0, 0) - 7 * 3600000;

  // Jadwal normal (open < close): bila jam tutup baru hari ini sudah terlewat, akhiri sesi buka aktif
  if (open.totalMin < close.totalMin) {
    return todayCloseMs <= now ? "" : new Date(todayCloseMs).toISOString();
  }

  // Jadwal lintas tengah malam (close <= open):
  // Bila sekarang sudah di fase dini hari (wib < open) DAN close < open DAN jam tutup hari ini sudah lewat -> akhiri sesi
  if (wib.totalMin < open.totalMin && close.totalMin < open.totalMin && todayCloseMs <= now) {
    return "";
  }
  let candidateMs = todayCloseMs;
  if (candidateMs <= now) {
    candidateMs += 86400000;
  }
  return new Date(candidateMs).toISOString();
}

function parseIsoMs(raw) {
  const s = cellToIso(raw);
  if (!s) return 0;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : 0;
}

function computeOutletEffectiveStatus(row, nowMs) {
  const now = nowMs !== undefined ? nowMs : Date.now();
  const isHoliday = toBool(row && row.is_holiday, false);
  const holidayDate = cellToYmd(row && row.holiday_date);
  const wib = getWibParts(now);
  if (isHoliday && (!holidayDate || holidayDate === wib.ymd)) {
    return "holiday";
  }
  const openUntilMs = parseIsoMs(row && row.session_open_until);
  if (openUntilMs > now) {
    return "open";
  }
  if (isWithinOutletSchedule(row && row.open_time, row && row.close_time, now)) {
    return "preparing";
  }
  return "closed";
}

function getOutletDisplayName(outletId) {
  const clean = String(outletId || "").trim().toLowerCase();
  for (let i = 0; i < DEFAULT_OUTLETS.length; i++) {
    if (DEFAULT_OUTLETS[i].outlet_id === clean) return DEFAULT_OUTLETS[i].name;
  }
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "";
}

function resolveOutletId(rawBranchOrId, outletRows) {
  const raw = String(rawBranchOrId || "").trim().toLowerCase();
  if (!raw) return "";
  const list = Array.isArray(outletRows) && outletRows.length > 0 ? outletRows : DEFAULT_OUTLETS;
  for (let i = 0; i < list.length; i++) {
    const id = String(list[i].outlet_id || "").trim().toLowerCase();
    if (id && raw === id) return id;
  }
  for (let i = 0; i < DEFAULT_OUTLETS.length; i++) {
    const d = DEFAULT_OUTLETS[i];
    if (raw === d.name.toLowerCase() || raw.indexOf(d.outlet_id) >= 0) {
      return d.outlet_id;
    }
  }
  for (let i = 0; i < list.length; i++) {
    const id = String(list[i].outlet_id || "").trim().toLowerCase();
    if (id && raw.indexOf(id) >= 0) return id;
  }
  return "";
}

function formatOutletStatusOut(row, nowMs) {
  const now = nowMs !== undefined ? nowMs : Date.now();
  const outletId = String(row.outlet_id || "").trim().toLowerCase();
  const eff = computeOutletEffectiveStatus(row, now);
  return {
    outlet_id: outletId,
    name: getOutletDisplayName(outletId),
    effective_status: eff,
    open_time: cellToHm(row.open_time) || "10:00",
    close_time: cellToHm(row.close_time) || "22:00",
    session_open_until: eff === "open" ? cellToIso(row.session_open_until) : "",
    opened_at: cellToIso(row.opened_at),
    opened_by: String(row.opened_by || ""),
    is_holiday: eff === "holiday",
    holiday_reason: eff === "holiday" ? String(row.holiday_reason || "") : "",
    holiday_date: eff === "holiday" ? cellToYmd(row.holiday_date) : "",
    updated_at: cellToIso(row.updated_at),
    updated_by: String(row.updated_by || ""),
  };
}

function seedDefaultOutletOps(ss) {
  const existing = readRows(ss, "OutletOps");
  const seen = {};
  for (let i = 0; i < existing.length; i++) {
    const id = String(existing[i].outlet_id || "").trim().toLowerCase();
    if (id) seen[id] = true;
  }
  let changed = false;
  const nextRows = existing.slice();
  for (let i = 0; i < DEFAULT_OUTLETS.length; i++) {
    const d = DEFAULT_OUTLETS[i];
    if (!seen[d.outlet_id]) {
      nextRows.push({
        outlet_id: d.outlet_id,
        open_time: d.open_time,
        close_time: d.close_time,
        session_open_until: "",
        opened_at: "",
        opened_by: "",
        is_holiday: false,
        holiday_reason: "",
        holiday_date: "",
        updated_at: "",
        updated_by: "",
      });
      changed = true;
    }
  }
  if (changed) {
    writeAllRows(ss, "OutletOps", nextRows);
  }
}

function readOutletOpsSafe(ss) {
  const rows = readRows(ss, "OutletOps");
  if (rows.length > 0) return rows;
  return DEFAULT_OUTLETS.map(function (d) {
    return {
      outlet_id: d.outlet_id,
      open_time: d.open_time,
      close_time: d.close_time,
      session_open_until: "",
      opened_at: "",
      opened_by: "",
      is_holiday: false,
      holiday_reason: "",
      holiday_date: "",
      updated_at: "",
      updated_by: "",
    };
  });
}

function hashCashierPin(pin, salt, outletId) {
  const secret = getTokenSecret();
  if (!secret) throw new Error("TOKEN_SECRET belum dikonfigurasi");
  const payload = String(salt) + ":" + String(outletId || "").trim().toLowerCase() + ":" + String(pin);
  return bytesToHex(Utilities.computeHmacSha256Signature(payload, secret, Utilities.Charset.UTF_8));
}

function verifyCashierPinHash(pin, salt, outletId, expectedHash) {
  const computed = hashCashierPin(pin, salt, outletId);
  return constantTimeEqual(computed, String(expectedHash || "").trim().toLowerCase());
}

function hasDuplicateCashierPin(rows, outletId, plainPin, excludePinId) {
  const cleanOutlet = String(outletId || "").trim().toLowerCase();
  const cleanExclude = String(excludePinId || "").trim();
  if (!cleanOutlet || !plainPin || !Array.isArray(rows)) return false;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (cleanExclude && String(r.pin_id || "").trim() === cleanExclude) continue;
    if (String(r.outlet_id || "").trim().toLowerCase() !== cleanOutlet) continue;
    const salt = String(r.pin_salt || "").trim();
    const storedHash = String(r.pin_hash || "").trim();
    if (!salt || !storedHash) continue;
    if (verifyCashierPinHash(plainPin, salt, cleanOutlet, storedHash)) {
      return true;
    }
  }
  return false;
}

function hasDuplicateActiveCashierPin(rows, outletId, plainPin, excludePinId) {
  return hasDuplicateCashierPin(rows, outletId, plainPin, excludePinId);
}

function sanitizeCashierPin(row) {
  const outletId = String(row.outlet_id || "").trim().toLowerCase();
  return {
    pin_id: String(row.pin_id || ""),
    outlet_id: outletId,
    outlet_name: getOutletDisplayName(outletId),
    staff_name: String(row.staff_name || ""),
    is_active: toBool(row.is_active, false),
    created_at: cellToIso(row.created_at),
    updated_at: cellToIso(row.updated_at),
  };
}

function checkCashierLoginRateLimit(outletId, clientId) {
  const cache = CacheService.getScriptCache();
  const cleanOutlet = String(outletId || "").trim().toLowerCase();
  const cleanClient = String(clientId || "anon").trim().toLowerCase();
  const clientKey = "rl_cashier_" + sha256Hex(cleanOutlet + ":" + cleanClient);
  const outletKey = "rl_cashier_outlet_" + sha256Hex(cleanOutlet);
  const globalKey = "rl_cashier_global";
  const clientCount = Number(cache.get(clientKey) || "0") || 0;
  const outletCount = Number(cache.get(outletKey) || "0") || 0;
  const globalCount = Number(cache.get(globalKey) || "0") || 0;
  const blocked =
    clientCount >= CASHIER_LOGIN_RL_MAX_FAILS ||
    outletCount >= CASHIER_LOGIN_OUTLET_RL_MAX_FAILS ||
    globalCount >= CASHIER_LOGIN_GLOBAL_RL_MAX_FAILS;
  return {
    key: clientKey,
    count: clientCount,
    outletKey: outletKey,
    outletCount: outletCount,
    globalKey: globalKey,
    globalCount: globalCount,
    blocked: blocked,
  };
}

function recordCashierLoginFailure(rlOrKey, prevCount) {
  const cache = CacheService.getScriptCache();
  if (rlOrKey && typeof rlOrKey === "object") {
    cache.put(rlOrKey.key, String((rlOrKey.count || 0) + 1), CASHIER_LOGIN_RL_WINDOW_SEC);
    if (rlOrKey.outletKey) {
      cache.put(rlOrKey.outletKey, String((rlOrKey.outletCount || 0) + 1), CASHIER_LOGIN_RL_WINDOW_SEC);
    }
    if (rlOrKey.globalKey) {
      cache.put(rlOrKey.globalKey, String((rlOrKey.globalCount || 0) + 1), CASHIER_LOGIN_GLOBAL_RL_WINDOW_SEC);
    }
    return;
  }
  cache.put(rlOrKey, String((prevCount || 0) + 1), CASHIER_LOGIN_RL_WINDOW_SEC);
}

function clearCashierLoginRateLimit(rlKey) {
  // Hanya hapus counter per (outletId, clientId); counter per-cabang & global tetap dipertahankan
  CacheService.getScriptCache().remove(rlKey);
}

function requireCashierSession(ss, token, requiredOutletId) {
  const res = verifySessionDetailed(ss, token, "cashier");
  if (!res.session) {
    return { ok: false, httpCode: 401, message: "Sesi kasir berakhir atau tidak terautentikasi" };
  }
  if (requiredOutletId) {
    const cleanReq = String(requiredOutletId).trim().toLowerCase();
    if (res.session.outlet_id !== cleanReq) {
      return { ok: false, httpCode: 403, message: "Kasir hanya dapat mengakses cabang sesinya sendiri" };
    }
  }
  return { ok: true, session: res.session };
}

function revokeSessionsByPinId(ss, pinId) {
  const cleanPinId = String(pinId || "").trim();
  if (!cleanPinId) return;
  const cache = CacheService.getScriptCache();
  cache.put("revoked_pin_" + cleanPinId, "1", REVOKED_MARKER_TTL_SEC);
  if (!ss) return;
  const rows = readRows(ss, "Sessions");
  const nowSec = Math.floor(Date.now() / 1000);
  let changed = false;
  const kept = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rJti = String(r.jti || "").trim();
    const rPinId = String(r.pin_id || "").trim();
    const rExp = Number(r.exp) || 0;
    const rRevoked = String(r.revoked_at || "").trim();
    if (!rJti || rPinId === cleanPinId || rRevoked || rExp <= nowSec) {
      if (rJti && rPinId === cleanPinId) {
        cache.remove("sess_" + rJti);
        cache.put("revoked_" + rJti, "1", REVOKED_MARKER_TTL_SEC);
      }
      changed = true;
      continue;
    }
    kept.push(r);
  }
  if (changed) {
    writeAllRows(ss, "Sessions", kept);
  }
}

function invalidatePublicOutletsCache(outletId) {
  const cache = CacheService.getScriptCache();
  cache.remove("pub_outlets_status");
  if (outletId) {
    const clean = String(outletId).trim().toLowerCase();
    cache.remove("OUTLET_ROW_" + clean);
    cache.remove("OUTLET_STAT_" + clean);
  }
}

function serializeOutletRowForCache(row) {
  if (!row) return null;
  return {
    outlet_id: String(row.outlet_id || "").trim().toLowerCase(),
    open_time: cellToHm(row.open_time) || "10:00",
    close_time: cellToHm(row.close_time) || "22:00",
    session_open_until: cellToIso(row.session_open_until),
    opened_at: cellToIso(row.opened_at),
    opened_by: String(row.opened_by || ""),
    is_holiday: toBool(row.is_holiday, false),
    holiday_reason: String(row.holiday_reason || ""),
    holiday_date: cellToYmd(row.holiday_date),
    updated_at: cellToIso(row.updated_at),
    updated_by: String(row.updated_by || ""),
  };
}

function bumpOutletOrdersVersion(outletId, maybeDeadlineMs) {
  const clean = String(outletId || "").trim().toLowerCase();
  if (!clean) return "";
  const cache = CacheService.getScriptCache();
  const nextVer = String(Date.now()) + "-" + randomHex(3);
  cache.put("OUTLET_VER_" + clean, nextVer, OUTLET_VERSION_TTL_SEC);
  if (typeof maybeDeadlineMs === "number" && maybeDeadlineMs > 0) {
    const prevRaw = cache.get("NEXT_DEADLINE_" + clean);
    const prevMs = prevRaw !== null ? Number(prevRaw) || 0 : 0;
    if (prevMs === 0 || maybeDeadlineMs < prevMs) {
      cache.put("NEXT_DEADLINE_" + clean, String(maybeDeadlineMs), OUTLET_VERSION_TTL_SEC);
    }
  } else {
    cache.remove("NEXT_DEADLINE_" + clean);
  }
  return nextVer;
}

function deductTransactionResources(ss, tx, memberSess) {
  if (!toBool(tx.stock_restored, false)) return { ok: true };

  // Fase 1: Validasi seluruh stok produk & voucher terlebih dahulu SEBELUM menulis perubahan apa pun
  const items = parseItemsJson(tx.items_json);
  const products = items.length > 0 ? readRows(ss, "Products") : [];
  const prodByCode = {};
  for (let i = 0; i < products.length; i++) {
    const nc = normalizeMenuCode(products[i].code);
    if (nc) prodByCode[nc] = products[i];
  }
  const qtyByCode = {};
  for (let i = 0; i < items.length; i++) {
    const c = normalizeMenuCode(items[i].code);
    const q = Math.max(0, Number(items[i].qty) || 0);
    if (c && q > 0) qtyByCode[c] = (qtyByCode[c] || 0) + q;
  }
  const codes = Object.keys(qtyByCode);
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    const prod = prodByCode[c];
    if (!prod || String(prod.status || "Aktif") !== "Aktif") {
      return { ok: false, error_code: "OUT_OF_STOCK", error: "Produk sudah tidak tersedia: " + c };
    }
    const curStock = Math.max(0, Number(prod.stock) || 0);
    if (curStock < qtyByCode[c]) {
      return {
        ok: false,
        error_code: "OUT_OF_STOCK",
        error: "Stok tidak mencukupi untuk mengaktifkan kembali pesanan: " + prod.name,
      };
    }
  }

  const vCode = String(tx.voucher_code || "").trim().toUpperCase();
  let voucherEval = null;
  let custPhones = [];
  let txEmail = "";
  if (vCode) {
    txEmail = validateEmail(tx.user_email) || "";
    const txPhone = normalizePhone(tx.user_phone);
    const effectiveMemberSess = memberSess || (txEmail ? { email: txEmail } : null);
    custPhones = collectVoucherPhones(memberSess, txPhone || "");
    if (txEmail) {
      const users = readRows(ss, "Users");
      const matchedUser = users.find(function (u) {
        return String(u.email || "").trim().toLowerCase() === txEmail;
      });
      if (matchedUser && matchedUser.phone) {
        const uPhone = normalizePhone(matchedUser.phone);
        if (uPhone && custPhones.indexOf(uPhone) < 0) {
          custPhones.push(uPhone);
        }
      }
    }
    voucherEval = evaluateVoucherServer(ss, {
      code: vCode,
      subtotal: Math.max(0, Number(tx.subtotal) || 0),
      memberSess: effectiveMemberSess,
      custPhones: custPhones,
      custEmail: txEmail,
    });
    if (!voucherEval.ok) {
      return {
        ok: false,
        error_code: "VOUCHER_NO_LONGER_AVAILABLE",
        reason: voucherEval.reason || "",
        error:
          voucherEval.message ||
          "Voucher pada pesanan ini sudah tidak tersedia atau kuotanya telah habis",
      };
    }
  }

  // Fase 2: Terapkan pemotongan stok & kuota voucher secara konsisten (hanya bila semua validasi lulus)
  const nowIso = new Date().toISOString();
  if (codes.length > 0) {
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      const prod = prodByCode[c];
      prod.code = c;
      prod.stock = Math.max(0, Number(prod.stock) || 0) - qtyByCode[c];
      prod.updated_at = nowIso;
    }
    writeAllRows(ss, "Products", products);
  }

  if (vCode && voucherEval) {
    const allVouchers = voucherEval.allVouchers || readRows(ss, "Vouchers");
    const allAnns = voucherEval.allAnnouncements || readRows(ss, "Announcements");
    const allRedemptions = voucherEval.allRedemptions || readRows(ss, "VoucherRedemptions");

    let vRow = voucherEval.voucher;
    if (!vRow && voucherEval.announcement) {
      vRow = buildVoucherRowFromAnnouncement(voucherEval.announcement, null);
      allVouchers.unshift(vRow);
    }

    if (vRow) {
      const nextUsed = Math.max(0, Number(vRow.used_count) || 0) + 1;
      const maxUses = Math.max(0, Number(vRow.max_uses) || 0);
      vRow.used_count = nextUsed;
      vRow.updated_at = nowIso;
      if (maxUses > 0 && nextUsed >= maxUses) {
        vRow.status = "Habis";
      }
      writeAllRows(ss, "Vouchers", allVouchers);

      if (voucherEval.announcement) {
        voucherEval.announcement.used_count = nextUsed;
        if (maxUses > 0 && nextUsed >= maxUses) {
          voucherEval.announcement.voucher_status = "Habis";
          voucherEval.announcement.active = false;
        }
        writeAllRows(ss, "Announcements", allAnns);
      }
    }

    const customerKey = buildCustomerKey(custPhones, txEmail);
    const redemptionAnnId =
      (voucherEval.announcement && voucherEval.announcement.id) ||
      (vRow && vRow.announcement_id) ||
      "";
    const txId = String(tx.id || "").trim();
    const alreadyRecorded = allRedemptions.some(function (r) {
      return txId && String(r.order_id || "").trim() === txId;
    });
    if (!alreadyRecorded) {
      allRedemptions.unshift({
        id: uniqueId("VRD"),
        voucher_code: vCode,
        announcement_id: String(redemptionAnnId || ""),
        order_id: txId,
        customer_key: customerKey || normalizePhone(tx.user_phone) || txEmail || String(tx.user_name || ""),
        redeemed_at: nowIso,
      });
      writeAllRows(ss, "VoucherRedemptions", allRedemptions);
    }
  }

  tx.stock_restored = "";
  return { ok: true };
}

function expirePendingOrdersForOutletInLock(ss, outletId, nowMs, preloadedOutletRows) {
  const outletRows =
    Array.isArray(preloadedOutletRows) && preloadedOutletRows.length > 0
      ? preloadedOutletRows
      : readOutletOpsSafe(ss);
  const txRows = readRows(ss, "Transactions");
  const nowIso = new Date(nowMs).toISOString();
  let changed = false;
  for (let i = 0; i < txRows.length; i++) {
    const row = txRows[i];
    if (String(row.type || "IN") !== "IN") continue;
    if (resolveOutletId(row.branch, outletRows) !== outletId) continue;
    const lifecycle = deriveOrderLifecycleStatus(row);
    if (lifecycle !== "pending_confirmation") continue;
    const deadlineMs = parseIsoMs(row.confirm_deadline);
    if (deadlineMs > 0 && nowMs > deadlineMs) {
      row.order_status = "expired";
      row.status = "Batal";
      row.cancelled_at = nowIso;
      row.cancel_reason = "Batas waktu konfirmasi kasir berakhir";
      restoreTransactionResources(ss, row);
      changed = true;
    }
  }
  if (changed) {
    writeAllRows(ss, "Transactions", txRows);
    bumpOutletOrdersVersion(outletId);
  }
  return { rows: txRows, expiredAny: changed };
}

function expireStalePendingOrderIdsInLock(ss, targetOrderIds, nowMs) {
  if (!Array.isArray(targetOrderIds) || targetOrderIds.length === 0) {
    return { rows: null, expiredAny: false };
  }
  const idSet = {};
  let hasTarget = false;
  for (let i = 0; i < targetOrderIds.length; i++) {
    const tid = String(targetOrderIds[i] || "").trim();
    if (tid) {
      idSet[tid] = true;
      hasTarget = true;
    }
  }
  if (!hasTarget) return { rows: null, expiredAny: false };

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) {
    return { rows: null, expiredAny: false };
  }
  try {
    const outletRows = readOutletOpsSafe(ss);
    const txRows = readRows(ss, "Transactions");
    const now = nowMs !== undefined ? nowMs : Date.now();
    const nowIso = new Date(now).toISOString();
    let changed = false;
    const touchedOutlets = {};

    for (let i = 0; i < txRows.length; i++) {
      const row = txRows[i];
      const rid = String(row.id || "").trim();
      if (!idSet[rid]) continue;
      if (String(row.type || "IN") !== "IN") continue;
      if (deriveOrderLifecycleStatus(row) !== "pending_confirmation") continue;
      const deadlineMs = parseIsoMs(row.confirm_deadline);
      if (deadlineMs > 0 && now > deadlineMs) {
        row.order_status = "expired";
        row.status = "Batal";
        row.cancelled_at = nowIso;
        row.cancel_reason = "Batas waktu konfirmasi kasir berakhir";
        restoreTransactionResources(ss, row);
        const oid = resolveOutletId(row.branch, outletRows);
        if (oid) touchedOutlets[oid] = true;
        changed = true;
      }
    }

    if (changed) {
      writeAllRows(ss, "Transactions", txRows);
      const outletIds = Object.keys(touchedOutlets);
      for (let j = 0; j < outletIds.length; j++) {
        bumpOutletOrdersVersion(outletIds[j]);
      }
    }
    return { rows: txRows, expiredAny: changed };
  } finally {
    lock.releaseLock();
  }
}

/* ========================== HTTP Entrypoints ========================== */

function doGet() {
  return ok({ service: "Chicken LessFille Solo Sheets API" });
}

function doPost(e) {
  try {
    const rawContents = (e && e.postData && e.postData.contents) || "{}";
    if (String(rawContents).length > MAX_PAYLOAD_LENGTH) {
      return fail(400, "Ukuran payload melebihi batas maksimal");
    }

    let payload;
    try {
      payload = JSON.parse(rawContents);
    } catch (parseErr) {
      return fail(400, "Payload JSON tidak valid");
    }
    if (!payload || typeof payload !== "object") {
      return fail(400, "Payload tidak valid");
    }

    const endpoint = String(payload.endpoint || "").trim();
    const method = String(payload.method || "GET").trim().toUpperCase();
    const token = String(payload.token || "").trim();
    const body = payload.body && typeof payload.body === "object" ? payload.body : {};
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    /* -------------------- Auth Endpoints -------------------- */

    if (endpoint === "/auth/login" && method === "POST") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password || password.length > MAX_PASSWORD_LENGTH) {
        return fail(401, "Email atau password salah");
      }

      const globalRl = checkGlobalLoginRateLimit("admin");
      if (globalRl.blocked) return fail(429, "Terlalu banyak percobaan. Coba lagi nanti.");
      const rl = checkLoginRateLimit("admin:" + email);
      if (rl.blocked) return fail(429, "Terlalu banyak percobaan. Coba lagi nanti.");

      const admins = readRows(ss, "AdminAuth");
      const idx = admins.findIndex(function (a) {
        return String(a.email || "").toLowerCase() === email;
      });
      if (idx < 0) {
        verifyPassword(password, DUMMY_PASSWORD_HASH);
        recordLoginFailure(rl.key, rl.count);
        recordGlobalLoginFailure(globalRl.key, globalRl.count);
        return fail(401, "Email atau password salah");
      }
      const check = verifyPassword(password, admins[idx].password_hash);
      if (!check.valid) {
        recordLoginFailure(rl.key, rl.count);
        recordGlobalLoginFailure(globalRl.key, globalRl.count);
        return fail(401, "Email atau password salah");
      }

      clearLoginRateLimit(rl.key);
      if (!getTokenSecret()) return fail(500, "Konfigurasi keamanan server belum lengkap");
      if (!checkLoginSuccessRateLimit("admin", email)) {
        return fail(429, "Terlalu banyak aktivitas login. Coba lagi nanti.");
      }

      const rehashedPwd = check.needsRehash ? hashPassword(password) : null;

      return withLock(function () {
        const freshAdmins = readRows(ss, "AdminAuth");
        const fIdx = freshAdmins.findIndex(function (a) {
          return String(a.email || "").toLowerCase() === email;
        });
        if (fIdx < 0) return fail(401, "Email atau password salah");
        if (rehashedPwd) {
          freshAdmins[fIdx].password_hash = rehashedPwd;
          freshAdmins[fIdx].updated_at = new Date().toISOString();
          writeAllRows(ss, "AdminAuth", freshAdmins);
        }
        const role = String(freshAdmins[fIdx].role || "staff").trim().toLowerCase();
        const sess = issueSession(ss, "admin", freshAdmins[fIdx].email, role);
        appendAudit(ss, freshAdmins[fIdx].email, "LOGIN", "AdminAuth", "SUCCESS", "Login admin");
        return ok({
          token: sess.token,
          admin: sanitizeAdmin(freshAdmins[fIdx]),
          expires_at: sess.expires_at,
        });
      });
    }

    if (endpoint === "/auth/logout" && method === "POST") {
      const sess = verifySession(ss, token, null);
      if (!sess) return fail(401, "Sesi berakhir atau tidak terautentikasi");
      return withLock(function () {
        if (sess.typ === "admin") {
          appendAudit(ss, sess.email, "LOGOUT", "AdminAuth", "SUCCESS", "Logout admin");
        }
        revokeSession(ss, sess.jti);
        return ok({});
      });
    }

    if (endpoint === "/auth/user/register/request-otp" && method === "POST") {
      const settings = readSettingsMap(ss);
      if (isMaintenanceActive(settings)) {
        return fail(503, settings.maintenance_message || DEFAULT_SETTINGS.maintenance_message);
      }

      const name = String(body.name || "").trim();
      const username = validateUsername(body.username);
      const email = validateEmail(body.email);
      const password = String(body.password || "");
      const rawPhone = String(body.phone === null || body.phone === undefined ? "" : body.phone).trim();
      const phone = rawPhone ? normalizePhone(rawPhone) : "";

      if (!name || name.length < 2 || name.length > 80) {
        return fail(400, "Nama wajib diisi (2-80 karakter)");
      }
      if (!username) return fail(400, "Username wajib 2-32 karakter dan diawali huruf/angka");
      if (!email) return fail(400, "Format email tidak valid");
      if (rawPhone && !phone) return fail(400, "Format nomor HP tidak valid (9-15 digit)");
      if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        return fail(400, "Password harus " + MIN_PASSWORD_LENGTH + "-" + MAX_PASSWORD_LENGTH + " karakter");
      }
      const secret = getTokenSecret();
      if (!secret) return fail(500, "Konfigurasi keamanan server belum lengkap");

      // Rate limit global (per menit) & per email/HP SEBELUM membaca sheet Users (anti spam kuota & anti enumeration)
      if (!checkOtpRequestRateLimit(email, phone)) {
        return fail(429, "Terlalu banyak permintaan kode OTP. Coba lagi beberapa saat lagi.");
      }

      const preUsers = readRows(ss, "Users");
      if (preUsers.some(function (u) { return String(u.email || "").toLowerCase() === email; })) {
        return fail(409, "Email sudah terdaftar");
      }
      if (preUsers.some(function (u) { return String(u.username || "").toLowerCase() === username; })) {
        return fail(409, "Username sudah digunakan");
      }
      if (phone && hasDuplicatePhone(preUsers, phone, -1)) {
        return fail(409, "Nomor HP sudah terdaftar");
      }

      const nowSecPre = Math.floor(Date.now() / 1000);
      const cache = CacheService.getScriptCache();
      const cdRawPre = cache.get(otpCooldownKeyForEmail(email));
      if (cdRawPre) {
        const retryAfter = Math.max(1, Math.ceil((Number(cdRawPre) || 0) - nowSecPre));
        if (retryAfter > 0) {
          return fail(429, "Tunggu " + retryAfter + " detik sebelum meminta kode OTP baru", {
            retry_after_sec: retryAfter,
          });
        }
      }
      const preEmailSends = getOtpEmailRecentSends(email, nowSecPre);
      if (preEmailSends.length >= OTP_MAX_SENDS_PER_EMAIL_DAY) {
        return fail(429, "Batas permintaan kode OTP (3x/24 jam) untuk email ini tercapai. Silakan masuk dengan Google atau coba lagi besok.");
      }

      return withLock(function () {
        const users = readRows(ss, "Users");
        if (users.some(function (u) { return String(u.email || "").toLowerCase() === email; })) {
          return fail(409, "Email sudah terdaftar");
        }
        if (users.some(function (u) { return String(u.username || "").toLowerCase() === username; })) {
          return fail(409, "Username sudah digunakan");
        }
        if (phone && hasDuplicatePhone(users, phone, -1)) {
          return fail(409, "Nomor HP sudah terdaftar");
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const cdRaw = cache.get(otpCooldownKeyForEmail(email));
        if (cdRaw) {
          const retryAfter = Math.max(1, Math.ceil((Number(cdRaw) || 0) - nowSec));
          if (retryAfter > 0) {
            return fail(429, "Tunggu " + retryAfter + " detik sebelum meminta kode OTP baru", {
              retry_after_sec: retryAfter,
            });
          }
        }

        const recentSends = getOtpEmailRecentSends(email, nowSec);
        if (recentSends.length >= OTP_MAX_SENDS_PER_EMAIL_DAY) {
          return fail(429, "Batas permintaan kode OTP (3x/24 jam) untuk email ini tercapai. Silakan masuk dengan Google atau coba lagi besok.");
        }

        const props = PropertiesService.getScriptProperties();
        const todayYmd = todayJakartaYmd();
        if (!cache.get("otp_props_pruned")) {
          try {
            pruneExpiredOtpProperties(nowSec, todayYmd);
            cache.put("otp_props_pruned", "1", OTP_PROPS_PRUNE_INTERVAL_SEC);
          } catch (pruneErr) {
            logInternalError("pruneExpiredOtpProperties", pruneErr);
          }
        }
        const dailyKey = otpDailyGlobalPropKey(todayYmd);
        const dailyCount = Number(props.getProperty(dailyKey) || "0") || 0;
        if (dailyCount >= OTP_DAILY_GLOBAL_LIMIT) {
          return fail(
            503,
            "Kuota pengiriman email verifikasi hari ini sudah penuh. Silakan gunakan tombol Masuk dengan Google untuk mendaftar langsung."
          );
        }

        const otp = generateSixDigitOtp();
        const otpKey = otpCacheKeyForEmail(email);
        const otpRecord = {
          hash: sha256Hex(secret + ":" + email + ":" + otp),
          attempts: 0,
          exp: nowSec + OTP_TTL_SEC,
        };
        cache.put(otpKey, JSON.stringify(otpRecord), OTP_TTL_SEC);

        const safeName = name.replace(/[<>&"]/g, "");
        const textBody =
          "Halo " +
          name +
          ",\n\nKode verifikasi (OTP) pendaftaran akun Chicken LessFille Solo Anda adalah:\n\n" +
          otp +
          "\n\nKode ini berlaku selama 10 menit. Jangan bagikan kode ini kepada siapa pun termasuk pihak yang mengaku dari LessFille.\n\nSalam,\nChicken LessFille Solo";
        const htmlBody =
          '<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">' +
          '<h2 style="margin:0 0 12px;color:#111112;">Verifikasi Email LessFille Solo</h2>' +
          '<p style="margin:0 0 16px;color:#374151;">Halo <strong>' +
          safeName +
          "</strong>, gunakan kode 6 digit berikut untuk menyelesaikan pendaftaran akun Anda:</p>" +
          '<div style="font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;padding:16px;background:#fef3c7;color:#111112;border-radius:10px;margin:0 0 16px;">' +
          otp +
          "</div>" +
          '<p style="margin:0 0 8px;color:#4b5563;font-size:13px;">Kode berlaku selama <strong>10 menit</strong>.</p>' +
          '<p style="margin:0;color:#991b1b;font-size:12px;">Jangan bagikan kode ini kepada siapa pun demi keamanan akun Anda.</p>' +
          "</div>";

        try {
          MailApp.sendEmail({
            to: email,
            subject: "Kode Verifikasi Chicken LessFille Solo: " + otp,
            body: textBody,
            htmlBody: htmlBody,
          });
        } catch (mailErr) {
          cache.remove(otpKey);
          logInternalError("request-otp:MailApp", mailErr);
          return fail(
            503,
            "Gagal mengirim kode verifikasi ke email. Silakan coba lagi atau gunakan Masuk dengan Google."
          );
        }

        props.setProperty(dailyKey, String(dailyCount + 1));
        const usedTodayForEmail = recordOtpEmailSend(email, recentSends, nowSec);
        cache.put(otpCooldownKeyForEmail(email), String(nowSec + OTP_RESEND_COOLDOWN_SEC), OTP_RESEND_COOLDOWN_SEC);

        return ok({
          sent: true,
          expires_in_sec: OTP_TTL_SEC,
          cooldown_sec: OTP_RESEND_COOLDOWN_SEC,
          remaining_sends: Math.max(0, OTP_MAX_SENDS_PER_EMAIL_DAY - usedTodayForEmail),
        });
      });
    }

    if (endpoint === "/auth/user/register" && method === "POST") {
      const settings = readSettingsMap(ss);
      if (isMaintenanceActive(settings)) {
        return fail(503, settings.maintenance_message || DEFAULT_SETTINGS.maintenance_message);
      }

      const name = String(body.name || "").trim();
      const username = validateUsername(body.username);
      const email = validateEmail(body.email);
      const password = String(body.password || "");
      const rawPhone = String(body.phone === null || body.phone === undefined ? "" : body.phone).trim();
      const phone = rawPhone ? normalizePhone(rawPhone) : "";
      const address = String(body.address || "").trim().slice(0, 300);
      const branch = String(body.branch || "").trim().slice(0, 80);
      const otpCode = String(body.otp_code || "").trim();

      if (!name || name.length < 2 || name.length > 80) {
        return fail(400, "Nama wajib diisi (2-80 karakter)");
      }
      if (!username) return fail(400, "Username wajib 2-32 karakter dan diawali huruf/angka");
      if (!email) return fail(400, "Format email tidak valid");
      if (rawPhone && !phone) return fail(400, "Format nomor HP tidak valid (9-15 digit)");
      if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        return fail(400, "Password harus " + MIN_PASSWORD_LENGTH + "-" + MAX_PASSWORD_LENGTH + " karakter");
      }
      if (!getTokenSecret()) return fail(500, "Konfigurasi keamanan server belum lengkap");

      if (!checkRegisterRateLimit(email, phone)) {
        return fail(429, "Terlalu banyak percobaan registrasi. Coba lagi nanti.");
      }

      if (!/^\d{6}$/.test(otpCode)) {
        return fail(400, "Kode OTP wajib 6 digit angka");
      }

      const preUsers = readRows(ss, "Users");
      if (preUsers.some(function (u) { return String(u.email || "").toLowerCase() === email; })) {
        return fail(409, "Email sudah terdaftar");
      }
      if (preUsers.some(function (u) { return String(u.username || "").toLowerCase() === username; })) {
        return fail(409, "Username sudah digunakan");
      }
      if (phone && hasDuplicatePhone(preUsers, phone, -1)) {
        return fail(409, "Nomor HP sudah terdaftar");
      }

      return withLock(function () {
        const users = readRows(ss, "Users");
        if (users.some(function (u) { return String(u.email || "").toLowerCase() === email; })) {
          return fail(409, "Email sudah terdaftar");
        }
        if (users.some(function (u) { return String(u.username || "").toLowerCase() === username; })) {
          return fail(409, "Username sudah digunakan");
        }
        if (phone && hasDuplicatePhone(users, phone, -1)) {
          return fail(409, "Nomor HP sudah terdaftar");
        }

        const otpCheck = verifyRegistrationOtp(email, otpCode);
        if (!otpCheck.ok) {
          return fail(otpCheck.httpCode || 400, otpCheck.message, otpCheck.meta);
        }

        // Single-use OTP: hapus segera setelah cocok
        CacheService.getScriptCache().remove(otpCheck.cacheKey);

        const pwdHash = hashPassword(password);
        const nowIso = new Date().toISOString();
        const savedAddrs = address
          ? [
              {
                id: uniqueId("ADR"),
                label: "Utama",
                recipient: name,
                phone: phone || "",
                address: address,
                branch: branch,
                is_default: true,
              },
            ]
          : [];
        const user = {
          id: uniqueId("USR"),
          name: name,
          email: email,
          username: username,
          password_hash: pwdHash,
          phone: phone || "",
          address: address,
          saved_addresses: JSON.stringify(savedAddrs),
          branch: branch,
          status: "Aktif",
          last_login: nowIso,
          auth_provider: "email",
          google_sub: "",
        };
        users.unshift(user);
        writeAllRows(ss, "Users", users);

        createWelcomeAnnouncementForUser(ss, users.length, username, email, nowIso);
        appendAudit(ss, email, "CREATE", "Users:" + user.id, "SUCCESS", "Registrasi member");

        const sess = issueSession(ss, "member", email, "member");
        return ok({
          token: sess.token,
          user: sanitizeUser(user),
          expires_at: sess.expires_at,
        });
      });
    }

    if (endpoint === "/auth/user/google" && method === "POST") {
      const idToken = String(body.id_token || "").trim();
      const branch = String(body.branch || "").trim().slice(0, 80);
      if (!idToken || idToken.length > 4096) {
        return fail(400, "Token Google tidak valid");
      }
      const googleClientId = getGoogleClientId();
      if (!googleClientId) {
        return fail(503, "Login dengan Google belum dikonfigurasi");
      }
      if (!getTokenSecret()) {
        return fail(500, "Konfigurasi keamanan server belum lengkap");
      }
      if (!checkGoogleLoginRateLimit()) {
        return fail(429, "Terlalu banyak permintaan login Google. Coba lagi nanti.");
      }

      let resp;
      try {
        resp = UrlFetchApp.fetch(
          "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken),
          { muteHttpExceptions: true }
        );
      } catch (fetchErr) {
        logInternalError("google-login:UrlFetchApp", fetchErr);
        return fail(503, "Gagal memverifikasi akun Google. Coba lagi nanti.");
      }

      const httpCode = resp && typeof resp.getResponseCode === "function" ? resp.getResponseCode() : 0;
      if (httpCode !== 200) {
        return fail(401, "Token Google tidak valid atau sudah kedaluwarsa");
      }

      let tokenInfo;
      try {
        tokenInfo = JSON.parse(resp.getContentText() || "{}");
      } catch (parseErr) {
        return fail(401, "Token Google tidak valid atau sudah kedaluwarsa");
      }

      const aud = String(tokenInfo.aud || "").trim();
      const iss = String(tokenInfo.iss || "").trim();
      const emailVerified =
        tokenInfo.email_verified === true ||
        String(tokenInfo.email_verified || "").trim().toLowerCase() === "true";
      const tokenExp = Number(tokenInfo.exp) || 0;
      const nowSec = Math.floor(Date.now() / 1000);
      const validEmail = validateEmail(tokenInfo.email);
      const googleSub = String(tokenInfo.sub || "").trim();

      if (
        aud !== googleClientId ||
        (iss !== "https://accounts.google.com" && iss !== "accounts.google.com") ||
        !emailVerified ||
        tokenExp <= nowSec ||
        !validEmail ||
        !googleSub
      ) {
        return fail(401, "Token Google tidak valid atau sudah kedaluwarsa");
      }

      if (!checkLoginSuccessRateLimit("member", validEmail)) {
        return fail(429, "Terlalu banyak aktivitas login. Coba lagi nanti.");
      }

      const googleNameRaw = String(tokenInfo.name || "").trim();
      const fallbackName = validEmail.split("@")[0] || "Member LessFille";
      const displayName = (googleNameRaw.length >= 2 ? googleNameRaw : fallbackName).slice(0, 80);

      return withLock(function () {
        const users = readRows(ss, "Users");
        const nowIso = new Date().toISOString();

        let idx = users.findIndex(function (u) {
          return googleSub && String(u.google_sub || "").trim() === googleSub;
        });
        if (idx < 0) {
          idx = users.findIndex(function (u) {
            return String(u.email || "").toLowerCase() === validEmail;
          });
        }

        if (idx >= 0) {
          if (String(users[idx].status || "") === "Blocked") {
            return fail(403, "Akun diblokir");
          }
          users[idx].last_login = nowIso;
          if (!String(users[idx].google_sub || "").trim()) {
            users[idx].google_sub = googleSub;
          }
          users[idx].auth_provider = users[idx].password_hash ? "both" : "google";
          writeAllRows(ss, "Users", users);

          const sess = issueSession(ss, "member", users[idx].email, "member");
          appendAudit(ss, users[idx].email, "LOGIN", "Users:" + users[idx].id, "SUCCESS", "Login member via Google");
          return ok({
            token: sess.token,
            user: sanitizeUser(users[idx]),
            expires_at: sess.expires_at,
            is_new_user: false,
            needs_phone: !String(users[idx].phone || "").trim(),
          });
        }

        const settings = readSettingsMap(ss);
        if (isMaintenanceActive(settings)) {
          return fail(503, settings.maintenance_message || DEFAULT_SETTINGS.maintenance_message);
        }

        const username = generateUniqueUsernameFromEmail(validEmail, users);
        const user = {
          id: uniqueId("USR"),
          name: displayName,
          email: validEmail,
          username: username,
          password_hash: "",
          phone: "",
          address: "",
          saved_addresses: "[]",
          branch: branch,
          status: "Aktif",
          last_login: nowIso,
          auth_provider: "google",
          google_sub: googleSub,
        };
        users.unshift(user);
        writeAllRows(ss, "Users", users);

        createWelcomeAnnouncementForUser(ss, users.length, username, validEmail, nowIso);
        appendAudit(ss, validEmail, "CREATE", "Users:" + user.id, "SUCCESS", "Registrasi member via Google");

        const sess = issueSession(ss, "member", validEmail, "member");
        return ok({
          token: sess.token,
          user: sanitizeUser(user),
          expires_at: sess.expires_at,
          is_new_user: true,
          needs_phone: true,
        });
      });
    }

    if (endpoint === "/auth/user/login" && method === "POST") {
      const ident = String(body.identifier || body.email || "").trim().replace(/^@/, "").toLowerCase();
      const password = String(body.password || "");
      if (!ident || !password || password.length > MAX_PASSWORD_LENGTH) {
        return fail(401, "Akun atau password salah");
      }

      const globalRl = checkGlobalLoginRateLimit("member");
      if (globalRl.blocked) return fail(429, "Terlalu banyak percobaan. Coba lagi nanti.");
      const rlIdent = checkLoginRateLimit("member:" + ident);
      if (rlIdent.blocked) return fail(429, "Terlalu banyak percobaan. Coba lagi nanti.");

      const users = readRows(ss, "Users");
      const idx = users.findIndex(function (u) {
        return (
          String(u.email || "").toLowerCase() === ident ||
          (u.username && String(u.username).toLowerCase() === ident)
        );
      });
      if (idx < 0 || !users[idx].password_hash) {
        verifyPassword(password, DUMMY_PASSWORD_HASH);
        recordLoginFailure(rlIdent.key, rlIdent.count);
        recordGlobalLoginFailure(globalRl.key, globalRl.count);
        return fail(401, "Akun atau password salah");
      }

      const rlUser = checkLoginRateLimit("member_uid:" + String(users[idx].id || ""));
      if (rlUser.blocked) return fail(429, "Terlalu banyak percobaan. Coba lagi nanti.");

      const check = verifyPassword(password, users[idx].password_hash);
      if (!check.valid) {
        recordLoginFailure(rlIdent.key, rlIdent.count);
        recordLoginFailure(rlUser.key, rlUser.count);
        recordGlobalLoginFailure(globalRl.key, globalRl.count);
        return fail(401, "Akun atau password salah");
      }
      if (String(users[idx].status || "") === "Blocked") {
        return fail(403, "Akun diblokir");
      }

      clearLoginRateLimit(rlIdent.key);
      clearLoginRateLimit(rlUser.key);
      if (!getTokenSecret()) return fail(500, "Konfigurasi keamanan server belum lengkap");
      if (!checkLoginSuccessRateLimit("member", String(users[idx].email || "").toLowerCase())) {
        return fail(429, "Terlalu banyak aktivitas login. Coba lagi nanti.");
      }

      const rehashedPwd = check.needsRehash ? hashPassword(password) : null;

      return withLock(function () {
        const freshUsers = readRows(ss, "Users");
        const fIdx = freshUsers.findIndex(function (u) {
          return String(u.id) === String(users[idx].id);
        });
        if (fIdx < 0) return fail(401, "Akun atau password salah");
        if (String(freshUsers[fIdx].status || "") === "Blocked") return fail(403, "Akun diblokir");
        if (rehashedPwd) {
          freshUsers[fIdx].password_hash = rehashedPwd;
        }
        freshUsers[fIdx].last_login = new Date().toISOString();
        writeAllRows(ss, "Users", freshUsers);

        const sess = issueSession(ss, "member", freshUsers[fIdx].email, "member");
        appendAudit(ss, freshUsers[fIdx].email, "LOGIN", "Users:" + freshUsers[fIdx].id, "SUCCESS", "Login member");
        return ok({
          token: sess.token,
          user: sanitizeUser(freshUsers[fIdx]),
          expires_at: sess.expires_at,
        });
      });
    }

    if (endpoint === "/auth/user/profile" && (method === "GET" || method === "PUT")) {
      const authRes = verifySessionDetailed(ss, token, "member");
      if (authRes.blocked) return fail(403, "Akun diblokir");
      if (!authRes.session) return fail(401, "Sesi berakhir atau tidak terautentikasi");
      const memberSess = authRes.session;

      if (method === "GET") {
        return ok({ user: sanitizeUser(memberSess.user) });
      }

      const settings = readSettingsMap(ss);
      if (isMaintenanceActive(settings)) {
        return fail(503, settings.maintenance_message || DEFAULT_SETTINGS.maintenance_message);
      }

      return withLock(function () {
        const users = readRows(ss, "Users");
        const idx = users.findIndex(function (u) {
          return String(u.email || "").toLowerCase() === memberSess.email;
        });
        if (idx < 0) return fail(401, "Sesi berakhir atau tidak terautentikasi");
        if (String(users[idx].status || "") === "Blocked") return fail(403, "Akun diblokir");

        if (body.name !== undefined) {
          const name = String(body.name || "").trim();
          if (name.length < 2 || name.length > 80) return fail(400, "Nama harus 2-80 karakter");
          users[idx].name = name;
        }
        if (body.username !== undefined) {
          const cleanU = validateUsername(body.username);
          if (!cleanU) return fail(400, "Format username tidak valid");
          if (
            users.some(function (u, i) {
              return i !== idx && String(u.username || "").toLowerCase() === cleanU;
            })
          ) {
            return fail(409, "Username sudah digunakan");
          }
          users[idx].username = cleanU;
        }
        if (body.phone !== undefined) {
          const rawP = String(body.phone === null ? "" : body.phone).trim();
          if (rawP) {
            const p = normalizePhone(rawP);
            if (!p) return fail(400, "Format nomor HP tidak valid (9-15 digit)");
            if (hasDuplicatePhone(users, p, idx)) {
              return fail(409, "Nomor HP sudah terdaftar");
            }
            users[idx].phone = p;
          } else {
            users[idx].phone = "";
          }
        }
        if (body.address !== undefined) {
          users[idx].address = String(body.address || "").trim().slice(0, 300);
        }
        if (body.branch !== undefined) {
          users[idx].branch = String(body.branch || "").trim().slice(0, 80);
        }
        if (body.saved_addresses !== undefined) {
          const parsedAddr = sanitizeSavedAddressesInput(body.saved_addresses);
          if (parsedAddr.error) return fail(400, parsedAddr.error);
          users[idx].saved_addresses = JSON.stringify(parsedAddr.value);
        }
        users[idx].last_login = new Date().toISOString();
        writeAllRows(ss, "Users", users);
        return ok({ user: sanitizeUser(users[idx]) });
      });
    }

    /* -------------------- Cashier Auth, POS Polling & Outlet Operations -------------------- */

    if (endpoint === "/outlets/status" && (method === "GET" || method === "POST")) {
      const cache = CacheService.getScriptCache();
      const cached = cache.get("pub_outlets_status");
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed && Array.isArray(parsed.outlets)) {
            return ok({
              outlets: parsed.outlets,
              server_time: new Date().toISOString(),
            });
          }
        } catch (e) {
          // Ignore malformed cache and recompute
        }
      }
      const nowMs = Date.now();
      const outletRows = readOutletOpsSafe(ss);
      const outlets = outletRows.map(function (r) {
        return formatOutletStatusOut(r, nowMs);
      });
      const payloadOut = { outlets: outlets, server_time: new Date(nowMs).toISOString() };
      cache.put("pub_outlets_status", JSON.stringify(payloadOut), PUBLIC_OUTLETS_CACHE_TTL_SEC);
      return ok(payloadOut);
    }

    if (endpoint === "/cashier/login" && method === "POST") {
      const outletRows = readOutletOpsSafe(ss);
      const outletId = resolveOutletId(body.outlet_id || body.branch, outletRows);
      const pin = String(body.pin || "").trim();
      const clientId = String(body.client_id || "default").trim().slice(0, 64);

      if (!outletId || !/^\d{4,6}$/.test(pin)) {
        return fail(401, "Cabang atau PIN kasir salah");
      }
      if (!getTokenSecret()) {
        return fail(500, "Konfigurasi keamanan server belum lengkap");
      }

      const rl = checkCashierLoginRateLimit(outletId, clientId);
      if (rl.blocked) {
        return fail(429, "Terlalu banyak percobaan PIN salah. Coba lagi dalam 15 menit.");
      }

      const pins = readRows(ss, "CashierPins");
      let matchedPin = null;
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (!toBool(p.is_active, false)) continue;
        if (String(p.outlet_id || "").trim().toLowerCase() !== outletId) continue;
        const salt = String(p.pin_salt || "").trim();
        const storedHash = String(p.pin_hash || "").trim();
        if (!salt || !storedHash) continue;
        if (verifyCashierPinHash(pin, salt, outletId, storedHash)) {
          matchedPin = p;
          break;
        }
      }

      if (!matchedPin) {
        // Constant-work dummy hash untuk mengurangi timing leak
        hashCashierPin(pin, "0123456789abcdef0123456789abcdef", outletId);
        recordCashierLoginFailure(rl);
        return fail(401, "Cabang atau PIN kasir salah");
      }

      clearCashierLoginRateLimit(rl.key);
      if (!checkLoginSuccessRateLimit("cashier", matchedPin.pin_id)) {
        return fail(429, "Terlalu banyak aktivitas login kasir. Coba lagi nanti.");
      }

      return withLock(function () {
        const freshPins = readRows(ss, "CashierPins");
        const freshPin = freshPins.find(function (p) {
          return String(p.pin_id || "") === String(matchedPin.pin_id || "") && toBool(p.is_active, false);
        });
        if (!freshPin) return fail(401, "Cabang atau PIN kasir salah");
        const staffName = String(freshPin.staff_name || "Kasir").trim();
        const sess = issueSession(ss, "cashier", "cashier@" + outletId + ".local", "cashier", {
          outlet_id: outletId,
          staff_name: staffName,
          pin_id: String(freshPin.pin_id || ""),
        });
        CacheService.getScriptCache().remove("revoked_pin_" + String(freshPin.pin_id || ""));
        appendAudit(
          ss,
          staffName + " (" + outletId + ")",
          "CASHIER_LOGIN",
          "CashierPins:" + freshPin.pin_id,
          "SUCCESS",
          "Login kasir cabang " + outletId
        );
        return ok({
          token: sess.token,
          expires_at: sess.expires_at,
          session: {
            role: "cashier",
            outlet_id: outletId,
            outlet_name: getOutletDisplayName(outletId),
            staff_name: staffName,
            pin_id: String(freshPin.pin_id || ""),
            expires_at: sess.expires_at,
          },
        });
      });
    }

    if (endpoint === "/cashier/me" && method === "GET") {
      const auth = requireCashierSession(ss, token);
      if (!auth.ok) return fail(auth.httpCode, auth.message);
      const sess = auth.session;
      const nowMs = Date.now();
      const outletRows = readOutletOpsSafe(ss);
      const outletRow = outletRows.find(function (r) {
        return String(r.outlet_id || "").trim().toLowerCase() === sess.outlet_id;
      });
      return ok({
        session: {
          role: "cashier",
          outlet_id: sess.outlet_id,
          outlet_name: getOutletDisplayName(sess.outlet_id),
          staff_name: sess.staff_name,
          pin_id: sess.pin_id,
          expires_at: sess.expires_at,
        },
        outlet_status: outletRow ? formatOutletStatusOut(outletRow, nowMs) : null,
        server_time: new Date(nowMs).toISOString(),
      });
    }

    if (endpoint === "/cashier/logout" && method === "POST") {
      const auth = requireCashierSession(ss, token);
      if (!auth.ok) return fail(auth.httpCode, auth.message);
      return withLock(function () {
        appendAudit(
          ss,
          auth.session.staff_name + " (" + auth.session.outlet_id + ")",
          "CASHIER_LOGOUT",
          "CashierPins:" + auth.session.pin_id,
          "SUCCESS",
          "Logout kasir"
        );
        revokeSession(ss, auth.session.jti);
        return ok({});
      });
    }

    if (endpoint === "/cashier/orders/poll" && (method === "GET" || method === "POST")) {
      const auth = requireCashierSession(ss, token);
      if (!auth.ok) return fail(auth.httpCode, auth.message);
      const sess = auth.session;
      const outletId = sess.outlet_id;
      const sinceVersion = String(body.since_version || "").trim();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const cache = CacheService.getScriptCache();

      const cachedVer = cache.get("OUTLET_VER_" + outletId);
      const cachedNextDeadlineRaw = cache.get("NEXT_DEADLINE_" + outletId);
      const cachedRowRaw = cache.get("OUTLET_ROW_" + outletId);

      // Fast path: 0 Google Sheets reads selama versi sama & belum lewat deadline terdekat.
      // Status outlet dihitung real-time dari baris konfigurasi mentah di memori (TTL 6 jam, auto-invalidate saat berubah).
      if (sinceVersion && cachedVer && sinceVersion === cachedVer && cachedNextDeadlineRaw !== null && cachedRowRaw) {
        const nextDeadlineMs = Number(cachedNextDeadlineRaw) || 0;
        let cachedOutletRow = null;
        try {
          cachedOutletRow = JSON.parse(cachedRowRaw);
        } catch (e) {
          cachedOutletRow = null;
        }
        if (cachedOutletRow && (nextDeadlineMs === 0 || nowMs < nextDeadlineMs)) {
          return ok({
            unchanged: true,
            version: cachedVer,
            server_time: nowIso,
            outlet_status: formatOutletStatusOut(cachedOutletRow, nowMs),
          });
        }
      }

      // Full path: baca konfigurasi outlet sekali + pesanan cabang dalam 24 jam terakhir / aktif + lazy expiration
      const outletRows = readOutletOpsSafe(ss);
      let txRows = readRows(ss, "Transactions");
      const cutoffMs = nowMs - 86400000;
      let needsLazyExpire = false;
      for (let i = 0; i < txRows.length; i++) {
        const r = txRows[i];
        if (String(r.type || "IN") !== "IN") continue;
        if (resolveOutletId(r.branch, outletRows) !== outletId) continue;
        if (deriveOrderLifecycleStatus(r) === "pending_confirmation") {
          const dlMs = parseIsoMs(r.confirm_deadline);
          if (dlMs > 0 && nowMs > dlMs) {
            needsLazyExpire = true;
            break;
          }
        }
      }

      if (needsLazyExpire) {
        const expResult = withLock(function () {
          return expirePendingOrdersForOutletInLock(ss, outletId, nowMs, outletRows);
        });
        if (expResult && Array.isArray(expResult.rows)) {
          txRows = expResult.rows;
        }
      }

      const outletRow = outletRows.find(function (r) {
        return String(r.outlet_id || "").trim().toLowerCase() === outletId;
      });
      const outletStatus = outletRow ? formatOutletStatusOut(outletRow, nowMs) : null;

      const pendingConfirmation = [];
      const active = [];
      const recentCompleted = [];
      const recentCancelled = [];
      let nearestDeadlineMs = 0;

      for (let i = 0; i < txRows.length; i++) {
        const r = txRows[i];
        if (String(r.type || "IN") !== "IN") continue;
        if (resolveOutletId(r.branch, outletRows) !== outletId) continue;
        const formatted = formatTransactionOut(r);
        const st = formatted.order_status;
        const tsMs = parseIsoMs(formatted.timestamp);
        const isRecent = tsMs === 0 || tsMs >= cutoffMs;

        if (st === "pending_confirmation") {
          pendingConfirmation.push(formatted);
          const dlMs = parseIsoMs(formatted.confirm_deadline);
          if (dlMs > 0 && (nearestDeadlineMs === 0 || dlMs < nearestDeadlineMs)) {
            nearestDeadlineMs = dlMs;
          }
        } else if (st === "confirmed" || st === "cooking" || st === "ready") {
          active.push(formatted);
        } else if (st === "completed" && isRecent) {
          recentCompleted.push(formatted);
        } else if ((st === "cancelled" || st === "expired") && isRecent) {
          recentCancelled.push(formatted);
        }
      }

      let currentVer = cache.get("OUTLET_VER_" + outletId);
      if (!currentVer) {
        currentVer = String(nowMs) + "-" + randomHex(3);
        cache.put("OUTLET_VER_" + outletId, currentVer, OUTLET_VERSION_TTL_SEC);
      }
      cache.put("NEXT_DEADLINE_" + outletId, String(nearestDeadlineMs), OUTLET_VERSION_TTL_SEC);
      if (outletRow) {
        cache.put(
          "OUTLET_ROW_" + outletId,
          JSON.stringify(serializeOutletRowForCache(outletRow)),
          OUTLET_VERSION_TTL_SEC
        );
      }

      return ok({
        unchanged: false,
        version: currentVer,
        server_time: nowIso,
        outlet_status: outletStatus,
        pending_confirmation: pendingConfirmation,
        active: active,
        recent_completed: recentCompleted,
        recent_cancelled: recentCancelled,
      });
    }

    if (
      endpoint.indexOf("/cashier/orders/") === 0 &&
      endpoint.slice(-"/status".length) === "/status" &&
      method === "PUT"
    ) {
      const auth = requireCashierSession(ss, token);
      if (!auth.ok) return fail(auth.httpCode, auth.message);
      const sess = auth.session;
      const orderId = safeDecodeSegment(endpoint.slice("/cashier/orders/".length, -"/status".length));
      if (!orderId) return fail(400, "ID pesanan tidak valid");

      const nextOrderStatus = String(body.order_status || body.status || "").trim().toLowerCase();
      const cancelReason = String(body.cancel_reason || "").trim().slice(0, 200);
      if (
        nextOrderStatus !== "confirmed" &&
        nextOrderStatus !== "cooking" &&
        nextOrderStatus !== "ready" &&
        nextOrderStatus !== "completed" &&
        nextOrderStatus !== "cancelled"
      ) {
        return fail(400, "Status pesanan tidak valid");
      }
      if (nextOrderStatus === "cancelled" && cancelReason.length < 2) {
        return fail(400, "Alasan pembatalan wajib diisi (minimal 2 karakter)");
      }

      return withLock(function () {
        const rows = readRows(ss, "Transactions");
        const idx = rows.findIndex(function (r) {
          return String(r.id || "") === orderId && String(r.type || "IN") === "IN";
        });
        if (idx < 0) return fail(404, "Pesanan tidak ditemukan");

        const row = rows[idx];
        const rowOutletId = resolveOutletId(row.branch, readOutletOpsSafe(ss));
        if (rowOutletId !== sess.outlet_id) {
          return fail(403, "Kasir hanya dapat mengelola pesanan milik cabangnya sendiri");
        }

        const currentLifecycle = deriveOrderLifecycleStatus(row);
        const allowedNext = VALID_ORDER_TRANSITIONS[currentLifecycle] || [];
        if (allowedNext.indexOf(nextOrderStatus) < 0) {
          return fail(409, "Transisi status dari " + currentLifecycle + " ke " + nextOrderStatus + " tidak diizinkan");
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();

        // Pencegahan drama dapur: tolak konfirmasi jika sudah melewati confirm_deadline
        if (currentLifecycle === "pending_confirmation" && nextOrderStatus === "confirmed") {
          const deadlineMs = parseIsoMs(row.confirm_deadline);
          if (deadlineMs > 0 && nowMs > deadlineMs) {
            row.order_status = "expired";
            row.status = "Batal";
            row.cancelled_at = nowIso;
            row.cancel_reason = "Batas waktu konfirmasi kasir berakhir";
            restoreTransactionResources(ss, row);
            writeAllRows(ss, "Transactions", rows);
            bumpOutletOrdersVersion(sess.outlet_id);
            return jsonResponse({
              ok: false,
              code: 409,
              error_code: "ORDER_EXPIRED",
              error: "Waktu konfirmasi pesanan sudah habis. Pesanan otomatis kedaluwarsa.",
              item: formatTransactionOut(row),
              meta: { error_code: "ORDER_EXPIRED" },
            });
          }
          row.order_status = "confirmed";
          row.status = "Proses";
          row.confirmed_at = nowIso;
          row.confirmed_by = sess.staff_name;
        } else if (nextOrderStatus === "cooking") {
          row.order_status = "cooking";
          row.status = "Proses";
          row.cooking_at = nowIso;
        } else if (nextOrderStatus === "ready") {
          row.order_status = "ready";
          row.status = "Proses";
          row.ready_at = nowIso;
        } else if (nextOrderStatus === "completed") {
          row.order_status = "completed";
          row.status = "Selesai";
          row.completed_at = nowIso;
        } else if (nextOrderStatus === "cancelled") {
          row.order_status = "cancelled";
          row.status = "Batal";
          row.cancelled_at = nowIso;
          row.cancel_reason = cancelReason;
          restoreTransactionResources(ss, row);
        }

        writeAllRows(ss, "Transactions", rows);
        bumpOutletOrdersVersion(sess.outlet_id);
        appendAudit(
          ss,
          sess.staff_name + " (" + sess.outlet_id + ")",
          "ORDER_STATUS",
          "Transactions:" + orderId,
          "SUCCESS",
          currentLifecycle + " -> " + nextOrderStatus + (cancelReason ? " (" + cancelReason + ")" : "")
        );
        return ok({ item: formatTransactionOut(row) });
      });
    }

    if (
      endpoint.indexOf("/orders/") === 0 &&
      endpoint.slice(-"/extend-wait".length) === "/extend-wait" &&
      method === "POST"
    ) {
      const orderId = safeDecodeSegment(endpoint.slice("/orders/".length, -"/extend-wait".length));
      if (!orderId) return fail(400, "ID pesanan tidak valid");

      const memberSess = token ? verifySession(ss, token, "member") : null;
      const rawContact = String(body.contact || "").trim();
      const contactEmail = rawContact ? validateEmail(rawContact) : null;
      const contactPhone = rawContact ? normalizePhone(rawContact) : null;

      if (!memberSess && !contactEmail && !contactPhone) {
        return fail(401, "Diperlukan sesi member atau kontak pemesan untuk memperpanjang waktu tunggu");
      }

      const extendContactKey = (memberSess && memberSess.email) || contactEmail || contactPhone || "anon";
      if (!checkAndIncrementExtendWaitRateLimit(orderId, extendContactKey)) {
        return fail(429, "Terlalu banyak percobaan perpanjangan. Coba lagi nanti.");
      }

      return withLock(function () {
        const rows = readRows(ss, "Transactions");
        const idx = rows.findIndex(function (r) {
          return String(r.id || "") === orderId && String(r.type || "IN") === "IN";
        });
        if (idx < 0) return fail(404, "Pesanan tidak ditemukan");

        const row = rows[idx];
        const memberOwns =
          memberSess &&
          (String(row.user_email || "").toLowerCase() === memberSess.email ||
            (memberSess.user &&
              memberSess.user.phone &&
              normalizePhone(row.user_phone) === normalizePhone(memberSess.user.phone)));
        const contactOwns =
          (contactEmail && String(row.user_email || "").toLowerCase() === contactEmail) ||
          (contactPhone && normalizePhone(row.user_phone) === contactPhone);
        if (!memberOwns && !contactOwns) {
          // Respons generik 404 agar tidak menjadi oracle penebakan ID pesanan & kontak pelanggan
          return fail(404, "Pesanan tidak ditemukan");
        }

        const extCount = Math.max(0, Number(row.confirm_extended_count) || 0);
        if (extCount >= ORDER_EXTEND_MAX_COUNT) {
          return jsonResponse({
            ok: false,
            code: 409,
            error_code: "EXTEND_LIMIT_REACHED",
            error: "Batas perpanjangan waktu tunggu (maksimal 1x) sudah tercapai.",
            meta: { error_code: "EXTEND_LIMIT_REACHED" },
          });
        }

        const nowMs = Date.now();
        const lifecycle = deriveOrderLifecycleStatus(row);
        const deadlineMs = parseIsoMs(row.confirm_deadline);
        const withinGrace =
          deadlineMs > 0 && nowMs <= deadlineMs + ORDER_EXTEND_GRACE_SEC * 1000;

        const canExtend =
          (lifecycle === "pending_confirmation" && (deadlineMs === 0 || withinGrace)) ||
          (lifecycle === "expired" && withinGrace);

        if (!canExtend) {
          return jsonResponse({
            ok: false,
            code: 409,
            error_code: "ORDER_NOT_EXTENDABLE",
            error: "Pesanan tidak dapat diperpanjang lagi pada status saat ini.",
            meta: { error_code: "ORDER_NOT_EXTENDABLE", order_status: lifecycle },
          });
        }

        // Validasi status operasional outlet tujuan sebelum memotong ulang stok/voucher
        const outletOpsRows = readRows(ss, "OutletOps");
        const rowOutletId = resolveOutletId(row.branch, outletOpsRows);
        if (outletOpsRows.length > 0 && rowOutletId) {
          const matchedOutlet = outletOpsRows.find(function (r) {
            return String(r.outlet_id || "").trim().toLowerCase() === rowOutletId;
          });
          if (matchedOutlet) {
            const effStatus = computeOutletEffectiveStatus(matchedOutlet, nowMs);
            if (effStatus !== "open") {
              const holidayReason = effStatus === "holiday" ? String(matchedOutlet.holiday_reason || "") : "";
              const outletMsg =
                effStatus === "holiday"
                  ? "Cabang sedang libur (" + (holidayReason || "tutup sementara") + "), pesanan tidak dapat diperpanjang."
                  : effStatus === "preparing"
                    ? "Cabang sedang persiapan buka dan belum menerima perpanjangan pesanan."
                    : "Cabang sudah tutup saat ini, pesanan tidak dapat diperpanjang.";
              return jsonResponse({
                ok: false,
                code: 409,
                error_code: "OUTLET_NOT_OPEN",
                error: outletMsg,
                outlet_id: rowOutletId,
                outlet_status: effStatus,
                holiday_reason: holidayReason,
                meta: {
                  error_code: "OUTLET_NOT_OPEN",
                  outlet_id: rowOutletId,
                  outlet_status: effStatus,
                  holiday_reason: holidayReason,
                },
              });
            }
          }
        }

        // Jika sebelumnya sempat terkena lazy-expire (stok & voucher sudah dikembalikan), validasi & potong ulang secara atomik
        if (toBool(row.stock_restored, false)) {
          const rededuct = deductTransactionResources(ss, row, memberSess);
          if (!rededuct.ok) {
            const errCode = rededuct.error_code || "REDEDUCT_FAILED";
            return jsonResponse({
              ok: false,
              code: 409,
              error_code: errCode,
              error: rededuct.error || "Stok atau voucher tidak mencukupi untuk memperpanjang pesanan",
              meta: { error_code: errCode, reason: rededuct.reason || "" },
            });
          }
        }

        const baseMs = deadlineMs > nowMs ? deadlineMs : nowMs;
        const newDeadlineMs = baseMs + ORDER_EXTEND_DURATION_SEC * 1000;
        row.order_status = "pending_confirmation";
        row.status = "Proses";
        row.cancelled_at = "";
        row.cancel_reason = "";
        row.confirm_deadline = new Date(newDeadlineMs).toISOString();
        row.confirm_extended_count = extCount + 1;

        writeAllRows(ss, "Transactions", rows);
        const bumpOutletId = rowOutletId || resolveOutletId(row.branch, readOutletOpsSafe(ss));
        if (bumpOutletId) {
          bumpOutletOrdersVersion(bumpOutletId, newDeadlineMs);
        }
        appendAudit(
          ss,
          (memberSess && memberSess.email) || contactPhone || contactEmail || "customer",
          "ORDER_EXTEND",
          "Transactions:" + orderId,
          "SUCCESS",
          "Perpanjang waktu tunggu +3 menit"
        );
        return ok({ item: formatTransactionOut(row) });
      });
    }

    if (endpoint.indexOf("/outlets/") === 0 && endpoint !== "/outlets/status") {
      const restPath = endpoint.slice("/outlets/".length);
      const slashIdx = restPath.indexOf("/");
      if (slashIdx > 0) {
        const rawOutletSeg = safeDecodeSegment(restPath.slice(0, slashIdx));
        const actionSeg = restPath.slice(slashIdx + 1);
        const outletRowsPre = readOutletOpsSafe(ss);
        const targetOutletId = resolveOutletId(rawOutletSeg, outletRowsPre);

        if (
          (actionSeg === "open" && method === "POST") ||
          (actionSeg === "holiday" && method === "POST") ||
          (actionSeg === "close" && method === "POST") ||
          (actionSeg === "schedule" && method === "PUT")
        ) {
          // Otorisasi: boleh Kasir (hanya cabangnya sendiri) ATAU Admin (cabang mana saja)
          const adminAuth = verifySession(ss, token, "admin");
          let actorLabel = "";
          if (adminAuth) {
            actorLabel = adminAuth.email;
          } else {
            const cashierAuth = requireCashierSession(ss, token, targetOutletId || rawOutletSeg);
            if (!cashierAuth.ok) return fail(cashierAuth.httpCode, cashierAuth.message);
            actorLabel = cashierAuth.session.staff_name + " (kasir)";
          }

          if (!targetOutletId) return fail(404, "Cabang tidak ditemukan");

          if (actionSeg === "open") {
            const closeOverride = body.close_time_override ? String(body.close_time_override).trim() : "";
            if (closeOverride && !parseHhMm(closeOverride)) {
              return fail(400, "Format close_time_override harus HH:mm");
            }
            return withLock(function () {
              seedDefaultOutletOps(ss);
              const rows = readRows(ss, "OutletOps");
              const idx = rows.findIndex(function (r) {
                return String(r.outlet_id || "").trim().toLowerCase() === targetOutletId;
              });
              if (idx < 0) return fail(404, "Cabang tidak ditemukan");
              const nowMs = Date.now();
              const nowIso = new Date(nowMs).toISOString();
              if (!closeOverride && !parseHhMm(rows[idx].close_time)) {
                return fail(400, "Jam tutup cabang tidak valid");
              }
              const openUntil = computeSessionOpenUntil(
                rows[idx].open_time,
                rows[idx].close_time,
                nowMs,
                closeOverride || null
              );
              if (!openUntil) {
                return fail(
                  400,
                  "Jam tutup reguler hari ini sudah terlewati. Isi jam tutup sementara (lembur) atau perbarui jadwal reguler."
                );
              }
              rows[idx].session_open_until = openUntil;
              rows[idx].opened_at = nowIso;
              rows[idx].opened_by = actorLabel;
              rows[idx].is_holiday = false;
              rows[idx].holiday_reason = "";
              rows[idx].holiday_date = "";
              rows[idx].updated_at = nowIso;
              rows[idx].updated_by = actorLabel;
              writeAllRows(ss, "OutletOps", rows);
              invalidatePublicOutletsCache(targetOutletId);
              bumpOutletOrdersVersion(targetOutletId);
              appendAudit(ss, actorLabel, "OUTLET_OPEN", "OutletOps:" + targetOutletId, "SUCCESS", "Buka s/d " + openUntil);
              return ok({ outlet: formatOutletStatusOut(rows[idx], nowMs), server_time: nowIso });
            });
          }

          if (actionSeg === "holiday") {
            const reason = String(body.holiday_reason || "").trim();
            if (reason.length < 2 || reason.length > 120) {
              return fail(400, "Alasan libur wajib diisi (2-120 karakter)");
            }
            const rawDate = body.holiday_date ? String(body.holiday_date).trim() : "";
            let validHolidayDate = "";
            if (rawDate) {
              validHolidayDate = validateDateYmd(rawDate) || "";
              if (!validHolidayDate) {
                return fail(400, "Tanggal holiday_date tidak valid (gunakan YYYY-MM-DD yang nyata)");
              }
            }
            return withLock(function () {
              seedDefaultOutletOps(ss);
              const rows = readRows(ss, "OutletOps");
              const idx = rows.findIndex(function (r) {
                return String(r.outlet_id || "").trim().toLowerCase() === targetOutletId;
              });
              if (idx < 0) return fail(404, "Cabang tidak ditemukan");
              const nowMs = Date.now();
              const nowIso = new Date(nowMs).toISOString();
              rows[idx].is_holiday = true;
              rows[idx].holiday_reason = reason;
              rows[idx].holiday_date = validHolidayDate;
              rows[idx].session_open_until = "";
              rows[idx].updated_at = nowIso;
              rows[idx].updated_by = actorLabel;
              writeAllRows(ss, "OutletOps", rows);
              invalidatePublicOutletsCache(targetOutletId);
              bumpOutletOrdersVersion(targetOutletId);
              appendAudit(ss, actorLabel, "OUTLET_HOLIDAY", "OutletOps:" + targetOutletId, "SUCCESS", reason);
              return ok({ outlet: formatOutletStatusOut(rows[idx], nowMs), server_time: nowIso });
            });
          }

          if (actionSeg === "close") {
            return withLock(function () {
              seedDefaultOutletOps(ss);
              const rows = readRows(ss, "OutletOps");
              const idx = rows.findIndex(function (r) {
                return String(r.outlet_id || "").trim().toLowerCase() === targetOutletId;
              });
              if (idx < 0) return fail(404, "Cabang tidak ditemukan");
              const nowMs = Date.now();
              const nowIso = new Date(nowMs).toISOString();
              rows[idx].session_open_until = "";
              rows[idx].is_holiday = false;
              rows[idx].holiday_reason = "";
              rows[idx].holiday_date = "";
              rows[idx].updated_at = nowIso;
              rows[idx].updated_by = actorLabel;
              writeAllRows(ss, "OutletOps", rows);
              invalidatePublicOutletsCache(targetOutletId);
              bumpOutletOrdersVersion(targetOutletId);
              appendAudit(ss, actorLabel, "OUTLET_CLOSE", "OutletOps:" + targetOutletId, "SUCCESS", "Tutup manual");
              return ok({ outlet: formatOutletStatusOut(rows[idx], nowMs), server_time: nowIso });
            });
          }

          if (actionSeg === "schedule") {
            const openParsed = parseHhMm(body.open_time);
            const closeParsed = parseHhMm(body.close_time);
            if (!openParsed || !closeParsed) {
              return fail(400, "Format open_time dan close_time harus HH:mm");
            }
            return withLock(function () {
              seedDefaultOutletOps(ss);
              const rows = readRows(ss, "OutletOps");
              const idx = rows.findIndex(function (r) {
                return String(r.outlet_id || "").trim().toLowerCase() === targetOutletId;
              });
              if (idx < 0) return fail(404, "Cabang tidak ditemukan");
              const nowMs = Date.now();
              const nowIso = new Date(nowMs).toISOString();
              const wasOpen = computeOutletEffectiveStatus(rows[idx], nowMs) === "open";
              rows[idx].open_time = openParsed.formatted;
              rows[idx].close_time = closeParsed.formatted;
              if (wasOpen) {
                rows[idx].session_open_until = computeScheduleSyncOpenUntil(
                  openParsed.formatted,
                  closeParsed.formatted,
                  nowMs
                );
              }
              rows[idx].updated_at = nowIso;
              rows[idx].updated_by = actorLabel;
              writeAllRows(ss, "OutletOps", rows);
              invalidatePublicOutletsCache(targetOutletId);
              bumpOutletOrdersVersion(targetOutletId);
              appendAudit(
                ss,
                actorLabel,
                "OUTLET_SCHEDULE",
                "OutletOps:" + targetOutletId,
                "SUCCESS",
                openParsed.formatted + "-" + closeParsed.formatted
              );
              return ok({ outlet: formatOutletStatusOut(rows[idx], nowMs), server_time: nowIso });
            });
          }
        }
      }
    }

    /* -------------------- Public / Member Storefront Endpoints -------------------- */

    if (endpoint === "/products" && method === "GET") {
      const rows = readRows(ss, "Products");
      const activeItems = rows
        .filter(function (p) {
          return String(p.status || "Aktif") === "Aktif";
        })
        .map(formatProductOut);
      return ok({ items: activeItems, updated_at: new Date().toISOString() });
    }

    if (endpoint === "/settings" && method === "GET") {
      const fullMap = readSettingsMap(ss);
      const pubSettings = {};
      PUBLIC_SETTING_KEYS.forEach(function (k) {
        pubSettings[k] = fullMap[k];
      });
      return ok({ settings: pubSettings });
    }

    if (endpoint === "/announcements" && method === "GET") {
      const memberSess = token ? verifySession(ss, token, "member") : null;
      const memberEmail = memberSess ? memberSess.email : null;
      let custPhone = body.phone ? normalizePhone(body.phone) || "" : "";
      if (!memberSess && custPhone) {
        const users = readRows(ss, "Users");
        if (hasDuplicatePhone(users, custPhone, -1)) {
          // Abaikan nomor HP member terdaftar pada permintaan tanpa sesi agar riwayat voucher member tidak bocor
          custPhone = "";
        }
      }
      const voucherPhones = collectVoucherPhones(memberSess, custPhone);
      const nowMs = Date.now();
      const rows = readRows(ss, "Announcements");
      const vouchers = readRows(ss, "Vouchers");
      const voucherIndex = buildVoucherIndex(vouchers);
      const redemptions = readRows(ss, "VoucherRedemptions");
      const items = [];
      for (let i = 0; i < rows.length; i++) {
        const a = rows[i];
        const vRow = lookupVoucherInIndex(voucherIndex, a);
        if (!isAnnouncementEligibleFor(a, memberEmail, nowMs, vRow, redemptions, voucherPhones)) {
          continue;
        }
        items.push(sanitizeAnnouncementPublic(a, vRow));
      }
      return ok({ items: items });
    }

    if (endpoint === "/vouchers" && method === "GET") {
      const memberSess = token ? verifySession(ss, token, "member") : null;
      const memberEmail = memberSess ? memberSess.email : null;
      let custPhone = body.phone ? normalizePhone(body.phone) || "" : "";
      if (!memberSess && custPhone) {
        const users = readRows(ss, "Users");
        if (hasDuplicatePhone(users, custPhone, -1)) {
          // Abaikan nomor HP member terdaftar pada permintaan tanpa sesi agar riwayat voucher member tidak bocor
          custPhone = "";
        }
      }
      const voucherPhones = collectVoucherPhones(memberSess, custPhone);
      const nowMs = Date.now();
      const vouchers = readRows(ss, "Vouchers");
      const redemptions = readRows(ss, "VoucherRedemptions");
      const items = vouchers
        .filter(function (v) {
          const eff = resolveVoucherEffectiveStatus(v, nowMs);
          if (eff !== "Aktif") return false;
          const aud = String(v.audience || "all").toLowerCase();
          if (aud === "specific") {
            if (!memberEmail) return false;
            const targets = parseTargetEmailList(v.target_emails);
            if (targets.indexOf(memberEmail.toLowerCase()) < 0) return false;
          }
          const rawPerUser = v.per_user_limit;
          const perUserLimit =
            rawPerUser === "" || rawPerUser === null || rawPerUser === undefined
              ? 1
              : Math.max(0, Number(rawPerUser) || 0);
          if (perUserLimit > 0) {
            const usedByCust = countCustomerRedemptions(
              redemptions,
              v.code,
              voucherPhones,
              memberEmail,
              v.announcement_id || ""
            );
            if (usedByCust >= perUserLimit) return false;
          }
          return true;
        })
        .map(formatVoucherOut);
      return ok({ items: items });
    }

    if (endpoint === "/vouchers/validate" && method === "POST") {
      const memberSess = token ? verifySession(ss, token, "member") : null;
      const code = String(body.code || body.voucher_code || "").trim().toUpperCase();
      const subtotal = Math.max(0, Number(body.subtotal) || 0);
      const custPhone = body.phone ? normalizePhone(body.phone) || "" : "";
      let custEmail = memberSess
        ? memberSess.email
        : body.email
          ? validateEmail(body.email) || ""
          : "";

      const rlSubject = (memberSess && memberSess.email) || custPhone || custEmail || "anon";
      if (!checkVoucherValidateRateLimit(rlSubject)) {
        return fail(429, "Terlalu banyak percobaan validasi voucher. Coba lagi nanti.");
      }

      let voucherPhones = collectVoucherPhones(memberSess, custPhone);

      return withLock(function () {
        if (!memberSess && (custEmail || custPhone)) {
          const users = readRows(ss, "Users");
          if (custEmail) {
            const isRegisteredEmail = users.some(function (u) {
              return String(u.email || "").toLowerCase() === custEmail;
            });
            if (isRegisteredEmail) {
              // Abaikan email member terdaftar pada permintaan tamu agar riwayat voucher member tidak bocor
              custEmail = "";
            }
          }
          if (custPhone && hasDuplicatePhone(users, custPhone, -1)) {
            // Abaikan nomor HP member terdaftar pada permintaan tamu agar status alreadyUsed member tidak bocor
            voucherPhones = [];
          }
        }
        const res = evaluateVoucherServer(ss, {
          code: code,
          subtotal: subtotal,
          memberSess: memberSess,
          custPhones: voucherPhones,
          custEmail: custEmail,
        });
        if (!res.ok) {
          return fail(res.httpCode, res.message, {
            reason: res.reason,
            min_order: res.min_order || 0,
          });
        }
        const vOut = res.voucher
          ? formatVoucherOut(res.voucher)
          : formatVoucherOut(buildVoucherRowFromAnnouncement(res.announcement, null));
        return ok({
          valid: true,
          voucher_code: res.code,
          discount_idr: res.discount_idr,
          voucher: vOut,
        });
      });
    }

    if (endpoint === "/transactions" && method === "POST") {
      const settings = readSettingsMap(ss);
      if (isMaintenanceActive(settings)) {
        return fail(503, settings.maintenance_message || DEFAULT_SETTINGS.maintenance_message);
      }

      const rawItems = body.items;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return fail(400, "Daftar item pesanan wajib diisi");
      }
      if (rawItems.length > MAX_ORDER_ITEMS) {
        return fail(400, "Maksimal " + MAX_ORDER_ITEMS + " baris item per pesanan");
      }

      const parsedItems = [];
      const aggregatedQtyByCode = {};
      let totalOrderQty = 0;
      let exceededItemQty = false;
      for (let i = 0; i < rawItems.length; i++) {
        const it = rawItems[i] || {};
        const code = normalizeMenuCode(it.code !== undefined ? it.code : it.menuCode);
        if (!code) return fail(400, "Kode menu tidak valid");
        const qty = toStrictInt(it.qty);
        if (qty === null || qty < 1) {
          return fail(400, "Jumlah item harus bilangan bulat minimal 1");
        }
        aggregatedQtyByCode[code] = (aggregatedQtyByCode[code] || 0) + qty;
        if (aggregatedQtyByCode[code] > MAX_ITEM_QTY) {
          exceededItemQty = true;
        }
        totalOrderQty += qty;
        const upgradeFlag = it.upgrade !== undefined ? it.upgrade : it.upgradeCombo;
        parsedItems.push({
          code: code,
          qty: qty,
          upgrade: Boolean(upgradeFlag),
        });
      }

      const cust = body.customer && typeof body.customer === "object" ? body.customer : {};
      const custName = String(cust.name || "").trim();
      if (custName.length < 2 || custName.length > 80) {
        return fail(400, "Nama pelanggan wajib diisi (2-80 karakter)");
      }
      const custPhone = normalizePhone(cust.phone);
      if (!custPhone) return fail(400, "Nomor HP pelanggan tidak valid (9-15 digit)");

      let memberSess = null;
      if (token) {
        const authRes = verifySessionDetailed(ss, token, "member");
        if (authRes.blocked) return fail(403, "Akun diblokir");
        if (!authRes.session) return fail(401, "Sesi berakhir atau tidak terautentikasi");
        memberSess = authRes.session;
      }

      let custEmail = "";
      if (memberSess) {
        custEmail = memberSess.email;
      } else if (cust.email && String(cust.email).trim()) {
        const validEmail = validateEmail(cust.email);
        if (!validEmail) return fail(400, "Format email pelanggan tidak valid");
        custEmail = validEmail;
      }

      const orderType = cust.order_type ? String(cust.order_type).trim() : "Take-Away";
      if (orderType !== "Dine-In" && orderType !== "Take-Away") {
        return fail(400, "Tipe pesanan harus Dine-In atau Take-Away");
      }
      const branch = String(cust.branch || "").trim().slice(0, 80);
      const address = String(cust.address || "").trim().slice(0, 300);
      const notes = String(cust.notes || "").trim().slice(0, 300);
      const voucherCodeInput = String(body.voucher_code || "").trim().toUpperCase();
      const clientOrderId = String(body.client_order_id || "").trim().slice(0, 80);
      if (clientOrderId && clientOrderId.length < 8) {
        return fail(400, "client_order_id minimal 8 karakter");
      }

      if (!checkOrderRateLimit(custPhone)) {
        return fail(429, "Terlalu banyak permintaan pesanan. Coba lagi dalam 1 menit.");
      }

      if (exceededItemQty) {
        return fail(
          400,
          "Maksimal " +
            MAX_ITEM_QTY +
            " porsi per item untuk pesanan online. Untuk pesanan lebih banyak, silakan hubungi WhatsApp admin."
        );
      }
      if (totalOrderQty > MAX_ORDER_TOTAL_QTY) {
        return fail(
          400,
          "Maksimal total " +
            MAX_ORDER_TOTAL_QTY +
            " porsi per pesanan online. Untuk pesanan lebih banyak, silakan hubungi WhatsApp admin."
        );
      }

      const voucherPhones = collectVoucherPhones(memberSess, custPhone);

      return withLock(function () {
        if (!memberSess && custEmail) {
          const users = readRows(ss, "Users");
          const existingMember = users.find(function (u) {
            return String(u.email || "").toLowerCase() === custEmail;
          });
          if (existingMember) {
            return fail(403, "Email ini sudah terdaftar sebagai member, silakan masuk terlebih dahulu");
          }
        }

        const cache = CacheService.getScriptCache();
        let idemKey = null;
        if (clientOrderId) {
          idemKey = "idem_tx_" + sha256Hex(clientOrderId + ":" + custPhone + ":" + custEmail);
          const cachedResp = cache.get(idemKey);
          if (cachedResp) {
            return ContentService.createTextOutput(cachedResp).setMimeType(ContentService.MimeType.JSON);
          }
        }

        // Validasi operasional cabang: saat OutletOps memiliki data cabang, cabang tujuan wajib valid & berstatus "open"
        const nowCheckMs = Date.now();
        const outletOpsRows = readRows(ss, "OutletOps");
        const targetOutletId = branch ? resolveOutletId(branch, outletOpsRows) : "";
        if (outletOpsRows.length > 0) {
          const matchedOutlet = targetOutletId
            ? outletOpsRows.find(function (r) {
                return String(r.outlet_id || "").trim().toLowerCase() === targetOutletId;
              })
            : null;
          if (!targetOutletId || !matchedOutlet) {
            return fail(400, "Cabang tujuan wajib dipilih dan valid");
          }
          const effStatus = computeOutletEffectiveStatus(matchedOutlet, nowCheckMs);
          if (effStatus !== "open") {
            const openOutlets = outletOpsRows
              .map(function (r) {
                return formatOutletStatusOut(r, nowCheckMs);
              })
              .filter(function (o) {
                return o.effective_status === "open";
              })
              .map(function (o) {
                return {
                  outlet_id: o.outlet_id,
                  name: o.name,
                  open_time: o.open_time,
                  close_time: o.close_time,
                  session_open_until: o.session_open_until,
                };
              });
            const holidayReason = effStatus === "holiday" ? String(matchedOutlet.holiday_reason || "") : "";
            const msg =
              effStatus === "holiday"
                ? "Cabang sedang libur: " + (holidayReason || "Tutup sementara")
                : effStatus === "preparing"
                  ? "Cabang sedang persiapan buka. Tunggu konfirmasi kasir atau pilih cabang lain yang sudah buka."
                  : "Cabang sedang tutup saat ini.";
            return jsonResponse({
              ok: false,
              code: 409,
              error_code: "OUTLET_NOT_OPEN",
              error: msg,
              outlet_id: targetOutletId,
              outlet_status: effStatus,
              holiday_reason: holidayReason,
              open_outlets: openOutlets,
              meta: {
                error_code: "OUTLET_NOT_OPEN",
                outlet_id: targetOutletId,
                outlet_status: effStatus,
                holiday_reason: holidayReason,
                open_outlets: openOutlets,
              },
            });
          }
        }

        const products = readRows(ss, "Products");
        const prodByCode = {};
        for (let i = 0; i < products.length; i++) {
          const nc = normalizeMenuCode(products[i].code);
          if (nc) prodByCode[nc] = products[i];
        }

        const totalQtyByCode = {};
        const canonicalItems = [];
        let subtotal = 0;

        for (let i = 0; i < parsedItems.length; i++) {
          const it = parsedItems[i];
          const prod = prodByCode[it.code];
          if (!prod || String(prod.status || "Aktif") !== "Aktif") {
            return fail(400, "Produk tidak ditemukan atau tidak aktif: " + it.code);
          }
          if (it.upgrade && !isUpgradeEligible(prod.category)) {
            return fail(400, "Upgrade paket tidak berlaku untuk item: " + prod.name);
          }
          const unitPrice = toStrictInt(prod.price);
          if (unitPrice === null || unitPrice < 0) {
            logInternalError("invalidProductPrice", new Error("Corrupted price for product " + it.code));
            return fail(409, "Harga produk tidak valid, silakan hubungi admin");
          }
          totalQtyByCode[it.code] = (totalQtyByCode[it.code] || 0) + it.qty;
          const upgradePrice = it.upgrade ? UPGRADE_PRICE_IDR : 0;
          const lineTotal = (unitPrice + upgradePrice) * it.qty;
          subtotal += lineTotal;
          canonicalItems.push({
            code: it.code,
            name: String(prod.name || ""),
            variant: String(prod.variant || ""),
            qty: it.qty,
            unit_price: unitPrice,
            upgrade: it.upgrade,
            upgrade_price: upgradePrice,
            line_total: lineTotal,
          });
        }

        const requestedCodes = Object.keys(totalQtyByCode);
        const stockByCode = {};
        for (let i = 0; i < requestedCodes.length; i++) {
          const code = requestedCodes[i];
          const prod = prodByCode[code];
          const rawStock = prod.stock;
          const currentStock =
            rawStock === "" || rawStock === null || rawStock === undefined ? 0 : toStrictInt(rawStock);
          if (currentStock === null || currentStock < 0) {
            logInternalError("invalidProductStock", new Error("Corrupted stock for product " + code));
            return fail(409, "Stok produk tidak valid, silakan hubungi admin");
          }
          if (currentStock < totalQtyByCode[code]) {
            return fail(409, "Stok tidak cukup untuk " + prod.name, {
              code: "OUT_OF_STOCK",
              product_code: code,
              available: currentStock,
            });
          }
          stockByCode[code] = currentStock;
        }

        let discountIdr = 0;
        let appliedVoucher = "";
        let voucherEval = null;
        if (voucherCodeInput) {
          voucherEval = evaluateVoucherServer(ss, {
            code: voucherCodeInput,
            subtotal: subtotal,
            memberSess: memberSess,
            custPhones: voucherPhones,
            custEmail: custEmail,
          });
          if (!voucherEval.ok) {
            return fail(voucherEval.httpCode, voucherEval.message, {
              reason: voucherEval.reason,
              min_order: voucherEval.min_order || 0,
            });
          }
          discountIdr = voucherEval.discount_idr;
          appliedVoucher = voucherEval.code;
        }

        const amount = Math.max(0, subtotal - discountIdr);
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const confirmDeadlineMs = nowMs + ORDER_CONFIRM_TIMEOUT_SEC * 1000;
        const confirmDeadlineIso = new Date(confirmDeadlineMs).toISOString();

        for (let i = 0; i < requestedCodes.length; i++) {
          const code = requestedCodes[i];
          const prod = prodByCode[code];
          prod.code = code;
          prod.stock = stockByCode[code] - totalQtyByCode[code];
          prod.updated_at = nowIso;
        }
        writeAllRows(ss, "Products", products);

        const descParts = canonicalItems.map(function (ci) {
          return ci.name + (ci.variant ? " (" + ci.variant + ")" : "") + (ci.upgrade ? " +Paket" : "") + " x" + ci.qty;
        });
        let description = descParts.join(", ");
        if (orderType) description += " [" + orderType + "]";
        if (address) description += " | Alamat: " + address;
        if (notes) description += " | Catatan: " + notes;

        const tx = {
          id: uniqueId("TX"),
          timestamp: nowIso,
          user_name: custName,
          user_email: custEmail,
          description: description.slice(0, 500),
          category: "Penjualan Menu",
          type: "IN",
          amount: amount,
          status: "Proses",
          branch: branch,
          user_phone: custPhone,
          subtotal: subtotal,
          discount_idr: discountIdr,
          voucher_code: appliedVoucher,
          items_json: JSON.stringify(canonicalItems),
          stock_restored: "",
          order_status: "pending_confirmation",
          confirm_deadline: confirmDeadlineIso,
          confirm_extended_count: 0,
          confirmed_at: "",
          confirmed_by: "",
          cooking_at: "",
          ready_at: "",
          completed_at: "",
          cancelled_at: "",
          cancel_reason: "",
        };

        const txRows = readRows(ss, "Transactions");
        txRows.unshift(tx);
        writeAllRows(ss, "Transactions", txRows);
        if (targetOutletId) {
          bumpOutletOrdersVersion(targetOutletId, confirmDeadlineMs);
        }

        // Atomic voucher usage increment + VoucherRedemptions log inside the same ScriptLock
        if (appliedVoucher && voucherEval) {
          const allVouchers = voucherEval.allVouchers || readRows(ss, "Vouchers");
          const allAnns = voucherEval.allAnnouncements || readRows(ss, "Announcements");
          const allRedemptions = voucherEval.allRedemptions || readRows(ss, "VoucherRedemptions");

          let vRow = voucherEval.voucher;
          if (!vRow && voucherEval.announcement) {
            vRow = buildVoucherRowFromAnnouncement(voucherEval.announcement, null);
            allVouchers.unshift(vRow);
          }

          if (vRow) {
            const nextUsed = Math.max(0, Number(vRow.used_count) || 0) + 1;
            const maxUses = Math.max(0, Number(vRow.max_uses) || 0);
            vRow.used_count = nextUsed;
            vRow.updated_at = nowIso;
            if (maxUses > 0 && nextUsed >= maxUses) {
              vRow.status = "Habis";
            }
            writeAllRows(ss, "Vouchers", allVouchers);

            if (voucherEval.announcement) {
              voucherEval.announcement.used_count = nextUsed;
              if (maxUses > 0 && nextUsed >= maxUses) {
                voucherEval.announcement.voucher_status = "Habis";
                voucherEval.announcement.active = false;
              }
              writeAllRows(ss, "Announcements", allAnns);
            }
          }

          const customerKey = buildCustomerKey(voucherPhones, custEmail);
          const redemptionAnnId =
            (voucherEval.announcement && voucherEval.announcement.id) ||
            (vRow && vRow.announcement_id) ||
            "";
          allRedemptions.unshift({
            id: uniqueId("VRD"),
            voucher_code: appliedVoucher,
            announcement_id: String(redemptionAnnId || ""),
            order_id: tx.id,
            customer_key: customerKey || custPhone || custEmail || custName,
            redeemed_at: nowIso,
          });
          writeAllRows(ss, "VoucherRedemptions", allRedemptions);
        }
        appendAudit(
          ss,
          custEmail || custName,
          "ORDER_CREATE",
          "Transactions:" + tx.id,
          "SUCCESS",
          "IN Rp " + amount + (appliedVoucher ? " (" + appliedVoucher + ")" : "")
        );

        const responseObj = { ok: true, code: 200, item: formatTransactionOut(tx) };
        const responseStr = JSON.stringify(responseObj);
        if (idemKey) {
          try {
            cache.put(idemKey, responseStr, IDEMPOTENCY_TTL_SEC);
          } catch (cacheErr) {
            logInternalError("idemCachePut", cacheErr);
          }
        }
        return ContentService.createTextOutput(responseStr).setMimeType(ContentService.MimeType.JSON);
      });
    }

    if (endpoint === "/transactions/lookup" && method === "POST") {
      const id = String(body.id || "").trim();
      const rawContact = String(body.contact || "").trim();
      if (!id || !rawContact) return fail(404, "Pesanan tidak ditemukan");

      const contactEmail = validateEmail(rawContact);
      const contactPhone = normalizePhone(rawContact);
      const normalizedContact = contactEmail || contactPhone;
      if (!normalizedContact) return fail(404, "Pesanan tidak ditemukan");

      const failRl = checkLookupFailureRateLimit(normalizedContact, id);
      if (failRl.blocked) {
        return fail(429, "Terlalu banyak percobaan. Coba lagi nanti.");
      }
      if (!checkLookupPollRateLimit(normalizedContact, id)) {
        return fail(429, "Terlalu banyak permintaan pelacakan. Coba lagi dalam 1 menit.");
      }

      let rows = readRows(ss, "Transactions");
      let found = rows.find(function (t) {
        if (String(t.id || "") !== id) return false;
        if (String(t.type || "IN") !== "IN") return false;
        const emailMatch = contactEmail && String(t.user_email || "").toLowerCase() === contactEmail;
        const phoneMatch = contactPhone && normalizePhone(t.user_phone) === contactPhone;
        return Boolean(emailMatch || phoneMatch);
      });
      if (!found) {
        recordLookupFailure(failRl);
        return fail(404, "Pesanan tidak ditemukan");
      }

      // Lazy expiration di sisi pelanggan bila tablet kasir sedang offline
      const nowLookupMs = Date.now();
      if (deriveOrderLifecycleStatus(found) === "pending_confirmation") {
        const dlMs = parseIsoMs(found.confirm_deadline);
        if (dlMs > 0 && nowLookupMs > dlMs) {
          const expRes = expireStalePendingOrderIdsInLock(ss, [found.id], nowLookupMs);
          if (expRes && Array.isArray(expRes.rows)) {
            rows = expRes.rows;
            const refreshed = rows.find(function (t) {
              return String(t.id || "") === id && String(t.type || "IN") === "IN";
            });
            if (refreshed) found = refreshed;
          }
        }
      }

      const formatted = formatTransactionOut(found);
      return ok({
        item: {
          id: formatted.id,
          timestamp: formatted.timestamp,
          status: formatted.status,
          type: formatted.type,
          amount: formatted.amount,
          subtotal: formatted.subtotal,
          discount_idr: formatted.discount_idr,
          voucher_code: formatted.voucher_code,
          items: formatted.items,
          user_name: formatted.user_name,
          branch: formatted.branch,
          category: formatted.category,
          order_status: formatted.order_status,
          confirm_deadline: formatted.confirm_deadline,
          confirm_extended_count: formatted.confirm_extended_count,
          confirmed_at: formatted.confirmed_at,
          cooking_at: formatted.cooking_at,
          ready_at: formatted.ready_at,
          completed_at: formatted.completed_at,
          cancelled_at: formatted.cancelled_at,
          cancel_reason: formatted.cancel_reason,
        },
      });
    }

    if (endpoint === "/transactions/my" && method === "GET") {
      const authRes = verifySessionDetailed(ss, token, "member");
      if (authRes.blocked) return fail(403, "Akun diblokir");
      if (!authRes.session) return fail(401, "Sesi berakhir atau tidak terautentikasi");
      const memberSess = authRes.session;
      let rows = readRows(ss, "Transactions");
      const nowMyMs = Date.now();
      const staleIds = [];
      for (let i = 0; i < rows.length; i++) {
        const t = rows[i];
        if (String(t.user_email || "").toLowerCase() !== memberSess.email) continue;
        if (String(t.type || "IN") !== "IN") continue;
        if (deriveOrderLifecycleStatus(t) === "pending_confirmation") {
          const dlMs = parseIsoMs(t.confirm_deadline);
          if (dlMs > 0 && nowMyMs > dlMs) {
            staleIds.push(t.id);
          }
        }
      }
      if (staleIds.length > 0) {
        const expRes = expireStalePendingOrderIdsInLock(ss, staleIds, nowMyMs);
        if (expRes && Array.isArray(expRes.rows)) {
          rows = expRes.rows;
        }
      }
      const mine = rows
        .filter(function (t) {
          return String(t.user_email || "").toLowerCase() === memberSess.email && String(t.type || "IN") === "IN";
        })
        .map(formatTransactionOut);
      return ok({ items: mine });
    }

    /* -------------------- Explicitly Removed Endpoints -------------------- */

    if (
      (endpoint === "/users" && method === "POST") ||
      (endpoint === "/audit" && method === "POST") ||
      endpoint === "/sync/import" ||
      endpoint === "/reset" ||
      endpoint === "/sheets/init"
    ) {
      return fail(404, "Endpoint not found");
    }

    /* -------------------- Protected Admin Endpoints -------------------- */

    const adminSess = verifySession(ss, token, "admin");
    if (!adminSess) return fail(401, "Sesi berakhir atau tidak terautentikasi");
    const admin = adminSess.admin;
    const isOwner = adminSess.role === "owner";

    if (endpoint === "/auth/session" && method === "GET") {
      return ok({ admin: sanitizeAdmin(admin), expires_at: adminSess.expires_at });
    }

    if (endpoint === "/auth/profile" && method === "PUT") {
      const newName = String(body.name || "").trim();
      if (newName.length < 2 || newName.length > 80) {
        return fail(400, "Nama admin harus 2-80 karakter");
      }
      return withLock(function () {
        const admins = readRows(ss, "AdminAuth");
        const idx = admins.findIndex(function (a) {
          return String(a.email || "").toLowerCase() === adminSess.email;
        });
        if (idx < 0) return fail(404, "Admin tidak ditemukan");
        admins[idx].name = newName;
        admins[idx].updated_at = new Date().toISOString();
        writeAllRows(ss, "AdminAuth", admins);
        appendAudit(ss, adminSess.email, "UPDATE", "AdminAuth:" + admins[idx].id, "SUCCESS", "Update nama profil admin");
        return ok({ admin: sanitizeAdmin(admins[idx]) });
      });
    }

    if (endpoint === "/auth/password" && method === "PUT") {
      const oldPassword = String(body.oldPassword || "");
      const newPassword = String(body.newPassword || "");
      if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > MAX_PASSWORD_LENGTH) {
        return fail(400, "Password harus " + MIN_PASSWORD_LENGTH + "-" + MAX_PASSWORD_LENGTH + " karakter");
      }

      const currentAdmins = readRows(ss, "AdminAuth");
      const currentIdx = currentAdmins.findIndex(function (a) {
        return String(a.email || "").toLowerCase() === adminSess.email;
      });
      if (currentIdx < 0) return fail(401, "Sesi berakhir atau tidak terautentikasi");
      const originalHash = String(currentAdmins[currentIdx].password_hash || "");
      const check = verifyPassword(oldPassword, originalHash);
      if (!check.valid) return fail(400, "Password lama tidak sesuai");

      const newPwdHash = hashPassword(newPassword);

      return withLock(function () {
        const admins = readRows(ss, "AdminAuth");
        const idx = admins.findIndex(function (a) {
          return String(a.email || "").toLowerCase() === adminSess.email;
        });
        if (idx < 0) return fail(401, "Sesi berakhir atau tidak terautentikasi");
        if (!constantTimeEqual(String(admins[idx].password_hash || ""), originalHash)) {
          return fail(409, "Password baru saja diubah di sesi lain, silakan coba lagi");
        }

        admins[idx].password_hash = newPwdHash;
        admins[idx].updated_at = new Date().toISOString();
        writeAllRows(ss, "AdminAuth", admins);
        bumpAdminPasswordVersion(adminSess.email);
        appendAudit(ss, adminSess.email, "PASSWORD_CHANGE", "AdminAuth:" + admins[idx].id, "SUCCESS", "Ubah password admin");
        revokeSession(ss, adminSess.jti);
        return ok({ require_relogin: true });
      });
    }

    /* ---- Admin Products (Owner & Staff) ---- */

    if (endpoint === "/admin/products" && method === "GET") {
      const rows = readRows(ss, "Products").map(formatProductOut);
      return ok({ items: rows });
    }

    if (endpoint === "/admin/products" && method === "POST") {
      const v = validateProductFields(body, true);
      if (v.error) return fail(400, v.error);

      return withLock(function () {
        const rows = readRows(ss, "Products");
        if (rows.some(function (p) { return normalizeMenuCode(p.code) === v.value.code; })) {
          return fail(409, "Kode barang sudah dipakai");
        }
        const item = Object.assign(
          { id: uniqueId("PRD"), updated_at: new Date().toISOString() },
          v.value
        );
        rows.unshift(item);
        writeAllRows(ss, "Products", rows);
        appendAudit(ss, adminSess.email, "CREATE", "Products:" + item.code, "SUCCESS", item.name);
        return ok({ item: formatProductOut(item) });
      });
    }

    if (endpoint === "/admin/products/import" && method === "POST") {
      const items = body.items;
      if (!Array.isArray(items) || items.length === 0) {
        return fail(400, "Daftar produk impor kosong");
      }
      if (items.length > MAX_IMPORT_ROWS) {
        return fail(400, "Maksimal " + MAX_IMPORT_ROWS + " baris per impor");
      }

      const validated = [];
      const errors = [];
      const seenCodes = {};
      for (let i = 0; i < items.length; i++) {
        const res = validateProductFields(items[i] || {}, true);
        if (res.error) {
          errors.push({ row: i + 1, error: res.error });
        } else if (seenCodes[res.value.code]) {
          errors.push({ row: i + 1, error: "Kode duplikat di file impor: " + res.value.code });
        } else {
          seenCodes[res.value.code] = true;
          validated.push(res.value);
        }
      }
      if (errors.length > 0) {
        return fail(400, "Terdapat kesalahan validasi pada data impor", { errors: errors });
      }

      return withLock(function () {
        const rows = readRows(ss, "Products");
        const nowIso = new Date().toISOString();
        let imported = 0;
        let updated = 0;

        for (let i = 0; i < validated.length; i++) {
          const v = validated[i];
          const idx = rows.findIndex(function (p) {
            return normalizeMenuCode(p.code) === v.code;
          });
          if (idx >= 0) {
            rows[idx] = Object.assign({}, rows[idx], v, { updated_at: nowIso });
            updated++;
          } else {
            rows.unshift(Object.assign({ id: uniqueId("PRD"), updated_at: nowIso }, v));
            imported++;
          }
        }

        writeAllRows(ss, "Products", rows);
        appendAudit(
          ss,
          adminSess.email,
          "IMPORT",
          "Products",
          "SUCCESS",
          "Import " + imported + " baru, " + updated + " diperbarui"
        );
        return ok({ imported: imported, updated: updated });
      });
    }

    if (endpoint.indexOf("/admin/products/") === 0) {
      const id = safeDecodeSegment(endpoint.slice("/admin/products/".length));
      if (!id) return fail(400, "ID barang tidak valid");
      if (method === "PUT") {
        const v = validateProductFields(body, false);
        if (v.error) return fail(400, v.error);

        return withLock(function () {
          const rows = readRows(ss, "Products");
          const idx = rows.findIndex(function (r) { return String(r.id) === id; });
          if (idx < 0) return fail(404, "Barang tidak ditemukan");
          if (v.value.code) {
            const dup = rows.some(function (r, i) {
              return i !== idx && normalizeMenuCode(r.code) === v.value.code;
            });
            if (dup) return fail(409, "Kode barang sudah dipakai");
          }
          rows[idx] = Object.assign({}, rows[idx], v.value, { updated_at: new Date().toISOString() });
          rows[idx].code = normalizeMenuCode(rows[idx].code) || String(rows[idx].code || "");
          writeAllRows(ss, "Products", rows);
          appendAudit(ss, adminSess.email, "UPDATE", "Products:" + id, "SUCCESS", rows[idx].name);
          return ok({ item: formatProductOut(rows[idx]) });
        });
      }
      if (method === "DELETE") {
        return withLock(function () {
          const rows = readRows(ss, "Products");
          const idx = rows.findIndex(function (r) { return String(r.id) === id; });
          if (idx < 0) return fail(404, "Barang tidak ditemukan");
          const removedName = rows[idx].name;
          rows.splice(idx, 1);
          writeAllRows(ss, "Products", rows);
          appendAudit(ss, adminSess.email, "DELETE", "Products:" + id, "SUCCESS", removedName || id);
          return ok({});
        });
      }
    }

    /* ---- Admin Transactions (Owner & Staff; DELETE Owner Only) ---- */

    if (endpoint === "/transactions" && method === "GET") {
      const rows = readRows(ss, "Transactions").map(formatTransactionOut);
      return ok({ items: rows });
    }

    if (endpoint === "/admin/transactions" && method === "POST") {
      const txType = String(body.type || "").trim().toUpperCase();
      if (txType !== "IN" && txType !== "OUT") {
        return fail(400, "Tipe transaksi harus IN atau OUT");
      }
      const amount = toStrictInt(body.amount);
      if (amount === null || amount <= 0) {
        return fail(400, "Nominal transaksi harus bilangan bulat > 0");
      }
      const category = String(body.category || (txType === "OUT" ? "Pengeluaran" : "Pemasukan")).trim().slice(0, 60);
      const description = String(body.description || "").trim();
      if (!description || description.length > 300) {
        return fail(400, "Deskripsi wajib diisi (maks 300 karakter)");
      }
      const status = String(body.status || "Selesai").trim();
      if (status !== "Proses" && status !== "Selesai" && status !== "Batal") {
        return fail(400, "Status harus Proses, Selesai, atau Batal");
      }
      const branch = String(body.branch || "").trim().slice(0, 80);
      let ts = new Date().toISOString();
      if (body.timestamp !== undefined && String(body.timestamp).trim() !== "") {
        const rawTs = String(body.timestamp).trim().slice(0, 40);
        if (isNaN(Date.parse(rawTs))) {
          return fail(400, "Format timestamp transaksi tidak valid");
        }
        ts = rawTs;
      }

      return withLock(function () {
        const rows = readRows(ss, "Transactions");
        const tx = {
          id: uniqueId("TX"),
          timestamp: ts,
          user_name: admin.name || adminSess.email,
          user_email: adminSess.email,
          description: description,
          category: category,
          type: txType,
          amount: amount,
          status: status,
          branch: branch,
          user_phone: "",
          subtotal: amount,
          discount_idr: 0,
          voucher_code: "",
          items_json: "",
          stock_restored: "",
        };
        rows.unshift(tx);
        writeAllRows(ss, "Transactions", rows);
        if (txType === "IN" && branch) {
          const createdOutletId = resolveOutletId(branch, readOutletOpsSafe(ss));
          if (createdOutletId) {
            bumpOutletOrdersVersion(createdOutletId);
          }
        }
        appendAudit(ss, adminSess.email, "CREATE", "Transactions:" + tx.id, "SUCCESS", txType + " Rp " + amount);
        return ok({ item: formatTransactionOut(tx) });
      });
    }

    if (endpoint.indexOf("/transactions/") === 0) {
      const id = safeDecodeSegment(endpoint.slice("/transactions/".length));
      if (!id) return fail(400, "ID transaksi tidak valid");
      if (method === "PUT") {
        return withLock(function () {
          const rows = readRows(ss, "Transactions");
          const idx = rows.findIndex(function (r) { return String(r.id) === id; });
          if (idx < 0) return fail(404, "Transaksi tidak ditemukan");

          const currentStatus = String(rows[idx].status || "Proses");
          if (currentStatus !== "Proses") {
            return fail(409, "Transaksi final (" + currentStatus + ") tidak dapat diubah");
          }

          const outletRows = readOutletOpsSafe(ss);
          const prevOutletId = resolveOutletId(rows[idx].branch, outletRows);

          let statusChanged = false;
          if (body.status !== undefined) {
            const nextStatus = String(body.status || "").trim();
            if (nextStatus !== "Proses" && nextStatus !== "Selesai" && nextStatus !== "Batal") {
              return fail(400, "Status tidak valid");
            }
            if (nextStatus !== currentStatus) {
              const nowIso = new Date().toISOString();
              rows[idx].status = nextStatus;
              statusChanged = true;

              if (nextStatus === "Selesai") {
                rows[idx].order_status = "completed";
                rows[idx].completed_at = nowIso;
              } else if (nextStatus === "Batal") {
                rows[idx].order_status = "cancelled";
                rows[idx].cancelled_at = nowIso;
                if (!String(rows[idx].cancel_reason || "").trim()) {
                  rows[idx].cancel_reason = String(body.cancel_reason || "Dibatalkan oleh admin").trim().slice(0, 200);
                }
                restoreTransactionResources(ss, rows[idx]);
              }
            }
          }
          if (body.branch !== undefined) {
            rows[idx].branch = String(body.branch || "").trim().slice(0, 80);
          }
          if (body.description !== undefined) {
            rows[idx].description = String(body.description || "").trim().slice(0, 500);
          }

          writeAllRows(ss, "Transactions", rows);
          const nextOutletId = resolveOutletId(rows[idx].branch, outletRows);
          if (prevOutletId) {
            bumpOutletOrdersVersion(prevOutletId);
          }
          if (nextOutletId && nextOutletId !== prevOutletId) {
            bumpOutletOrdersVersion(nextOutletId);
          }
          appendAudit(
            ss,
            adminSess.email,
            statusChanged ? "STATUS" : "UPDATE",
            "Transactions:" + id,
            "SUCCESS",
            rows[idx].status
          );
          return ok({ item: formatTransactionOut(rows[idx]) });
        });
      }

      if (method === "DELETE") {
        if (!isOwner) return fail(403, "Akses ditolak");
        return withLock(function () {
          const rows = readRows(ss, "Transactions");
          const idx = rows.findIndex(function (r) { return String(r.id) === id; });
          if (idx < 0) return fail(404, "Transaksi tidak ditemukan");
          const removedRow = rows[idx];
          if (String(removedRow.status || "Proses") === "Proses") {
            restoreTransactionResources(ss, removedRow);
          }
          rows.splice(idx, 1);
          writeAllRows(ss, "Transactions", rows);
          const removedOutletId = resolveOutletId(removedRow.branch, readOutletOpsSafe(ss));
          if (removedOutletId) {
            bumpOutletOrdersVersion(removedOutletId);
          }
          appendAudit(ss, adminSess.email, "DELETE", "Transactions:" + id, "SUCCESS", id);
          return ok({});
        });
      }
    }

    /* ---- Admin Schedules (Owner & Staff) ---- */

    if (endpoint === "/schedules" && method === "GET") {
      return ok({ items: readRows(ss, "Schedules").map(formatScheduleOut) });
    }

    if (endpoint === "/schedules" && method === "POST") {
      const v = validateScheduleFields(body, null);
      if (v.error) return fail(400, v.error);

      return withLock(function () {
        const rows = readRows(ss, "Schedules");
        const item = Object.assign({ id: uniqueId("SHF") }, v.value);
        rows.unshift(item);
        writeAllRows(ss, "Schedules", rows);
        appendAudit(ss, adminSess.email, "CREATE", "Schedules:" + item.date, "SUCCESS", item.staff);
        return ok({ item: formatScheduleOut(item) });
      });
    }

    if (endpoint.indexOf("/schedules/") === 0) {
      const id = safeDecodeSegment(endpoint.slice("/schedules/".length));
      if (!id) return fail(400, "ID jadwal tidak valid");
      if (method === "PUT") {
        return withLock(function () {
          const rows = readRows(ss, "Schedules");
          const idx = rows.findIndex(function (r) { return String(r.id) === id; });
          if (idx < 0) return fail(404, "Jadwal tidak ditemukan");
          const v = validateScheduleFields(body, rows[idx]);
          if (v.error) return fail(400, v.error);
          rows[idx] = Object.assign({ id: id }, v.value);
          writeAllRows(ss, "Schedules", rows);
          appendAudit(ss, adminSess.email, "UPDATE", "Schedules:" + id, "SUCCESS", rows[idx].staff);
          return ok({ item: formatScheduleOut(rows[idx]) });
        });
      }
      if (method === "DELETE") {
        return withLock(function () {
          const rows = readRows(ss, "Schedules");
          const idx = rows.findIndex(function (r) { return String(r.id) === id; });
          if (idx < 0) return fail(404, "Jadwal tidak ditemukan");
          rows.splice(idx, 1);
          writeAllRows(ss, "Schedules", rows);
          appendAudit(ss, adminSess.email, "DELETE", "Schedules:" + id, "SUCCESS", id);
          return ok({});
        });
      }
    }

    /* ---- Admin Users (GET Owner & Staff; Write Owner Only) ---- */

    if (endpoint === "/users" && method === "GET") {
      const rows = readRows(ss, "Users").map(sanitizeUser);
      return ok({ items: rows });
    }

    if (endpoint === "/admin/users" && method === "POST") {
      if (!isOwner) return fail(403, "Akses ditolak");
      const name = String(body.name || "").trim();
      const email = validateEmail(body.email);
      if (name.length < 2 || name.length > 80) return fail(400, "Nama wajib 2-80 karakter");
      if (!email) return fail(400, "Format email tidak valid");
      const username = body.username ? validateUsername(body.username) : "";
      if (body.username && !username) return fail(400, "Format username tidak valid");
      const rawPhone = String(body.phone === null || body.phone === undefined ? "" : body.phone).trim();
      const phone = rawPhone ? normalizePhone(rawPhone) : "";
      if (rawPhone && !phone) return fail(400, "Format nomor HP tidak valid");
      const branch = String(body.branch || "").trim().slice(0, 80);

      return withLock(function () {
        const rows = readRows(ss, "Users");
        if (rows.some(function (u) { return String(u.email || "").toLowerCase() === email; })) {
          return fail(409, "Email sudah terdaftar");
        }
        if (username && rows.some(function (u) { return String(u.username || "").toLowerCase() === username; })) {
          return fail(409, "Username sudah digunakan");
        }
        if (phone && hasDuplicatePhone(rows, phone, -1)) {
          return fail(409, "Nomor HP sudah terdaftar");
        }
        const user = {
          id: uniqueId("USR"),
          name: name,
          email: email,
          username: username,
          password_hash: "",
          phone: phone || "",
          address: "",
          saved_addresses: "[]",
          branch: branch,
          status: "Aktif",
          last_login: "",
          auth_provider: "email",
          google_sub: "",
        };
        rows.unshift(user);
        writeAllRows(ss, "Users", rows);
        appendAudit(ss, adminSess.email, "CREATE", "Users:" + user.id, "SUCCESS", email);
        return ok({ item: sanitizeUser(user) });
      });
    }

    if (endpoint.indexOf("/users/") === 0 && method === "PUT") {
      if (!isOwner) return fail(403, "Akses ditolak");
      const id = safeDecodeSegment(endpoint.slice("/users/".length));
      if (!id) return fail(400, "ID user tidak valid");
      return withLock(function () {
        const rows = readRows(ss, "Users");
        const idx = rows.findIndex(function (r) { return String(r.id) === id; });
        if (idx < 0) return fail(404, "User tidak ditemukan");

        if (body.name !== undefined) {
          const name = String(body.name || "").trim();
          if (name.length < 2 || name.length > 80) return fail(400, "Nama harus 2-80 karakter");
          rows[idx].name = name;
        }
        if (body.username !== undefined) {
          const rawU = String(body.username || "").trim();
          if (rawU) {
            const cleanU = validateUsername(rawU);
            if (!cleanU) return fail(400, "Format username tidak valid");
            if (rows.some(function (u, i) { return i !== idx && String(u.username || "").toLowerCase() === cleanU; })) {
              return fail(409, "Username sudah digunakan");
            }
            rows[idx].username = cleanU;
          } else {
            rows[idx].username = "";
          }
        }
        if (body.phone !== undefined) {
          const rawP = String(body.phone === null ? "" : body.phone).trim();
          if (rawP) {
            const p = normalizePhone(rawP);
            if (!p) return fail(400, "Format nomor HP tidak valid");
            if (hasDuplicatePhone(rows, p, idx)) {
              return fail(409, "Nomor HP sudah terdaftar");
            }
            rows[idx].phone = p;
          } else {
            rows[idx].phone = "";
          }
        }
        if (body.address !== undefined) {
          rows[idx].address = String(body.address || "").trim().slice(0, 300);
        }
        if (body.branch !== undefined) {
          rows[idx].branch = String(body.branch || "").trim().slice(0, 80);
        }
        if (body.status !== undefined) {
          const st = String(body.status || "").trim();
          if (st !== "Aktif" && st !== "Blocked") return fail(400, "Status harus Aktif atau Blocked");
          rows[idx].status = st;
        }

        writeAllRows(ss, "Users", rows);
        appendAudit(ss, adminSess.email, "UPDATE", "Users:" + id, "SUCCESS", rows[idx].status);
        return ok({ item: sanitizeUser(rows[idx]) });
      });
    }

    /* ---- Admin Announcements & Vouchers (GET Owner & Staff; Write Owner Only) ---- */

    if (endpoint === "/admin/announcements" && method === "GET") {
      const anns = readRows(ss, "Announcements");
      const vouchers = readRows(ss, "Vouchers");
      const voucherIndex = buildVoucherIndex(vouchers);
      return ok({
        items: anns.map(function (a) {
          return formatAnnouncementAdminOut(a, lookupVoucherInIndex(voucherIndex, a));
        }),
      });
    }

    if (endpoint === "/admin/vouchers" && method === "GET") {
      const vouchers = readRows(ss, "Vouchers");
      return ok({ items: vouchers.map(formatVoucherOut) });
    }

    if (endpoint === "/announcements" && method === "POST") {
      if (!isOwner) return fail(403, "Akses ditolak");
      const v = validateAnnouncementFields(body, null);
      if (v.error) return fail(400, v.error);

      return withLock(function () {
        const rows = readRows(ss, "Announcements");
        if (checkVoucherConflict(rows, v.value, null)) {
          return fail(409, "Kode voucher sudah digunakan pada pengumuman aktif lain");
        }
        const item = Object.assign(
          {
            id: uniqueId("ANN"),
            created_at: new Date().toISOString(),
            created_by: adminSess.email,
          },
          v.value
        );
        rows.unshift(item);
        writeAllRows(ss, "Announcements", rows);
        const syncedVoucher = syncVoucherRowFromAnnouncement(ss, item, "");
        appendAudit(ss, adminSess.email, "CREATE", "Announcements:" + item.id, "SUCCESS", item.title);
        return ok({ item: formatAnnouncementAdminOut(item, syncedVoucher) });
      });
    }

    if (endpoint.indexOf("/announcements/") === 0) {
      if (!isOwner) return fail(403, "Akses ditolak");
      const id = safeDecodeSegment(endpoint.slice("/announcements/".length));
      if (!id) return fail(400, "ID pengumuman tidak valid");
      if (method === "PUT") {
        return withLock(function () {
          const rows = readRows(ss, "Announcements");
          const idx = rows.findIndex(function (r) { return String(r.id) === id; });
          if (idx < 0) return fail(404, "Pengumuman tidak ditemukan");
          const prevCode = String(rows[idx].voucher_code || "").trim().toUpperCase();
          const currentVouchers = readRows(ss, "Vouchers");
          const currentVoucher = prevCode ? findVoucherRowForAnnouncement(currentVouchers, rows[idx]) : null;
          const authoritativeUsed = Math.max(
            0,
            Number(rows[idx].used_count) || 0,
            Number(currentVoucher && currentVoucher.used_count) || 0
          );
          const existingForValidation = Object.assign({}, rows[idx], { used_count: authoritativeUsed });
          const v = validateAnnouncementFields(body, existingForValidation);
          if (v.error) return fail(400, v.error);
          if (checkVoucherConflict(rows, v.value, id)) {
            return fail(409, "Kode voucher sudah digunakan pada pengumuman aktif lain");
          }
          const nextRow = Object.assign({}, rows[idx], v.value, { id: id });
          const syncedVoucher = syncVoucherRowFromAnnouncement(ss, nextRow, prevCode);
          if (syncedVoucher) {
            nextRow.used_count = syncedVoucher.used_count;
            nextRow.voucher_status = syncedVoucher.status;
          } else {
            nextRow.used_count = 0;
            nextRow.voucher_status = nextRow.active ? "Aktif" : "Nonaktif";
          }
          rows[idx] = nextRow;
          writeAllRows(ss, "Announcements", rows);
          appendAudit(ss, adminSess.email, "UPDATE", "Announcements:" + id, "SUCCESS", rows[idx].title);
          return ok({ item: formatAnnouncementAdminOut(rows[idx], syncedVoucher) });
        });
      }
      if (method === "DELETE") {
        return withLock(function () {
          const rows = readRows(ss, "Announcements");
          const idx = rows.findIndex(function (r) { return String(r.id) === id; });
          if (idx < 0) return fail(404, "Pengumuman tidak ditemukan");
          const removed = rows[idx];
          rows.splice(idx, 1);
          writeAllRows(ss, "Announcements", rows);
          syncVoucherRowFromAnnouncement(
            ss,
            { id: id, voucher_code: "" },
            String(removed.voucher_code || "").trim().toUpperCase()
          );
          appendAudit(ss, adminSess.email, "DELETE", "Announcements:" + id, "SUCCESS", id);
          return ok({});
        });
      }
    }

    /* ---- Admin Settings (GET Owner & Staff; PUT Owner Only) ---- */

    if (endpoint === "/admin/settings" && method === "GET") {
      return ok({ settings: readSettingsMap(ss) });
    }

    if (endpoint === "/settings" && method === "PUT") {
      if (!isOwner) return fail(403, "Akses ditolak");
      const keys = Object.keys(body);
      if (keys.length === 0) return fail(400, "Tidak ada pengaturan yang diubah");
      const validated = {};
      for (let i = 0; i < keys.length; i++) {
        const res = validateSettingUpdate(keys[i], body[keys[i]]);
        if (res.error) return fail(400, res.error);
        validated[keys[i]] = res.value;
      }

      return withLock(function () {
        const map = readSettingsMap(ss);
        Object.keys(validated).forEach(function (k) {
          map[k] = validated[k];
        });
        writeAllRows(
          ss,
          "Settings",
          Object.keys(map).map(function (k) {
            return { key: k, value: map[k] };
          })
        );
        appendAudit(ss, adminSess.email, "SETTINGS", "Settings", "SUCCESS", "Update: " + keys.join(", "));
        return ok({ settings: map });
      });
    }

    /* ---- Admin Audit Log (Owner Only) ---- */

    if (endpoint === "/audit" && method === "GET") {
      if (!isOwner) return fail(403, "Akses ditolak");
      const rows = readRows(ss, "AuditLog").slice(0, MAX_AUDIT_ROWS).map(formatAuditOut);
      return ok({ items: rows });
    }

    /* ---- Admin Cashier PINs (Owner Only) ---- */

    if (endpoint === "/admin/cashier-pins" && method === "GET") {
      if (!isOwner) return fail(403, "Akses ditolak");
      const rows = readRows(ss, "CashierPins").map(sanitizeCashierPin);
      return ok({ items: rows });
    }

    if (endpoint === "/admin/cashier-pins" && method === "POST") {
      if (!isOwner) return fail(403, "Akses ditolak");
      const outletRows = readOutletOpsSafe(ss);
      const outletId = resolveOutletId(body.outlet_id || body.branch, outletRows);
      if (!outletId) return fail(400, "outlet_id tidak valid");
      const staffName = String(body.staff_name || "").trim().slice(0, 80);
      if (staffName.length < 2) return fail(400, "Nama staf kasir wajib minimal 2 karakter");
      const rawPin = body.pin !== undefined ? String(body.pin || "").trim() : "";
      const existingPinId = String(body.pin_id || "").trim();
      if (!existingPinId && !/^\d{4,6}$/.test(rawPin)) {
        return fail(400, "PIN kasir wajib 4-6 digit angka");
      }
      if (rawPin && !/^\d{4,6}$/.test(rawPin)) {
        return fail(400, "PIN kasir wajib 4-6 digit angka");
      }
      if (!getTokenSecret()) return fail(500, "Konfigurasi keamanan server belum lengkap");

      return withLock(function () {
        const rows = readRows(ss, "CashierPins");
        const nowIso = new Date().toISOString();
        if (existingPinId) {
          const idx = rows.findIndex(function (r) {
            return String(r.pin_id || "") === existingPinId;
          });
          if (idx < 0) return fail(404, "PIN kasir tidak ditemukan");
          const prevOutlet = String(rows[idx].outlet_id || "").trim().toLowerCase();
          if (rawPin && hasDuplicateActiveCashierPin(rows, outletId, rawPin, existingPinId)) {
            return fail(409, "PIN sudah digunakan oleh staf lain di cabang ini");
          }
          if (!rawPin && prevOutlet !== outletId) {
            return fail(400, "Masukkan PIN baru saat memindahkan staf ke cabang lain");
          }
          rows[idx].outlet_id = outletId;
          rows[idx].staff_name = staffName;
          if (body.is_active !== undefined) {
            rows[idx].is_active = toBool(body.is_active, true);
          }
          if (rawPin) {
            const nextSalt = randomHex(16);
            rows[idx].pin_salt = nextSalt;
            rows[idx].pin_hash = hashCashierPin(rawPin, nextSalt, outletId);
          }
          rows[idx].updated_at = nowIso;
          writeAllRows(ss, "CashierPins", rows);
          if (rawPin || !toBool(rows[idx].is_active, false)) {
            revokeSessionsByPinId(ss, existingPinId);
          }
          appendAudit(ss, adminSess.email, "UPDATE", "CashierPins:" + existingPinId, "SUCCESS", outletId + " / " + staffName);
          return ok({ item: sanitizeCashierPin(rows[idx]) });
        }

        if (hasDuplicateActiveCashierPin(rows, outletId, rawPin, "")) {
          return fail(409, "PIN sudah digunakan oleh staf lain di cabang ini");
        }
        const salt = randomHex(16);
        const pinHash = hashCashierPin(rawPin, salt, outletId);
        const isActive = body.is_active !== undefined ? toBool(body.is_active, true) : true;
        const item = {
          pin_id: uniqueId("PIN"),
          outlet_id: outletId,
          staff_name: staffName,
          pin_hash: pinHash,
          pin_salt: salt,
          is_active: isActive,
          created_at: nowIso,
          updated_at: nowIso,
        };
        rows.unshift(item);
        writeAllRows(ss, "CashierPins", rows);
        appendAudit(ss, adminSess.email, "CREATE", "CashierPins:" + item.pin_id, "SUCCESS", outletId + " / " + staffName);
        return ok({ item: sanitizeCashierPin(item) });
      });
    }

    if (endpoint.indexOf("/admin/cashier-pins/") === 0) {
      if (!isOwner) return fail(403, "Akses ditolak");
      const pinId = safeDecodeSegment(endpoint.slice("/admin/cashier-pins/".length));
      if (!pinId) return fail(400, "ID PIN tidak valid");

      if (method === "PUT") {
        return withLock(function () {
          const rows = readRows(ss, "CashierPins");
          const idx = rows.findIndex(function (r) {
            return String(r.pin_id || "") === pinId;
          });
          if (idx < 0) return fail(404, "PIN kasir tidak ditemukan");

          let mustRevoke = false;
          if (body.staff_name !== undefined) {
            const sn = String(body.staff_name || "").trim().slice(0, 80);
            if (sn.length < 2) return fail(400, "Nama staf kasir minimal 2 karakter");
            rows[idx].staff_name = sn;
          }
          if (body.is_active !== undefined) {
            const nextActive = toBool(body.is_active, false);
            rows[idx].is_active = nextActive;
            if (!nextActive) mustRevoke = true;
          }
          if (body.pin !== undefined && String(body.pin || "").trim() !== "") {
            const newPin = String(body.pin).trim();
            if (!/^\d{4,6}$/.test(newPin)) return fail(400, "PIN kasir wajib 4-6 digit angka");
            if (!getTokenSecret()) return fail(500, "Konfigurasi keamanan server belum lengkap");
            if (hasDuplicateActiveCashierPin(rows, rows[idx].outlet_id, newPin, pinId)) {
              return fail(409, "PIN sudah digunakan oleh staf lain di cabang ini");
            }
            const nextSalt = randomHex(16);
            rows[idx].pin_salt = nextSalt;
            rows[idx].pin_hash = hashCashierPin(newPin, nextSalt, rows[idx].outlet_id);
            mustRevoke = true;
          }
          rows[idx].updated_at = new Date().toISOString();
          writeAllRows(ss, "CashierPins", rows);
          if (mustRevoke) {
            revokeSessionsByPinId(ss, pinId);
          } else if (toBool(rows[idx].is_active, false)) {
            CacheService.getScriptCache().remove("revoked_pin_" + pinId);
          }
          appendAudit(
            ss,
            adminSess.email,
            "UPDATE",
            "CashierPins:" + pinId,
            "SUCCESS",
            "is_active=" + String(rows[idx].is_active)
          );
          return ok({ item: sanitizeCashierPin(rows[idx]) });
        });
      }

      if (method === "DELETE") {
        return withLock(function () {
          const rows = readRows(ss, "CashierPins");
          const idx = rows.findIndex(function (r) {
            return String(r.pin_id || "") === pinId;
          });
          if (idx < 0) return fail(404, "PIN kasir tidak ditemukan");
          rows.splice(idx, 1);
          writeAllRows(ss, "CashierPins", rows);
          revokeSessionsByPinId(ss, pinId);
          appendAudit(ss, adminSess.email, "DELETE", "CashierPins:" + pinId, "SUCCESS", pinId);
          return ok({});
        });
      }
    }

    /* ---- Owner Backup (Owner Only) ---- */

    if (endpoint === "/backup" && method === "GET") {
      if (!isOwner) return fail(403, "Akses ditolak");
      const dump = {};
      const sheetNames = Object.keys(SHEET_SCHEMAS).filter(function (name) {
        return name !== "Sessions" && name !== "CashierPins";
      });
      const cachedVouchers = readRows(ss, "Vouchers");
      const backupVoucherIndex = buildVoucherIndex(cachedVouchers);
      sheetNames.forEach(function (s) {
        if (s === "AdminAuth") {
          dump[s] = readRows(ss, s).map(sanitizeAdmin);
        } else if (s === "Users") {
          dump[s] = readRows(ss, s).map(sanitizeUser);
        } else if (s === "Products") {
          dump[s] = readRows(ss, s).map(formatProductOut);
        } else if (s === "Schedules") {
          dump[s] = readRows(ss, s).map(formatScheduleOut);
        } else if (s === "Announcements") {
          dump[s] = readRows(ss, s).map(function (a) {
            return formatAnnouncementAdminOut(a, lookupVoucherInIndex(backupVoucherIndex, a));
          });
        } else if (s === "Vouchers") {
          dump[s] = cachedVouchers.map(formatVoucherOut);
        } else if (s === "Transactions") {
          dump[s] = readRows(ss, s).map(formatTransactionOut);
        } else if (s === "AuditLog") {
          dump[s] = readRows(ss, s).map(formatAuditOut);
        } else {
          dump[s] = readRows(ss, s);
        }
      });
      withLock(function () {
        appendAudit(
          ss,
          adminSess.email,
          "BACKUP",
          "AllSheets",
          "SUCCESS",
          "Export backup " + sheetNames.length + " sheet"
        );
        return null;
      });
      return ok({ dump: dump, generated_at: new Date().toISOString() });
    }

    return fail(404, "Endpoint not found");
  } catch (err) {
    logInternalError("doPost", err);
    return fail(500, "Terjadi kesalahan pada server");
  }
}

