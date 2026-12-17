import { api } from "./api.js";
import { guard, logout } from "./auth.js";
import { showToast } from "./toast.js";

const NAV_ITEMS = [
  { id: "home", label: "Dashboard", href: "./home.html", icon: "grid" },
  { id: "barang", label: "Barang", href: "./barang.html", icon: "box" },
  { id: "uang", label: "Uang & Transaksi", href: "./uang.html", icon: "wallet" },
  { id: "jam", label: "Jam & Shift", href: "./jam.html", icon: "clock" },
  { id: "user", label: "Manajemen User", href: "./user.html", icon: "users" },
  { id: "pengaturan", label: "Pengaturan", href: "./pengaturan.html", icon: "sliders" },
  { id: "audit", label: "Audit Log", href: "./audit.html", icon: "list" },
];

function iconSvg(name) {
  const icons = {
    grid: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>`,
    box: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`,
    wallet: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>`,
    clock: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
    users: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    sliders: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
    list: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
    store: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`,
    logout: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  };
  return icons[name] || "";
}

export function formatRp(amount) {
  return `Rp ${(Number(amount) || 0).toLocaleString("id-ID")}`;
}

export function formatDateTime(iso) {
  if (!iso) return "-";
  try {
    return new Date(iso).toLocaleString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (_) {
    return iso;
  }
}

export function initAdminShell({ activePage, title, breadcrumb = "Admin Panel" }) {
  const session = guard();
  if (!session) return null;

  const sidebarEl = document.getElementById("admin-sidebar");
  const backdropEl = document.getElementById("sidebar-backdrop");
  const topbarEl = document.getElementById("admin-topbar");
  const maintBanner = document.getElementById("admin-maint-banner");

  const initials = (session.admin?.name || "A")
    .split(/\s+/)
    .map((s) => s[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  if (sidebarEl) {
    sidebarEl.innerHTML = `
      <div>
        <div class="sidebar-brand">
          <span class="sidebar-logo">LF</span>
          <div>
            <div class="sidebar-brand-title">LessFille Admin</div>
            <div class="sidebar-brand-sub">Chicken LessFille Solo</div>
          </div>
        </div>
        <nav class="sidebar-nav" aria-label="Admin navigation">
          ${NAV_ITEMS.map(
            (item) => `
            <a href="${item.href}" class="sidebar-link${item.id === activePage ? " is-active" : ""}">
              ${iconSvg(item.icon)}
              <span>${item.label}</span>
            </a>
          `
          ).join("")}
        </nav>
      </div>
      <div class="sidebar-footer">
        <a href="../" class="sidebar-link">
          ${iconSvg("store")}
          <span>Lihat Storefront</span>
        </a>
        <button type="button" id="sidebar-logout-btn" class="sidebar-link">
          ${iconSvg("logout")}
          <span>Logout</span>
        </button>
      </div>
    `;
    sidebarEl.querySelector("#sidebar-logout-btn")?.addEventListener("click", () => logout());
  }

  if (topbarEl) {
    topbarEl.innerHTML = `
      <div class="topbar-left">
        <button type="button" id="hamburger-btn" class="hamburger-btn" aria-label="Buka menu navigasi">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
        </button>
        <div class="topbar-title-group">
          <div class="topbar-breadcrumb">${breadcrumb}</div>
          <h1 class="topbar-title">${title}</h1>
        </div>
      </div>
      <div class="topbar-right">
        <span class="conn-pill" title="Sumber database aktif">
          <span class="conn-dot"></span>
          <span>${api.getConnectionMode()}</span>
        </span>
        <button type="button" id="notif-bell-btn" class="notif-btn" aria-label="Notifikasi sistem">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          <span id="notif-count-badge" class="notif-badge" hidden>0</span>
        </button>
        <div class="admin-chip">
          <span class="admin-avatar">${initials}</span>
          <span class="admin-chip-name">${session.admin?.name || "Admin"}</span>
        </div>
      </div>
    `;

    const toggleDrawer = (open) => {
      sidebarEl?.classList.toggle("is-open", open);
      backdropEl?.classList.toggle("is-open", open);
    };
    topbarEl.querySelector("#hamburger-btn")?.addEventListener("click", () => toggleDrawer(true));
    backdropEl?.addEventListener("click", () => toggleDrawer(false));

    // Populate notification count & maintenance banner asynchronously
    Promise.all([api.getProducts(), api.getTransactions(), api.getSettings()])
      .then(([prodRes, txRes, setRes]) => {
        const settings = setRes.settings || {};
        if (maintBanner && settings.maintenance_mode === "true") {
          maintBanner.hidden = false;
          maintBanner.textContent = `Mode Pemeliharaan AKTIF — Pengunjung melihat banner pemeliharaan.`;
        }
        const threshold = Number(settings.low_stock_threshold || 10);
        const lowStock = (prodRes.items || []).filter((p) => Number(p.stock) <= threshold).length;
        const pendingOrders = (txRes.items || []).filter((t) => t.status === "Proses").length;
        const totalAlerts = lowStock + pendingOrders;
        const badge = document.getElementById("notif-count-badge");
        if (badge && totalAlerts > 0) {
          badge.hidden = false;
          badge.textContent = String(totalAlerts);
        }
        topbarEl.querySelector("#notif-bell-btn")?.addEventListener("click", () => {
          showToast(`${pendingOrders} pesanan Proses · ${lowStock} barang stok rendah (≤${threshold})`, totalAlerts > 0 ? "warn" : "success");
        });
      })
      .catch(() => {});
  }

  return session;
}
