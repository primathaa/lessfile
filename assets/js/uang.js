import { api } from "./api.js";
import { formatDateTime, formatRp, initAdminShell } from "./admin-shell.js";
import { openConfirmModal, showToast } from "./toast.js";

const session = initAdminShell({
  activePage: "uang",
  title: "Manajemen Uang & Transaksi",
  breadcrumb: "Keuangan",
});

let allTransactions = [];
let pieChart = null;
let barChart = null;

function getFiltered() {
  const q = document.getElementById("tx-search").value.trim().toLowerCase();
  const type = document.getElementById("tx-type-filter").value;
  const start = document.getElementById("tx-date-start").value;
  const end = document.getElementById("tx-date-end").value;

  return allTransactions.filter((t) => {
    if (type && t.type !== type) return false;
    const day = String(t.timestamp || "").slice(0, 10);
    if (start && day < start) return false;
    if (end && day > end) return false;
    if (!q) return true;
    return [t.id, t.user_name, t.user_email, t.description, t.category]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
}

function renderSummaryAndCharts(rows) {
  let totalIn = 0;
  let totalOut = 0;
  let monthIn = 0;
  let monthOut = 0;
  const currentMonth = new Date().toISOString().slice(0, 7);

  for (const t of allTransactions) {
    const amt = Number(t.amount) || 0;
    const isMonth = String(t.timestamp || "").slice(0, 7) === currentMonth;
    if (t.type === "OUT") {
      totalOut += amt;
      if (isMonth) monthOut += amt;
    } else {
      totalIn += amt;
      if (isMonth) monthIn += amt;
    }
  }

  document.getElementById("uang-balance").textContent = formatRp(totalIn - totalOut);
  document.getElementById("uang-in").textContent = formatRp(monthIn);
  document.getElementById("uang-out").textContent = formatRp(monthOut);

  if (typeof window.Chart === "undefined") return;

  // Pie Chart by Category
  const catMap = {};
  for (const t of rows) {
    const key = t.category || "Lainnya";
    catMap[key] = (catMap[key] || 0) + (Number(t.amount) || 0);
  }
  const pieCanvas = document.getElementById("uang-pie-chart");
  if (pieCanvas) {
    if (pieChart) pieChart.destroy();
    pieChart = new window.Chart(pieCanvas, {
      type: "pie",
      data: {
        labels: Object.keys(catMap),
        datasets: [
          {
            data: Object.values(catMap),
            backgroundColor: ["#16587B", "#84B3CE", "#1B7F4B", "#C9820A", "#B42318"],
          },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } } },
    });
  }

  // Weekly Bar Chart (last 4 weeks)
  const weekBuckets = [0, 0, 0, 0];
  const weekOutBuckets = [0, 0, 0, 0];
  const now = Date.now();
  for (const t of rows) {
    const ageDays = Math.floor((now - new Date(t.timestamp).getTime()) / 86400000);
    const wIdx = Math.min(3, Math.max(0, Math.floor(ageDays / 7)));
    const slot = 3 - wIdx;
    if (t.type === "OUT") weekOutBuckets[slot] += Number(t.amount) || 0;
    else weekBuckets[slot] += Number(t.amount) || 0;
  }
  const barCanvas = document.getElementById("uang-bar-chart");
  if (barCanvas) {
    if (barChart) barChart.destroy();
    barChart = new window.Chart(barCanvas, {
      type: "bar",
      data: {
        labels: ["3 Minggu Lalu", "2 Minggu Lalu", "Minggu Lalu", "Minggu Ini"],
        datasets: [
          { label: "Masuk (Rp)", data: weekBuckets, backgroundColor: "#16587B", borderRadius: 6 },
          { label: "Keluar (Rp)", data: weekOutBuckets, backgroundColor: "#84B3CE", borderRadius: 6 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: "bottom" } },
      },
    });
  }
}

function renderTable() {
  const tbody = document.getElementById("uang-tbody");
  const rows = getFiltered();
  renderSummaryAndCharts(rows);

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-state">Tidak ada transaksi ditemukan.</td></tr>`;
    return;
  }

  // Compute running balance chronologically
  const sortedAsc = [...rows].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  let running = 0;
  const balMap = {};
  for (const t of sortedAsc) {
    running += t.type === "OUT" ? -(Number(t.amount) || 0) : Number(t.amount) || 0;
    balMap[t.id] = running;
  }

  tbody.innerHTML = rows
    .map(
      (t) => `
      <tr>
        <td><strong>${t.id}</strong></td>
        <td>${formatDateTime(t.timestamp)}</td>
        <td>
          <div><strong>${t.user_name || "-"}</strong></div>
          <div class="text-muted" style="font-size:0.75rem;">${t.user_email || ""}</div>
        </td>
        <td>${t.category || "-"}</td>
        <td>${t.description || "-"}</td>
        <td><span class="badge ${t.type === "OUT" ? "badge-danger" : "badge-success"}">${t.type}</span></td>
        <td class="tabular-nums"><strong>${formatRp(t.amount)}</strong></td>
        <td class="tabular-nums">${formatRp(balMap[t.id])}</td>
        <td>
          <button type="button" class="badge ${t.status === "Selesai" ? "badge-info" : "badge-warn"}" style="border:0;cursor:pointer;" data-toggle-status="${t.id}">
            ${t.status || "Proses"}
          </button>
        </td>
        <td>
          <button type="button" class="btn btn-danger btn-sm" data-del="${t.id}">Hapus</button>
        </td>
      </tr>
    `
    )
    .join("");

  tbody.querySelectorAll("[data-toggle-status]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tx = allTransactions.find((x) => x.id === btn.dataset.toggleStatus);
      const next = tx?.status === "Selesai" ? "Proses" : "Selesai";
      await api.updateTransaction(btn.dataset.toggleStatus, { status: next });
      showToast(`Status transaksi diubah menjadi ${next}`, "success");
      loadTransactions();
    });
  });

  tbody.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await openConfirmModal({
        title: "Hapus Transaksi",
        message: `Hapus transaksi ${btn.dataset.del}?`,
        confirmText: "Hapus",
        danger: true,
      });
      if (!ok) return;
      await api.deleteTransaction(btn.dataset.del);
      showToast("Transaksi dihapus", "success");
      loadTransactions();
    });
  });
}

