/**
 * Chicken LessFille Solo — Google Sheets API Bridge (Google Apps Script Web App)
 *
 * Cara Deploy:
 * 1. Buka Google Spreadsheet baru atau yang sudah ada.
 * 2. Klik Extensions -> Apps Script, paste seluruh kode ini, lalu Save.
 * 3. Klik Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Salin Web App URL (https://script.google.com/macros/s/.../exec) dan masukkan
 *    ke Admin -> Pengaturan -> Koneksi Google Sheets API (atau assets/js/config.js).
 */

const SHEET_SCHEMAS = {
  AdminAuth: ["id", "email", "name", "password_hash", "role", "updated_at"],
  Products: ["id", "code", "name", "category", "variant", "price", "stock", "status", "updated_at"],
  Transactions: ["id", "timestamp", "user_name", "user_email", "description", "category", "type", "amount", "status", "branch"],
  Schedules: ["id", "date", "shift", "start_time", "end_time", "duration_hours", "staff", "branch", "active"],
  Users: ["id", "name", "email", "phone", "address", "branch", "status", "last_login"],
  Settings: ["key", "value"],
  AuditLog: ["id", "timestamp", "admin", "action", "target", "status", "details"],
};

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sha256Hex(str) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str, Utilities.Charset.UTF_8);
  return digest
    .map((b) => {
      const v = b < 0 ? b + 256 : b;
      return (v < 16 ? "0" : "") + v.toString(16);
    })
    .join("");
}

function getOrCreateSheet(ss, name) {
  let sheet = ss.getSheetByName(name);
  const headers = SHEET_SCHEMAS[name];
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers) sheet.appendRow(headers);
    if (name === "AdminAuth") {
      sheet.appendRow([
        "ADM-001",
        "admin@lessfille.com",
        "Admin LessFille Solo",
        sha256Hex("lessfille2026"),
        "owner",
        new Date().toISOString(),
      ]);
    }
    if (name === "Settings") {
      sheet.appendRow(["store_name", "Chicken LessFille Solo"]);
      sheet.appendRow(["maintenance_mode", "false"]);
      sheet.appendRow(["maintenance_message", "Situs sedang dalam pemeliharaan. Terima kasih atas pengertiannya."]);
      sheet.appendRow(["notif_new_tx", "true"]);
      sheet.appendRow(["notif_low_stock", "true"]);
      sheet.appendRow(["low_stock_threshold", "10"]);
      sheet.appendRow(["notif_shift", "true"]);
    }
  }
  return sheet;
}

function readRows(ss, sheetName) {
  const sheet = getOrCreateSheet(ss, sheetName);
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];
  const headers = values[0];
  return values.slice(1).map((row) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = row[i];
    });
    return obj;
  });
}

function writeAllRows(ss, sheetName, rows) {
  const sheet = getOrCreateSheet(ss, sheetName);
  const headers = SHEET_SCHEMAS[sheetName];
  sheet.clearContents();
  sheet.appendRow(headers);
  if (rows.length > 0) {
    const matrix = rows.map((r) => headers.map((h) => (r[h] !== undefined ? r[h] : "")));
    sheet.getRange(2, 1, matrix.length, headers.length).setValues(matrix);
  }
}

function verifyToken(ss, token) {
  if (!token || !String(token).startsWith("lf_")) return null;
  try {
    const decoded = Utilities.newBlob(Utilities.base64Decode(String(token).slice(3))).getDataAsString();
    const email = decoded.split(":")[0];
    const admins = readRows(ss, "AdminAuth");
    return admins.find((a) => String(a.email).toLowerCase() === String(email).toLowerCase()) || null;
  } catch (e) {
    return null;
  }
}

function appendAudit(ss, adminEmail, action, target, status, details) {
  const rows = readRows(ss, "AuditLog");
  rows.unshift({
    id: "AUD-" + String(Date.now()).slice(-6),
    timestamp: new Date().toISOString(),
    admin: adminEmail || "system",
    action: action,
    target: target,
    status: status,
    details: details || "",
  });
  writeAllRows(ss, "AuditLog", rows.slice(0, 500));
}

