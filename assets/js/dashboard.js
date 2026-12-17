import { api } from "./api.js";
import { formatDateTime, formatRp, initAdminShell } from "./admin-shell.js";
import { showToast } from "./toast.js";

const session = initAdminShell({
  activePage: "home",
  title: "Dashboard Operasional",
  breadcrumb: "Ringkasan",
});

let txChart = null;

function buildLast7DaysChart(transactions) {
  const canvas = document.getElementById("dashboard-tx-chart");
  if (!canvas || typeof window.Chart === "undefined") return;

  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({
      iso: d.toISOString().slice(0, 10),
      label: d.toLocaleDateString("id-ID", { weekday: "short", day: "numeric" }),
      inSum: 0,
      outSum: 0,
    });
  }

  for (const tx of transactions) {
    const dayKey = String(tx.timestamp || "").slice(0, 10);
    const slot = days.find((d) => d.iso === dayKey);
    if (!slot) continue;
    if (tx.type === "OUT") slot.outSum += Number(tx.amount) || 0;
    else slot.inSum += Number(tx.amount) || 0;
  }

  if (txChart) txChart.destroy();
  txChart = new window.Chart(canvas, {
    type: "bar",
    data: {
      labels: days.map((d) => d.label),
      datasets: [
        {
          label: "Pemasukan (Rp)",
          data: days.map((d) => d.inSum),
          backgroundColor: "#16587B",
          borderRadius: 6,
        },
        {
          label: "Pengeluaran (Rp)",
          data: days.map((d) => d.outSum),
          backgroundColor: "#84B3CE",
          borderRadius: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "bottom" },
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback: (v) => `Rp ${Number(v).toLocaleString("id-ID")}`,
          },
        },
      },
    },
  });
}

async function loadDashboard() {
  if (!session) return;
  try {
    const [prodRes, txRes, schedRes, userRes, setRes] = await Promise.all([
      api.getProducts(),
      api.getTransactions(),
      api.getSchedules(),
      api.getUsers(),
      api.getSettings(),
    ]);

    const products = prodRes.items || [];
    const transactions = txRes.items || [];
    const schedules = schedRes.items || [];
    const users = userRes.items || [];
    const threshold = Number(setRes.settings?.low_stock_threshold || 10);

    const activeProducts = products.filter((p) => p.status === "Aktif").length;
    const lowStockCount = products.filter((p) => Number(p.stock) <= threshold).length;
    document.getElementById("kpi-products").textContent = String(products.length);
    document.getElementById("kpi-products-sub").textContent = `${activeProducts} aktif · ${lowStockCount} stok rendah`;

    const totalIn = transactions
      .filter((t) => t.type === "IN")
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    document.getElementById("kpi-transactions").textContent = formatRp(totalIn);
    document.getElementById("kpi-transactions-sub").textContent = `${transactions.length} total catatan transaksi`;

    const todayIso = new Date().toISOString().slice(0, 10);
    const todayShifts = schedules.filter((s) => s.date === todayIso && s.active !== false);
    const activeHours = todayShifts.reduce((sum, s) => sum + (Number(s.duration_hours) || 0), 0);
    document.getElementById("kpi-hours").textContent = `${activeHours} Jam`;
    document.getElementById("kpi-hours-sub").textContent = `${todayShifts.length} shift aktif hari ini`;

    const activeUsers = users.filter((u) => u.status !== "Blocked").length;
    document.getElementById("kpi-users").textContent = String(activeUsers);
    document.getElementById("kpi-users-sub").textContent = `${users.length} total terdaftar`;

    const tbody = document.getElementById("recent-tx-body");
    const recent = transactions.slice(0, 5);
    if (recent.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">Belum ada transaksi tercatat.</td></tr>`;
    } else {
      tbody.innerHTML = recent
        .map(
          (tx) => `
          <tr>
            <td><strong>${tx.id}</strong></td>
            <td>${formatDateTime(tx.timestamp)}</td>
            <td>${tx.user_name || "-"}</td>
            <td>${tx.description || "-"}</td>
            <td><span class="badge ${tx.type === "OUT" ? "badge-danger" : "badge-success"}">${tx.type}</span></td>
            <td class="tabular-nums"><strong>${formatRp(tx.amount)}</strong></td>
            <td><span class="badge ${tx.status === "Selesai" ? "badge-info" : "badge-warn"}">${tx.status || "Proses"}</span></td>
          </tr>
        `
        )
        .join("");
    }

    buildLast7DaysChart(transactions);
  } catch (err) {
    showToast(err?.message || "Gagal memuat dashboard", "error");
  }
}

document.getElementById("refresh-dashboard-btn")?.addEventListener("click", () => {
  loadDashboard();
  showToast("Dashboard diperbarui", "success");
});

loadDashboard();
setInterval(loadDashboard, 60000);