async function loadTransactions() {
  if (!session) return;
  try {
    const res = await api.getTransactions();
    allTransactions = res.items || [];
    renderTable();
  } catch (err) {
    showToast(err?.message || "Gagal memuat transaksi", "error");
  }
}

["tx-search", "tx-type-filter", "tx-date-start", "tx-date-end"].forEach((id) => {
  document.getElementById(id)?.addEventListener("input", renderTable);
  document.getElementById(id)?.addEventListener("change", renderTable);
});

const modal = document.getElementById("tx-modal-backdrop");
document.getElementById("tx-add-btn").addEventListener("click", () => modal.classList.add("is-open"));
document.getElementById("close-tx-modal").addEventListener("click", () => modal.classList.remove("is-open"));
document.getElementById("cancel-tx-modal").addEventListener("click", () => modal.classList.remove("is-open"));

document.getElementById("tx-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api.createTransaction({
      type: document.getElementById("tx-type").value,
      category: document.getElementById("tx-category").value.trim(),
      user_name: document.getElementById("tx-user").value.trim(),
      amount: Number(document.getElementById("tx-amount").value) || 0,
      description: document.getElementById("tx-desc").value.trim(),
      status: "Selesai",
    });
    modal.classList.remove("is-open");
    e.target.reset();
    showToast("Transaksi dicatat", "success");
    loadTransactions();
  } catch (err) {
    showToast(err?.message || "Gagal menyimpan transaksi", "error");
  }
});

document.getElementById("tx-export-btn").addEventListener("click", () => {
  const rows = getFiltered();
  const headers = ["id", "timestamp", "user_name", "user_email", "category", "description", "type", "amount", "status"];
  const csv = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `lessfile-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});

loadTransactions();