function doGet(e) {
  return jsonResponse({ ok: true, service: "Chicken LessFille Solo Sheets API" });
}

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents || "{}");
    const endpoint = payload.endpoint || "";
    const method = (payload.method || "GET").toUpperCase();
    const token = payload.token || "";
    const body = payload.body || {};
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    // Public endpoints
    if (endpoint === "/auth/login" && method === "POST") {
      const email = String(body.email || "").trim().toLowerCase();
      const pwdHash = sha256Hex(String(body.password || ""));
      const admins = readRows(ss, "AdminAuth");
      const admin = admins.find(
        (a) => String(a.email).toLowerCase() === email && String(a.password_hash) === pwdHash
      );
      if (!admin) return jsonResponse({ error: "Email atau password salah", code: 401 });
      const rawToken = Utilities.base64Encode(admin.email + ":" + Date.now()).replace(/=/g, "");
      appendAudit(ss, admin.email, "LOGIN", "AdminAuth", "SUCCESS", "Login " + admin.email);
      return jsonResponse({
        token: "lf_" + rawToken,
        admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      });
    }

    if (endpoint === "/products" && method === "GET") {
      return jsonResponse({ items: readRows(ss, "Products") });
    }
    if (endpoint === "/settings" && method === "GET") {
      const rows = readRows(ss, "Settings");
      const settings = {};
      rows.forEach((r) => {
        settings[r.key] = String(r.value);
      });
      return jsonResponse({ settings: settings });
    }
    if (endpoint === "/transactions" && method === "GET") {
      return jsonResponse({ items: readRows(ss, "Transactions") });
    }
    if (endpoint === "/transactions" && method === "POST") {
      const rows = readRows(ss, "Transactions");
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
        const products = readRows(ss, "Products");
        body.items.forEach((it) => {
          const prod = products.find((p) => String(p.code) === String(it.menuCode));
          if (prod) {
            prod.stock = Math.max(0, Number(prod.stock || 0) - Number(it.qty || 1));
            prod.updated_at = new Date().toISOString();
          }
        });
        writeAllRows(ss, "Products", products);
      }
      rows.unshift(tx);
      writeAllRows(ss, "Transactions", rows);
      appendAudit(ss, body.user_email || "customer", "CREATE", "Transactions:" + tx.id, "SUCCESS", tx.type + " Rp " + tx.amount);
      return jsonResponse({ item: tx });
    }
    if (endpoint === "/users" && method === "POST") {
      const users = readRows(ss, "Users");
      const email = String(body.email || "").trim().toLowerCase();
      const idx = users.findIndex((u) => email && String(u.email).toLowerCase() === email);
      if (idx >= 0) {
        if (users[idx].status === "Blocked") return jsonResponse({ error: "Akun user diblokir", code: 403 });
        users[idx].name = body.name || users[idx].name;
        users[idx].phone = body.phone !== undefined ? body.phone : users[idx].phone;
        users[idx].address = body.address !== undefined ? body.address : users[idx].address;
        users[idx].branch = body.branch !== undefined ? body.branch : users[idx].branch;
        users[idx].last_login = new Date().toISOString();
        writeAllRows(ss, "Users", users);
        return jsonResponse({ item: users[idx] });
      }
      const user = {
        id: "USR-" + String(Date.now()).slice(-5),
        name: body.name || "Pelanggan",
        email: email || "guest-" + Date.now() + "@lessfille.local",
        phone: body.phone || "",
        address: body.address || "",
        branch: body.branch || "",
        status: "Aktif",
        last_login: new Date().toISOString(),
      };
      users.unshift(user);
      writeAllRows(ss, "Users", users);
      return jsonResponse({ item: user });
    }

    // Protected Admin Endpoints
    const admin = verifyToken(ss, token);
    if (!admin) return jsonResponse({ error: "Sesi berakhir atau tidak terautentikasi", code: 401 });

    if (endpoint === "/sync/import" && method === "POST" && body.dump) {
      Object.keys(SHEET_SCHEMAS).forEach((sheetName) => {
        if (sheetName === "Settings" && body.dump.Settings) {
          const kv = Object.keys(body.dump.Settings).map((k) => ({ key: k, value: body.dump.Settings[k] }));
          writeAllRows(ss, "Settings", kv);
        } else if (Array.isArray(body.dump[sheetName])) {
          writeAllRows(ss, sheetName, body.dump[sheetName]);
        }
      });
      return jsonResponse({ ok: true });
    }

    if (endpoint === "/sheets/init" && method === "POST") {
      getOrCreateSheet(ss, body.sheet);
      appendAudit(ss, admin.email, "INIT", body.sheet, "SUCCESS", "Inisialisasi sheet");
      return jsonResponse({ ok: true });
    }

    if (endpoint === "/products" && method === "POST") {
      const rows = readRows(ss, "Products");
      const item = Object.assign({ id: "PRD-" + String(Date.now()).slice(-5), updated_at: new Date().toISOString() }, body);
      rows.unshift(item);
      writeAllRows(ss, "Products", rows);
      appendAudit(ss, admin.email, "CREATE", "Products:" + item.code, "SUCCESS", item.name);
      return jsonResponse({ item: item });
    }
    if (endpoint === "/products/bulk" && method === "POST") {
      const rows = readRows(ss, "Products");
      (body.items || []).forEach((it) => {
        const idx = rows.findIndex((p) => p.code && it.code && String(p.code) === String(it.code));
        if (idx >= 0) rows[idx] = Object.assign({}, rows[idx], it, { updated_at: new Date().toISOString() });
        else rows.unshift(Object.assign({ id: "PRD-" + String(Date.now()).slice(-5), updated_at: new Date().toISOString() }, it));
      });
      writeAllRows(ss, "Products", rows);
      return jsonResponse({ count: (body.items || []).length });
    }
    if (endpoint.indexOf("/products/") === 0) {
      const id = decodeURIComponent(endpoint.split("/")[2]);
      let rows = readRows(ss, "Products");
      if (method === "PUT") {
        const idx = rows.findIndex((r) => String(r.id) === id);
        if (idx === -1) return jsonResponse({ error: "Not found", code: 404 });
        rows[idx] = Object.assign({}, rows[idx], body, { updated_at: new Date().toISOString() });
        writeAllRows(ss, "Products", rows);
        appendAudit(ss, admin.email, "UPDATE", "Products:" + id, "SUCCESS", rows[idx].name);
        return jsonResponse({ item: rows[idx] });
      }
      if (method === "DELETE") {
        rows = rows.filter((r) => String(r.id) !== id);
        writeAllRows(ss, "Products", rows);
        appendAudit(ss, admin.email, "DELETE", "Products:" + id, "SUCCESS", id);
        return jsonResponse({ ok: true });
      }
    }

    if (endpoint.indexOf("/transactions/") === 0) {
      const id = decodeURIComponent(endpoint.split("/")[2]);
      let rows = readRows(ss, "Transactions");
      if (method === "PUT") {
        const idx = rows.findIndex((r) => String(r.id) === id);
        if (idx === -1) return jsonResponse({ error: "Not found", code: 404 });
        rows[idx] = Object.assign({}, rows[idx], body);
        writeAllRows(ss, "Transactions", rows);
        appendAudit(ss, admin.email, "UPDATE", "Transactions:" + id, "SUCCESS", rows[idx].status);
        return jsonResponse({ item: rows[idx] });
      }
      if (method === "DELETE") {
        rows = rows.filter((r) => String(r.id) !== id);
        writeAllRows(ss, "Transactions", rows);
        appendAudit(ss, admin.email, "DELETE", "Transactions:" + id, "SUCCESS", id);
        return jsonResponse({ ok: true });
      }
    }

    if (endpoint === "/schedules" && method === "GET") {
      return jsonResponse({ items: readRows(ss, "Schedules") });
    }
    if (endpoint === "/schedules" && method === "POST") {
      const rows = readRows(ss, "Schedules");
      const item = Object.assign({ id: "SHF-" + String(Date.now()).slice(-5) }, body);
      rows.unshift(item);
      writeAllRows(ss, "Schedules", rows);
      appendAudit(ss, admin.email, "CREATE", "Schedules:" + item.date, "SUCCESS", item.staff);
      return jsonResponse({ item: item });
    }
    if (endpoint.indexOf("/schedules/") === 0) {
      const id = decodeURIComponent(endpoint.split("/")[2]);
      let rows = readRows(ss, "Schedules");
      if (method === "PUT") {
        const idx = rows.findIndex((r) => String(r.id) === id);
        if (idx === -1) return jsonResponse({ error: "Not found", code: 404 });
        rows[idx] = Object.assign({}, rows[idx], body);
        writeAllRows(ss, "Schedules", rows);
        appendAudit(ss, admin.email, "UPDATE", "Schedules:" + id, "SUCCESS", rows[idx].staff);
        return jsonResponse({ item: rows[idx] });
      }
      if (method === "DELETE") {
        rows = rows.filter((r) => String(r.id) !== id);
        writeAllRows(ss, "Schedules", rows);
        appendAudit(ss, admin.email, "DELETE", "Schedules:" + id, "SUCCESS", id);
        return jsonResponse({ ok: true });
      }
    }

    if (endpoint === "/users" && method === "GET") {
      return jsonResponse({ items: readRows(ss, "Users") });
    }
    if (endpoint.indexOf("/users/") === 0 && method === "PUT") {
      const id = decodeURIComponent(endpoint.split("/")[2]);
      const rows = readRows(ss, "Users");
      const idx = rows.findIndex((r) => String(r.id) === id);
      if (idx === -1) return jsonResponse({ error: "Not found", code: 404 });
      rows[idx] = Object.assign({}, rows[idx], body);
      writeAllRows(ss, "Users", rows);
      appendAudit(ss, admin.email, "UPDATE", "Users:" + id, "SUCCESS", rows[idx].status);
      return jsonResponse({ item: rows[idx] });
    }

    if (endpoint === "/settings" && method === "PUT") {
      const current = readRows(ss, "Settings");
      const map = {};
      current.forEach((r) => {
        map[r.key] = String(r.value);
      });
      Object.keys(body).forEach((k) => {
        map[k] = String(body[k]);
      });
      writeAllRows(
        ss,
        "Settings",
        Object.keys(map).map((k) => ({ key: k, value: map[k] }))
      );
      appendAudit(ss, admin.email, "SETTINGS", "Settings", "SUCCESS", "Update settings");
      return jsonResponse({ settings: map });
    }

    if (endpoint === "/auth/profile" && method === "PUT") {
      const admins = readRows(ss, "AdminAuth");
      const idx = admins.findIndex((a) => a.email === admin.email);
      if (idx >= 0) {
        admins[idx].name = body.name || admins[idx].name;
        admins[idx].email = String(body.email || admins[idx].email).toLowerCase();
        admins[idx].updated_at = new Date().toISOString();
        writeAllRows(ss, "AdminAuth", admins);
        appendAudit(ss, admin.email, "UPDATE", "AdminAuth", "SUCCESS", "Update profil");
        return jsonResponse({ admin: admins[idx] });
      }
    }

    if (endpoint === "/auth/password" && method === "PUT") {
      const admins = readRows(ss, "AdminAuth");
      const idx = admins.findIndex((a) => a.email === admin.email);
      if (idx >= 0 && admins[idx].password_hash === sha256Hex(String(body.oldPassword || ""))) {
        admins[idx].password_hash = sha256Hex(String(body.newPassword || ""));
        admins[idx].updated_at = new Date().toISOString();
        writeAllRows(ss, "AdminAuth", admins);
        appendAudit(ss, admin.email, "UPDATE", "AdminAuth", "SUCCESS", "Ubah password");
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ error: "Password lama tidak sesuai", code: 400 });
    }

    if (endpoint === "/audit" && method === "GET") {
      return jsonResponse({ items: readRows(ss, "AuditLog") });
    }
    if (endpoint === "/audit" && method === "POST") {
      appendAudit(ss, admin.email, body.action || "INFO", body.target || "-", body.status || "SUCCESS", body.details || "");
      return jsonResponse({ ok: true });
    }

    if (endpoint === "/backup" && method === "GET") {
      const dump = {};
      Object.keys(SHEET_SCHEMAS).forEach((s) => {
        dump[s] = readRows(ss, s);
      });
      return jsonResponse({ dump: dump });
    }

    if (endpoint === "/reset" && method === "POST") {
      if (body.confirm !== "RESET") return jsonResponse({ error: "Invalid confirm", code: 400 });
      ["Products", "Transactions", "Schedules", "Users", "AuditLog"].forEach((s) => writeAllRows(ss, s, []));
      appendAudit(ss, admin.email, "RESET", "AllSheets", "SUCCESS", "Hard reset data");
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "Endpoint not found", code: 404 });
  } catch (err) {
    return jsonResponse({ error: String(err), code: 500 });
  }
}
