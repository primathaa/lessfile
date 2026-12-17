import { api } from "./api.js";
import { initAdminShell } from "./admin-shell.js";
import { openConfirmModal, showToast } from "./toast.js";

const session = initAdminShell({
  activePage: "jam",
  title: "Manajemen Jam & Shift",
  breadcrumb: "Jadwal Operasional",
});

let allSchedules = [];
let selectedDate = "";
let calDate = new Date();
calDate.setDate(1);

function initPickers() {
  if (typeof window.flatpickr !== "function") return;
  window.flatpickr("#shift-date-filter", {
    dateFormat: "Y-m-d",
    allowInput: true,
    onChange: (_, dateStr) => {
      selectedDate = dateStr;
      renderAll();
    },
  });
  window.flatpickr("#shift-date", {
    dateFormat: "Y-m-d",
    defaultDate: new Date(),
  });
}

function renderMiniCalendar() {
  const grid = document.getElementById("mini-cal-grid");
  const titleEl = document.getElementById("mini-cal-month");
  const year = calDate.getFullYear();
  const month = calDate.getMonth();

  titleEl.textContent = calDate.toLocaleDateString("id-ID", { month: "long", year: "numeric" });
  const days = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const shiftDates = new Set(allSchedules.map((s) => s.date));
  const todayIso = new Date().toISOString().slice(0, 10);

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  let html = days.map((d) => `<div class="mini-cal-day-name">${d}</div>`).join("");
  for (let i = 0; i < firstDay; i++) {
    html += `<div></div>`;
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const hasShift = shiftDates.has(iso);
    const isSel = selectedDate === iso;
    const isToday = todayIso === iso;
    html += `
      <button type="button" class="mini-cal-cell${isSel ? " is-selected" : ""}${isToday ? " is-today" : ""}" data-cal-day="${iso}">
        <span>${day}</span>
        ${hasShift ? `<span class="mini-cal-dot"></span>` : ""}
      </button>
    `;
  }
  grid.innerHTML = html;

  grid.querySelectorAll("[data-cal-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedDate = selectedDate === btn.dataset.calDay ? "" : btn.dataset.calDay;
      document.getElementById("shift-date-filter").value = selectedDate;
      renderAll();
    });
  });

  document.getElementById("cal-filter-label").textContent = selectedDate
    ? `Tanggal: ${selectedDate}`
    : "Semua tanggal";
}

function renderTable() {
  const tbody = document.getElementById("shift-tbody");
  const branch = document.getElementById("shift-branch-filter").value;

  const filtered = allSchedules.filter((s) => {
    if (selectedDate && s.date !== selectedDate) return false;
    if (branch && s.branch !== branch) return false;
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state">Tidak ada jadwal shift pada filter ini.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (s) => `
      <tr>
        <td><strong>${s.date}</strong></td>
        <td><span class="badge badge-info">${s.shift}</span></td>
        <td class="tabular-nums">${s.start_time} – ${s.end_time}</td>
        <td>${s.duration_hours} jam</td>
        <td>${s.staff}</td>
        <td>${s.branch}</td>
        <td>
          <input type="checkbox" class="toggle-input" ${s.active !== false ? "checked" : ""} data-toggle="${s.id}" aria-label="Toggle status shift" />
        </td>
        <td>
          <div class="flex gap-2">
            <button type="button" class="btn btn-ghost btn-sm" data-edit="${s.id}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm" data-del="${s.id}">Hapus</button>
          </div>
        </td>
      </tr>
    `
    )
    .join("");

  tbody.querySelectorAll("[data-toggle]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      await api.updateSchedule(cb.dataset.toggle, { active: cb.checked });
      showToast(`Shift ${cb.checked ? "diaktifkan" : "dinonaktifkan"}`, "success");
      loadSchedules();
    });
  });

  tbody.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const s = allSchedules.find((x) => x.id === btn.dataset.edit);
      if (s) openModal(s);
    });
  });

  tbody.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await openConfirmModal({
        title: "Hapus Shift",
        message: "Hapus jadwal shift ini?",
        confirmText: "Hapus",
        danger: true,
      });
      if (!ok) return;
      await api.deleteSchedule(btn.dataset.del);
      showToast("Shift dihapus", "success");
      loadSchedules();
    });
  });
}

function renderAll() {
  renderMiniCalendar();
  renderTable();
}

function openModal(item = null) {
  document.getElementById("shift-modal-title").textContent = item ? "Edit Jadwal Shift" : "Tambah Jadwal Shift";
  document.getElementById("shift-id").value = item?.id || "";
  document.getElementById("shift-date").value = item?.date || new Date().toISOString().slice(0, 10);
  document.getElementById("shift-name").value = item?.shift || "Pagi";
  document.getElementById("shift-start").value = item?.start_time || "09:00";
  document.getElementById("shift-end").value = item?.end_time || "15:00";
  document.getElementById("shift-duration").value = item?.duration_hours ?? 6;
  document.getElementById("shift-branch").value = item?.branch || "LessFille 1 – Colomadu";
  document.getElementById("shift-staff").value = item?.staff || "";
  document.getElementById("shift-modal-backdrop").classList.add("is-open");
}

function closeModal() {
  document.getElementById("shift-modal-backdrop").classList.remove("is-open");
}

async function loadSchedules() {
  if (!session) return;
  try {
    const res = await api.getSchedules();
    allSchedules = res.items || [];
    renderAll();
  } catch (err) {
    showToast(err?.message || "Gagal memuat jadwal shift", "error");
  }
}

document.getElementById("cal-prev").addEventListener("click", () => {
  calDate.setMonth(calDate.getMonth() - 1);
  renderMiniCalendar();
});
document.getElementById("cal-next").addEventListener("click", () => {
  calDate.setMonth(calDate.getMonth() + 1);
  renderMiniCalendar();
});
document.getElementById("cal-clear-filter").addEventListener("click", () => {
  selectedDate = "";
  document.getElementById("shift-date-filter").value = "";
  renderAll();
});
document.getElementById("shift-date-filter").addEventListener("input", (e) => {
  selectedDate = e.target.value.trim();
  renderAll();
});
document.getElementById("shift-branch-filter").addEventListener("change", renderTable);

document.getElementById("add-shift-btn").addEventListener("click", () => openModal());
document.getElementById("close-shift-modal").addEventListener("click", closeModal);
document.getElementById("cancel-shift-modal").addEventListener("click", closeModal);

document.getElementById("shift-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = document.getElementById("shift-id").value;
  const payload = {
    date: document.getElementById("shift-date").value,
    shift: document.getElementById("shift-name").value,
    start_time: document.getElementById("shift-start").value,
    end_time: document.getElementById("shift-end").value,
    duration_hours: Number(document.getElementById("shift-duration").value) || 6,
    branch: document.getElementById("shift-branch").value,
    staff: document.getElementById("shift-staff").value.trim(),
    active: true,
  };
  if (id) {
    await api.updateSchedule(id, payload);
    showToast("Jadwal shift diperbarui", "success");
  } else {
    await api.createSchedule(payload);
    showToast("Jadwal shift ditambahkan", "success");
  }
  closeModal();
  loadSchedules();
});

window.addEventListener("DOMContentLoaded", initPickers);
loadSchedules();
