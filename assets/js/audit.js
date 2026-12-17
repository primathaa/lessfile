import { api } from "./api.js";
import { formatDateTime, initAdminShell } from "./admin-shell.js";
import { showToast } from "./toast.js";

const session = initAdminShell({
  activePage: "audit",
  title: "Audit Log Aktivitas",
  breadcrumb: "Keamanan",
});

const PAGE_SIZE = 50;
let allLogs = [];
let currentPage = 1;

function getFiltered() {
  const q = document.getElementById("audit-admin-filter").value.trim().toLowerCase();
  const action = document.getElementById("audit-action-filter").value;
  return allLogs.filter((log) => {
    if (action && log.action !== action) return false;
    if (!q) return true;
    return [log.admin, log.action, log.target, log.details].join(" ").toLowerCase().includes(q);
  });
}

function renderTable() {
  const tbody = document.getElementById("audit-tbody");
  const pag = document.getElementById("audit-pagination");
  const filtered = getFiltered();

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Belum ada log aktivitas.</td></tr>`;
    pag.innerHTML = "";
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE;
  const slice = filtered.slice(start, start + PAGE_SIZE);

  tbody.innerHTML = slice
    .map(
      (l) => `
      <tr>
        <td>${formatDateTime(l.timestamp)}</td>
        <td><strong>${l.admin || "system"}</strong></td>
        <td><span class="badge badge-info">${l.action}</span></td>
        <td><code>${l.target}</code></td>
        <td><span class="badge ${l.status === "SUCCESS" ? "badge-success" : "badge-danger"}">${l.status}</span></td>
        <td>${l.details || "-"}</td>
      </tr>
    `
    )
    .join("");

  pag.innerHTML = `
    <span>Menampilkan ${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)} dari ${filtered.length} log</span>
    <div class="pagination-btns">
      <button type="button" class="btn btn-ghost btn-sm" ${currentPage <= 1 ? "disabled" : ""} id="aud-prev">Sebelumnya</button>
      <span>Hal ${currentPage} / ${totalPages}</span>
      <button type="button" class="btn btn-ghost btn-sm" ${currentPage >= totalPages ? "disabled" : ""} id="aud-next">Berikutnya</button>
    </div>
  `;
  pag.querySelector("#aud-prev")?.addEventListener("click", () => {
    currentPage -= 1;
    renderTable();
  });
  pag.querySelector("#aud-next")?.addEventListener("click", () => {
    currentPage += 1;
    renderTable();
  });
}

async function loadLogs() {
  if (!session) return;
  try {
    const res = await api.getAuditLogs();
    allLogs = res.items || [];
    renderTable();
  } catch (err) {
    showToast(err?.message || "Gagal memuat audit log", "error");
  }
}

document.getElementById("audit-admin-filter").addEventListener("input", () => {
  currentPage = 1;
  renderTable();
});
document.getElementById("audit-action-filter").addEventListener("change", () => {
  currentPage = 1;
  renderTable();
});

loadLogs();
