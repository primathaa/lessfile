import { api } from "../assets/js/api.js";
import { getSavedUserProfile, mountMaintenanceBanner } from "./customer-bridge.js";
import { I18n } from "./i18n.js";

const BASE_PATH = "../";
const i18n = new I18n(BASE_PATH);

const state = {
  transactions: [],
  emailFilter: "",
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function formatDateTime(iso) {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleString(i18n.lang === "en" ? "en-GB" : "id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusBadgeClass(status) {
  const s = String(status || "").toLowerCase();
  if (s === "selesai" || s === "completed") return "ax-badge ax-badge-success";
  if (s === "batal" || s === "cancelled") return "ax-badge ax-badge-primary";
  return "ax-badge ax-badge-soft";
}

function renderHistory() {
  document.title = i18n.t("meta.historyTitle");
  i18n.applyStaticTranslations();

  const tbody = document.getElementById("history-tbody");
  const tableWrap = document.getElementById("history-table-wrap");
  const emptyEl = document.getElementById("history-empty");
  if (!tbody || !tableWrap || !emptyEl) return;

  const filter = state.emailFilter.trim().toLowerCase();
  const filtered = state.transactions.filter((tx) => {
    if (String(tx.type || "IN").toUpperCase() === "OUT") return false;
    if (!filter) return true;
    return (
      String(tx.user_email || "").toLowerCase().includes(filter) ||
      String(tx.user_name || "").toLowerCase().includes(filter)
    );
  });

  tbody.innerHTML = "";
  if (filtered.length === 0) {
    tableWrap.hidden = true;
    emptyEl.hidden = false;
    return;
  }

  tableWrap.hidden = false;
  emptyEl.hidden = true;

  filtered.forEach((tx) => {
    const tr = el("tr", "hover:bg-bg-muted/50 transition-colors");
    tr.appendChild(el("td", "py-3 pr-3 font-bold text-text-primary whitespace-nowrap", tx.id || "-"));
    tr.appendChild(el("td", "py-3 px-3 text-text-secondary whitespace-nowrap", formatDateTime(tx.timestamp)));

    const descTd = el("td", "py-3 px-3 text-text-primary min-w-[200px]");
    descTd.appendChild(el("div", "font-bold break-words", tx.description || "-"));
    const sub = [tx.user_name, tx.user_email].filter(Boolean).join(" · ");
    if (sub) descTd.appendChild(el("div", "text-[11px] text-text-secondary", sub));
    tr.appendChild(descTd);

    tr.appendChild(el("td", "py-3 px-3 text-text-secondary", tx.branch || "-"));
    tr.appendChild(
      el("td", "py-3 px-3 text-right font-extrabold text-text-accent tabular-nums whitespace-nowrap", i18n.formatIDR(tx.amount))
    );

    const statusTd = el("td", "py-3 pl-3 text-right whitespace-nowrap");
    statusTd.appendChild(el("span", statusBadgeClass(tx.status), tx.status || "Proses"));
    tr.appendChild(statusTd);

    tbody.appendChild(tr);
  });
}

async function loadTransactions() {
  try {
    const res = await api.getTransactions();
    state.transactions = Array.isArray(res?.items) ? res.items : [];
  } catch (err) {
    console.error(err);
    state.transactions = [];
  }
  renderHistory();
}

async function boot() {
  await i18n.init();
  i18n.mountToggle("#lang-toggle");
  i18n.mountThemeToggle("[data-theme-toggle]");
  i18n.applyStaticTranslations();

  const saved = getSavedUserProfile();
  const emailInput = document.getElementById("history-email-input");
  if (emailInput && saved.email) {
    emailInput.value = saved.email;
    state.emailFilter = saved.email;
  }

  document.getElementById("history-filter-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    state.emailFilter = emailInput?.value.trim() || "";
    renderHistory();
  });

  document.getElementById("history-reset-btn")?.addEventListener("click", () => {
    if (emailInput) emailInput.value = "";
    state.emailFilter = "";
    renderHistory();
  });

  i18n.onChange(() => {
    renderHistory();
    mountMaintenanceBanner(i18n);
  });

  await loadTransactions();
  mountMaintenanceBanner(i18n);
}

boot();
