import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "../../..");

function sha256Hex(str) {
  return crypto.createHash("sha256").update(String(str || ""), "utf8").digest("hex");
}

function isoDateOffset(daysOffset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isoTimestampOffset(daysOffset = 0, hour = 12) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  d.setHours(hour, 15, 0, 0);
  return d.toISOString();
}

export function normalizeCode(raw) {
  const s = String(raw ?? "").trim();
  if (/^\d+$/.test(s) && s.length < 4) {
    return s.padStart(4, "0");
  }
  return s;
}

export function seedProductsFromMenuTxt(menuPath = path.join(PROJECT_ROOT, "data/lessfilemenu.txt")) {
  const raw = fs.readFileSync(menuPath, "utf8");
  const lines = raw.replace(/\r/g, "").split("\n");
  const rows = [];
  let currentCategory = "";
  let pendingGroup = null;
  let seq = 1;

  for (const rawLine of lines) {
    const line = rawLine.replace(/[\u200B\uFEFF]/g, "").trim();
    if (!line || line === "menu :" || line.startsWith("Upgrade ke Paket") || line.startsWith("Sudah termasuk")) {
      continue;
    }
    if (
      !line.includes("—") &&
      !line.startsWith("-") &&
      line === line.replace(/\([^)]*\)/g, "").toUpperCase().trim().replace(/\s+\(/, " (")
    ) {
      // Category header (strip parenthetical suffix for clean category name)
      const cleaned = line.replace(/\s*\([^)]*\)\s*$/, "").trim();
      currentCategory = cleaned;
      pendingGroup = null;
      continue;
    }
    const headerMatch = line.match(/^([A-Z0-9\s\-]+?)(?:\s*\(([^)]+)\))?$/);
    if (headerMatch && !line.includes("—") && !line.startsWith("-") && /[A-Z]{3,}/.test(headerMatch[1])) {
      currentCategory = headerMatch[1].trim();
      pendingGroup = null;
      continue;
    }
    if (line.startsWith("-") && pendingGroup) {
      const m = line.match(/^-\s*(.+?)\s*\((\d{4})\)\s*$/);
      if (m) {
        rows.push({
          id: `PRD-${String(seq++).padStart(3, "0")}`,
          code: m[2],
          name: m[1].trim(),
          category: currentCategory,
          variant: "Regular",
          price: pendingGroup.price,
          stock: 50,
          status: "Aktif",
          updated_at: new Date().toISOString(),
        });
      }
      continue;
    }
    if (line.includes("—")) {
      const [lhsRaw, rhsRaw] = line.split("—").map((s) => s.trim());
      const itemName = lhsRaw.replace(/\s*\([^)]*\)\s*$/, "").trim();
      if (!/\(\d{4}\)/.test(rhsRaw)) {
        const gm = rhsRaw.match(/(\d+)\s*K/i);
        pendingGroup = { name: itemName, price: gm ? Number(gm[1]) * 1000 : 0 };
        continue;
      }
      pendingGroup = null;
      const parts = rhsRaw.split("|").map((s) => s.trim());
      for (const part of parts) {
        const vm = part.match(/^(?:(Original|Spicy)\s+)?(\d+)\s*K(?:\s*\([^)]*\))*\s*\((\d{4})\)$/i);
        if (vm) {
          rows.push({
            id: `PRD-${String(seq++).padStart(3, "0")}`,
            code: vm[3],
            name: itemName,
            category: currentCategory,
            variant: vm[1] ? vm[1][0].toUpperCase() + vm[1].slice(1).toLowerCase() : "Regular",
            price: Number(vm[2]) * 1000,
            stock: 50,
            status: "Aktif",
            updated_at: new Date().toISOString(),
          });
        }
      }
    }
  }
  return rows;
}

