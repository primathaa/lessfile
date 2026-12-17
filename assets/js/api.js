import { DEFAULT_CONFIG, getApiBase, setApiBaseOverride } from "./config.js";
import { parseMenuText } from "../../js/parser.js";

// Pure-JS SHA-256 fallback so hashing works on non-HTTPS LAN origins where crypto.subtle is unavailable.
function sha256PureJs(ascii) {
  function rightRotate(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = "";
  const words = [];
  const asciiBitLength = ascii.length * 8;
  let hash = [];
  const k = [];
  let primeCounter = 0;

  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  ascii += "\x80";
  while ((ascii.length % 64) - 56) ascii += "\x00";
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash;
    hash = hash.slice(0, 8);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? "0" : "") + b.toString(16);
    }
  }
  return result;
}

export async function hashPassword(plain) {
  const text = unescape(encodeURIComponent(String(plain || "")));
  if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
    try {
      const data = new TextEncoder().encode(String(plain || ""));
      const buf = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch (_) {
      return sha256PureJs(text);
    }
  }
  return sha256PureJs(text);
}

function getSessionToken() {
  try {
    const raw = localStorage.getItem(DEFAULT_CONFIG.SESSION_STORAGE_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw);
    return parsed?.token || "";
  } catch (_) {
    return "";
  }
}

function getSessionAdminEmail() {
  try {
    const raw = localStorage.getItem(DEFAULT_CONFIG.SESSION_STORAGE_KEY);
    if (!raw) return "system";
    const parsed = JSON.parse(raw);
    return parsed?.admin?.email || "system";
  } catch (_) {
    return "system";
  }
}

function isoDateOffset(daysOffset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

function isoTimestampOffset(daysOffset = 0, hour = 12) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  d.setHours(hour, 15, 0, 0);
  return d.toISOString();
}

// FIFO 1 req/sec rate limiter for remote Google Sheets / Apps Script HTTP calls
let rateQueue = Promise.resolve();
let lastRequestAt = 0;

function enqueueRateLimited(fn) {
  const run = rateQueue.then(async () => {
    const waitMs = Math.max(0, DEFAULT_CONFIG.RATE_LIMIT_MS - (Date.now() - lastRequestAt));
    if (waitMs > 0) {
      await new Promise((res) => setTimeout(res, waitMs));
    }
    lastRequestAt = Date.now();
    return fn();
  });
  rateQueue = run.catch(() => {});
  return run;
}

async function fetchWithRetry(url, options) {
  const delays = DEFAULT_CONFIG.RETRY_DELAYS_MS;
  let lastErr;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const res = await enqueueRateLimited(() => fetch(url, options));
      if (res.status === 429 || res.status >= 500) {
        throw { code: res.status, message: "Gagal koneksi ke database, coba lagi" };
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || (data && data.error)) {
        throw {
          code: data?.code || res.status || 400,
          message: data?.message || data?.error || "Permintaan gagal",
        };
      }
      return data;
    } catch (err) {
      lastErr = err;
      const isRetryable =
        err instanceof TypeError ||
        err?.code === 429 ||
        (typeof err?.code === "number" && err.code >= 500);
      if (isRetryable && attempt < delays.length) {
        await new Promise((res) => setTimeout(res, delays[attempt]));
        continue;
      }
      break;
    }
  }
  throw {
    code: lastErr?.code || "NETWORK_ERROR",
    message: lastErr?.message || "Gagal koneksi ke database, coba lagi",
  };
}

class LocalSheetAdapter {
  constructor() {
    this._initPromise = null;
  }

