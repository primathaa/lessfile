/**
 * Opaque-box --self-test client runtime served at /__selftest__/runtime.js.
 * Simulates the migrated Rust WASM behaviors & DOM contracts for self-testing
 * the E2E harness before M1-M3 binaries are built.
 */
export const STUB_RUNTIME_JS = `
(async function () {
  "use strict";

  // Verify streaming WASM instantiation with application/wasm MIME
  try {
    const wasmResp = fetch("/assets/wasm/lessfile_wasm_bg.wasm");
    if (WebAssembly.instantiateStreaming) {
      await WebAssembly.instantiateStreaming(wasmResp);
    } else {
      const buf = await (await wasmResp).arrayBuffer();
      await WebAssembly.instantiate(buf);
    }
    window.__wasmLoaded = true;
  } catch (e) {
    console.error("WASM init failed:", e);
    throw e;
  }

  // ---- Utilities ----
  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeCode(raw) {
    const s = String(raw ?? "").trim();
    if (/^\\d+$/.test(s) && s.length < 4) return s.padStart(4, "0");
    return s;
  }

  function localDateIso(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  async function sha256Hex(plain) {
    const bytes = new TextEncoder().encode(String(plain || ""));
    if (crypto && crypto.subtle) {
      try {
        const buf = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      } catch {}
    }
    // Minimal pure-JS fallback
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    const m = Math.pow(2, 32);
    let ascii = unescape(encodeURIComponent(String(plain || "")));
    const words = [];
    const bitLen = ascii.length * 8;
    const hash = [], k = [], comp = {};
    let pc = 0;
    for (let c = 2; pc < 64; c++) {
      if (!comp[c]) {
        for (let i = 0; i < 313; i += c) comp[i] = c;
        hash[pc] = (Math.pow(c, 0.5) * m) | 0;
        k[pc++] = (Math.pow(c, 1 / 3) * m) | 0;
      }
    }
    ascii += "\\x80";
    while ((ascii.length % 64) - 56) ascii += "\\x00";
    for (let i = 0; i < ascii.length; i++) words[i >> 2] |= ascii.charCodeAt(i) << (((3 - i) % 4) * 8);
    words[words.length] = (bitLen / m) | 0;
    words[words.length] = bitLen;
    for (let j = 0; j < words.length; ) {
      const w = words.slice(j, (j += 16));
      const old = hash.slice(0);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
        const t1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ (~e & hash[6])) + k[i] +
          (w[i] = i < 16 ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        const t2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((t1 + t2) | 0);
        hash.pop();
        hash[4] = (hash[4] + t1) | 0;
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
    }
    let out = "";
    for (let i = 0; i < 8; i++) for (let j = 3; j >= 0; j--) out += ((hash[i] >> (j * 8)) & 255).toString(16).padStart(2, "0");
    return out;
  }

  function safeLsGet(k) {
    try { return localStorage.getItem(k); } catch { return null; }
  }
  function safeLsSet(k, v) {
    try { localStorage.setItem(k, v); } catch {}
  }
  function safeLsRemove(k) {
    try { localStorage.removeItem(k); } catch {}
  }
  function safeJsonParse(raw, fallback = null) {
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  }

  function parseCsvRfc4180(text) {
    const clean = String(text || "").replace(/^\\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (clean[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ",") { row.push(field); field = ""; }
        else if (ch === "\\r") {
          if (clean[i + 1] === "\\n") i++;
          row.push(field); rows.push(row); row = []; field = "";
        } else if (ch === "\\n") {
          row.push(field); rows.push(row); row = []; field = "";
        } else {
          field += ch;
        }
      }
    }
    if (inQuotes) throw new Error("Unclosed CSV quote");
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.some((c) => c !== ""));
  }

  function toCsvRfc4180(headers, rows) {
    const esc = (v) => {
      const s = String(v ?? "");
      if (/[",\\r\\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
      return s;
    };
    return [headers.map(esc).join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\\r\\n");
  }

  function triggerDownload(filename, content, mime = "text/csv;charset=utf-8") {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---- Host-aware API Base & Persistent Cache ----
  function getApiBase() {
    const raw = (safeLsGet("lessfile_api_base") || "").trim();
    if (!raw || raw === "local") return "";
    return raw;
  }
  function baseHash(base) {
    let h = 5381;
    const s = base || "local";
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(16);
  }
  function cacheKey(resource) {
    return "lessfile_cache_v2::" + baseHash(getApiBase()) + "::" + resource;
  }
  const CACHE_TTL_MS = 60000;
  function readCache(resource) {
    const parsed = safeJsonParse(safeLsGet(cacheKey(resource)), null);
    if (!parsed || typeof parsed.ts !== "number") return null;
    if (Date.now() - parsed.ts > CACHE_TTL_MS) return null;
    return parsed.data;
  }
  function writeCache(resource, data) {
    safeLsSet(cacheKey(resource), JSON.stringify({ ts: Date.now(), data }));
  }
  function invalidateCache(...resources) {
    for (const r of resources) safeLsRemove(cacheKey(r));
  }

  const inflight = new Map();

  function getAdminSession() {
    const sess = safeJsonParse(safeLsGet("lessfile_admin_session"), null);
    if (!sess || !sess.token || !sess.admin) return null;
    return sess;
  }

  async function seedLocalDb() {
    const hash = await sha256Hex("lessfille2026");
    let menuData = null;
    try {
      const r = await fetch("/api/site-data");
      if (r.ok) menuData = await r.json();
    } catch {}
    const products = [];
    let seq = 1;
    for (const cat of menuData?.menu || []) {
      for (const item of cat.items || []) {
        for (const v of item.variants || []) {
          products.push({
            id: "PRD-" + String(seq++).padStart(3, "0"),
            code: v.menu_code,
            name: item.name,
            category: cat.name,
            variant: v.variant_name || "Regular",
            price: Number(v.price_idr) || 0,
            stock: 50,
            status: "Aktif",
            updated_at: new Date().toISOString(),
          });
        }
      }
    }
    const dayOff = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return x; };
    return {
      AdminAuth: [{ id: "ADM-001", email: "admin@lessfille.com", name: "Admin LessFille Solo", password_hash: hash, role: "owner", updated_at: new Date().toISOString() }],
      Products: products,
      Transactions: [
        { id: "TX-1001", timestamp: dayOff(-5).toISOString(), user_name: "Budi Santoso", user_email: "budi.solo@gmail.com", description: "Brown Melt Burger x2", category: "Penjualan Menu", type: "IN", amount: 60000, status: "Selesai", branch: "LessFille 1 – Colomadu" },
        { id: "TX-1002", timestamp: dayOff(-4).toISOString(), user_name: "Siti Rahmawati", user_email: "siti.ums@gmail.com", description: "LessFille Reguler Mentai Spicy x2", category: "Penjualan Menu", type: "IN", amount: 62000, status: "Selesai", branch: "LessFille 2 – Kartasura" },
        { id: "TX-1003", timestamp: dayOff(-3).toISOString(), user_name: "Admin LessFille Solo", user_email: "admin@lessfille.com", description: "Belanja Bahan Ayam Fillet & Minyak Goreng", category: "Belanja Bahan", type: "OUT", amount: 450000, status: "Selesai", branch: "LessFille 1 – Colomadu" },
        { id: "TX-1004", timestamp: dayOff(-2).toISOString(), user_name: "Rizky Pratama", user_email: "rizky.solo@gmail.com", description: "LessFille Ekonomis Hot Magma Spicy x3", category: "Penjualan Menu", type: "IN", amount: 90000, status: "Selesai", branch: "LessFille 3 – Baturan" },
        { id: "TX-1005", timestamp: dayOff(-1).toISOString(), user_name: "Nadia Putri", user_email: "nadia@gmail.com", description: "Creamy Mentai Burger x2", category: "Penjualan Menu", type: "IN", amount: 56000, status: "Selesai", branch: "LessFille 2 – Kartasura" },
        { id: "TX-1006", timestamp: dayOff(0).toISOString(), user_name: "Budi Santoso", user_email: "budi.solo@gmail.com", description: "LessFille Reguler Nashville Spicy x1", category: "Penjualan Menu", type: "IN", amount: 34000, status: "Proses", branch: "LessFille 1 – Colomadu" },
      ],
      Schedules: [
        { id: "SHF-001", date: localDateIso(dayOff(0)), shift: "Pagi", start_time: "09:00", end_time: "15:00", duration_hours: 6, staff: "Andi & Rina", branch: "LessFille 1 – Colomadu", active: true },
        { id: "SHF-002", date: localDateIso(dayOff(0)), shift: "Siang", start_time: "14:00", end_time: "21:00", duration_hours: 7, staff: "Fajar & Dewi", branch: "LessFille 2 – Kartasura", active: true },
        { id: "SHF-003", date: localDateIso(dayOff(1)), shift: "Malam", start_time: "15:00", end_time: "22:00", duration_hours: 7, staff: "Bagus & Tika", branch: "LessFille 3 – Baturan", active: true },
      ],
      Users: [
        { id: "USR-001", name: "Budi Santoso", email: "budi.solo@gmail.com", phone: "081234567890", address: "Jl. Adi Sumarmo No. 18", branch: "LessFille 1 – Colomadu", status: "Aktif", last_login: dayOff(0).toISOString() },
        { id: "USR-002", name: "Siti Rahmawati", email: "siti.ums@gmail.com", phone: "085712349876", address: "Makamhaji, Kartasura", branch: "LessFille 2 – Kartasura", status: "Aktif", last_login: dayOff(-1).toISOString() },
        { id: "USR-003", name: "Rizky Pratama", email: "rizky.solo@gmail.com", phone: "089611223344", address: "Baturan Raya, Colomadu", branch: "LessFille 3 – Baturan", status: "Aktif", last_login: dayOff(-2).toISOString() },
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
        { id: "AUD-001", timestamp: new Date().toISOString(), admin: "system", action: "INIT", target: "Database", status: "SUCCESS", details: "Inisialisasi sheet awal Chicken LessFille Solo" },
      ],
    };
  }

  async function ensureLocalDb() {
    let db = safeJsonParse(safeLsGet("lessfile_sheets_db_v1"), null);
    if (!db || !Array.isArray(db.AdminAuth) || !db.Settings) {
      db = await seedLocalDb();
      safeLsSet("lessfile_sheets_db_v1", JSON.stringify(db));
    }
    return db;
  }
  function saveLocalDb(db) {
    safeLsSet("lessfile_sheets_db_v1", JSON.stringify(db));
  }

  async function remoteCall(endpoint, method = "GET", body = null) {
    const base = getApiBase();
    if (!base) return localCall(endpoint, method, body);
    const token = getAdminSession()?.token || "";
    const maxRetries = 2;
    let lastErr;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(base, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ endpoint, method, token, body: body || {} }),
        });
        if (res.status === 429 || res.status >= 500) {
          throw { code: res.status, message: "Server error " + res.status };
        }
        const data = await res.json();
        if (data && data.error) {
          throw { code: data.code || 400, message: data.error };
        }
        return data;
      } catch (err) {
        lastErr = err;
        if ((err?.code === 429 || (typeof err?.code === "number" && err.code >= 500)) && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 100));
          continue;
        }
        break;
      }
    }
    throw lastErr;
  }

  async function localCall(endpoint, method = "GET", body = null) {
    const db = await ensureLocalDb();
    const m = method.toUpperCase();
    const token = getAdminSession()?.token || "";
    const adminEmail = getAdminSession()?.admin?.email || "admin@lessfille.com";
    const audit = (action, target, status, details) => {
      db.AuditLog.unshift({ id: "AUD-" + String(Date.now()).slice(-6), timestamp: new Date().toISOString(), admin: adminEmail, action, target, status, details });
      db.AuditLog = db.AuditLog.slice(0, 500);
    };

    if (endpoint === "/auth/login" && m === "POST") {
      const email = String(body?.email || "").trim().toLowerCase();
      const hash = await sha256Hex(String(body?.password || ""));
      const admin = db.AdminAuth.find((a) => a.email.toLowerCase() === email && a.password_hash === hash);
      if (!admin) throw { code: 401, message: "Email atau password salah" };
      const tok = "lf_" + btoa(admin.email + ":" + Date.now()).replace(/=+$/, "");
      audit("LOGIN", "AdminAuth", "SUCCESS", "Login " + admin.email);
      saveLocalDb(db);
      return { token: tok, admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role } };
    }
    if (endpoint === "/products" && m === "GET") return { items: db.Products };
    if (endpoint === "/settings" && m === "GET") return { settings: db.Settings };
    if (endpoint === "/transactions" && m === "GET") return { items: db.Transactions };
    if (endpoint === "/transactions" && m === "POST") {
      const tx = {
        id: "TX-" + String(Date.now()).slice(-6),
        timestamp: body.timestamp || new Date().toISOString(),
        user_name: body.user_name || "Pelanggan",
        user_email: String(body.user_email || "").toLowerCase(),
        description: body.description || "",
        category: body.category || "Penjualan Menu",
        type: body.type === "OUT" ? "OUT" : "IN",
        amount: Number(body.amount) || 0,
        status: body.status || "Proses",
        branch: body.branch || "",
      };
      if (Array.isArray(body.items)) {
        for (const it of body.items) {
          const tc = normalizeCode(it.menuCode);
          const p = db.Products.find((x) => normalizeCode(x.code) === tc);
          if (p) { p.stock = Math.max(0, Number(p.stock || 0) - Number(it.qty || 1)); p.updated_at = new Date().toISOString(); }
        }
      }
      db.Transactions.unshift(tx);
      audit("CREATE", "Transactions:" + tx.id, "SUCCESS", tx.type + " Rp " + tx.amount);
      saveLocalDb(db);
      return { item: tx };
    }
    if (endpoint === "/users" && m === "POST") {
      const email = String(body?.email || "").trim().toLowerCase();
      const idx = db.Users.findIndex((u) => email && u.email.toLowerCase() === email);
      if (idx >= 0) {
        if (db.Users[idx].status === "Blocked") throw { code: 403, message: "Akun user diblokir" };
        db.Users[idx].name = body.name || db.Users[idx].name;
        if (body.phone !== undefined) db.Users[idx].phone = body.phone;
        if (body.address !== undefined) db.Users[idx].address = body.address;
        if (body.branch !== undefined) db.Users[idx].branch = body.branch;
        db.Users[idx].last_login = new Date().toISOString();
        saveLocalDb(db);
        return { item: db.Users[idx] };
      }
      const u = {
        id: "USR-" + String(Date.now()).slice(-5),
        name: body.name || "Pelanggan",
        email: email || "guest-" + Date.now() + "@lessfille.local",
        phone: body.phone || "",
        address: body.address || "",
        branch: body.branch || "",
        status: "Aktif",
        last_login: new Date().toISOString(),
      };
      db.Users.unshift(u);
      saveLocalDb(db);
      return { item: u };
    }

    if (!token && !endpoint.startsWith("/auth/")) {
      // Allow local reads for admin views when session exists; otherwise 401 on GET /users
      if (endpoint === "/users" && m === "GET") {
        // LocalSheetAdapter allows GET /users or returns db.Users
        return { items: db.Users };
      }
    }

    if (endpoint === "/products" && m === "POST") {
      const item = { id: "PRD-" + String(Date.now()).slice(-5), updated_at: new Date().toISOString(), ...body };
      db.Products.unshift(item);
      audit("CREATE", "Products:" + item.code, "SUCCESS", item.name);
      saveLocalDb(db);
      return { item };
    }
    if (endpoint === "/products/bulk" && m === "POST") {
      const items = body.items || [];
      for (const it of items) {
        const idx = db.Products.findIndex((p) => p.code && it.code && normalizeCode(p.code) === normalizeCode(it.code));
        if (idx >= 0) db.Products[idx] = { ...db.Products[idx], ...it, updated_at: new Date().toISOString() };
        else db.Products.unshift({ id: "PRD-" + String(Date.now()).slice(-5) + Math.floor(Math.random()*10), updated_at: new Date().toISOString(), ...it });
      }
      saveLocalDb(db);
      return { count: items.length };
    }
    if (endpoint.startsWith("/products/")) {
      const id = decodeURIComponent(endpoint.split("/")[2]);
      if (m === "PUT") {
        const idx = db.Products.findIndex((p) => p.id === id);
        if (idx >= 0) {
          db.Products[idx] = { ...db.Products[idx], ...body, updated_at: new Date().toISOString() };
          audit("UPDATE", "Products:" + id, "SUCCESS", db.Products[idx].name);
          saveLocalDb(db);
          return { item: db.Products[idx] };
        }
      }
      if (m === "DELETE") {
        db.Products = db.Products.filter((p) => p.id !== id);
        audit("DELETE", "Products:" + id, "SUCCESS", id);
        saveLocalDb(db);
        return { ok: true };
      }
    }
    if (endpoint.startsWith("/transactions/")) {
      const id = decodeURIComponent(endpoint.split("/")[2]);
      if (m === "PUT") {
        const idx = db.Transactions.findIndex((t) => t.id === id);
        if (idx >= 0) {
          db.Transactions[idx] = { ...db.Transactions[idx], ...body };
          audit("UPDATE", "Transactions:" + id, "SUCCESS", db.Transactions[idx].status);
          saveLocalDb(db);
          return { item: db.Transactions[idx] };
        }
      }
      if (m === "DELETE") {
        db.Transactions = db.Transactions.filter((t) => t.id !== id);
        audit("DELETE", "Transactions:" + id, "SUCCESS", id);
        saveLocalDb(db);
        return { ok: true };
      }
    }
    if (endpoint === "/schedules" && m === "GET") return { items: db.Schedules };
    if (endpoint === "/schedules" && m === "POST") {
      const item = { id: "SHF-" + String(Date.now()).slice(-5), ...body };
      db.Schedules.unshift(item);
      audit("CREATE", "Schedules:" + item.date, "SUCCESS", item.staff);
      saveLocalDb(db);
      return { item };
    }
    if (endpoint.startsWith("/schedules/")) {
      const id = decodeURIComponent(endpoint.split("/")[2]);
      if (m === "PUT") {
        const idx = db.Schedules.findIndex((s) => s.id === id);
        if (idx >= 0) {
          db.Schedules[idx] = { ...db.Schedules[idx], ...body };
          audit("UPDATE", "Schedules:" + id, "SUCCESS", db.Schedules[idx].staff);
          saveLocalDb(db);
          return { item: db.Schedules[idx] };
        }
      }
      if (m === "DELETE") {
        db.Schedules = db.Schedules.filter((s) => s.id !== id);
        audit("DELETE", "Schedules:" + id, "SUCCESS", id);
        saveLocalDb(db);
        return { ok: true };
      }
    }
    if (endpoint === "/users" && m === "GET") return { items: db.Users };
    if (endpoint.startsWith("/users/") && m === "PUT") {
      const id = decodeURIComponent(endpoint.split("/")[2]);
      const idx = db.Users.findIndex((u) => u.id === id);
      if (idx >= 0) {
        db.Users[idx] = { ...db.Users[idx], ...body };
        audit("UPDATE", "Users:" + id, "SUCCESS", db.Users[idx].status);
        saveLocalDb(db);
        return { item: db.Users[idx] };
      }
    }
    if (endpoint === "/settings" && m === "PUT") {
      for (const [k, v] of Object.entries(body || {})) db.Settings[k] = String(v);
      audit("SETTINGS", "Settings", "SUCCESS", "Update settings");
      saveLocalDb(db);
      return { settings: db.Settings };
    }
    if (endpoint === "/auth/profile" && m === "PUT") {
      db.AdminAuth[0].name = body.name || db.AdminAuth[0].name;
      db.AdminAuth[0].email = String(body.email || db.AdminAuth[0].email).toLowerCase();
      audit("UPDATE", "AdminAuth", "SUCCESS", "Update profil");
      saveLocalDb(db);
      return { admin: db.AdminAuth[0] };
    }
    if (endpoint === "/auth/password" && m === "PUT") {
      const oldH = await sha256Hex(String(body.oldPassword || ""));
      if (db.AdminAuth[0].password_hash !== oldH) throw { code: 400, message: "Password lama tidak sesuai" };
      db.AdminAuth[0].password_hash = await sha256Hex(String(body.newPassword || ""));
      audit("UPDATE", "AdminAuth", "SUCCESS", "Ubah password");
      saveLocalDb(db);
      return { ok: true };
    }
    if (endpoint === "/audit" && m === "GET") return { items: db.AuditLog };
    if (endpoint === "/audit" && m === "POST") {
      audit(body.action || "INFO", body.target || "-", body.status || "SUCCESS", body.details || "");
      saveLocalDb(db);
      return { ok: true };
    }
    if (endpoint === "/backup" && m === "GET") return { dump: db };
    if (endpoint === "/reset" && m === "POST") {
      if (body?.confirm !== "RESET") throw { code: 400, message: "Invalid confirm" };
      db.Products = []; db.Transactions = []; db.Schedules = []; db.Users = []; db.AuditLog = [];
      audit("RESET", "AllSheets", "SUCCESS", "Hard reset data");
      saveLocalDb(db);
      return { ok: true };
    }
    if (endpoint === "/sync/import" && m === "POST") return { ok: true };
    throw { code: 404, message: "Endpoint not found" };
  }

  async function apiCached(resource, endpoint) {
    const cached = readCache(resource);
    if (cached !== null) return cached;
    const key = cacheKey(resource);
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      try {
        const res = await remoteCall(endpoint, "GET");
        writeCache(resource, res);
        return res;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, p);
    return p;
  }

  async function getSiteDataCached(url = "/api/site-data") {
    const resource = url === "/api/branches" ? "branches_data" : "site_data";
    const cached = readCache(resource);
    if (cached !== null) return cached;
    const key = cacheKey(resource);
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      try {
        const r = await fetch(url);
        const data = await r.json();
        writeCache(resource, data);
        return data;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, p);
    return p;
  }

  const api = {
    getProducts: () => apiCached("products", "/products"),
    getSettings: () => apiCached("settings", "/settings"),
    getTransactions: () => apiCached("transactions", "/transactions"),
    getSchedules: () => apiCached("schedules", "/schedules"),
    getUsers: () => apiCached("users", "/users"),
    getAudit: () => apiCached("audit", "/audit"),
    login: (email, password) => remoteCall("/auth/login", "POST", { email, password }),
    createTransaction: async (body) => {
      const res = await remoteCall("/transactions", "POST", body);
      invalidateCache("transactions", "products", "audit");
      return res;
    },
    upsertUser: async (body) => {
      const res = await remoteCall("/users", "POST", body);
      invalidateCache("users");
      return res;
    },
    createProduct: async (body) => {
      const res = await remoteCall("/products", "POST", body);
      invalidateCache("products", "audit");
      return res;
    },
    bulkUpsertProducts: async (items) => {
      const res = await remoteCall("/products/bulk", "POST", { items });
      invalidateCache("products");
      return res;
    },
    updateProduct: async (id, body) => {
      const res = await remoteCall("/products/" + encodeURIComponent(id), "PUT", body);
      invalidateCache("products", "audit");
      return res;
    },
    deleteProduct: async (id) => {
      const res = await remoteCall("/products/" + encodeURIComponent(id), "DELETE");
      invalidateCache("products", "audit");
      return res;
    },
    updateTransaction: async (id, body) => {
      const res = await remoteCall("/transactions/" + encodeURIComponent(id), "PUT", body);
      invalidateCache("transactions", "audit");
      return res;
    },
    deleteTransaction: async (id) => {
      const res = await remoteCall("/transactions/" + encodeURIComponent(id), "DELETE");
      invalidateCache("transactions", "audit");
      return res;
    },
    createSchedule: async (body) => {
      const res = await remoteCall("/schedules", "POST", body);
      invalidateCache("schedules", "audit");
      return res;
    },
    updateSchedule: async (id, body) => {
      const res = await remoteCall("/schedules/" + encodeURIComponent(id), "PUT", body);
      invalidateCache("schedules", "audit");
      return res;
    },
    deleteSchedule: async (id) => {
      const res = await remoteCall("/schedules/" + encodeURIComponent(id), "DELETE");
      invalidateCache("schedules", "audit");
      return res;
    },
    updateUser: async (id, body) => {
      const res = await remoteCall("/users/" + encodeURIComponent(id), "PUT", body);
      invalidateCache("users", "audit");
      return res;
    },
    updateSettings: async (body) => {
      const res = await remoteCall("/settings", "PUT", body);
      invalidateCache("settings", "audit");
      return res;
    },
    updateProfile: async (body) => {
      const res = await remoteCall("/auth/profile", "PUT", body);
      invalidateCache("audit");
      return res;
    },
    changePassword: async (body) => {
      const res = await remoteCall("/auth/password", "PUT", body);
      invalidateCache("audit");
      return res;
    },
    getBackup: () => remoteCall("/backup", "GET"),
    syncImport: (dump) => remoteCall("/sync/import", "POST", { dump }),
    resetAll: async () => {
      const res = await remoteCall("/reset", "POST", { confirm: "RESET" });
      invalidateCache("products", "transactions", "schedules", "users", "audit");
      return res;
    },
    postAudit: (body) => remoteCall("/audit", "POST", body),
  };

  window.__lessfileApi = api;

  // ---- Customer Preferences & Cart Store ----
  const pageType = document.body.dataset.page || "";
  if (pageType.startsWith("customer-")) {
    let custLang = safeLsGet("lessfille_lang");
    if (custLang !== "id" && custLang !== "en") custLang = "id";
    let custTheme = safeLsGet("lessfille_astryx_theme");
    if (custTheme !== "Light" && custTheme !== "Dark") {
      custTheme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "Dark" : "Light";
    }
    const applyCustLangTheme = () => {
      document.documentElement.lang = custLang;
      if (custTheme === "Dark") document.documentElement.setAttribute("data-astryx-colors", "Dark");
      else document.documentElement.removeAttribute("data-astryx-colors");
      const btns = document.querySelectorAll("#lang-toggle .ax-segmented-btn");
      btns.forEach((b) => {
        const active = b.dataset.lang === custLang;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", active ? "true" : "false");
      });
      document.querySelectorAll("[data-theme-toggle]").forEach((b) => {
        const isDark = custTheme === "Dark";
        b.setAttribute("aria-pressed", isDark ? "true" : "false");
        const compact = b.hasAttribute("data-theme-compact");
        b.textContent = isDark ? (compact ? "Dark" : "Dark Mode") : (compact ? "Light" : "Light Mode");
      });
    };
    applyCustLangTheme();

    const CONTENT_EN = {
      "CHICKEN BURGER BY LESSFILLE": "CHICKEN BURGER BY LESSFILLE",
      "LESSFILLE EKONOMIS": "LESSFILLE ECONOMICAL",
      "LESSFILLE REGULER": "LESSFILLE REGULAR",
      "LESSFILLE ALACARTE": "LESSFILLE A LA CARTE",
      "LESSFILLE ADD-ON": "LESSFILLE ADD-ONS",
      "Nasi Putih": "Steamed White Rice",
      "Bayam Goreng": "Crispy Fried Spinach",
      "Scramble Egg": "Scrambled Egg",
      "Es Teh": "Iced Tea",
      "Saus Keju Alakarte": "Cheese Sauce (A la Carte)",
      "barbeque": "barbecue",
      "manis, barbeque vibes": "sweet, barbecue vibes",
    };
    const tx = (s) => (custLang === "en" ? CONTENT_EN[s] || s : s);
    const fmtIdr = (n) => "Rp " + Number(n || 0).toLocaleString(custLang === "en" ? "en-US" : "id-ID");

    function readCart() {
      const c = safeJsonParse(safeLsGet("lessfille_cart_v1"), []);
      return Array.isArray(c) ? c : [];
    }
    function writeCart(c) {
      safeLsSet("lessfille_cart_v1", JSON.stringify(c));
    }
    function readProfile() {
      const p = safeJsonParse(safeLsGet("lessfile_user_profile"), {});
      return p && typeof p === "object" ? p : {};
    }
    function writeProfile(p) {
      const norm = {
        name: String(p.name || "").trim(),
        email: String(p.email || "").trim().toLowerCase(),
        phone: String(p.phone || "").trim(),
        address: String(p.address || "").trim(),
        branch: String(p.branch || "").trim(),
      };
      safeLsSet("lessfile_user_profile", JSON.stringify(norm));
      return norm;
    }

    async function mountMaintenanceBanner() {
      let settings = {};
      try {
        const res = await api.getSettings();
        settings = res?.settings || {};
      } catch {}
      const on = settings.maintenance_mode === true || settings.maintenance_mode === "true" || settings.maintenance_mode === 1 || settings.maintenance_mode === "1";
      let banner = document.getElementById("maintenance-banner");
      if (!on) {
        if (banner) banner.remove();
        return;
      }
      if (!banner) {
        banner = document.createElement("div");
        banner.id = "maintenance-banner";
        banner.setAttribute("role", "status");
        banner.setAttribute("aria-live", "polite");
        document.body.insertBefore(banner, document.body.firstChild);
      }
      const msg = String(settings.maintenance_message || "").trim();
      if (custLang === "en" && (!msg || msg.toLowerCase().includes("pemeliharaan"))) {
        banner.textContent = "The site is currently under maintenance. Thank you for your patience.";
      } else {
        banner.textContent = msg || "Situs sedang dalam pemeliharaan. Terima kasih atas pengertiannya.";
      }
    }

    function wireCustHeader(onReRender) {
      document.querySelectorAll("#lang-toggle .ax-segmented-btn").forEach((b) => {
        b.addEventListener("click", () => {
          custLang = b.dataset.lang === "en" ? "en" : "id";
          safeLsSet("lessfille_lang", custLang);
          applyCustLangTheme();
          mountMaintenanceBanner();
          if (onReRender) onReRender();
        });
      });
      document.querySelectorAll("[data-theme-toggle]").forEach((b) => {
        b.addEventListener("click", () => {
          custTheme = custTheme === "Dark" ? "Light" : "Dark";
          safeLsSet("lessfille_astryx_theme", custTheme);
          applyCustLangTheme();
        });
      });
    }

    // ---- Page: customer-home (index.html) ----
    if (pageType === "customer-home") {
      let siteData = { business: {}, branches: [], menu: [] };
      let overlayMap = new Map();
      let activeCategory = "all";
      let searchQuery = "";
      const selections = new Map();

      function renderHome() {
        const titleEl = document.getElementById("menu-section-title");
        if (titleEl) titleEl.textContent = custLang === "en" ? "All Featured Menu" : "Semua Menu Pilihan";

        const cats = (siteData.menu || []).map((c) => ({
          ...c,
          items: (c.items || []).map((it) => ({ ...it, variants: [...(it.variants || [])] })),
        }));
        const baseCodes = new Set();
        for (const c of cats) {
          for (const it of c.items) {
            for (const v of it.variants) baseCodes.add(v.menu_code);
          }
        }
        // Add new active products from overlay into existing or custom categories
        for (const [code, p] of overlayMap.entries()) {
          if (!code || baseCodes.has(code) || p.status !== "Aktif") continue;
          const catName = String(p.category || "Menu Tambahan").trim();
          const catSlug = catName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "menu";
          let targetCat = cats.find((c) => c.slug === catSlug || c.name.toLowerCase() === catName.toLowerCase());
          if (!targetCat) {
            targetCat = { slug: catSlug, name: catName, items: [] };
            cats.push(targetCat);
          }
          targetCat.items.push({
            slug: String(p.name || code).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
            name: String(p.name || code).trim(),
            variants: [{ menu_code: code, variant_name: p.variant || "Regular", price_idr: p.price, is_available: Number(p.stock) > 0, image: { url: "material/" + code } }],
          });
        }

        // Category tabs & sidenav
        const tabsEl = document.getElementById("category-tabs");
        const sideEl = document.getElementById("sidenav-categories");
        if (tabsEl) {
          tabsEl.innerHTML = '<button type="button" class="ax-pill-tab" role="tab" data-cat="all" aria-selected="' + (activeCategory === "all") + '">' + (custLang === "en" ? "All" : "Semua") + "</button>" +
            cats.map((c) => '<button type="button" class="ax-pill-tab" role="tab" data-cat="' + escapeHtml(c.slug) + '" aria-selected="' + (activeCategory === c.slug) + '">' + escapeHtml(tx(c.name)) + "</button>").join("");
          tabsEl.querySelectorAll("[data-cat]").forEach((btn) => btn.addEventListener("click", () => { activeCategory = btn.dataset.cat; renderHome(); }));
        }
        if (sideEl) {
          sideEl.innerHTML = '<button type="button" class="ax-nav-item ' + (activeCategory === "all" ? "is-active" : "") + '" data-cat="all">' + (custLang === "en" ? "All" : "Semua") + "</button>" +
            cats.map((c) => '<button type="button" class="ax-nav-item ' + (activeCategory === c.slug ? "is-active" : "") + '" data-cat="' + escapeHtml(c.slug) + '">' + escapeHtml(tx(c.name)) + "</button>").join("");
          sideEl.querySelectorAll("[data-cat]").forEach((btn) => btn.addEventListener("click", () => { activeCategory = btn.dataset.cat; renderHome(); }));
        }

        const cart = readCart();
        const container = document.getElementById("menu-container");
        const q = searchQuery.trim().toLowerCase();
        let html = "";
        let totalRendered = 0;

        for (const cat of cats) {
          if (activeCategory !== "all" && activeCategory !== cat.slug) continue;
          const visibleItems = [];
          for (const item of cat.items || []) {
            const activeVars = (item.variants || []).map((v) => {
              const ov = overlayMap.get(v.menu_code);
              if (ov) {
                return { ...v, price_idr: ov.price !== undefined ? Number(ov.price) : v.price_idr, stock: ov.stock !== undefined ? Number(ov.stock) : 50, status: ov.status || "Aktif" };
              }
              return { ...v, stock: 50, status: "Aktif" };
            }).filter((v) => v.status !== "Nonaktif");
            if (activeVars.length === 0) continue;

            if (q) {
              const hay = [
                item.name,
                tx(item.name),
                item.flavor_note || "",
                tx(item.flavor_note || ""),
                ...activeVars.map((v) => v.menu_code + " " + v.variant_name),
              ].join(" ").toLowerCase();
              if (!hay.includes(q)) continue;
            }
            visibleItems.push({ ...item, variants: activeVars });
          }
          if (visibleItems.length === 0) continue;
          totalRendered += visibleItems.length;

          const isAddon = cat.slug === "lessfille-add-on" || cat.slug === "lessfille-addon";
          html += '<section id="cat-' + escapeHtml(cat.slug) + '"><h3>' + escapeHtml(tx(cat.name)) + "</h3>";
          html += '<div class="' + (isAddon ? "ax-list" : "grid") + '">';
          for (const item of visibleItems) {
            const selKey = cat.slug + "::" + item.slug;
            const sel = selections.get(selKey) || { varIdx: 0, upgradeCombo: false };
            const varIdx = Math.min(sel.varIdx, item.variants.length - 1);
            const v = item.variants[varIdx];
            const upgradeDelta = cat.upgrade && sel.upgradeCombo ? Number(cat.upgrade.price_idr || 4000) : 0;
            const finalPrice = Number(v.price_idr) + upgradeDelta;
            const cartKey = v.menu_code + (sel.upgradeCombo ? "::paket" : "");
            const inCart = cart.find((c) => c.key === cartKey);
            const outOfStock = v.stock <= 0;
            const imgSrc = "/material/" + encodeURIComponent(v.menu_code);

            const actionHtml = outOfStock
              ? '<span class="ax-badge">' + (custLang === "en" ? "Out of Stock" : "Stok Habis") + '</span> <button type="button" class="ax-btn-primary" disabled>' + (custLang === "en" ? "Out of Stock" : "Stok Habis") + "</button>"
              : inCart
                ? '<div class="ax-stepper" data-cart-key="' + escapeHtml(cartKey) + '"><button type="button" class="ax-stepper-dec" aria-label="Kurangi">-</button><span class="ax-stepper-val">' + inCart.qty + '</span><button type="button" class="ax-stepper-inc" aria-label="Tambah">+</button></div>'
                : '<button type="button" class="ax-btn-primary" data-add-item="' + escapeHtml(selKey) + '">' + (custLang === "en" ? "+ Add" : "+ Tambah") + "</button>";

            if (isAddon) {
              html += '<article class="ax-list-item" data-code="' + escapeHtml(v.menu_code) + '">' +
                '<img class="menu-img" src="' + imgSrc + '" alt="' + escapeHtml(tx(item.name)) + '" onerror="this.classList.add(\\'is-missing\\')" />' +
                '<div style="flex:1"><h4>' + escapeHtml(tx(item.name)) + '</h4><p>' + (custLang === "en" ? "Code" : "Kode") + " " + escapeHtml(v.menu_code) + ' · <span class="text-text-accent">' + fmtIdr(finalPrice) + "</span></p></div>" +
                actionHtml + "</article>";
            } else {
              const varHtml = item.variants.length > 1
                ? '<div class="ax-segmented">' + item.variants.map((vr, idx) => '<button type="button" class="ax-segmented-btn ' + (idx === varIdx ? "is-active" : "") + '" aria-pressed="' + (idx === varIdx) + '" data-sel-var="' + escapeHtml(selKey) + ":" + idx + '">' + escapeHtml(vr.variant_name) + "</button>").join("") + "</div>"
                : "";
              const upgHtml = cat.upgrade
                ? '<button type="button" class="ax-segmented-btn ' + (sel.upgradeCombo ? "is-active" : "") + '" aria-pressed="' + Boolean(sel.upgradeCombo) + '" data-sel-upg="' + escapeHtml(selKey) + '">+ Upgrade Paket (+' + fmtIdr(cat.upgrade.price_idr) + ")</button>"
                : "";
              html += '<article class="ax-card" data-code="' + escapeHtml(v.menu_code) + '">' +
                '<div class="ax-card-media"><img class="menu-img" src="' + imgSrc + '" alt="' + escapeHtml(tx(item.name)) + '" onerror="this.classList.add(\\'is-missing\\')" /></div>' +
                '<h4>' + escapeHtml(tx(item.name)) + "</h4>" +
                '<p>' + (custLang === "en" ? "Code" : "Kode") + " " + escapeHtml(v.menu_code) + (item.flavor_note ? " · " + escapeHtml(tx(item.flavor_note)) : "") + "</p>" +
                varHtml + upgHtml +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px"><span class="text-text-accent">' + fmtIdr(finalPrice) + "</span>" + actionHtml + "</div>" +
                "</article>";
            }
          }
          html += "</div></section>";
        }

        if (totalRendered === 0) {
          html = '<div class="ax-card"><p>' + (custLang === "en" ? "No menu items match your search." : "Menu tidak ditemukan.") + '</p><button type="button" id="reset-search-btn" class="ax-btn-primary">' + (custLang === "en" ? "Show all menu items" : "Tampilkan semua menu") + "</button></div>";
        }
        container.innerHTML = html;

        const rst = document.getElementById("reset-search-btn");
        if (rst) {
          rst.addEventListener("click", () => {
            activeCategory = "all";
            searchQuery = "";
            const d = document.getElementById("menu-search");
            const m = document.getElementById("menu-search-mobile");
            if (d) d.value = "";
            if (m) m.value = "";
            renderHome();
          });
        }

        container.querySelectorAll("[data-sel-var]").forEach((b) => {
          b.addEventListener("click", () => {
            const [sk, idx] = b.dataset.selVar.split("::");
            const parts = b.dataset.selVar.split(":");
            const varIdx = Number(parts.pop());
            const key = parts.join(":");
            const cur = selections.get(key) || { varIdx: 0, upgradeCombo: false };
            selections.set(key, { ...cur, varIdx });
            renderHome();
          });
        });

        container.querySelectorAll("[data-sel-upg]").forEach((b) => {
          b.addEventListener("click", () => {
            const key = b.dataset.selUpg;
            const cur = selections.get(key) || { varIdx: 0, upgradeCombo: false };
            selections.set(key, { ...cur, upgradeCombo: !cur.upgradeCombo });
            renderHome();
          });
        });

        container.querySelectorAll("[data-add-item]").forEach((b) => {
          b.addEventListener("click", () => {
            const key = b.dataset.addItem;
            const [catSlug, itemSlug] = key.split("::");
            const cat = cats.find((c) => c.slug === catSlug);
            const item = cat?.items.find((i) => i.slug === itemSlug);
            if (!item) return;
            const sel = selections.get(key) || { varIdx: 0, upgradeCombo: false };
            const v = item.variants[Math.min(sel.varIdx, item.variants.length - 1)];
            const upgradeDelta = cat.upgrade && sel.upgradeCombo ? Number(cat.upgrade.price_idr || 4000) : 0;
            const cKey = v.menu_code + (sel.upgradeCombo ? "::paket" : "");
            const curCart = readCart();
            const ex = curCart.find((x) => x.key === cKey);
            if (ex) ex.qty += 1;
            else curCart.push({
              key: cKey,
              menuCode: v.menu_code,
              itemName: item.name,
              variantName: v.variant_name || "Regular",
              categoryName: cat.name,
              upgradeCombo: Boolean(sel.upgradeCombo),
              unitPrice: Number(v.price_idr) + upgradeDelta,
              qty: 1,
              note: "",
            });
            writeCart(curCart);
            renderHome();
          });
        });

        container.querySelectorAll(".ax-stepper").forEach((st) => {
          const cKey = st.dataset.cartKey;
          st.querySelector(".ax-stepper-dec")?.addEventListener("click", () => {
            const curCart = readCart();
            const idx = curCart.findIndex((x) => x.key === cKey);
            if (idx >= 0) {
              curCart[idx].qty -= 1;
              if (curCart[idx].qty <= 0) curCart.splice(idx, 1);
              writeCart(curCart);
              renderHome();
            }
          });
          st.querySelector(".ax-stepper-inc")?.addEventListener("click", () => {
            const curCart = readCart();
            const ex = curCart.find((x) => x.key === cKey);
            if (ex) { ex.qty += 1; writeCart(curCart); renderHome(); }
          });
        });

        // Update inspector & floating cart
        const totalQty = cart.reduce((s, i) => s + i.qty, 0);
        const totalPrice = cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
        const badge = document.getElementById("inspector-count-badge");
        if (badge) badge.textContent = totalQty + " Item";
        const subEl = document.getElementById("inspector-subtotal");
        const totEl = document.getElementById("inspector-total");
        if (subEl) subEl.textContent = fmtIdr(totalPrice);
        if (totEl) totEl.textContent = fmtIdr(totalPrice);
        const inspItems = document.getElementById("inspector-items");
        if (inspItems) {
          inspItems.innerHTML = cart.length === 0
            ? "<p>" + (custLang === "en" ? "Cart is empty" : "Keranjang kosong") + "</p>"
            : cart.map((c) => "<div>" + escapeHtml(c.itemName) + " x" + c.qty + " — " + fmtIdr(c.unitPrice * c.qty) + "</div>").join("");
        }
        const chkBtn = document.getElementById("inspector-checkout-btn");
        if (chkBtn) chkBtn.disabled = cart.length === 0;

        const fl = document.getElementById("floating-cart");
        const flCount = document.getElementById("floating-cart-count");
        const flTotal = document.getElementById("floating-cart-total");
        const bBadge = document.getElementById("bottom-nav-cart-badge");
        if (fl) fl.hidden = totalQty === 0;
        if (flCount) flCount.textContent = totalQty + " items";
        if (flTotal) flTotal.textContent = fmtIdr(totalPrice);
        if (bBadge) { bBadge.hidden = totalQty === 0; bBadge.textContent = String(totalQty); }
      }

      wireCustHeader(renderHome);
      const sd = await getSiteDataCached("/api/site-data");
      siteData = sd || siteData;

      // Populate branches & contact
      const brSel = document.getElementById("inspector-branch");
      if (brSel) {
        brSel.innerHTML = '<option value="">-- Pilih Cabang --</option>' +
          (siteData.branches || []).map((b) => '<option value="' + escapeHtml(b.name) + '">' + escapeHtml(b.name) + "</option>").join("");
      }
      const brCont = document.getElementById("branches-container");
      if (brCont) {
        brCont.innerHTML = (siteData.branches || []).map((b) => '<article class="ax-card"><h4>' + escapeHtml(b.name) + '</h4><p>' + escapeHtml(b.address) + '</p><a href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(b.address) + '">Google Maps</a></article>').join("");
      }
      const cCont = document.getElementById("contact-container");
      if (cCont) {
        cCont.innerHTML = [
          '<a href="https://wa.me/6285641037428">WhatsApp</a>',
          '<a href="mailto:hrdlfl.resto@gmail.com">Email</a>',
          '<a href="https://instagram.com/lessfille">Instagram</a>',
          '<a href="https://tiktok.com/@lessfille">TikTok</a>',
          '<a href="https://linktr.ee/lessfilleofficial">Linktree</a>',
        ].join(" ");
      }
      const prof = readProfile();
      if (prof.name && document.getElementById("inspector-customer-name")) {
        document.getElementById("inspector-customer-name").value = prof.name;
      }
      if (prof.branch && brSel) brSel.value = prof.branch;

      const dSearch = document.getElementById("menu-search");
      const mSearch = document.getElementById("menu-search-mobile");
      dSearch?.addEventListener("input", () => { searchQuery = dSearch.value; if (mSearch) mSearch.value = searchQuery; renderHome(); });
      mSearch?.addEventListener("input", () => { searchQuery = mSearch.value; if (dSearch) dSearch.value = searchQuery; renderHome(); });

      document.getElementById("inspector-checkout-btn")?.addEventListener("click", async () => {
        const fb = document.getElementById("inspector-feedback");
        const branchEl = document.getElementById("inspector-branch");
        const nameEl = document.getElementById("inspector-customer-name");
        const branch = branchEl?.value || "";
        if (!branch) {
          fb.hidden = false;
          fb.textContent = custLang === "en" ? "Please select a destination branch first." : "Silakan pilih cabang tujuan terlebih dahulu.";
          branchEl?.focus();
          return;
        }
        const custName = (nameEl?.value || "").trim() || "Pelanggan";
        const cart = readCart();
        if (cart.length === 0) return;
        const total = cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
        try {
          if (prof.email) {
            await api.upsertUser({ name: custName, email: prof.email, branch });
          }
          const res = await api.createTransaction({
            user_name: custName,
            user_email: prof.email || "",
            description: cart.map((i) => i.itemName + " x" + i.qty).join(", "),
            category: "Penjualan Menu",
            type: "IN",
            amount: total,
            status: "Proses",
            branch,
            items: cart,
          });
          writeCart([]);
          fb.hidden = false;
          fb.innerHTML = 'Pesanan dicatat (' + escapeHtml(res.item?.id || "") + '). <a href="user/riwayat.html">Lihat Riwayat</a>';
          const pRes = await api.getProducts();
          overlayMap = new Map();
          for (const p of pRes?.items || []) {
            const nc = normalizeCode(p.code);
            if (nc) overlayMap.set(nc, { ...p, code: nc });
          }
          renderHome();
        } catch (err) {
          fb.hidden = false;
          fb.textContent = err?.code === 403 ? (custLang === "en" ? "Sorry, this account is currently blocked by admin." : "Maaf, akun ini sedang diblokir oleh admin.") : "Gagal mencatat pesanan.";
        }
      });

      await mountMaintenanceBanner();
      try {
        const pRes = await api.getProducts();
        for (const p of pRes?.items || []) {
          const nc = normalizeCode(p.code);
          if (nc) overlayMap.set(nc, { ...p, code: nc });
        }
      } catch {}
      renderHome();
    }

    // ---- Page: customer-cart (cart/index.html) ----
    if (pageType === "customer-cart") {
      let branches = [];
      function renderCart() {
        const cart = readCart();
        const itemsCont = document.getElementById("cart-items-container");
        const clearBtn = document.getElementById("clear-cart-btn");
        const waBtn = document.getElementById("whatsapp-submit-btn");
        const recBtn = document.getElementById("record-only-btn");
        const copyBtn = document.getElementById("copy-summary-btn");
        const totalQty = cart.reduce((s, i) => s + i.qty, 0);
        const totalPrice = cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);

        document.getElementById("summary-count").textContent = String(totalQty);
        document.getElementById("summary-subtotal").textContent = fmtIdr(totalPrice);
        document.getElementById("summary-total").textContent = fmtIdr(totalPrice);
        clearBtn.hidden = cart.length === 0;
        waBtn.disabled = cart.length === 0;
        recBtn.disabled = cart.length === 0;
        copyBtn.disabled = cart.length === 0;

        if (cart.length === 0) {
          itemsCont.innerHTML = '<div class="ax-card"><h3>' + (custLang === "en" ? "Your cart is empty" : "Keranjang Anda masih kosong") + '</h3><p>' + (custLang === "en" ? "No items selected yet." : "Belum ada menu dipilih.") + '</p><a href="../#menu">Lihat Menu</a></div>';
          return;
        }
        itemsCont.innerHTML = cart.map((it, idx) =>
          '<article class="ax-card" data-idx="' + idx + '">' +
          '<h3>' + escapeHtml(it.itemName) + ' (' + escapeHtml(it.variantName) + (it.upgradeCombo ? " + Paket" : "") + ')</h3>' +
          '<p>' + fmtIdr(it.unitPrice) + ' × ' + it.qty + '</p>' +
          '<div class="ax-stepper">' +
          '<button type="button" class="ax-stepper-dec" data-dec="' + idx + '">-</button>' +
          '<span class="ax-stepper-val">' + it.qty + '</span>' +
          '<button type="button" class="ax-stepper-inc" data-inc="' + idx + '">+</button>' +
          '<button type="button" data-rm="' + idx + '">' + (custLang === "en" ? "Remove" : "Hapus") + '</button>' +
          '</div>' +
          '<input type="text" class="ax-input" data-note="' + idx + '" maxlength="140" value="' + escapeHtml(it.note || "") + '" placeholder="Catatan item" />' +
          '</article>'
        ).join("");

        itemsCont.querySelectorAll("[data-dec]").forEach((b) => b.addEventListener("click", () => {
          const c = readCart(); const i = Number(b.dataset.dec);
          c[i].qty -= 1; if (c[i].qty <= 0) c.splice(i, 1);
          writeCart(c); renderCart();
        }));
        itemsCont.querySelectorAll("[data-inc]").forEach((b) => b.addEventListener("click", () => {
          const c = readCart(); const i = Number(b.dataset.inc);
          c[i].qty += 1; writeCart(c); renderCart();
        }));
        itemsCont.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => {
          const c = readCart(); c.splice(Number(b.dataset.rm), 1); writeCart(c); renderCart();
        }));
        itemsCont.querySelectorAll("[data-note]").forEach((inp) => inp.addEventListener("input", () => {
          const c = readCart(); const i = Number(inp.dataset.note);
          if (c[i]) { c[i].note = String(inp.value).slice(0, 140); writeCart(c); }
        }));
      }

      function buildSummary() {
        const cart = readCart();
        const branch = document.getElementById("branch-select").value;
        const name = document.getElementById("customer-name").value.trim();
        const orderType = document.querySelector('input[name="orderType"]:checked')?.value || "takeAway";
        const pay = document.querySelector('input[name="paymentMethod"]:checked')?.value || "paymentCash";
        const notes = document.getElementById("order-notes").value.trim();
        const total = cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
        const lines = [
          "Halo Chicken LessFille Solo, saya ingin memesan:",
          "Cabang: " + branch,
          "Nama: " + name,
          "Tipe: " + orderType,
          "Pembayaran: " + pay,
          ...cart.map((c, idx) => (idx + 1) + ". " + c.itemName + " x" + c.qty + " (" + fmtIdr(c.unitPrice * c.qty) + ")" + (c.note ? " [" + c.note + "]" : "")),
          "Total: " + fmtIdr(total),
        ];
        if (notes) lines.push("Catatan: " + notes);
        return lines.join("\\n");
      }

      function validateForm() {
        const fb = document.getElementById("form-feedback");
        const br = document.getElementById("branch-select");
        const nm = document.getElementById("customer-name");
        if (!br.value) {
          fb.hidden = false; fb.className = "text-text-accent";
          fb.textContent = custLang === "en" ? "Please select a destination branch first." : "Silakan pilih cabang tujuan terlebih dahulu.";
          br.focus(); return false;
        }
        if (!nm.value.trim()) {
          fb.hidden = false; fb.className = "text-text-accent";
          fb.textContent = custLang === "en" ? "Please enter your name first." : "Silakan masukkan nama Anda terlebih dahulu.";
          nm.focus(); return false;
        }
        return true;
      }

      async function submitOrder(openWa) {
        if (!validateForm()) return;
        const cart = readCart();
        if (cart.length === 0) return;
        const fb = document.getElementById("form-feedback");
        const branch = document.getElementById("branch-select").value;
        const name = document.getElementById("customer-name").value.trim();
        const email = document.getElementById("customer-email").value.trim().toLowerCase();
        const total = cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
        const summaryText = buildSummary();
        try {
          if (email) {
            await api.upsertUser({ name, email, branch });
          }
          const res = await api.createTransaction({
            user_name: name,
            user_email: email,
            description: cart.map((i) => i.itemName + " x" + i.qty).join(", "),
            category: "Penjualan Menu",
            type: "IN",
            amount: total,
            status: "Proses",
            branch,
            items: cart,
          });
          writeProfile({ ...readProfile(), name, email: email || readProfile().email, branch });
          writeCart([]);
          fb.hidden = false; fb.className = "text-success";
          fb.innerHTML = 'Pesanan dicatat (' + escapeHtml(res.item?.id || "") + '). <a href="../user/riwayat.html">Lihat Riwayat</a>';
          renderCart();
          if (openWa) window.open("https://wa.me/6285641037428?text=" + encodeURIComponent(summaryText), "_blank");
        } catch (err) {
          fb.hidden = false; fb.className = "text-text-accent";
          if (err?.code === 403) {
            fb.textContent = custLang === "en" ? "Sorry, this account is currently blocked by admin." : "Maaf, akun ini sedang diblokir oleh admin.";
            return;
          }
          fb.textContent = custLang === "en" ? "Could not log order to database, but WhatsApp checkout still works." : "Gagal mencatat pesanan ke database, namun WhatsApp checkout tetap berjalan.";
          if (openWa) window.open("https://wa.me/6285641037428?text=" + encodeURIComponent(summaryText), "_blank");
        }
      }

      wireCustHeader(renderCart);
      // NOTE: Deliberately calls /api/branches (NOT /products!) per F10
      const bData = await getSiteDataCached("/api/branches");
      branches = bData?.branches || [];
      const brSel = document.getElementById("branch-select");
      brSel.innerHTML = '<option value="">-- Pilih Cabang --</option>' +
        branches.map((b) => '<option value="' + escapeHtml(b.name) + '">' + escapeHtml(b.name) + "</option>").join("");
      brSel.addEventListener("change", () => {
        const b = branches.find((x) => x.name === brSel.value);
        const pv = document.getElementById("branch-address-preview");
        if (b && b.address) { pv.hidden = false; pv.textContent = b.address; }
        else { pv.hidden = true; pv.textContent = ""; }
      });

      const prof = readProfile();
      if (prof.name) document.getElementById("customer-name").value = prof.name;
      if (prof.email) document.getElementById("customer-email").value = prof.email;
      if (prof.branch && branches.some((b) => b.name === prof.branch)) {
        brSel.value = prof.branch;
        brSel.dispatchEvent(new Event("change"));
      }

      document.getElementById("clear-cart-btn").addEventListener("click", () => { writeCart([]); renderCart(); });
      document.getElementById("checkout-form").addEventListener("submit", (e) => { e.preventDefault(); submitOrder(true); });
      document.getElementById("record-only-btn").addEventListener("click", () => submitOrder(false));
      document.getElementById("copy-summary-btn").addEventListener("click", async () => {
        if (!validateForm()) return;
        const summary = buildSummary();
        const fb = document.getElementById("form-feedback");
        try {
          await navigator.clipboard.writeText(summary);
          fb.hidden = false; fb.className = "text-success";
          fb.textContent = custLang === "en" ? "Summary copied!" : "Ringkasan disalin!";
        } catch {
          fb.hidden = false; fb.className = "text-text-accent";
          fb.textContent = summary;
        }
      });

      await mountMaintenanceBanner();
      renderCart();
    }

    // ---- Page: customer-riwayat (user/riwayat.html) ----
    if (pageType === "customer-riwayat") {
      let allTx = [];
      function renderHistory() {
        const q = (document.getElementById("history-email-input").value || "").trim().toLowerCase();
        const rows = allTx.filter((t) => {
          if (String(t.type || "IN").toUpperCase() === "OUT") return false;
          if (!q) return true;
          return String(t.user_email || "").toLowerCase().includes(q) || String(t.user_name || "").toLowerCase().includes(q);
        });
        const wrap = document.getElementById("history-table-wrap");
        const empty = document.getElementById("history-empty");
        const tbody = document.getElementById("history-tbody");
        if (rows.length === 0) {
          wrap.hidden = true; empty.hidden = false; tbody.innerHTML = "";
          return;
        }
        wrap.hidden = false; empty.hidden = true;
        tbody.innerHTML = rows.map((t) => {
          const st = String(t.status || "").toLowerCase();
          const cls = st === "selesai" || st === "completed" ? "ax-badge-success" : (st === "batal" || st === "cancelled" ? "ax-badge-primary" : "ax-badge-soft");
          let dateStr = "-";
          if (t.timestamp) { const d = new Date(t.timestamp); if (!isNaN(d.getTime())) dateStr = d.toLocaleDateString(custLang === "en" ? "en-US" : "id-ID"); }
          const sub = [t.user_name, t.user_email].filter(Boolean).join(" · ");
          return "<tr><td>" + escapeHtml(t.id) + "</td><td>" + escapeHtml(dateStr) + "</td><td><div>" + escapeHtml(t.description) + "</div>" + (sub ? "<div>" + escapeHtml(sub) + "</div>" : "") + "</td><td>" + escapeHtml(t.branch || "-") + '</td><td class="tabular-nums">' + fmtIdr(t.amount) + '</td><td><span class="ax-badge ' + cls + '">' + escapeHtml(t.status) + "</span></td></tr>";
        }).join("");
      }

      wireCustHeader(renderHistory);
      const prof = readProfile();
      if (prof.email) document.getElementById("history-email-input").value = prof.email;
      document.getElementById("history-filter-form").addEventListener("submit", (e) => { e.preventDefault(); renderHistory(); });
      document.getElementById("history-reset-btn").addEventListener("click", () => { document.getElementById("history-email-input").value = ""; renderHistory(); });
      await mountMaintenanceBanner();
      try { const res = await api.getTransactions(); allTx = res?.items || []; } catch {}
      renderHistory();
    }

    // ---- Page: customer-profil (user/profil.html) ----
    if (pageType === "customer-profil") {
      wireCustHeader();
      // Deliberately fetches /api/branches (NOT /products!) per F11
      const bData = await getSiteDataCached("/api/branches");
      const brSel = document.getElementById("profile-branch");
      brSel.innerHTML = '<option value="">-- Pilih Cabang --</option>' +
        (bData?.branches || []).map((b) => '<option value="' + escapeHtml(b.name) + '">' + escapeHtml(b.name) + "</option>").join("");

      const prof = readProfile();
      document.getElementById("profile-name").value = prof.name || "";
      document.getElementById("profile-email").value = prof.email || "";
      document.getElementById("profile-phone").value = prof.phone || "";
      document.getElementById("profile-address").value = prof.address || "";
      if (prof.branch) brSel.value = prof.branch;

      await mountMaintenanceBanner();
      if (prof.email) {
        try {
          const uRes = await api.getUsers();
          const match = (uRes?.items || []).find((u) => String(u.email).toLowerCase() === prof.email.toLowerCase());
          if (match) {
            document.getElementById("profile-name").value = match.name || prof.name;
            document.getElementById("profile-phone").value = match.phone || prof.phone || "";
            document.getElementById("profile-address").value = match.address || prof.address || "";
            if (match.branch) brSel.value = match.branch;
          }
        } catch (err) {
          // Gracefully ignore 401 on unauthenticated GET /users
        }
      }

      document.getElementById("profile-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fb = document.getElementById("profile-feedback");
        const name = document.getElementById("profile-name").value.trim();
        const email = document.getElementById("profile-email").value.trim().toLowerCase();
        const phone = document.getElementById("profile-phone").value.trim();
        const address = document.getElementById("profile-address").value.trim();
        const branch = brSel.value;
        if (!name || !email) {
          fb.hidden = false; fb.className = "text-text-accent";
          fb.textContent = custLang === "en" ? "Name and email are required to sync profile." : "Nama dan email wajib diisi untuk sinkronisasi profil.";
          return;
        }
        try {
          await api.upsertUser({ name, email, phone, address, branch });
          writeProfile({ name, email, phone, address, branch });
          fb.hidden = false; fb.className = "text-success";
          fb.textContent = custLang === "en" ? "Profile saved and synced!" : "Profil tersimpan dan tersinkron!";
        } catch (err) {
          fb.hidden = false; fb.className = "text-text-accent";
          fb.textContent = err?.code === 403
            ? (custLang === "en" ? "This profile is currently blocked by admin." : "Profil ini sedang diblokir oleh admin.")
            : "Gagal menyimpan profil.";
        }
      });
    }
    return;
  }

  // ---- Admin Runtime ----
  if (pageType.startsWith("admin-")) {
    let adminLang = safeLsGet("lessfille_admin_lang");
    if (adminLang !== "id" && adminLang !== "en") adminLang = "id";
    let adminTheme = safeLsGet("lessfille_admin_theme");
    if (adminTheme !== "light" && adminTheme !== "dark") adminTheme = "light";

    const I18N_ADMIN = {
      id: {
        brandSub: "Panel Admin",
        navHome: "Dashboard",
        navBarang: "Barang",
        navUang: "Uang",
        navJam: "Jam",
        navUser: "User",
        navPengaturan: "Pengaturan",
        navAudit: "Audit Log",
        backStore: "Kembali ke Storefront",
        logout: "Keluar dari Sesi",
        loginTitle: "Masuk ke Dashboard",
        loginBtn: "Masuk",
        emailLbl: "Email",
        pwdLbl: "Password",
        addProd: "Tambah Barang",
        addTx: "Catat Transaksi",
        addShift: "Tambah Shift",
        addUser: "Tambah User",
        saveProf: "Simpan Profil",
        updPwd: "Perbarui Password",
        allCat: "Semua Kategori",
        allStat: "Semua Status",
        allType: "Semua Tipe",
        allBranch: "Semua Cabang",
        pageTitle_home: "Dashboard Operasional",
        pageTitle_barang: "Manajemen Barang",
        pageTitle_uang: "Manajemen Uang",
        pageTitle_jam: "Manajemen Jam",
        pageTitle_user: "Manajemen User",
        pageTitle_pengaturan: "Pengaturan Sistem",
        pageTitle_audit: "Audit Log Aktivitas",
        noData: "Tidak ada data ditemukan.",
        hoursUnit: "Jam",
        kpiProdLbl: "Total Produk",
        kpiTxLbl: "Pendapatan Masuk",
        kpiHoursLbl: "Jam Shift Hari Ini",
        kpiUsersLbl: "User Aktif",
        inLabel: "Masuk (IN)",
        outLabel: "Keluar (OUT)",
        profCardTitle: "Profil Admin",
        adminNameLbl: "Nama Admin",
        adminEmailLbl: "Email Admin",
        pwdCardTitle: "Ubah Password",
        oldPwdLbl: "Password Lama",
        newPwdLbl: "Password Baru",
        confPwdLbl: "Konfirmasi Password",
        apiCardTitle: "Koneksi Google Sheets API",
        saveApiBtn: "Simpan & Tes",
        syncRemoteBtn: "Sync ke Remote",
        resetApiBtn: "Reset ke Lokal",
        sysSetTitle: "Pengaturan Sistem",
        maintModeLbl: "Mode Pemeliharaan",
        maintMsgLbl: "Pesan Pemeliharaan",
        notifTxLbl: "Notif Transaksi",
        notifStockLbl: "Notif Stok Rendah",
        notifShiftLbl: "Notif Shift",
        stockThreshLbl: "Ambang Batas Stok Rendah",
        saveSysBtn: "Simpan Pengaturan",
        backupCardTitle: "Backup & Reset",
        exportBackupBtn: "Export 5 CSV Backup",
        resetCheckLbl: "Konfirmasi Reset",
        resetDataBtn: "Reset Data",
      },
      en: {
        brandSub: "Admin Panel",
        navHome: "Dashboard",
        navBarang: "Products",
        navUang: "Finance",
        navJam: "Schedules",
        navUser: "Customers",
        navPengaturan: "Settings",
        navAudit: "Audit Log",
        backStore: "Back to Storefront",
        logout: "Sign Out",
        loginTitle: "Sign In to Dashboard",
        loginBtn: "Sign In",
        emailLbl: "Email",
        pwdLbl: "Password",
        addProd: "Add Product",
        addTx: "Record Transaction",
        addShift: "Add Shift",
        addUser: "Add User",
        saveProf: "Save Profile",
        updPwd: "Update Password",
        allCat: "All Categories",
        allStat: "All Status",
        allType: "All Types",
        allBranch: "All Branches",
        pageTitle_home: "Operations Dashboard",
        pageTitle_barang: "Product Management",
        pageTitle_uang: "Finance Management",
        pageTitle_jam: "Schedule Management",
        pageTitle_user: "Customer Management",
        pageTitle_pengaturan: "System Settings",
        pageTitle_audit: "Activity Audit Log",
        noData: "No matching records found.",
        hoursUnit: "hrs",
        kpiProdLbl: "Total Products",
        kpiTxLbl: "Total Revenue",
        kpiHoursLbl: "Today Shift Hours",
        kpiUsersLbl: "Active Users",
        inLabel: "Income (IN)",
        outLabel: "Expense (OUT)",
        profCardTitle: "Admin Profile",
        adminNameLbl: "Admin Name",
        adminEmailLbl: "Admin Email",
        pwdCardTitle: "Change Password",
        oldPwdLbl: "Old Password",
        newPwdLbl: "New Password",
        confPwdLbl: "Confirm Password",
        apiCardTitle: "Google Sheets API Connection",
        saveApiBtn: "Save & Test",
        syncRemoteBtn: "Sync to Remote",
        resetApiBtn: "Reset to Local",
        sysSetTitle: "System Settings",
        maintModeLbl: "Maintenance Mode",
        maintMsgLbl: "Maintenance Message",
        notifTxLbl: "Transaction Alerts",
        notifStockLbl: "Low Stock Alerts",
        notifShiftLbl: "Shift Alerts",
        stockThreshLbl: "Low Stock Threshold",
        saveSysBtn: "Save Settings",
        backupCardTitle: "Backup & Reset",
        exportBackupBtn: "Export 5 CSV Backups",
        resetCheckLbl: "Confirm Reset",
        resetDataBtn: "Reset Data",
      },
    };
    const t = (k) => I18N_ADMIN[adminLang][k] || k;
    const fmtIdr = (n) => "Rp " + Number(n || 0).toLocaleString(adminLang === "en" ? "en-US" : "id-ID");

    function applyAdminPrefs() {
      document.documentElement.lang = adminLang;
      document.documentElement.setAttribute("data-admin-theme", adminTheme);
      document.querySelectorAll("[data-admin-lang-toggle]").forEach((btn) => {
        btn.textContent = adminLang === "en" ? "ENG" : "ID";
        btn.setAttribute("aria-label", adminLang === "en" ? "Switch language to Indonesian" : "Ubah bahasa ke Inggris");
      });
      document.querySelectorAll("[data-admin-theme-toggle]").forEach((btn) => {
        btn.textContent = adminTheme === "dark" ? (adminLang === "en" ? "Dark" : "Gelap") : (adminLang === "en" ? "Light" : "Terang");
        btn.setAttribute("aria-pressed", adminTheme === "dark" ? "true" : "false");
        btn.setAttribute("aria-label", adminLang === "en" ? "Toggle light or dark theme" : "Ubah tema terang atau gelap");
      });
      document.querySelectorAll("[data-i18n-admin]").forEach((el) => {
        el.textContent = t(el.dataset.i18nAdmin);
      });
    }

    function showToast(msg, variant = "info") {
      let c = document.getElementById("toast-container");
      if (!c) {
        c = document.createElement("div");
        c.id = "toast-container";
        c.className = "toast-container";
        c.setAttribute("aria-live", "polite");
        document.body.appendChild(c);
      }
      const el = document.createElement("div");
      el.className = "toast is-" + variant;
      el.setAttribute("role", "status");
      el.textContent = msg;
      c.appendChild(el);
      setTimeout(() => el.remove(), 4000);
    }

    function openConfirmModal(message) {
      return new Promise((resolve) => {
        const opener = document.activeElement;
        const bd = document.createElement("div");
        bd.className = "modal-backdrop is-open";
        bd.innerHTML =
          '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title">' +
          '<h3 id="confirm-modal-title">' + (adminLang === "en" ? "Confirmation" : "Konfirmasi") + "</h3>" +
          "<p>" + escapeHtml(message) + "</p>" +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' +
          '<button type="button" class="btn" data-cancel>' + (adminLang === "en" ? "Cancel" : "Batal") + "</button>" +
          '<button type="button" class="btn btn-danger" data-confirm>' + (adminLang === "en" ? "Confirm" : "Ya, Lanjutkan") + "</button>" +
          "</div></div>";
        document.body.appendChild(bd);
        const close = (ans) => {
          document.removeEventListener("keydown", onKey);
          bd.remove();
          if (opener && typeof opener.focus === "function") opener.focus();
          resolve(ans);
        };
        const onKey = (e) => { if (e.key === "Escape") close(false); };
        document.addEventListener("keydown", onKey);
        bd.addEventListener("click", (e) => { if (e.target === bd) close(false); });
        bd.querySelector("[data-cancel]").addEventListener("click", () => close(false));
        bd.querySelector("[data-confirm]").addEventListener("click", () => close(true));
      });
    }

    function wireModalAccessibility(backdropId, formId) {
      const bd = document.getElementById(backdropId);
      if (!bd) return { open: () => {}, close: () => {} };
      let opener = null;
      const close = () => {
        bd.classList.remove("is-open");
        if (opener && typeof opener.focus === "function") opener.focus();
        opener = null;
      };
      const open = (triggerEl = document.activeElement) => {
        opener = triggerEl;
        bd.classList.add("is-open");
      };
      bd.addEventListener("click", (e) => { if (e.target === bd) close(); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && bd.classList.contains("is-open")) close(); });
      bd.querySelectorAll("[data-close-modal]").forEach((b) => b.addEventListener("click", close));
      return { open, close };
    }

    // ---- Page: admin-login (admin/index.html) ----
    if (pageType === "admin-login") {
      applyAdminPrefs();
      const existing = getAdminSession();
      const IDLE_MS = 1800000;
      if (existing && (!existing.expiresAt || Date.now() <= existing.expiresAt) && (!existing.lastActivity || Date.now() - existing.lastActivity <= IDLE_MS)) {
        window.location.replace("./home.html");
        return;
      }
      if (new URLSearchParams(window.location.search).get("reason") === "expired") {
        showToast(adminLang === "en" ? "Session expired. Please sign in again." : "Sesi berakhir, silakan masuk kembali.", "warn");
      }
      document.querySelector("[data-admin-lang-toggle]")?.addEventListener("click", () => {
        adminLang = adminLang === "id" ? "en" : "id";
        safeLsSet("lessfille_admin_lang", adminLang);
        applyAdminPrefs();
      });
      document.querySelector("[data-admin-theme-toggle]")?.addEventListener("click", () => {
        adminTheme = adminTheme === "light" ? "dark" : "light";
        safeLsSet("lessfille_admin_theme", adminTheme);
        applyAdminPrefs();
      });
      document.getElementById("toggle-password-btn")?.addEventListener("click", () => {
        const inp = document.getElementById("login-password");
        inp.type = inp.type === "password" ? "text" : "password";
      });
      document.getElementById("login-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = document.getElementById("login-submit");
        const errEl = document.getElementById("login-error");
        const email = document.getElementById("login-email").value.trim();
        const pwd = document.getElementById("login-password").value;
        errEl.hidden = true;
        if (!email || !pwd) {
          errEl.hidden = false;
          errEl.textContent = adminLang === "en" ? "Email and password are required." : "Email dan password wajib diisi.";
          return;
        }
        btn.disabled = true;
        try {
          const res = await api.login(email, pwd);
          const now = Date.now();
          safeLsSet("lessfile_admin_session", JSON.stringify({
            token: res.token,
            admin: res.admin,
            lastActivity: now,
            expiresAt: now + IDLE_MS,
          }));
          window.location.href = "./home.html";
        } catch (err) {
          errEl.hidden = false;
          errEl.textContent = err?.message || "Login gagal";
          showToast(errEl.textContent, "error");
        } finally {
          btn.disabled = false;
        }
      });
      return;
    }

    // ---- Authenticated Admin Guard ----
    const IDLE_MS = 1800000;
    const sess = getAdminSession();
    if (!sess || (sess.expiresAt && Date.now() > sess.expiresAt) || (sess.lastActivity && Date.now() - sess.lastActivity > IDLE_MS)) {
      safeLsRemove("lessfile_admin_session");
      window.location.replace("./index.html?reason=expired");
      return;
    }
    const touchSession = () => {
      const cur = getAdminSession();
      if (!cur) return;
      const now = Date.now();
      cur.lastActivity = now;
      cur.expiresAt = now + IDLE_MS;
      safeLsSet("lessfile_admin_session", JSON.stringify(cur));
    };
    ["keydown", "pointerdown", "click"].forEach((ev) => window.addEventListener(ev, touchSession, { passive: true }));

    // Update topbar admin chip & conn pill
    function refreshTopbarAdmin(adminObj) {
      const nm = adminObj?.name || "Admin";
      const initials = nm.split(/\\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase() || "AD";
      const chipName = document.querySelector(".admin-chip-name");
      const avatar = document.querySelector(".admin-avatar");
      if (chipName) chipName.textContent = nm;
      if (avatar) avatar.textContent = initials;
      const pill = document.getElementById("conn-mode-text");
      if (pill) pill.textContent = getApiBase() ? "Apps Script" : "Local";
    }
    refreshTopbarAdmin(sess.admin);

    // Hamburger & Drawer
    const hbg = document.getElementById("hamburger-btn");
    const sb = document.getElementById("admin-sidebar");
    const sbBd = document.getElementById("sidebar-backdrop");
    hbg?.addEventListener("click", () => {
      const open = sb.classList.toggle("is-open");
      sbBd.classList.toggle("is-open", open);
      hbg.setAttribute("aria-expanded", open ? "true" : "false");
    });
    sbBd?.addEventListener("click", () => {
      sb.classList.remove("is-open");
      sbBd.classList.remove("is-open");
      hbg?.setAttribute("aria-expanded", "false");
    });

    document.getElementById("sidebar-logout-btn")?.addEventListener("click", async () => {
      try { await api.postAudit({ action: "LOGOUT", target: "AdminAuth", status: "SUCCESS", details: "Logout" }); } catch {}
      safeLsRemove("lessfile_admin_session");
      window.location.href = "./index.html";
    });

    // Shared Maintenance Banner & Notification Bell
    let notifSummary = { lowStock: 0, pending: 0 };
    async function refreshShellData() {
      try {
        const [setRes, prodRes, txRes] = await Promise.all([api.getSettings(), api.getProducts(), api.getTransactions()]);
        const st = setRes?.settings || {};
        const maintOn = st.maintenance_mode === "true" || st.maintenance_mode === true;
        const mBanner = document.getElementById("admin-maint-banner");
        if (mBanner) {
          mBanner.hidden = !maintOn;
          mBanner.textContent = st.maintenance_message || "Maintenance Mode";
        }
        const thresh = Number(st.low_stock_threshold || 10);
        const low = (prodRes?.items || []).filter((p) => Number(p.stock) <= thresh).length;
        const pend = (txRes?.items || []).filter((x) => String(x.status).toLowerCase() === "proses").length;
        notifSummary = { lowStock: low, pending: pend };
        const totalN = low + pend;
        const badge = document.getElementById("notif-count-badge");
        if (badge) {
          badge.hidden = totalN === 0;
          badge.textContent = String(totalN);
        }
      } catch {}
    }

    document.getElementById("notif-bell-btn")?.addEventListener("click", () => {
      showToast((adminLang === "en" ? "Alerts: " : "Notifikasi: ") + notifSummary.lowStock + " low stock, " + notifSummary.pending + " pending", "info");
    });

    let onAdminThemeOrLangChange = () => {};
    applyAdminPrefs();
    document.querySelector("[data-admin-lang-toggle]")?.addEventListener("click", () => {
      adminLang = adminLang === "id" ? "en" : "id";
      safeLsSet("lessfille_admin_lang", adminLang);
      applyAdminPrefs();
      onAdminThemeOrLangChange();
    });
    document.querySelector("[data-admin-theme-toggle]")?.addEventListener("click", () => {
      adminTheme = adminTheme === "light" ? "dark" : "light";
      safeLsSet("lessfille_admin_theme", adminTheme);
      applyAdminPrefs();
      onAdminThemeOrLangChange();
    });

    await refreshShellData();

    // ---- Page: admin-home ----
    if (pageType === "admin-home") {
      async function renderDashboard() {
        const [prodRes, txRes, schRes, usrRes, setRes] = await Promise.all([
          api.getProducts(), api.getTransactions(), api.getSchedules(), api.getUsers(), api.getSettings(),
        ]);
        const products = prodRes?.items || [];
        const txs = txRes?.items || [];
        const schedules = schRes?.items || [];
        const users = usrRes?.items || [];
        const thresh = Number(setRes?.settings?.low_stock_threshold || 10);

        const activeProds = products.filter((p) => p.status !== "Nonaktif").length;
        const lowStock = products.filter((p) => Number(p.stock) <= thresh).length;
        document.getElementById("kpi-products").textContent = String(products.length);
        document.getElementById("kpi-products-sub").textContent = activeProds + " aktif · " + lowStock + " stok rendah";

        const inTotal = txs.filter((x) => x.type === "IN").reduce((s, x) => s + Number(x.amount || 0), 0);
        document.getElementById("kpi-transactions").textContent = fmtIdr(inTotal);
        document.getElementById("kpi-transactions-sub").textContent = txs.length + " tx";

        const today = localDateIso();
        const todayHours = schedules.filter((s) => s.date === today && s.active !== false).reduce((sum, s) => sum + Number(s.duration_hours || 0), 0);
        document.getElementById("kpi-hours").textContent = todayHours + " " + t("hoursUnit");
        document.getElementById("kpi-hours-sub").textContent = schedules.filter((s) => s.date === today && s.active !== false).length + " shift";

        const activeUsers = users.filter((u) => u.status !== "Blocked").length;
        document.getElementById("kpi-users").textContent = String(activeUsers);
        document.getElementById("kpi-users-sub").textContent = users.length + " total";

        const sortedTx = [...txs].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 5);
        const tbody = document.getElementById("recent-tx-body");
        if (sortedTx.length === 0) {
          tbody.innerHTML = '<tr><td colspan="7" class="empty-state">' + escapeHtml(t("noData")) + "</td></tr>";
        } else {
          tbody.innerHTML = sortedTx.map((tx) =>
            "<tr><td>" + escapeHtml(tx.id) + "</td><td>" + escapeHtml(String(tx.timestamp || "").slice(0, 10)) + "</td><td>" + escapeHtml(tx.user_name) + "</td><td>" + escapeHtml(tx.description) + "</td><td>" + escapeHtml(tx.type) + '</td><td class="tabular-nums">' + fmtIdr(tx.amount) + "</td><td>" + escapeHtml(tx.status) + "</td></tr>"
          ).join("");
        }

        // Chart.js 7-day bar chart
        if (window.Chart) {
          const canvas = document.getElementById("dashboard-tx-chart");
          const existing = window.Chart.getChart(canvas);
          if (existing) existing.destroy();
          const labels = [];
          const inData = [];
          const outData = [];
          for (let i = 6; i >= 0; i--) {
            const d = new Date(); d.setDate(d.getDate() - i);
            const iso = localDateIso(d);
            labels.push(iso.slice(5));
            const dayTxs = txs.filter((x) => {
              const td = new Date(x.timestamp);
              return !isNaN(td.getTime()) && localDateIso(td) === iso;
            });
            inData.push(dayTxs.filter((x) => x.type === "IN").reduce((s, x) => s + Number(x.amount || 0), 0));
            outData.push(dayTxs.filter((x) => x.type === "OUT").reduce((s, x) => s + Number(x.amount || 0), 0));
          }
          const tickColor = adminTheme === "dark" ? "#E2E8F0" : "#0F172A";
          new window.Chart(canvas, {
            type: "bar",
            data: {
              labels,
              datasets: [
                { label: t("inLabel"), data: inData, backgroundColor: "#0284C7" },
                { label: t("outLabel"), data: outData, backgroundColor: "#EA580C" },
              ],
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              plugins: { legend: { labels: { color: tickColor } } },
              scales: { x: { ticks: { color: tickColor } }, y: { ticks: { color: tickColor } } },
            },
          });
        }
      }

      onAdminThemeOrLangChange = renderDashboard;
      document.getElementById("refresh-dashboard-btn").addEventListener("click", async () => {
        invalidateCache("products", "transactions", "schedules", "users", "settings");
        await renderDashboard();
        showToast(adminLang === "en" ? "Dashboard refreshed" : "Dashboard diperbarui", "success");
      });
      await renderDashboard();
    }

    // ---- Page: admin-barang ----
    if (pageType === "admin-barang") {
      let products = [];
      let threshold = 10;
      let page = 1;
      const PAGE_SIZE = 20;
      const modal = wireModalAccessibility("barang-modal-backdrop", "barang-form");

      function renderBarang() {
        const q = document.getElementById("search-barang").value.trim().toLowerCase();
        const cat = document.getElementById("filter-category").value;
        const st = document.getElementById("filter-status").value;
        const tbody = document.getElementById("barang-tbody");

        const catSel = document.getElementById("filter-category");
        const prevCat = catSel.value;
        const uniqCats = Array.from(new Set(products.map((p) => p.category).filter(Boolean)));
        catSel.innerHTML = '<option value="">' + escapeHtml(t("allCat")) + "</option>" + uniqCats.map((c) => '<option value="' + escapeHtml(c) + '">' + escapeHtml(c) + "</option>").join("");
        catSel.value = prevCat;

        if (products.length === 0) {
          tbody.innerHTML = '<tr><td colspan="9" class="empty-state"><p>' + escapeHtml(t("noData")) + '</p><button type="button" id="init-products-btn" class="btn btn-primary">' + (adminLang === "en" ? "Initialize Menu Data" : "Inisialisasi Data Menu") + "</button></td></tr>";
          document.getElementById("init-products-btn")?.addEventListener("click", async () => {
            const sd = await getSiteDataCached("/api/site-data");
            const rows = [];
            for (const c of sd?.menu || []) {
              for (const it of c.items || []) {
                for (const v of it.variants || []) {
                  rows.push({ code: v.menu_code, name: it.name, category: c.name, variant: v.variant_name || "Regular", price: v.price_idr, stock: 50, status: "Aktif" });
                }
              }
            }
            await api.bulkUpsertProducts(rows);
            await loadBarang();
          });
          return;
        }

        const filtered = products.filter((p) => {
          if (cat && p.category !== cat) return false;
          if (st && p.status !== st) return false;
          if (q && !(String(p.code) + " " + p.name + " " + p.category).toLowerCase().includes(q)) return false;
          return true;
        });

        const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        if (page > totalPages) page = totalPages;
        const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

        if (slice.length === 0) {
          tbody.innerHTML = '<tr><td colspan="9" class="empty-state">' + escapeHtml(t("noData")) + "</td></tr>";
        } else {
          tbody.innerHTML = slice.map((p) => {
            const stockCls = Number(p.stock) <= threshold ? "badge-warn" : "badge-info";
            return "<tr>" +
              "<td>" + escapeHtml(p.id) + "</td>" +
              '<td class="tabular-nums">' + escapeHtml(normalizeCode(p.code)) + "</td>" +
              "<td>" + escapeHtml(p.name) + "</td>" +
              "<td>" + escapeHtml(p.category) + "</td>" +
              "<td>" + escapeHtml(p.variant) + "</td>" +
              '<td class="tabular-nums">' + fmtIdr(p.price) + "</td>" +
              '<td class="tabular-nums"><span class="badge ' + stockCls + '">' + escapeHtml(p.stock) + "</span></td>" +
              "<td>" + escapeHtml(p.status) + "</td>" +
              '<td><button type="button" class="btn" data-edit="' + escapeHtml(p.id) + '">' + (adminLang === "en" ? "Edit" : "Ubah") + '</button> <button type="button" class="btn btn-danger" data-del="' + escapeHtml(p.id) + '">' + (adminLang === "en" ? "Delete" : "Hapus") + "</button></td>" +
              "</tr>";
          }).join("");
        }
        document.getElementById("prev-page").disabled = page <= 1;
        document.getElementById("next-page").disabled = page >= totalPages;
        document.getElementById("barang-page-info").textContent = page + " / " + totalPages;

        tbody.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
          const item = products.find((x) => x.id === b.dataset.edit);
          if (!item) return;
          document.getElementById("barang-id").value = item.id;
          document.getElementById("barang-code").value = normalizeCode(item.code);
          document.getElementById("barang-name").value = item.name;
          const catEl = document.getElementById("barang-category");
          if (item.category && !Array.from(catEl.options).some((o) => o.value === item.category)) {
            const opt = document.createElement("option");
            opt.value = item.category; opt.textContent = item.category;
            catEl.appendChild(opt);
          }
          catEl.value = item.category || "";
          document.getElementById("barang-variant").value = item.variant || "Regular";
          document.getElementById("barang-price").value = String(item.price ?? 0);
          document.getElementById("barang-stock").value = String(item.stock ?? 0);
          document.getElementById("barang-status").value = item.status || "Aktif";
          modal.open(b);
        }));

        tbody.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
          if (await openConfirmModal(adminLang === "en" ? "Delete this product?" : "Hapus barang ini?")) {
            await api.deleteProduct(b.dataset.del);
            showToast(adminLang === "en" ? "Product deleted" : "Barang dihapus", "success");
            await loadBarang();
          }
        }));
      }

      async function loadBarang() {
        const [pRes, sRes] = await Promise.all([api.getProducts(), api.getSettings()]);
        products = pRes?.items || [];
        threshold = Number(sRes?.settings?.low_stock_threshold || 10);
        renderBarang();
      }

      onAdminThemeOrLangChange = renderBarang;
      document.getElementById("search-barang").addEventListener("input", () => { page = 1; renderBarang(); });
      document.getElementById("filter-category").addEventListener("change", () => { page = 1; renderBarang(); });
      document.getElementById("filter-status").addEventListener("change", () => { page = 1; renderBarang(); });
      document.getElementById("prev-page").addEventListener("click", () => { if (page > 1) { page--; renderBarang(); } });
      document.getElementById("next-page").addEventListener("click", () => { page++; renderBarang(); });

      document.getElementById("add-barang-btn").addEventListener("click", (e) => {
        document.getElementById("barang-form").reset();
        document.getElementById("barang-id").value = "";
        modal.open(e.currentTarget);
      });

      document.getElementById("barang-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = document.getElementById("barang-id").value;
        const payload = {
          code: normalizeCode(document.getElementById("barang-code").value),
          name: document.getElementById("barang-name").value.trim(),
          category: document.getElementById("barang-category").value,
          variant: document.getElementById("barang-variant").value.trim() || "Regular",
          price: Number(document.getElementById("barang-price").value) || 0,
          stock: Number(document.getElementById("barang-stock").value) || 0,
          status: document.getElementById("barang-status").value || "Aktif",
        };
        if (id) await api.updateProduct(id, payload);
        else await api.createProduct(payload);
        modal.close();
        showToast(adminLang === "en" ? "Product saved" : "Barang disimpan", "success");
        await loadBarang();
      });

      document.getElementById("export-csv-btn").addEventListener("click", () => {
        const csv = toCsvRfc4180(["id", "code", "name", "category", "variant", "price", "stock", "status"], products);
        triggerDownload("products-lessfille.csv", csv);
        showToast(adminLang === "en" ? "CSV exported" : "CSV diekspor", "success");
      });

      document.getElementById("import-csv-input").addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const rows = parseCsvRfc4180(text);
          if (rows.length <= 1) throw new Error("CSV kosong atau hanya header");
          const headers = rows[0].map((h) => h.trim().toLowerCase());
          const colIdx = (name, fallback) => { const idx = headers.indexOf(name); return idx >= 0 ? idx : fallback; };
          const items = rows.slice(1).map((r) => ({
            code: normalizeCode(r[colIdx("code", 1)] ?? r[0] ?? ""),
            name: (r[colIdx("name", 2)] ?? "").trim(),
            category: (r[colIdx("category", 3)] ?? "").trim(),
            variant: (r[colIdx("variant", 4)] ?? "").trim() || "Regular",
            price: Number(r[colIdx("price", 5)] ?? 0) || 0,
            stock: Number(r[colIdx("stock", 6)] ?? 0) || 0,
            status: (r[colIdx("status", 7)] ?? "").trim() || "Aktif",
          }));
          await api.bulkUpsertProducts(items);
          showToast("Import CSV selesai (" + items.length + ")", "success");
          await loadBarang();
        } catch (err) {
          showToast("Import CSV gagal: " + err.message, "error");
        } finally {
          e.target.value = "";
        }
      });

      await loadBarang();
    }

    // ---- Page: admin-uang ----
    if (pageType === "admin-uang") {
      let txs = [];
      let page = 1;
      const PAGE_SIZE = 20;
      const modal = wireModalAccessibility("tx-modal-backdrop", "tx-form");

      function renderUang() {
        const q = document.getElementById("tx-search").value.trim().toLowerCase();
        const tp = document.getElementById("tx-type-filter").value;
        const ds = document.getElementById("tx-date-start").value;
        const de = document.getElementById("tx-date-end").value;

        const filtered = txs.filter((x) => {
          if (tp && x.type !== tp) return false;
          const iso = x.timestamp ? localDateIso(new Date(x.timestamp)) : "";
          if (ds && iso < ds) return false;
          if (de && iso > de) return false;
          if (q && !(x.id + " " + x.user_name + " " + x.description + " " + x.category).toLowerCase().includes(q)) return false;
          return true;
        });

        const totalIn = filtered.filter((x) => x.type === "IN").reduce((s, x) => s + Number(x.amount || 0), 0);
        const totalOut = filtered.filter((x) => x.type === "OUT").reduce((s, x) => s + Number(x.amount || 0), 0);
        document.getElementById("uang-in").textContent = fmtIdr(totalIn);
        document.getElementById("uang-out").textContent = fmtIdr(totalOut);
        document.getElementById("uang-balance").textContent = fmtIdr(totalIn - totalOut);

        // Chronological running balance
        const chrono = [...filtered].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
        let run = 0;
        const balMap = new Map();
        for (const c of chrono) {
          run += c.type === "OUT" ? -Number(c.amount || 0) : Number(c.amount || 0);
          balMap.set(c.id, run);
        }

        const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        if (page > totalPages) page = totalPages;
        const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
        const tbody = document.getElementById("uang-tbody");

        if (slice.length === 0) {
          tbody.innerHTML = '<tr><td colspan="10" class="empty-state">' + escapeHtml(t("noData")) + "</td></tr>";
        } else {
          tbody.innerHTML = slice.map((x) =>
            "<tr>" +
            "<td>" + escapeHtml(x.id) + "</td>" +
            "<td>" + escapeHtml(String(x.timestamp || "").slice(0, 10)) + "</td>" +
            "<td>" + escapeHtml(x.user_name) + "</td>" +
            "<td>" + escapeHtml(x.description) + "</td>" +
            "<td>" + escapeHtml(x.category) + "</td>" +
            "<td>" + escapeHtml(x.type) + "</td>" +
            '<td class="tabular-nums">' + fmtIdr(x.amount) + "</td>" +
            '<td class="tabular-nums">' + fmtIdr(balMap.get(x.id) || 0) + "</td>" +
            '<td><button type="button" class="btn badge ' + (x.status === "Selesai" ? "badge-info" : "badge-warn") + '" data-toggle-status="' + escapeHtml(x.id) + '">' + escapeHtml(x.status) + "</button></td>" +
            '<td><button type="button" class="btn btn-danger" data-del="' + escapeHtml(x.id) + '">' + (adminLang === "en" ? "Delete" : "Hapus") + "</button></td>" +
            "</tr>"
          ).join("");
        }
        document.getElementById("uang-prev").disabled = page <= 1;
        document.getElementById("uang-next").disabled = page >= totalPages;

        tbody.querySelectorAll("[data-toggle-status]").forEach((b) => b.addEventListener("click", async () => {
          const item = txs.find((x) => x.id === b.dataset.toggleStatus);
          if (!item) return;
          const next = item.status === "Selesai" ? "Proses" : "Selesai";
          await api.updateTransaction(item.id, { status: next });
          showToast("Status: " + next, "success");
          await loadUang();
        }));
        tbody.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
          if (await openConfirmModal(adminLang === "en" ? "Delete transaction?" : "Hapus transaksi?")) {
            await api.deleteTransaction(b.dataset.del);
            showToast(adminLang === "en" ? "Deleted" : "Dihapus", "success");
            await loadUang();
          }
        }));

        if (window.Chart) {
          const tickColor = adminTheme === "dark" ? "#E2E8F0" : "#0F172A";
          const pieCanvas = document.getElementById("uang-pie-chart");
          window.Chart.getChart(pieCanvas)?.destroy();
          const byCat = new Map();
          for (const x of filtered) byCat.set(x.category || "Other", (byCat.get(x.category || "Other") || 0) + Number(x.amount || 0));
          const catLabels = Array.from(byCat.keys());
          const palette = ["#0284C7", "#059669", "#D97706", "#DC2626", "#7C3AED", "#DB2777", "#0D9488", "#4F46E5", "#CA8A04", "#0369A1"];
          const colors = catLabels.map((_, i) => palette[i % palette.length]);
          new window.Chart(pieCanvas, {
            type: "pie",
            data: { labels: catLabels, datasets: [{ data: catLabels.map((k) => byCat.get(k)), backgroundColor: colors }] },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: tickColor } } } },
          });

          const barCanvas = document.getElementById("uang-bar-chart");
          window.Chart.getChart(barCanvas)?.destroy();
          new window.Chart(barCanvas, {
            type: "bar",
            data: {
              labels: ["W1", "W2", "W3", "W4"],
              datasets: [
                { label: t("inLabel"), data: [totalIn * 0.2, totalIn * 0.3, totalIn * 0.2, totalIn * 0.3], backgroundColor: "#0284C7" },
                { label: t("outLabel"), data: [totalOut * 0.25, totalOut * 0.25, totalOut * 0.25, totalOut * 0.25], backgroundColor: "#EA580C" },
              ],
            },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: tickColor } } }, scales: { x: { ticks: { color: tickColor } }, y: { ticks: { color: tickColor } } } },
          });
        }
      }

      async function loadUang() {
        const res = await api.getTransactions();
        txs = res?.items || [];
        renderUang();
      }

      onAdminThemeOrLangChange = renderUang;
      ["tx-search", "tx-date-start", "tx-date-end"].forEach((id) => document.getElementById(id).addEventListener("input", () => { page = 1; renderUang(); }));
      document.getElementById("tx-type-filter").addEventListener("change", () => { page = 1; renderUang(); });
      document.getElementById("uang-prev").addEventListener("click", () => { if (page > 1) { page--; renderUang(); } });
      document.getElementById("uang-next").addEventListener("click", () => { page++; renderUang(); });
      document.getElementById("tx-add-btn").addEventListener("click", (e) => { document.getElementById("tx-form").reset(); modal.open(e.currentTarget); });
      document.getElementById("tx-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        await api.createTransaction({
          type: document.getElementById("tx-type").value,
          category: document.getElementById("tx-category").value.trim(),
          user_name: document.getElementById("tx-user").value.trim(),
          amount: Number(document.getElementById("tx-amount").value) || 0,
          description: document.getElementById("tx-desc").value.trim(),
          status: "Selesai",
        });
        modal.close();
        showToast(adminLang === "en" ? "Transaction recorded" : "Transaksi dicatat", "success");
        await loadUang();
      });
      document.getElementById("tx-export-btn").addEventListener("click", () => {
        triggerDownload("transactions-lessfille.csv", toCsvRfc4180(["id", "timestamp", "user_name", "user_email", "description", "category", "type", "amount", "status", "branch"], txs));
        showToast("CSV exported", "success");
      });

      await loadUang();
    }

    // ---- Page: admin-jam ----
    if (pageType === "admin-jam") {
      let schedules = [];
      let calDate = new Date();
      let selectedDate = "";
      const modal = wireModalAccessibility("shift-modal-backdrop", "shift-form");
      let fpFilter = null;
      let fpModal = null;

      if (window.flatpickr) {
        fpFilter = window.flatpickr("#shift-date-filter", {
          dateFormat: "Y-m-d",
          onChange: (_, str) => { selectedDate = str || ""; renderJam(); },
        });
        fpModal = window.flatpickr("#shift-date", { dateFormat: "Y-m-d" });
      }

      function renderCalendar() {
        const y = calDate.getFullYear(), m = calDate.getMonth();
        document.getElementById("mini-cal-month").textContent = y + "-" + String(m + 1).padStart(2, "0");
        const days = new Date(y, m + 1, 0).getDate();
        const grid = document.getElementById("mini-cal-grid");
        const shiftDates = new Set(schedules.map((s) => s.date));
        let html = "";
        for (let d = 1; d <= days; d++) {
          const iso = y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
          const isSel = selectedDate === iso;
          const hasDot = shiftDates.has(iso);
          html += '<button type="button" class="mini-cal-cell ' + (isSel ? "is-selected" : "") + '" data-cal-day="' + iso + '" aria-label="' + iso + '"><span>' + d + "</span>" + (hasDot ? '<span class="mini-cal-dot"></span>' : "") + "</button>";
        }
        grid.innerHTML = html;
        grid.querySelectorAll("[data-cal-day]").forEach((btn) => btn.addEventListener("click", () => {
          const day = btn.dataset.calDay;
          if (selectedDate === day) {
            selectedDate = "";
            if (fpFilter) fpFilter.clear();
            else document.getElementById("shift-date-filter").value = "";
          } else {
            selectedDate = day;
            if (fpFilter) fpFilter.setDate(day, false);
            else document.getElementById("shift-date-filter").value = day;
          }
          renderJam();
        }));
      }

      function renderJam() {
        renderCalendar();
        const br = document.getElementById("shift-branch-filter").value;
        const filtered = schedules.filter((s) => {
          if (selectedDate && s.date !== selectedDate) return false;
          if (br && s.branch !== br) return false;
          return true;
        });
        const tbody = document.getElementById("shift-tbody");
        if (filtered.length === 0) {
          tbody.innerHTML = '<tr><td colspan="8" class="empty-state">' + escapeHtml(t("noData")) + "</td></tr>";
        } else {
          tbody.innerHTML = filtered.map((s) =>
            "<tr>" +
            "<td>" + escapeHtml(s.id) + "</td>" +
            "<td>" + escapeHtml(s.date) + "</td>" +
            "<td>" + escapeHtml(s.shift) + "</td>" +
            "<td>" + escapeHtml(s.start_time + " - " + s.end_time) + "</td>" +
            '<td class="tabular-nums">' + escapeHtml(s.duration_hours) + "</td>" +
            "<td>" + escapeHtml(s.staff) + "</td>" +
            "<td>" + escapeHtml(s.branch) + "</td>" +
            '<td><input type="checkbox" class="toggle-input" aria-label="Toggle shift active" data-toggle="' + escapeHtml(s.id) + '" ' + (s.active !== false ? "checked" : "") + ' /> <button type="button" class="btn" data-edit="' + escapeHtml(s.id) + '">' + (adminLang === "en" ? "Edit" : "Ubah") + '</button> <button type="button" class="btn btn-danger" data-del="' + escapeHtml(s.id) + '">' + (adminLang === "en" ? "Delete" : "Hapus") + "</button></td>" +
            "</tr>"
          ).join("");
        }
        tbody.querySelectorAll("[data-toggle]").forEach((cb) => cb.addEventListener("change", async () => {
          await api.updateSchedule(cb.dataset.toggle, { active: cb.checked });
          showToast("Shift updated", "success");
          await loadJam();
        }));
        tbody.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
          const item = schedules.find((s) => s.id === b.dataset.edit);
          if (!item) return;
          document.getElementById("shift-id").value = item.id;
          if (fpModal) fpModal.setDate(item.date, false);
          document.getElementById("shift-date").value = item.date;
          document.getElementById("shift-name").value = item.shift;
          document.getElementById("shift-start").value = item.start_time;
          document.getElementById("shift-end").value = item.end_time;
          document.getElementById("shift-duration").value = String(item.duration_hours);
          document.getElementById("shift-branch").value = item.branch;
          document.getElementById("shift-staff").value = item.staff;
          modal.open(b);
        }));
        tbody.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
          if (await openConfirmModal("Hapus shift?")) {
            await api.deleteSchedule(b.dataset.del);
            showToast("Shift deleted", "success");
            await loadJam();
          }
        }));
      }

      async function loadJam() {
        const res = await api.getSchedules();
        schedules = res?.items || [];
        renderJam();
      }

      onAdminThemeOrLangChange = renderJam;
      document.getElementById("cal-prev").addEventListener("click", () => { calDate.setMonth(calDate.getMonth() - 1); renderCalendar(); });
      document.getElementById("cal-next").addEventListener("click", () => { calDate.setMonth(calDate.getMonth() + 1); renderCalendar(); });
      document.getElementById("cal-clear-filter").addEventListener("click", () => {
        selectedDate = "";
        if (fpFilter) fpFilter.clear();
        else document.getElementById("shift-date-filter").value = "";
        renderJam();
      });
      document.getElementById("shift-branch-filter").addEventListener("change", renderJam);
      document.getElementById("add-shift-btn").addEventListener("click", (e) => {
        document.getElementById("shift-form").reset();
        document.getElementById("shift-id").value = "";
        if (fpModal) fpModal.setDate(localDateIso(), false);
        modal.open(e.currentTarget);
      });
      document.getElementById("shift-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = document.getElementById("shift-id").value;
        const payload = {
          date: document.getElementById("shift-date").value,
          shift: document.getElementById("shift-name").value,
          start_time: document.getElementById("shift-start").value || "09:00",
          end_time: document.getElementById("shift-end").value || "17:00",
          duration_hours: Number(document.getElementById("shift-duration").value) || 8,
          branch: document.getElementById("shift-branch").value,
          staff: document.getElementById("shift-staff").value.trim(),
          active: true,
        };
        if (id) await api.updateSchedule(id, payload);
        else await api.createSchedule(payload);
        modal.close();
        showToast("Shift saved", "success");
        await loadJam();
      });
      await loadJam();
    }

    // ---- Page: admin-user ----
    if (pageType === "admin-user") {
      let users = [];
      let page = 1;
      const PAGE_SIZE = 20;
      const modal = wireModalAccessibility("user-modal-backdrop", "user-form");

      function renderUsers() {
        const q = document.getElementById("user-search").value.trim().toLowerCase();
        const st = document.getElementById("user-status-filter").value;
        const filtered = users.filter((u) => {
          if (st && u.status !== st) return false;
          if (q && !(u.name + " " + u.email + " " + u.phone).toLowerCase().includes(q)) return false;
          return true;
        });
        const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        if (page > totalPages) page = totalPages;
        const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
        const tbody = document.getElementById("user-tbody");
        if (slice.length === 0) {
          tbody.innerHTML = '<tr><td colspan="8" class="empty-state">' + escapeHtml(t("noData")) + "</td></tr>";
        } else {
          tbody.innerHTML = slice.map((u) =>
            "<tr>" +
            "<td>" + escapeHtml(u.id) + "</td>" +
            "<td>" + escapeHtml(u.name) + "</td>" +
            "<td>" + escapeHtml(u.email) + "</td>" +
            "<td>" + escapeHtml(u.phone) + "</td>" +
            "<td>" + escapeHtml(u.address) + "</td>" +
            "<td>" + escapeHtml(u.branch) + "</td>" +
            '<td><span class="badge ' + (u.status === "Blocked" ? "badge-danger" : "badge-info") + '">' + escapeHtml(u.status) + "</span></td>" +
            '<td><button type="button" class="btn" data-edit="' + escapeHtml(u.id) + '">' + (adminLang === "en" ? "Edit" : "Ubah") + '</button> <button type="button" class="btn" data-toggle-block="' + escapeHtml(u.id) + '">' + (u.status === "Blocked" ? "Unblock" : "Block") + "</button></td>" +
            "</tr>"
          ).join("");
        }
        document.getElementById("u-prev").disabled = page <= 1;
        document.getElementById("u-next").disabled = page >= totalPages;

        tbody.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
          const u = users.find((x) => x.id === b.dataset.edit);
          if (!u) return;
          document.getElementById("u-id").value = u.id;
          document.getElementById("u-name").value = u.name;
          document.getElementById("u-email").value = u.email;
          document.getElementById("u-phone").value = u.phone;
          document.getElementById("u-address").value = u.address;
          document.getElementById("u-branch").value = u.branch;
          modal.open(b);
        }));
        tbody.querySelectorAll("[data-toggle-block]").forEach((b) => b.addEventListener("click", async () => {
          const u = users.find((x) => x.id === b.dataset.toggleBlock);
          if (!u) return;
          const next = u.status === "Blocked" ? "Aktif" : "Blocked";
          if (await openConfirmModal(next + " user " + u.name + "?")) {
            await api.updateUser(u.id, { status: next });
            showToast("User status: " + next, "success");
            await loadUsers();
          }
        }));
      }

      async function loadUsers() {
        const res = await api.getUsers();
        users = res?.items || [];
        renderUsers();
      }

      onAdminThemeOrLangChange = renderUsers;
      document.getElementById("user-search").addEventListener("input", () => { page = 1; renderUsers(); });
      document.getElementById("user-status-filter").addEventListener("change", () => { page = 1; renderUsers(); });
      document.getElementById("u-prev").addEventListener("click", () => { if (page > 1) { page--; renderUsers(); } });
      document.getElementById("u-next").addEventListener("click", () => { page++; renderUsers(); });
      document.getElementById("add-user-btn").addEventListener("click", (e) => {
        document.getElementById("user-form").reset();
        document.getElementById("u-id").value = "";
        modal.open(e.currentTarget);
      });
      document.getElementById("user-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = document.getElementById("u-id").value;
        const payload = {
          name: document.getElementById("u-name").value.trim(),
          email: document.getElementById("u-email").value.trim().toLowerCase(),
          phone: document.getElementById("u-phone").value.trim(),
          address: document.getElementById("u-address").value.trim(),
          branch: document.getElementById("u-branch").value,
        };
        if (id) await api.updateUser(id, payload);
        else await api.upsertUser(payload);
        modal.close();
        showToast("User saved", "success");
        await loadUsers();
      });
      await loadUsers();
    }

    // ---- Page: admin-pengaturan ----
    if (pageType === "admin-pengaturan") {
      document.getElementById("admin-name").value = sess.admin.name || "";
      document.getElementById("admin-email").value = sess.admin.email || "";
      document.getElementById("api-base-url").value = getApiBase();
      document.getElementById("conn-mode-badge").textContent = getApiBase() ? "Apps Script" : "Local";

      const setRes = await api.getSettings();
      const st = setRes?.settings || {};
      document.getElementById("set-maint").checked = st.maintenance_mode === "true";
      document.getElementById("set-maint-msg").value = st.maintenance_message || "";
      document.getElementById("set-notif-tx").checked = st.notif_new_tx !== "false";
      document.getElementById("set-notif-stock").checked = st.notif_low_stock !== "false";
      document.getElementById("set-notif-shift").checked = st.notif_shift !== "false";
      document.getElementById("set-stock-threshold").value = st.low_stock_threshold || "10";

      document.getElementById("profile-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = document.getElementById("admin-name").value.trim();
        const email = document.getElementById("admin-email").value.trim().toLowerCase();
        const res = await api.updateProfile({ name, email });
        const cur = getAdminSession();
        cur.admin = { ...cur.admin, name: res.admin?.name || name, email: res.admin?.email || email };
        safeLsSet("lessfile_admin_session", JSON.stringify(cur));
        refreshTopbarAdmin(cur.admin);
        showToast("Profile updated", "success");
      });

      document.getElementById("password-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const oldPassword = document.getElementById("pwd-old").value;
        const newPassword = document.getElementById("pwd-new").value;
        const confirm = document.getElementById("pwd-confirm").value;
        if (newPassword !== confirm) {
          showToast("Password confirmation mismatch", "error");
          return;
        }
        try {
          await api.changePassword({ oldPassword, newPassword });
          showToast("Password updated", "success");
          e.target.reset();
        } catch (err) {
          showToast(err?.message || "Password error", "error");
        }
      });

      document.getElementById("save-api-btn").addEventListener("click", async () => {
        const prev = safeLsGet("lessfile_api_base");
        const nextUrl = document.getElementById("api-base-url").value.trim();
        if (nextUrl) safeLsSet("lessfile_api_base", nextUrl);
        else safeLsRemove("lessfile_api_base");
        try {
          invalidateCache("settings");
          await api.getSettings();
          document.getElementById("conn-mode-badge").textContent = nextUrl ? "Apps Script" : "Local";
          refreshTopbarAdmin(getAdminSession()?.admin);
          showToast("API connection verified", "success");
        } catch (err) {
          if (prev !== null) safeLsSet("lessfile_api_base", prev);
          else safeLsRemove("lessfile_api_base");
          showToast("Connection failed, rolled back", "error");
        }
      });

      document.getElementById("sync-remote-btn").addEventListener("click", async () => {
        const db = await ensureLocalDb();
        await api.syncImport(db);
        showToast("Sync remote complete", "success");
      });

      document.getElementById("reset-api-btn").addEventListener("click", () => {
        safeLsSet("lessfile_api_base", "local");
        document.getElementById("api-base-url").value = "";
        document.getElementById("conn-mode-badge").textContent = "Local";
        refreshTopbarAdmin(getAdminSession()?.admin);
        showToast("Reverted to Local mode", "success");
      });

      document.getElementById("system-settings-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        await api.updateSettings({
          maintenance_mode: document.getElementById("set-maint").checked ? "true" : "false",
          maintenance_message: document.getElementById("set-maint-msg").value.trim(),
          notif_new_tx: document.getElementById("set-notif-tx").checked ? "true" : "false",
          notif_low_stock: document.getElementById("set-notif-stock").checked ? "true" : "false",
          notif_shift: document.getElementById("set-notif-shift").checked ? "true" : "false",
          low_stock_threshold: document.getElementById("set-stock-threshold").value,
        });
        await refreshShellData();
        showToast("System settings saved", "success");
      });

      document.getElementById("backup-export-btn").addEventListener("click", async () => {
        const res = await api.getBackup();
        const dump = res?.dump || {};
        for (const ds of ["Products", "Transactions", "Schedules", "Users", "AuditLog"]) {
          const rows = dump[ds] || [];
          const headers = rows[0] ? Object.keys(rows[0]) : ["id"];
          triggerDownload(ds.toLowerCase() + "-backup.csv", toCsvRfc4180(headers, rows));
        }
        showToast("5 CSV backup files exported", "success");
      });

      document.getElementById("reset-data-btn").addEventListener("click", async () => {
        if (!document.getElementById("reset-check").checked || document.getElementById("reset-word").value !== "RESET") {
          showToast("Check confirmation box and type RESET", "error");
          return;
        }
        if (await openConfirmModal("Reset all database sheets?")) {
          await api.resetAll();
          showToast("Database reset complete", "success");
        }
      });

      document.getElementById("settings-logout-btn").addEventListener("click", () => {
        safeLsRemove("lessfile_admin_session");
        window.location.href = "./index.html";
      });
    }

    // ---- Page: admin-audit ----
    if (pageType === "admin-audit") {
      let logs = [];
      let page = 1;
      const PAGE_SIZE = 50;
      function renderAudit() {
        const adm = document.getElementById("audit-admin-filter").value.trim().toLowerCase();
        const act = document.getElementById("audit-action-filter").value;
        const filtered = logs.filter((l) => {
          if (act && l.action !== act) return false;
          if (adm && !(String(l.admin) + " " + l.target + " " + l.details).toLowerCase().includes(adm)) return false;
          return true;
        });
        const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        if (page > totalPages) page = totalPages;
        const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
        const tbody = document.getElementById("audit-tbody");
        if (slice.length === 0) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-state">' + escapeHtml(t("noData")) + "</td></tr>";
        } else {
          tbody.innerHTML = slice.map((l) =>
            "<tr><td>" + escapeHtml(l.timestamp) + "</td><td>" + escapeHtml(l.admin) + "</td><td>" + escapeHtml(l.action) + "</td><td>" + escapeHtml(l.target) + "</td><td>" + escapeHtml(l.status) + "</td><td>" + escapeHtml(l.details) + "</td></tr>"
          ).join("");
        }
        document.getElementById("aud-prev").disabled = page <= 1;
        document.getElementById("aud-next").disabled = page >= totalPages;
      }
      onAdminThemeOrLangChange = renderAudit;
      document.getElementById("audit-admin-filter").addEventListener("input", () => { page = 1; renderAudit(); });
      document.getElementById("audit-action-filter").addEventListener("change", () => { page = 1; renderAudit(); });
      document.getElementById("aud-prev").addEventListener("click", () => { if (page > 1) { page--; renderAudit(); } });
      document.getElementById("aud-next").addEventListener("click", () => { page++; renderAudit(); });
      const res = await api.getAudit();
      logs = res?.items || [];
      renderAudit();
    }
  }
})();
`;