export function createSeedDb() {
  return {
    AdminAuth: [
      {
        id: "ADM-001",
        email: "admin@lessfille.com",
        name: "Admin LessFille Solo",
        password_hash: sha256Hex("lessfille2026"),
        role: "owner",
        updated_at: new Date().toISOString(),
      },
    ],
    Products: seedProductsFromMenuTxt(),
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

export async function startMockAppsScript({
  port = 0,
  delayMs = 0,
  coerceNumericCodes = true,
} = {}) {
  let db = createSeedDb();
  let currentDelayMs = Number(delayMs) || 0;
  let coerceCodes = Boolean(coerceNumericCodes);
  const faultQueue = [];
  const telemetry = {
    totalRequests: 0,
    byEndpoint: {},
    timestamps: [],
    lastRequestHeaders: null,
    requests: [],
  };

  function resetStats() {
    telemetry.totalRequests = 0;
    telemetry.byEndpoint = {};
    telemetry.timestamps = [];
    telemetry.lastRequestHeaders = null;
    telemetry.requests = [];
  }

  function resetDb() {
    db = createSeedDb();
    faultQueue.length = 0;
  }

  function appendAudit(adminEmail, action, target, status, details = "") {
    db.AuditLog.unshift({
      id: "AUD-" + String(Date.now()).slice(-6) + Math.floor(Math.random() * 10),
      timestamp: new Date().toISOString(),
      admin: adminEmail || "system",
      action,
      target,
      status,
      details,
    });
    db.AuditLog = db.AuditLog.slice(0, 500);
  }

  function verifyToken(token) {
    if (!token || !String(token).startsWith("lf_")) return null;
    try {
      const decoded = Buffer.from(String(token).slice(3), "base64").toString("utf8");
      const email = decoded.split(":")[0];
      return (
        db.AdminAuth.find(
          (a) => String(a.email).toLowerCase() === String(email).toLowerCase()
        ) || null
      );
    } catch {
      return null;
    }
  }

  function maybeCoerceProduct(p) {
    if (!coerceCodes) return { ...p };
    const codeStr = String(p.code ?? "").trim();
    if (/^\d+$/.test(codeStr)) {
      return { ...p, code: Number(codeStr) };
    }
    return { ...p };
  }

  async function handleEnvelope(payload) {
    const endpoint = String(payload.endpoint || "");
    const method = String(payload.method || "GET").toUpperCase();
    const token = String(payload.token || "");
    const body = payload.body || {};
    const key = `${method} ${endpoint}`;

    telemetry.totalRequests += 1;
    telemetry.byEndpoint[key] = (telemetry.byEndpoint[key] || 0) + 1;
    telemetry.timestamps.push(Date.now());
    telemetry.requests.push({ endpoint, method, body, at: Date.now() });

    const faultIdx = faultQueue.findIndex(
      (f) => f.endpoint === endpoint && (!f.method || f.method === method)
    );
    if (faultIdx >= 0) {
      const fault = faultQueue.splice(faultIdx, 1)[0];
      return { httpStatus: fault.httpStatus || 500, json: fault.body ?? { error: "Injected fault", code: fault.httpStatus || 500 } };
    }

    if (currentDelayMs > 0) {
      await new Promise((r) => setTimeout(r, currentDelayMs));
    }

    // Public endpoints
    if (endpoint === "/auth/login" && method === "POST") {
      const email = String(body.email || "").trim().toLowerCase();
      const pwdHash = sha256Hex(String(body.password || ""));
      const admin = db.AdminAuth.find(
        (a) => String(a.email).toLowerCase() === email && String(a.password_hash) === pwdHash
      );
      if (!admin) return { httpStatus: 200, json: { error: "Email atau password salah", code: 401 } };
      const rawToken = Buffer.from(`${admin.email}:${Date.now()}`, "utf8").toString("base64").replace(/=+$/, "");
      appendAudit(admin.email, "LOGIN", "AdminAuth", "SUCCESS", `Login ${admin.email}`);
      return {
        httpStatus: 200,
        json: {
          token: `lf_${rawToken}`,
          admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
        },
      };
    }

    if (endpoint === "/products" && method === "GET") {
      return { httpStatus: 200, json: { items: db.Products.map(maybeCoerceProduct) } };
    }

    if (endpoint === "/settings" && method === "GET") {
      const out = {};
      for (const [k, v] of Object.entries(db.Settings)) out[k] = String(v);
      return { httpStatus: 200, json: { settings: out } };
    }

    if (endpoint === "/transactions" && method === "GET") {
      return { httpStatus: 200, json: { items: db.Transactions.map((t) => ({ ...t })) } };
    }

    if (endpoint === "/transactions" && method === "POST") {
      const tx = {
        id: "TX-" + String(Date.now()).slice(-6) + Math.floor(Math.random() * 10),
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
          const targetCode = normalizeCode(it.menuCode);
          const prod = db.Products.find(
            (p) => normalizeCode(p.code) === targetCode || String(p.code) === String(it.menuCode)
          );
          if (prod) {
            prod.stock = Math.max(0, Number(prod.stock || 0) - Number(it.qty || 1));
            prod.updated_at = new Date().toISOString();
          }
        }
      }
      db.Transactions.unshift(tx);
      appendAudit(body.user_email || "customer", "CREATE", `Transactions:${tx.id}`, "SUCCESS", `${tx.type} Rp ${tx.amount}`);
      return { httpStatus: 200, json: { item: tx } };
    }

    if (endpoint === "/users" && method === "POST") {
      const email = String(body.email || "").trim().toLowerCase();
      const idx = db.Users.findIndex((u) => email && String(u.email).toLowerCase() === email);
      if (idx >= 0) {
        if (db.Users[idx].status === "Blocked") {
          return { httpStatus: 200, json: { error: "Akun user diblokir", code: 403 } };
        }
        db.Users[idx].name = body.name || db.Users[idx].name;
        if (body.phone !== undefined) db.Users[idx].phone = body.phone;
        if (body.address !== undefined) db.Users[idx].address = body.address;
        if (body.branch !== undefined) db.Users[idx].branch = body.branch;
        db.Users[idx].last_login = new Date().toISOString();
        return { httpStatus: 200, json: { item: db.Users[idx] } };
      }
      const user = {
        id: "USR-" + String(Date.now()).slice(-5),
        name: body.name || "Pelanggan",
        email: email || `guest-${Date.now()}@lessfille.local`,
        phone: body.phone || "",
        address: body.address || "",
        branch: body.branch || "",
        status: "Aktif",
        last_login: new Date().toISOString(),
      };
      db.Users.unshift(user);
      return { httpStatus: 200, json: { item: user } };
    }

    // Protected Admin Endpoints
    const admin = verifyToken(token);
    if (!admin) {
      return { httpStatus: 200, json: { error: "Sesi berakhir atau tidak terautentikasi", code: 401 } };
    }

    if (endpoint === "/sync/import" && method === "POST" && body.dump) {
      for (const k of ["AdminAuth", "Products", "Transactions", "Schedules", "Users", "AuditLog"]) {
        if (Array.isArray(body.dump[k])) db[k] = body.dump[k];
      }
      if (body.dump.Settings && typeof body.dump.Settings === "object") {
        db.Settings = { ...db.Settings, ...body.dump.Settings };
      }
      return { httpStatus: 200, json: { ok: true } };
    }

    if (endpoint === "/sheets/init" && method === "POST") {
      appendAudit(admin.email, "INIT", body.sheet || "All", "SUCCESS", "Inisialisasi sheet");
      return { httpStatus: 200, json: { ok: true } };
    }

    if (endpoint === "/products" && method === "POST") {
      const item = {
        id: "PRD-" + String(Date.now()).slice(-5),
        updated_at: new Date().toISOString(),
        ...body,
      };
      db.Products.unshift(item);
      appendAudit(admin.email, "CREATE", `Products:${item.code}`, "SUCCESS", item.name);
      return { httpStatus: 200, json: { item } };
    }

    if (endpoint === "/products/bulk" && method === "POST") {
      const items = Array.isArray(body.items) ? body.items : [];
      for (const it of items) {
        const idx = db.Products.findIndex(
          (p) => p.code && it.code && normalizeCode(p.code) === normalizeCode(it.code)
        );
        if (idx >= 0) {
          db.Products[idx] = { ...db.Products[idx], ...it, updated_at: new Date().toISOString() };
        } else {
          db.Products.unshift({
            id: "PRD-" + String(Date.now()).slice(-5) + Math.floor(Math.random() * 10),
            updated_at: new Date().toISOString(),
            ...it,
          });
        }
      }
      return { httpStatus: 200, json: { count: items.length } };
    }

    if (endpoint.startsWith("/products/")) {
      const id = decodeURIComponent(endpoint.split("/")[2] || "");
      if (method === "PUT") {
        const idx = db.Products.findIndex((r) => String(r.id) === id);
        if (idx === -1) return { httpStatus: 200, json: { error: "Not found", code: 404 } };
        db.Products[idx] = { ...db.Products[idx], ...body, updated_at: new Date().toISOString() };
        appendAudit(admin.email, "UPDATE", `Products:${id}`, "SUCCESS", db.Products[idx].name);
        return { httpStatus: 200, json: { item: db.Products[idx] } };
      }
      if (method === "DELETE") {
        db.Products = db.Products.filter((r) => String(r.id) !== id);
        appendAudit(admin.email, "DELETE", `Products:${id}`, "SUCCESS", id);
        return { httpStatus: 200, json: { ok: true } };
      }
    }

    if (endpoint.startsWith("/transactions/")) {
      const id = decodeURIComponent(endpoint.split("/")[2] || "");
      if (method === "PUT") {
        const idx = db.Transactions.findIndex((r) => String(r.id) === id);
        if (idx === -1) return { httpStatus: 200, json: { error: "Not found", code: 404 } };
        db.Transactions[idx] = { ...db.Transactions[idx], ...body };
        appendAudit(admin.email, "UPDATE", `Transactions:${id}`, "SUCCESS", db.Transactions[idx].status);
        return { httpStatus: 200, json: { item: db.Transactions[idx] } };
      }
      if (method === "DELETE") {
        db.Transactions = db.Transactions.filter((r) => String(r.id) !== id);
        appendAudit(admin.email, "DELETE", `Transactions:${id}`, "SUCCESS", id);
        return { httpStatus: 200, json: { ok: true } };
      }
    }

    if (endpoint === "/schedules" && method === "GET") {
      return { httpStatus: 200, json: { items: db.Schedules.map((s) => ({ ...s })) } };
    }

    if (endpoint === "/schedules" && method === "POST") {
      const item = { id: "SHF-" + String(Date.now()).slice(-5), ...body };
      db.Schedules.unshift(item);
      appendAudit(admin.email, "CREATE", `Schedules:${item.date}`, "SUCCESS", item.staff);
      return { httpStatus: 200, json: { item } };
    }

    if (endpoint.startsWith("/schedules/")) {
      const id = decodeURIComponent(endpoint.split("/")[2] || "");
      if (method === "PUT") {
        const idx = db.Schedules.findIndex((r) => String(r.id) === id);
        if (idx === -1) return { httpStatus: 200, json: { error: "Not found", code: 404 } };
        db.Schedules[idx] = { ...db.Schedules[idx], ...body };
        appendAudit(admin.email, "UPDATE", `Schedules:${id}`, "SUCCESS", db.Schedules[idx].staff);
        return { httpStatus: 200, json: { item: db.Schedules[idx] } };
      }
      if (method === "DELETE") {
        db.Schedules = db.Schedules.filter((r) => String(r.id) !== id);
        appendAudit(admin.email, "DELETE", `Schedules:${id}`, "SUCCESS", id);
        return { httpStatus: 200, json: { ok: true } };
      }
    }

    if (endpoint === "/users" && method === "GET") {
      return { httpStatus: 200, json: { items: db.Users.map((u) => ({ ...u })) } };
    }

    if (endpoint.startsWith("/users/") && method === "PUT") {
      const id = decodeURIComponent(endpoint.split("/")[2] || "");
      const idx = db.Users.findIndex((r) => String(r.id) === id);
      if (idx === -1) return { httpStatus: 200, json: { error: "Not found", code: 404 } };
      db.Users[idx] = { ...db.Users[idx], ...body };
      appendAudit(admin.email, "UPDATE", `Users:${id}`, "SUCCESS", db.Users[idx].status);
      return { httpStatus: 200, json: { item: db.Users[idx] } };
    }

    if (endpoint === "/settings" && method === "PUT") {
      for (const [k, v] of Object.entries(body)) {
        db.Settings[k] = String(v);
      }
      appendAudit(admin.email, "SETTINGS", "Settings", "SUCCESS", "Update settings");
      return { httpStatus: 200, json: { settings: { ...db.Settings } } };
    }

    if (endpoint === "/auth/profile" && method === "PUT") {
      const idx = db.AdminAuth.findIndex((a) => a.email === admin.email);
      if (idx >= 0) {
        db.AdminAuth[idx].name = body.name || db.AdminAuth[idx].name;
        db.AdminAuth[idx].email = String(body.email || db.AdminAuth[idx].email).toLowerCase();
        db.AdminAuth[idx].updated_at = new Date().toISOString();
        appendAudit(admin.email, "UPDATE", "AdminAuth", "SUCCESS", "Update profil");
        return { httpStatus: 200, json: { admin: db.AdminAuth[idx] } };
      }
    }

    if (endpoint === "/auth/password" && method === "PUT") {
      const idx = db.AdminAuth.findIndex((a) => a.email === admin.email);
      if (idx >= 0 && db.AdminAuth[idx].password_hash === sha256Hex(String(body.oldPassword || ""))) {
        db.AdminAuth[idx].password_hash = sha256Hex(String(body.newPassword || ""));
        db.AdminAuth[idx].updated_at = new Date().toISOString();
        appendAudit(admin.email, "UPDATE", "AdminAuth", "SUCCESS", "Ubah password");
        return { httpStatus: 200, json: { ok: true } };
      }
      return { httpStatus: 200, json: { error: "Password lama tidak sesuai", code: 400 } };
    }

    if (endpoint === "/audit" && method === "GET") {
      return { httpStatus: 200, json: { items: db.AuditLog.map((a) => ({ ...a })) } };
    }

    if (endpoint === "/audit" && method === "POST") {
      appendAudit(admin.email, body.action || "INFO", body.target || "-", body.status || "SUCCESS", body.details || "");
      return { httpStatus: 200, json: { ok: true } };
    }

    if (endpoint === "/backup" && method === "GET") {
      return { httpStatus: 200, json: { dump: structuredClone(db) } };
    }

    if (endpoint === "/reset" && method === "POST") {
      if (body.confirm !== "RESET") {
        return { httpStatus: 200, json: { error: "Invalid confirm", code: 400 } };
      }
      db.Products = [];
      db.Transactions = [];
      db.Schedules = [];
      db.Users = [];
      db.AuditLog = [];
      appendAudit(admin.email, "RESET", "AllSheets", "SUCCESS", "Hard reset data");
      return { httpStatus: 200, json: { ok: true } };
    }

    return { httpStatus: 200, json: { error: "Endpoint not found", code: 404 } };
  }

  const server = http.createServer((req, res) => {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Cache-Control": "no-store",
    };

    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (req.method === "GET" && reqUrl.pathname === "/__telemetry") {
      res.writeHead(200, { ...cors, "Content-Type": "application/json" });
      res.end(JSON.stringify(telemetry));
      return;
    }

    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");

      if (req.method === "POST" && reqUrl.pathname === "/__reset") {
        resetDb();
        resetStats();
        res.writeHead(200, { ...cors, "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/__config") {
        try {
          const cfg = JSON.parse(rawBody || "{}");
          if (cfg.delayMs !== undefined) currentDelayMs = Number(cfg.delayMs) || 0;
          if (cfg.coerceNumericCodes !== undefined) coerceCodes = Boolean(cfg.coerceNumericCodes);
          if (cfg.fault) faultQueue.push(cfg.fault);
        } catch {}
        res.writeHead(200, { ...cors, "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (req.method === "GET" && (reqUrl.pathname === "/exec" || reqUrl.pathname === "/")) {
        res.writeHead(200, { ...cors, "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, service: "Chicken LessFille Solo Sheets API" }));
        return;
      }

      if (req.method === "POST" && (reqUrl.pathname === "/exec" || reqUrl.pathname === "/")) {
        telemetry.lastRequestHeaders = { ...req.headers };
        try {
          const payload = JSON.parse(rawBody || "{}");
          const result = await handleEnvelope(payload);
          res.writeHead(result.httpStatus, { ...cors, "Content-Type": "application/json" });
          res.end(JSON.stringify(result.json));
        } catch (err) {
          res.writeHead(200, { ...cors, "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: String(err), code: 500 }));
        }
        return;
      }

      res.writeHead(404, { ...cors, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found", code: 404 }));
    });
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const execUrl = `${baseUrl}/exec`;

  return {
    server,
    port: addr.port,
    baseUrl,
    execUrl,
    get db() {
      return db;
    },
    getTelemetry() {
      return {
        ...telemetry,
        byEndpoint: { ...telemetry.byEndpoint },
      };
    },
    resetStats,
    resetDb,
    setDelay(ms) {
      currentDelayMs = Number(ms) || 0;
    },
    setCoerceNumericCodes(enabled) {
      coerceCodes = Boolean(enabled);
    },
    injectFaultOnce(endpoint, httpStatus = 503, body = { error: "Service Unavailable", code: 503 }, method = null) {
      faultQueue.push({ endpoint, method, httpStatus, body });
    },
    setProductStock(code, stock) {
      const target = normalizeCode(code);
      const p = db.Products.find((item) => normalizeCode(item.code) === target);
      if (p) p.stock = Number(stock);
    },
    setProductStatus(code, status) {
      const target = normalizeCode(code);
      const p = db.Products.find((item) => normalizeCode(item.code) === target);
      if (p) p.status = status;
    },
    setUserStatus(idOrEmail, status) {
      const u = db.Users.find(
        (x) => x.id === idOrEmail || x.email.toLowerCase() === String(idOrEmail).toLowerCase()
      );
      if (u) u.status = status;
    },
    setSetting(key, value) {
      db.Settings[key] = String(value);
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