  _readDb() {
    try {
      const raw = localStorage.getItem(DEFAULT_CONFIG.DB_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  _writeDb(db) {
    localStorage.setItem(DEFAULT_CONFIG.DB_STORAGE_KEY, JSON.stringify(db));
  }

  async _seedProductsFromMenuFile() {
    try {
      const menuUrl = new URL("../../data/lessfilemenu.txt", import.meta.url).href;
      const res = await fetch(menuUrl);
      if (!res.ok) return [];
      const text = await res.text();
      const categories = parseMenuText(text);
      const rows = [];
      let seq = 1;
      for (const cat of categories) {
        for (const item of cat.items) {
          for (const variant of item.variants) {
            rows.push({
              id: `PRD-${String(seq++).padStart(3, "0")}`,
              code: variant.menu_code,
              name: item.name,
              category: cat.name,
              variant: variant.variant_name || "Regular",
              price: Number(variant.price_idr) || 0,
              stock: 50,
              status: "Aktif",
              updated_at: new Date().toISOString(),
            });
          }
        }
      }
      return rows;
    } catch (_) {
      return [];
    }
  }

  async _createInitialDb() {
    const defaultPwdHash = await hashPassword("lessfille2026");
    const products = await this._seedProductsFromMenuFile();
    return {
      AdminAuth: [
        {
          id: "ADM-001",
          email: "admin@lessfille.com",
          name: "Admin LessFille Solo",
          password_hash: defaultPwdHash,
          role: "owner",
          updated_at: new Date().toISOString(),
        },
      ],
      Products: products,
      Transactions: [
        {
          id: "TX-1001",
          timestamp: isoTimestampOffset(-5, 11),
          user_name: "Budi Santoso",
          user_email: "budi.solo@gmail.com",
          description: "Brown Melt Burger (Upgrade Paket +4K) x2 — Cabang Colomadu",
          category: "Penjualan Menu",
          type: "IN",
          amount: 60000,
          status: "Selesai",
          branch: "LessFille 1 – Colomadu",
        },
        {
          id: "TX-1002",
          timestamp: isoTimestampOffset(-4, 14),
          user_name: "Siti Rahmawati",
          user_email: "siti.ums@gmail.com",
          description: "LessFille Reguler Mentai Spicy x2 — Cabang Kartasura",
          category: "Penjualan Menu",
          type: "IN",
          amount: 62000,
          status: "Selesai",
          branch: "LessFille 2 – Kartasura",
        },
        {
          id: "TX-1003",
          timestamp: isoTimestampOffset(-3, 9),
          user_name: "Admin LessFille Solo",
          user_email: "admin@lessfille.com",
          description: "Belanja Bahan Ayam Fillet & Minyak Goreng",
          category: "Belanja Bahan",
          type: "OUT",
          amount: 450000,
          status: "Selesai",
          branch: "LessFille 1 – Colomadu",
        },
        {
          id: "TX-1004",
          timestamp: isoTimestampOffset(-2, 17),
          user_name: "Rizky Pratama",
          user_email: "rizky.solo@gmail.com",
          description: "LessFille Ekonomis Hot Magma Spicy x3, Es Teh x3",
          category: "Penjualan Menu",
          type: "IN",
          amount: 90000,
          status: "Selesai",
          branch: "LessFille 3 – Baturan",
        },
        {
          id: "TX-1005",
          timestamp: isoTimestampOffset(-1, 13),
          user_name: "Nadia Putri",
          user_email: "nadia@gmail.com",
          description: "Creamy Mentai Burger x2, Bayam Goreng x2",
          category: "Penjualan Menu",
          type: "IN",
          amount: 56000,
          status: "Selesai",
          branch: "LessFille 2 – Kartasura",
        },
        {
          id: "TX-1006",
          timestamp: isoTimestampOffset(0, 11),
          user_name: "Budi Santoso",
          user_email: "budi.solo@gmail.com",
          description: "LessFille Reguler Nashville Spicy x1, Saus Keju x1",
          category: "Penjualan Menu",
          type: "IN",
          amount: 34000,
          status: "Proses",
          branch: "LessFille 1 – Colomadu",
        },
      ],
      Schedules: [
        {
          id: "SHF-001",
          date: isoDateOffset(0),
          shift: "Pagi",
          start_time: "09:00",
          end_time: "15:00",
          duration_hours: 6,
          staff: "Andi & Rina",
          branch: "LessFille 1 – Colomadu",
          active: true,
        },
        {
          id: "SHF-002",
          date: isoDateOffset(0),
          shift: "Siang",
          start_time: "14:00",
          end_time: "21:00",
          duration_hours: 7,
          staff: "Fajar & Dewi",
          branch: "LessFille 2 – Kartasura",
          active: true,
        },
        {
          id: "SHF-003",
          date: isoDateOffset(1),
          shift: "Malam",
          start_time: "15:00",
          end_time: "22:00",
          duration_hours: 7,
          staff: "Bagus & Tika",
          branch: "LessFille 3 – Baturan",
          active: true,
        },
      ],
      Users: [
        {
          id: "USR-001",
          name: "Budi Santoso",
          email: "budi.solo@gmail.com",
          phone: "081234567890",
          address: "Jl. Adi Sumarmo No. 18, Colomadu",
          branch: "LessFille 1 – Colomadu",
          status: "Aktif",
          last_login: isoTimestampOffset(0, 11),
        },
        {
          id: "USR-002",
          name: "Siti Rahmawati",
          email: "siti.ums@gmail.com",
          phone: "085712349876",
          address: "Makamhaji, Kartasura, Sukoharjo",
          branch: "LessFille 2 – Kartasura",
          status: "Aktif",
          last_login: isoTimestampOffset(-1, 15),
        },
        {
          id: "USR-003",
          name: "Rizky Pratama",
          email: "rizky.solo@gmail.com",
          phone: "089611223344",
          address: "Baturan Raya, Colomadu",
          branch: "LessFille 3 – Baturan",
          status: "Aktif",
          last_login: isoTimestampOffset(-2, 17),
        },
      ],
      Settings: {
        store_name: "Chicken LessFille Solo",
        maintenance_mode: "false",
        maintenance_message: "Situs sedang dalam pemeliharaan. Terima kasih atas pengertiannya.",
        notif_new_tx: "true",
        notif_low_stock: "true",
        low_stock_threshold: "10",
        notif_shift: "true",
      },
      AuditLog: [
        {
          id: "AUD-001",
          timestamp: new Date().toISOString(),
          admin: "system",
          action: "INIT",
          target: "Database",
          status: "SUCCESS",
          details: "Inisialisasi sheet awal Chicken LessFille Solo",
        },
      ],
    };
  }

  async ensureDb() {
    const existing = this._readDb();
    if (existing && existing.AdminAuth && existing.Settings) {
      return existing;
    }
    if (!this._initPromise) {
      this._initPromise = this._createInitialDb().then((db) => {
        this._writeDb(db);
        this._initPromise = null;
        return db;
      });
    }
    return this._initPromise;
  }

  async _appendAudit(db, action, target, status, details = "") {
    db.AuditLog = db.AuditLog || [];
    db.AuditLog.unshift({
      id: `AUD-${Date.now().toString().slice(-6)}`,
      timestamp: new Date().toISOString(),
      admin: getSessionAdminEmail(),
      action,
      target,
      status,
      details,
    });
    if (db.AuditLog.length > 500) db.AuditLog.length = 500;
  }

  async handle(endpoint, { method = "GET", body = null } = {}) {
    const db = await this.ensureDb();

    // Auth
    if (endpoint === "/auth/login" && method === "POST") {
      const email = String(body?.email || "").trim().toLowerCase();
      const pwdHash = await hashPassword(body?.password || "");
      const admin = (db.AdminAuth || []).find(
        (a) => a.email.toLowerCase() === email && a.password_hash === pwdHash
      );
      if (!admin) {
        throw { code: 401, message: "Email atau password salah" };
      }
      const token = `lf_${btoa(`${admin.email}:${Date.now()}`).replace(/=/g, "")}`;
      await this._appendAudit(db, "LOGIN", "AdminAuth", "SUCCESS", `Login ${admin.email}`);
      this._writeDb(db);
      return {
        token,
        admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      };
    }

    if (endpoint === "/auth/profile" && method === "PUT") {
      const admin = db.AdminAuth[0];
      if (!admin) throw { code: 404, message: "Admin tidak ditemukan" };
      admin.name = String(body?.name || admin.name).trim();
      admin.email = String(body?.email || admin.email).trim().toLowerCase();
      admin.updated_at = new Date().toISOString();
      await this._appendAudit(db, "UPDATE", "AdminAuth", "SUCCESS", `Update profil ${admin.email}`);
      this._writeDb(db);
      return { admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role } };
    }

    if (endpoint === "/auth/password" && method === "PUT") {
      const admin = db.AdminAuth[0];
      const oldHash = await hashPassword(body?.oldPassword || "");
      if (!admin || admin.password_hash !== oldHash) {
        throw { code: 400, message: "Password lama tidak sesuai" };
      }
      admin.password_hash = await hashPassword(body?.newPassword || "");
      admin.updated_at = new Date().toISOString();
      await this._appendAudit(db, "UPDATE", "AdminAuth", "SUCCESS", "Ubah password admin");
      this._writeDb(db);
      return { ok: true };
    }

    // Init Sheet
    if (endpoint === "/sheets/init" && method === "POST") {
      const sheetName = body?.sheet;
      if (sheetName === "Products" && (!db.Products || db.Products.length === 0)) {
        db.Products = await this._seedProductsFromMenuFile();
      } else if (!db[sheetName]) {
        db[sheetName] = [];
      }
      await this._appendAudit(db, "INIT", sheetName || "All", "SUCCESS", `Inisialisasi sheet ${sheetName}`);
      this._writeDb(db);
      return { ok: true };
    }

    // Products
    if (endpoint === "/products" && method === "GET") {
      return { items: db.Products || [] };
    }
    if (endpoint === "/products" && method === "POST") {
      const item = {
        id: `PRD-${Date.now().toString().slice(-5)}`,
        code: String(body?.code || "").trim(),
        name: String(body?.name || "").trim(),
        category: String(body?.category || "LESSFILLE ALACARTE").trim(),
        variant: String(body?.variant || "Regular").trim(),
        price: Number(body?.price) || 0,
        stock: Number(body?.stock) || 0,
        status: body?.status || "Aktif",
        updated_at: new Date().toISOString(),
      };
      db.Products.unshift(item);
      await this._appendAudit(db, "CREATE", `Products:${item.code || item.name}`, "SUCCESS", item.name);
      this._writeDb(db);
      return { item };
    }
    if (endpoint === "/products/bulk" && method === "POST") {
      const incoming = Array.isArray(body?.items) ? body.items : [];
      for (const row of incoming) {
        const idx = db.Products.findIndex((p) => p.code && row.code && p.code === row.code);
        if (idx >= 0) {
          db.Products[idx] = { ...db.Products[idx], ...row, updated_at: new Date().toISOString() };
        } else {
          db.Products.unshift({
            id: `PRD-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
            ...row,
            updated_at: new Date().toISOString(),
          });
        }
      }
      await this._appendAudit(db, "CREATE", "Products:CSV", "SUCCESS", `Import ${incoming.length} barang`);
      this._writeDb(db);
      return { count: incoming.length };
    }
    if (endpoint.startsWith("/products/") && method === "PUT") {
      const id = endpoint.split("/")[2];
      const idx = db.Products.findIndex((p) => p.id === id);
      if (idx === -1) throw { code: 404, message: "Barang tidak ditemukan" };
      db.Products[idx] = { ...db.Products[idx], ...body, updated_at: new Date().toISOString() };
      await this._appendAudit(db, "UPDATE", `Products:${id}`, "SUCCESS", db.Products[idx].name);
      this._writeDb(db);
      return { item: db.Products[idx] };
    }
    if (endpoint.startsWith("/products/") && method === "DELETE") {
      const id = endpoint.split("/")[2];
      const target = db.Products.find((p) => p.id === id);
      db.Products = db.Products.filter((p) => p.id !== id);
      await this._appendAudit(db, "DELETE", `Products:${id}`, "SUCCESS", target?.name || id);
      this._writeDb(db);
      return { ok: true };
    }

    // Transactions
    if (endpoint === "/transactions" && method === "GET") {
      return { items: db.Transactions || [] };
    }
    if (endpoint === "/transactions" && method === "POST") {
      const tx = {
        id: `TX-${Date.now().toString().slice(-6)}`,
        timestamp: body?.timestamp || new Date().toISOString(),
        user_name: String(body?.user_name || "Pelanggan").trim(),
        user_email: String(body?.user_email || "").trim().toLowerCase(),
        description: String(body?.description || "").trim(),
        category: String(body?.category || "Penjualan Menu").trim(),
        type: body?.type === "OUT" ? "OUT" : "IN",
        amount: Number(body?.amount) || 0,
        status: body?.status || "Proses",
        branch: body?.branch || "",
      };
      // Decrement stock if itemized order codes provided
      if (Array.isArray(body?.items)) {
        for (const orderItem of body.items) {
          const prod = db.Products.find((p) => p.code === String(orderItem.menuCode));
          if (prod) {
            prod.stock = Math.max(0, Number(prod.stock || 0) - Number(orderItem.qty || 1));
            prod.updated_at = new Date().toISOString();
          }
        }
      }
      db.Transactions.unshift(tx);
      await this._appendAudit(db, "CREATE", `Transactions:${tx.id}`, "SUCCESS", `${tx.type} Rp ${tx.amount}`);
      this._writeDb(db);
      return { item: tx };
    }
    if (endpoint.startsWith("/transactions/") && method === "PUT") {
      const id = endpoint.split("/")[2];
      const idx = db.Transactions.findIndex((t) => t.id === id);
      if (idx === -1) throw { code: 404, message: "Transaksi tidak ditemukan" };
      db.Transactions[idx] = { ...db.Transactions[idx], ...body };
      await this._appendAudit(db, "UPDATE", `Transactions:${id}`, "SUCCESS", db.Transactions[idx].status);
      this._writeDb(db);
      return { item: db.Transactions[idx] };
    }
    if (endpoint.startsWith("/transactions/") && method === "DELETE") {
      const id = endpoint.split("/")[2];
      db.Transactions = db.Transactions.filter((t) => t.id !== id);
      await this._appendAudit(db, "DELETE", `Transactions:${id}`, "SUCCESS", id);
      this._writeDb(db);
      return { ok: true };
    }

    // Schedules
    if (endpoint === "/schedules" && method === "GET") {
      return { items: db.Schedules || [] };
    }
    if (endpoint === "/schedules" && method === "POST") {
      const item = {
        id: `SHF-${Date.now().toString().slice(-5)}`,
        date: body?.date || isoDateOffset(0),
        shift: body?.shift || "Pagi",
        start_time: body?.start_time || "09:00",
        end_time: body?.end_time || "15:00",
        duration_hours: Number(body?.duration_hours) || 6,
        staff: String(body?.staff || "").trim(),
        branch: String(body?.branch || "LessFille 1 – Colomadu").trim(),
        active: body?.active !== false,
      };
      db.Schedules.unshift(item);
      await this._appendAudit(db, "CREATE", `Schedules:${item.date}`, "SUCCESS", `${item.shift} - ${item.staff}`);
      this._writeDb(db);
      return { item };
    }
    if (endpoint.startsWith("/schedules/") && method === "PUT") {
      const id = endpoint.split("/")[2];
      const idx = db.Schedules.findIndex((s) => s.id === id);
      if (idx === -1) throw { code: 404, message: "Shift tidak ditemukan" };
      db.Schedules[idx] = { ...db.Schedules[idx], ...body };
      await this._appendAudit(db, "UPDATE", `Schedules:${id}`, "SUCCESS", db.Schedules[idx].staff);
      this._writeDb(db);
      return { item: db.Schedules[idx] };
    }
    if (endpoint.startsWith("/schedules/") && method === "DELETE") {
      const id = endpoint.split("/")[2];
      db.Schedules = db.Schedules.filter((s) => s.id !== id);
      await this._appendAudit(db, "DELETE", `Schedules:${id}`, "SUCCESS", id);
      this._writeDb(db);
      return { ok: true };
    }

    // Users
    if (endpoint === "/users" && method === "GET") {
      return { items: db.Users || [] };
    }
    if (endpoint === "/users" && method === "POST") {
      const email = String(body?.email || "").trim().toLowerCase();
      const name = String(body?.name || "").trim();
      const idx = db.Users.findIndex(
        (u) => (email && u.email.toLowerCase() === email) || (!email && u.name.toLowerCase() === name.toLowerCase())
      );
      if (idx >= 0) {
        if (db.Users[idx].status === "Blocked") {
          throw { code: 403, message: "Akun user sedang dinonaktifkan (Blocked)" };
        }
        db.Users[idx] = {
          ...db.Users[idx],
          name: name || db.Users[idx].name,
          phone: body?.phone ?? db.Users[idx].phone,
          address: body?.address ?? db.Users[idx].address,
          branch: body?.branch ?? db.Users[idx].branch,
          last_login: new Date().toISOString(),
        };
        this._writeDb(db);
        return { item: db.Users[idx] };
      }
      const user = {
        id: `USR-${Date.now().toString().slice(-5)}`,
        name: name || "Pelanggan",
        email: email || `guest-${Date.now().toString().slice(-4)}@lessfille.local`,
        phone: String(body?.phone || "").trim(),
        address: String(body?.address || "").trim(),
        branch: String(body?.branch || "").trim(),
        status: "Aktif",
        last_login: new Date().toISOString(),
      };
      db.Users.unshift(user);
      await this._appendAudit(db, "CREATE", `Users:${user.email}`, "SUCCESS", user.name);
      this._writeDb(db);
      return { item: user };
    }
    if (endpoint.startsWith("/users/") && method === "PUT") {
      const id = endpoint.split("/")[2];
      const idx = db.Users.findIndex((u) => u.id === id);
      if (idx === -1) throw { code: 404, message: "User tidak ditemukan" };
      db.Users[idx] = { ...db.Users[idx], ...body };
      await this._appendAudit(db, "UPDATE", `Users:${id}`, "SUCCESS", `Status: ${db.Users[idx].status}`);
      this._writeDb(db);
      return { item: db.Users[idx] };
    }

    // Settings
    if (endpoint === "/settings" && method === "GET") {
      return { settings: db.Settings || {} };
    }
    if (endpoint === "/settings" && method === "PUT") {
      db.Settings = { ...db.Settings, ...body };
      await this._appendAudit(db, "SETTINGS", "Settings", "SUCCESS", "Pengaturan sistem diperbarui");
      this._writeDb(db);
      return { settings: db.Settings };
    }

    // Reset Data
    if (endpoint === "/reset" && method === "POST") {
      if (body?.confirm !== "RESET") {
        throw { code: 400, message: "Konfirmasi RESET tidak valid" };
      }
      const fresh = await this._createInitialDb();
      fresh.AdminAuth = db.AdminAuth;
      fresh.AuditLog = [
        {
          id: `AUD-${Date.now().toString().slice(-6)}`,
          timestamp: new Date().toISOString(),
          admin: getSessionAdminEmail(),
          action: "RESET",
          target: "AllSheets",
          status: "SUCCESS",
          details: "Hard reset seluruh data operasional",
        },
      ];
      this._writeDb(fresh);
      return { ok: true };
    }

    // Audit Log
    if (endpoint === "/audit" && method === "GET") {
      return { items: db.AuditLog || [] };
    }
    if (endpoint === "/audit" && method === "POST") {
      await this._appendAudit(db, body?.action || "INFO", body?.target || "-", body?.status || "SUCCESS", body?.details || "");
      this._writeDb(db);
      return { ok: true };
    }

    // Backup Export
    if (endpoint === "/backup" && method === "GET") {
      return { dump: db };
    }

    throw { code: 404, message: `Endpoint tidak dikenali: ${endpoint}` };
  }
}

const localAdapter = new LocalSheetAdapter();

export async function request(endpoint, { method = "GET", body = null, token = null } = {}) {
  const apiBase = getApiBase();
  const activeToken = token || getSessionToken();

  if (!apiBase) {
    return localAdapter.handle(endpoint, { method, body });
  }

  // Google Apps Script Web Apps reject OPTIONS preflight; use text/plain POST envelope for script.google.com
  if (apiBase.includes("script.google.com")) {
    return fetchWithRetry(apiBase, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ endpoint, method, token: activeToken, body }),
    });
  }

  const headers = { "Content-Type": "application/json" };
  if (activeToken) headers.Authorization = `Bearer ${activeToken}`;
  const url = `${apiBase.replace(/\/$/, "")}${endpoint}`;
  return fetchWithRetry(url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
}

export const api = {
  getConnectionMode() {
    return getApiBase() ? "Google Sheets API" : "Local Sheet Storage";
  },
  getApiBase,
  setApiBase: setApiBaseOverride,
  async testConnection(url) {
    const prev = getApiBase();
    try {
      setApiBaseOverride(url);
      const res = await request("/settings", { method: "GET" });
      return { ok: true, res };
    } catch (err) {
      setApiBaseOverride(prev);
      throw err;
    }
  },
  async syncLocalToRemote() {
    const db = await localAdapter.ensureDb();
    return request("/sync/import", { method: "POST", body: { dump: db } });
  },
  initSheet: (sheet) => request("/sheets/init", { method: "POST", body: { sheet } }),
  login: (email, password) => request("/auth/login", { method: "POST", body: { email, password } }),
  updateAdminProfile: (data) => request("/auth/profile", { method: "PUT", body: data }),
  changeAdminPassword: (oldPassword, newPassword) =>
    request("/auth/password", { method: "PUT", body: { oldPassword, newPassword } }),

  getProducts: () => request("/products"),
  createProduct: (item) => request("/products", { method: "POST", body: item }),
  updateProduct: (id, item) => request(`/products/${encodeURIComponent(id)}`, { method: "PUT", body: item }),
  deleteProduct: (id) => request(`/products/${encodeURIComponent(id)}`, { method: "DELETE" }),
  bulkUpsertProducts: (items) => request("/products/bulk", { method: "POST", body: { items } }),

  getTransactions: () => request("/transactions"),
  createTransaction: (tx) => request("/transactions", { method: "POST", body: tx }),
  updateTransaction: (id, patch) =>
    request(`/transactions/${encodeURIComponent(id)}`, { method: "PUT", body: patch }),
  deleteTransaction: (id) => request(`/transactions/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getSchedules: () => request("/schedules"),
  createSchedule: (s) => request("/schedules", { method: "POST", body: s }),
  updateSchedule: (id, s) => request(`/schedules/${encodeURIComponent(id)}`, { method: "PUT", body: s }),
  deleteSchedule: (id) => request(`/schedules/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getUsers: () => request("/users"),
  upsertUser: (u) => request("/users", { method: "POST", body: u }),
  updateUserStatus: (id, status) =>
    request(`/users/${encodeURIComponent(id)}`, { method: "PUT", body: { status } }),

  getSettings: () => request("/settings"),
  updateSettings: (patch) => request("/settings", { method: "PUT", body: patch }),
  exportAllBackup: () => request("/backup"),
  resetAllData: (confirmText) => request("/reset", { method: "POST", body: { confirm: confirmText } }),

  getAuditLogs: () => request("/audit"),
  appendAudit: (action, target, status, details = "") =>
    request("/audit", { method: "POST", body: { action, target, status, details } }),
};
