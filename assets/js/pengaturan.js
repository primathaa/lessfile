import { api } from "./api.js";
import { logout } from "./auth.js";
import { initAdminShell } from "./admin-shell.js";
import { DEFAULT_CONFIG } from "./config.js";
import { openConfirmModal, showToast } from "./toast.js";

const session = initAdminShell({
  activePage: "pengaturan",
  title: "Pengaturan Sistem",
  breadcrumb: "Konfigurasi",
});

function downloadCsv(filename, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const csv = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

async function loadSettings() {
  if (!session) return;
  document.getElementById("admin-name").value = session.admin?.name || "";
  document.getElementById("admin-email").value = session.admin?.email || "";
  document.getElementById("api-base-url").value = api.getApiBase();
  document.getElementById("conn-mode-badge").textContent = api.getConnectionMode();

  try {
    const res = await api.getSettings();
    const s = res.settings || {};
    document.getElementById("set-maint").checked = s.maintenance_mode === "true";
    document.getElementById("set-maint-msg").value =
      s.maintenance_message || "Situs sedang dalam pemeliharaan. Terima kasih atas pengertiannya.";
    document.getElementById("set-notif-tx").checked = s.notif_new_tx !== "false";
    document.getElementById("set-notif-stock").checked = s.notif_low_stock !== "false";
    document.getElementById("set-notif-shift").checked = s.notif_shift !== "false";
    document.getElementById("set-stock-threshold").value = s.low_stock_threshold || "10";
  } catch (err) {
    showToast(err?.message || "Gagal memuat pengaturan", "error");
  }
}

document.getElementById("profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const res = await api.updateAdminProfile({
      name: document.getElementById("admin-name").value.trim(),
      email: document.getElementById("admin-email").value.trim(),
    });
    const cur = JSON.parse(localStorage.getItem(DEFAULT_CONFIG.SESSION_STORAGE_KEY) || "{}");
    cur.admin = res.admin;
    localStorage.setItem(DEFAULT_CONFIG.SESSION_STORAGE_KEY, JSON.stringify(cur));
    showToast("Profil admin diperbarui", "success");
  } catch (err) {
    showToast(err?.message || "Gagal memperbarui profil", "error");
  }
});

document.getElementById("password-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const oldPwd = document.getElementById("pwd-old").value;
  const newPwd = document.getElementById("pwd-new").value;
  const confirmPwd = document.getElementById("pwd-confirm").value;
  if (newPwd !== confirmPwd) {
    showToast("Konfirmasi password tidak cocok", "error");
    return;
  }
  try {
    await api.changeAdminPassword(oldPwd, newPwd);
    e.target.reset();
    showToast("Password berhasil diperbarui", "success");
  } catch (err) {
    showToast(err?.message || "Gagal mengubah password", "error");
  }
});

document.getElementById("save-api-btn").addEventListener("click", async () => {
  const url = document.getElementById("api-base-url").value.trim();
  if (!url) {
    showToast("Masukkan URL Web App Google Apps Script terlebih dahulu", "warn");
    return;
  }
  try {
    await api.testConnection(url);
    document.getElementById("conn-mode-badge").textContent = api.getConnectionMode();
    showToast("Koneksi ke Google Sheets berhasil!", "success");
  } catch (err) {
    showToast(err?.message || "Gagal terhubung ke Google Sheets", "error");
  }
});

document.getElementById("sync-remote-btn").addEventListener("click", async () => {
  if (!api.getApiBase()) {
    showToast("Simpan URL Google Apps Script terlebih dahulu", "warn");
    return;
  }
  try {
    await api.syncLocalToRemote();
    showToast("Data lokal berhasil disinkronkan ke Google Sheets", "success");
  } catch (err) {
    showToast(err?.message || "Gagal sinkronisasi ke Google Sheets", "error");
  }
});

document.getElementById("reset-api-btn").addEventListener("click", () => {
  api.setApiBase("");
  document.getElementById("api-base-url").value = "";
  document.getElementById("conn-mode-badge").textContent = api.getConnectionMode();
  showToast("Beralih ke mode Local Sheet Storage", "success");
});

document.getElementById("system-settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api.updateSettings({
      maintenance_mode: String(document.getElementById("set-maint").checked),
      maintenance_message: document.getElementById("set-maint-msg").value.trim(),
      notif_new_tx: String(document.getElementById("set-notif-tx").checked),
      notif_low_stock: String(document.getElementById("set-notif-stock").checked),
      notif_shift: String(document.getElementById("set-notif-shift").checked),
      low_stock_threshold: String(document.getElementById("set-stock-threshold").value || "10"),
    });
    const banner = document.getElementById("admin-maint-banner");
    const isMaint = document.getElementById("set-maint").checked;
    if (banner) {
      banner.hidden = !isMaint;
      banner.textContent = "Mode Pemeliharaan AKTIF — Pengunjung melihat banner pemeliharaan.";
    }
    showToast("Pengaturan sistem disimpan", "success");
  } catch (err) {
    showToast(err?.message || "Gagal menyimpan pengaturan", "error");
  }
});

document.getElementById("backup-export-btn").addEventListener("click", async () => {
  try {
    const res = await api.exportAllBackup();
    const dump = res.dump || {};
    const dateTag = new Date().toISOString().slice(0, 10);
    ["Products", "Transactions", "Schedules", "Users", "AuditLog"].forEach((sheet) => {
      if (Array.isArray(dump[sheet]) && dump[sheet].length > 0) {
        downloadCsv(`lessfile-${sheet.toLowerCase()}-${dateTag}.csv`, dump[sheet]);
      }
    });
    showToast("Backup CSV seluruh sheet diunduh", "success");
  } catch (err) {
    showToast(err?.message || "Gagal export backup", "error");
  }
});

document.getElementById("reset-data-btn").addEventListener("click", async () => {
  const checked = document.getElementById("reset-check").checked;
  const word = document.getElementById("reset-word").value.trim();
  if (!checked || word !== "RESET") {
    showToast('Centang konfirmasi dan ketik "RESET" terlebih dahulu', "warn");
    return;
  }
  const ok = await openConfirmModal({
    title: "Konfirmasi Akhir Reset Data",
    message: "Tindakan ini akan me-reset seluruh data operasional ke kondisi awal. Lanjutkan?",
    confirmText: "Ya, Reset Permanen",
    danger: true,
  });
  if (!ok) return;
  try {
    await api.resetAllData("RESET");
    document.getElementById("reset-check").checked = false;
    document.getElementById("reset-word").value = "";
    showToast("Seluruh data berhasil di-reset", "success");
  } catch (err) {
    showToast(err?.message || "Gagal reset data", "error");
  }
});

document.getElementById("settings-logout-btn").addEventListener("click", () => logout());

loadSettings();
