import { api } from "./api.js";
import { formatDateTime, initAdminShell } from "./admin-shell.js";
import { openConfirmModal, showToast } from "./toast.js";

const session = initAdminShell({
  activePage: "user",
  title: "Manajemen User Kustomer",
  breadcrumb: "Pelanggan",
});

const PAGE_SIZE = 20;
let allUsers = [];
let currentPage = 1;

function getFiltered() {
  const q = document.getElementById("user-search").value.trim().toLowerCase();
  const status = document.getElementById("user-status-filter").value;
  return allUsers.filter((u) => {
    if (status && u.status !== status) return false;
    if (!q) return true;
    return [u.id, u.name, u.email, u.phone, u.branch].join(" ").toLowerCase().includes(q);
  });
}

function renderTable() {
  const tbody = document.getElementById("user-tbody");
  const pag = document.getElementById("user-pagination");
  const filtered = getFiltered();

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state">Tidak ada user ditemukan.</td></tr>`;
    pag.innerHTML = "";
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE;
  const slice = filtered.slice(start, start + PAGE_SIZE);

  tbody.innerHTML = slice
    .map(
      (u) => `
      <tr>
        <td><span class="text-muted">${u.id}</span></td>
        <td><strong>${u.name}</strong></td>
        <td>${u.email}</td>
        <td>${u.phone || "-"}</td>
        <td>${u.branch || "-"}</td>
        <td>${formatDateTime(u.last_login)}</td>
        <td><span class="badge ${u.status === "Blocked" ? "badge-danger" : "badge-success"}">${u.status || "Aktif"}</span></td>
        <td>
          <button type="button" class="btn btn-sm ${u.status === "Blocked" ? "btn-accent" : "btn-danger"}" data-toggle-block="${u.id}">
            ${u.status === "Blocked" ? "Unblock" : "Block"}
          </button>
        </td>
      </tr>
    `
    )
    .join("");

  tbody.querySelectorAll("[data-toggle-block]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const user = allUsers.find((x) => x.id === btn.dataset.toggleBlock);
      const nextStatus = user?.status === "Blocked" ? "Aktif" : "Blocked";
      const ok = await openConfirmModal({
        title: `${nextStatus === "Blocked" ? "Block" : "Unblock"} User`,
        message: `Ubah status "${user?.name}" menjadi ${nextStatus}?`,
        confirmText: "Ya, Ubah Status",
        danger: nextStatus === "Blocked",
      });
      if (!ok) return;
      await api.updateUserStatus(btn.dataset.toggleBlock, nextStatus);
      showToast(`Status user diperbarui: ${nextStatus}`, "success");
      loadUsers();
    });
  });

  pag.innerHTML = `
    <span>Menampilkan ${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)} dari ${filtered.length} user</span>
    <div class="pagination-btns">
      <button type="button" class="btn btn-ghost btn-sm" ${currentPage <= 1 ? "disabled" : ""} id="u-prev">Sebelumnya</button>
      <span>Hal ${currentPage} / ${totalPages}</span>
      <button type="button" class="btn btn-ghost btn-sm" ${currentPage >= totalPages ? "disabled" : ""} id="u-next">Berikutnya</button>
    </div>
  `;
  pag.querySelector("#u-prev")?.addEventListener("click", () => {
    currentPage -= 1;
    renderTable();
  });
  pag.querySelector("#u-next")?.addEventListener("click", () => {
    currentPage += 1;
    renderTable();
  });
}

async function loadUsers() {
  if (!session) return;
  try {
    const res = await api.getUsers();
    allUsers = res.items || [];
    renderTable();
  } catch (err) {
    showToast(err?.message || "Gagal memuat user", "error");
  }
}

document.getElementById("user-search").addEventListener("input", () => {
  currentPage = 1;
  renderTable();
});
document.getElementById("user-status-filter").addEventListener("change", () => {
  currentPage = 1;
  renderTable();
});

const modal = document.getElementById("user-modal-backdrop");
document.getElementById("add-user-btn").addEventListener("click", () => modal.classList.add("is-open"));
document.getElementById("close-user-modal").addEventListener("click", () => modal.classList.remove("is-open"));
document.getElementById("cancel-user-modal").addEventListener("click", () => modal.classList.remove("is-open"));

document.getElementById("user-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api.upsertUser({
      name: document.getElementById("u-name").value.trim(),
      email: document.getElementById("u-email").value.trim(),
      phone: document.getElementById("u-phone").value.trim(),
      address: document.getElementById("u-address").value.trim(),
      branch: document.getElementById("u-branch").value,
    });
    modal.classList.remove("is-open");
    e.target.reset();
    showToast("Data user disimpan", "success");
    loadUsers();
  } catch (err) {
    showToast(err?.message || "Gagal menyimpan user", "error");
  }
});

loadUsers();
