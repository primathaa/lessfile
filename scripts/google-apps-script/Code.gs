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
  Users: ["id", "name", "email", "username", "password_hash", "phone", "address", "saved_addresses", "branch", "status", "last_login"],
  Announcements: ["id", "title", "message", "category", "audience", "target_emails", "voucher_code", "discount_type", "discount_value", "min_order", "expires_at", "active", "created_at", "created_by"],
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

    if (endpoint === "/announcements" && method === "GET") {
      return jsonResponse({ items: readRows(ss, "Announcements") });
    }
    if (endpoint === "/auth/user/register" && method === "POST") {
      const users = readRows(ss, "Users");
      const name = String(body.name || "").trim();
      const username = String(body.username || "").trim().replace(/^@/, "").toLowerCase();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!name || !username || !email || email.indexOf("@") < 0) {
        return jsonResponse({ error: "Nama, username, dan email valid wajib diisi", code: 400 });
      }
      if (password.length < 6) return jsonResponse({ error: "Password minimal 6 karakter", code: 400 });
      if (users.some((u) => String(u.username || "").toLowerCase() === username)) {
        return jsonResponse({ error: "Username sudah digunakan", code: 409 });
      }
      const nowIso = new Date().toISOString();
      const pwdHash = sha256Hex(password);
      const savedAddrs = body.address
        ? [{ id: "ADR-" + String(Date.now()).slice(-5), label: "Utama", recipient: name, phone: body.phone || "", address: body.address, branch: body.branch || "", is_default: true }]
        : [];
      let idx = users.findIndex((u) => String(u.email || "").toLowerCase() === email);
      let user;
      if (idx >= 0) {
        if (users[idx].password_hash) return jsonResponse({ error: "Email sudah terdaftar", code: 409 });
        if (users[idx].status === "Blocked") return jsonResponse({ error: "Akun user diblokir", code: 403 });
        users[idx].name = name;
        users[idx].username = username;
        users[idx].password_hash = pwdHash;
        users[idx].phone = body.phone || users[idx].phone || "";
        users[idx].address = body.address || users[idx].address || "";
        users[idx].branch = body.branch || users[idx].branch || "";
        users[idx].saved_addresses = JSON.stringify(savedAddrs);
        users[idx].last_login = nowIso;
        user = Object.assign({}, users[idx]);
      } else {
        user = {
          id: "USR-" + String(Date.now()).slice(-5),
          name: name,
          email: email,
          username: username,
          password_hash: pwdHash,
          phone: body.phone || "",
          address: body.address || "",
          saved_addresses: JSON.stringify(savedAddrs),
          branch: body.branch || "",
          status: "Aktif",
          last_login: nowIso,
        };
        users.unshift(user);
      }
      writeAllRows(ss, "Users", users);
      const anns = readRows(ss, "Announcements");
      const exp = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      anns.unshift({
        id: "ANN-" + String(Date.now()).slice(-6),
        title: (users.length <= 10 ? "Selamat @" + username + "! Member Awal LessFille" : "Selamat Datang @" + username + "!"),
        message: "Terima kasih sudah bergabung di Chicken LessFille Solo. Pakai voucher WELCOME5K sebelum hangus untuk potongan Rp 5.000!",
        category: "milestone",
        audience: "specific",
        target_emails: email,
        voucher_code: "WELCOME5K",
        discount_type: "fixed",
        discount_value: 5000,
        min_order: 15000,
        expires_at: exp,
        active: true,
        created_at: nowIso,
        created_by: "system",
      });
      writeAllRows(ss, "Announcements", anns);
      const pubUser = Object.assign({}, user, { password_hash: "", saved_addresses: savedAddrs });
      const tok = "lfu_" + Utilities.base64EncodeWebSafe(email + ":" + Date.now()).replace(/=+$/, "");
      return jsonResponse({ token: tok, user: pubUser });
    }
    if (endpoint === "/auth/user/login" && method === "POST") {
      const users = readRows(ss, "Users");
      const ident = String(body.identifier || body.email || "").trim().replace(/^@/, "").toLowerCase();
      const pwdHash = sha256Hex(String(body.password || ""));
      const idx = users.findIndex((u) => String(u.email || "").toLowerCase() === ident || String(u.username || "").toLowerCase() === ident);
      if (idx < 0 || !users[idx].password_hash || users[idx].password_hash !== pwdHash) {
        return jsonResponse({ error: "Akun atau password salah", code: 401 });
      }
      if (users[idx].status === "Blocked") return jsonResponse({ error: "Akun user diblokir", code: 403 });
      users[idx].last_login = new Date().toISOString();
      writeAllRows(ss, "Users", users);
      const pubUser = Object.assign({}, users[idx], { password_hash: "" });
      const tok = "lfu_" + Utilities.base64EncodeWebSafe(pubUser.email + ":" + Date.now()).replace(/=+$/, "");
      return jsonResponse({ token: tok, user: pubUser });
    }
    if (endpoint === "/auth/user/profile" && method === "PUT") {
      const users = readRows(ss, "Users");
      const email = String(body.email || "").trim().toLowerCase();
      const idx = users.findIndex((u) => String(u.email || "").toLowerCase() === email);
      if (idx < 0) return jsonResponse({ error: "Akun user tidak ditemukan", code: 404 });
      if (users[idx].status === "Blocked") return jsonResponse({ error: "Akun user diblokir", code: 403 });
      if (body.username !== undefined) {
        const cleanU = String(body.username).trim().replace(/^@/, "").toLowerCase();
        if (cleanU && users.some((u, i) => i !== idx && String(u.username || "").toLowerCase() === cleanU)) {
          return jsonResponse({ error: "Username sudah digunakan", code: 409 });
        }
        users[idx].username = cleanU;
      }
      if (body.name) users[idx].name = String(body.name).trim();
      if (body.phone !== undefined) users[idx].phone = String(body.phone).trim();
      if (body.address !== undefined) users[idx].address = String(body.address).trim();
      if (body.branch !== undefined) users[idx].branch = String(body.branch).trim();
      if (body.saved_addresses !== undefined) {
        users[idx].saved_addresses = typeof body.saved_addresses === "string" ? body.saved_addresses : JSON.stringify(body.saved_addresses);
      }
      users[idx].last_login = new Date().toISOString();
      writeAllRows(ss, "Users", users);
      return jsonResponse({ user: Object.assign({}, users[idx], { password_hash: "" }) });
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

    if (endpoint === "/announcements" && method === "POST") {
      const rows = readRows(ss, "Announcements");
      const item = Object.assign({
        id: "ANN-" + String(Date.now()).slice(-6),
        category: "info",
        audience: "all",
        target_emails: "",
        voucher_code: "",
        discount_type: "fixed",
        discount_value: 0,
        min_order: 0,
        expires_at: "",
        active: true,
        created_at: new Date().toISOString(),
        created_by: admin.email,
      }, body);
      item.voucher_code = String(item.voucher_code || "").trim().toUpperCase();
      item.target_emails = String(item.target_emails || "").trim().toLowerCase();
      rows.unshift(item);
      writeAllRows(ss, "Announcements", rows);
      appendAudit(ss, admin.email, "CREATE", "Announcements:" + item.id, "SUCCESS", item.title || "");
      return jsonResponse({ item: item });
    }
    if (endpoint.indexOf("/announcements/") === 0) {
      const id = decodeURIComponent(endpoint.slice("/announcements/".length));
      const rows = readRows(ss, "Announcements");
      const idx = rows.findIndex((r) => String(r.id) === id);
      if (method === "PUT") {
        if (idx < 0) return jsonResponse({ error: "Not found", code: 404 });
        rows[idx] = Object.assign({}, rows[idx], body, { id: id });
        rows[idx].voucher_code = String(rows[idx].voucher_code || "").trim().toUpperCase();
        rows[idx].target_emails = String(rows[idx].target_emails || "").trim().toLowerCase();
        writeAllRows(ss, "Announcements", rows);
        appendAudit(ss, admin.email, "UPDATE", "Announcements:" + id, "SUCCESS", rows[idx].title || "");
        return jsonResponse({ item: rows[idx] });
      }
      if (method === "DELETE") {
        writeAllRows(ss, "Announcements", rows.filter((r) => String(r.id) !== id));
        appendAudit(ss, admin.email, "DELETE", "Announcements:" + id, "SUCCESS", id);
        return jsonResponse({ ok: true });
      }
    }

    if (endpoint === "/reset" && method === "POST") {
      if (body.confirm !== "RESET") return jsonResponse({ error: "Invalid confirm", code: 400 });
      ["Products", "Transactions", "Schedules", "Users", "Announcements", "AuditLog"].forEach((s) => writeAllRows(ss, s, []));
      appendAudit(ss, admin.email, "RESET", "AllSheets", "SUCCESS", "Hard reset data");
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "Endpoint not found", code: 404 });
  } catch (err) {
    return jsonResponse({ error: String(err), code: 500 });
  }
}
