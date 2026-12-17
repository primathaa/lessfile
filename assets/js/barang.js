import { api } from "./api.js";
import { formatRp, initAdminShell } from "./admin-shell.js";
import { openConfirmModal, showToast } from "./toast.js";

const session = initAdminShell({
  activePage: "barang",
  title: "Manajemen Barang (Products)",
  breadcrumb: "Inventaris & Menu",
});

const PAGE_SIZE = 20;
let allProducts = [];
let currentPage = 1;

function getFiltered() {
  const q = document.getElementById("search-barang").value.trim().toLowerCase();
  const cat = document.getElementById("filter-category").value;
  const st = document.getElementById("filter-status").value;

  return allProducts.filter((p) => {
    if (cat && p.category !== cat) return false;
    if (st && p.status !== st) return false;
    if (!q) return true;
    return [p.id, p.code, p.name, p.category, p.variant].join(" ").toLowerCase().includes(q);
  });
}

function populateCategoryFilter() {
  const select = document.getElementById("filter-category");
  const prev = select.value;
  const cats = Array.from(new Set(allProducts.map((p) => p.category).filter(Boolean)));
  select.innerHTML = `<option value="">Semua Kategori</option>` +
    cats.map((c) => `<option value="${c}">${c}</option>`).join("");
  if (prev) select.value = prev;
}

function renderTable() {
  const tbody = document.getElementById("barang-tbody");
  const pag = document.getElementById("barang-pagination");
  const filtered = getFiltered();

  if (allProducts.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" class="empty-state">
          <p class="mb-3">Sheet <strong>Products</strong> masih kosong atau belum diinisialisasi.</p>
          <button type="button" id="init-products-btn" class="btn btn-primary btn-sm">Inisialisasi Sheet Products</button>
        </td>
      </tr>`;
    pag.innerHTML = "";
    document.getElementById("init-products-btn")?.addEventListener("click", async () => {
      await api.initSheet("Products");
      showToast("Sheet Products diinisialisasi", "success");
      loadProducts();
    });
    return;
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state">Tidak ada barang yang sesuai filter.</td></tr>`;
    pag.innerHTML = "";
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE;
  const slice = filtered.slice(start, start + PAGE_SIZE);

  tbody.innerHTML = slice
    .map(
      (p) => `
      <tr>
        <td><span class="text-muted">${p.id}</span></td>
        <td><code>${p.code || "-"}</code></td>
        <td><strong>${p.name}</strong></td>
        <td>${p.category}</td>
        <td>${p.variant || "Regular"}</td>
        <td class="tabular-nums">${formatRp(p.price)}</td>
        <td class="tabular-nums">
          <span class="badge ${Number(p.stock) <= 10 ? "badge-warn" : "badge-info"}">${p.stock}</span>
        </td>
        <td>
          <span class="badge ${p.status === "Aktif" ? "badge-success" : "badge-danger"}">${p.status}</span>
        </td>
        <td>
          <div class="flex gap-2">
            <button type="button" class="btn btn-ghost btn-sm" data-edit="${p.id}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm" data-del="${p.id}">Hapus</button>
          </div>
        </td>
      </tr>
    `
    )
    .join("");

  tbody.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = allProducts.find((x) => x.id === btn.dataset.edit);
      if (item) openModal(item);
    });
  });

  tbody.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = allProducts.find((x) => x.id === btn.dataset.del);
      const ok = await openConfirmModal({
        title: "Hapus Barang",
        message: `Hapus "${item?.name || btn.dataset.del}" dari sheet Products?`,
        confirmText: "Ya, Hapus",
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteProduct(btn.dataset.del);
        showToast("Barang berhasil dihapus", "success");
        await loadProducts();
      } catch (err) {
        showToast(err?.message || "Gagal menghapus barang", "error");
      }
    });
  });

  pag.innerHTML = `
    <span>Menampilkan ${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)} dari ${filtered.length} barang</span>
    <div class="pagination-btns">
      <button type="button" class="btn btn-ghost btn-sm" ${currentPage <= 1 ? "disabled" : ""} id="prev-page">Sebelumnya</button>
      <span>Hal ${currentPage} / ${totalPages}</span>
      <button type="button" class="btn btn-ghost btn-sm" ${currentPage >= totalPages ? "disabled" : ""} id="next-page">Berikutnya</button>
    </div>
  `;
  pag.querySelector("#prev-page")?.addEventListener("click", () => {
    currentPage -= 1;
    renderTable();
  });
  pag.querySelector("#next-page")?.addEventListener("click", () => {
    currentPage += 1;
    renderTable();
  });
}

function openModal(item = null) {
  document.getElementById("barang-modal-title").textContent = item ? "Edit Barang" : "Tambah Barang";
  document.getElementById("barang-id").value = item?.id || "";
  document.getElementById("barang-code").value = item?.code || "";
  document.getElementById("barang-name").value = item?.name || "";
  document.getElementById("barang-category").value = item?.category || "LESSFILLE EKONOMIS";
  document.getElementById("barang-variant").value = item?.variant || "Regular";
  document.getElementById("barang-price").value = item?.price ?? "";
  document.getElementById("barang-stock").value = item?.stock ?? 50;
  document.getElementById("barang-status").value = item?.status || "Aktif";
  document.getElementById("barang-modal-backdrop").classList.add("is-open");
}

function closeModal() {
  document.getElementById("barang-modal-backdrop").classList.remove("is-open");
}

async function loadProducts() {
  if (!session) return;
  try {
    const res = await api.getProducts();
    allProducts = res.items || [];
    populateCategoryFilter();
    renderTable();
  } catch (err) {
    showToast(err?.message || "Gagal memuat data barang", "error");
  }
}

document.getElementById("search-barang").addEventListener("input", () => {
  currentPage = 1;
  renderTable();
});
document.getElementById("filter-category").addEventListener("change", () => {
  currentPage = 1;
  renderTable();
});
document.getElementById("filter-status").addEventListener("change", () => {
  currentPage = 1;
  renderTable();
});

document.getElementById("add-barang-btn").addEventListener("click", () => openModal());
document.getElementById("close-barang-modal").addEventListener("click", closeModal);
document.getElementById("cancel-barang-modal").addEventListener("click", closeModal);
document.getElementById("barang-modal-backdrop").addEventListener("click", (e) => {
  if (e.target.id === "barang-modal-backdrop") closeModal();
});

document.getElementById("barang-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = document.getElementById("barang-id").value;
  const payload = {
    code: document.getElementById("barang-code").value.trim(),
    name: document.getElementById("barang-name").value.trim(),
    category: document.getElementById("barang-category").value,
    variant: document.getElementById("barang-variant").value.trim() || "Regular",
    price: Number(document.getElementById("barang-price").value) || 0,
    stock: Number(document.getElementById("barang-stock").value) || 0,
    status: document.getElementById("barang-status").value,
  };
  try {
    if (id) {
      await api.updateProduct(id, payload);
      showToast("Barang diperbarui", "success");
    } else {
      await api.createProduct(payload);
      showToast("Barang ditambahkan", "success");
    }
    closeModal();
    await loadProducts();
  } catch (err) {
    showToast(err?.message || "Gagal menyimpan barang", "error");
  }
});

document.getElementById("export-csv-btn").addEventListener("click", () => {
  const rows = getFiltered();
  const headers = ["id", "code", "name", "category", "variant", "price", "stock", "status"];
  const csv = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `lessfile-products-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  showToast("CSV berhasil diunduh", "success");
});

document.getElementById("import-csv-input").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) throw new Error("Format CSV kosong");
    const headers = lines[0].split(",").map((h) => h.replace(/^"|"$/g, "").trim());
    const items = lines.slice(1).map((line) => {
      const cols = line.match(/(".*?"|[^",]+)(?=\s*,|\s*$)/g) || [];
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = (cols[idx] || "").replace(/^"|"$/g, "").trim();
      });
      return {
        code: obj.code || "",
        name: obj.name || "Menu Baru",
        category: obj.category || "LESSFILLE ALACARTE",
        variant: obj.variant || "Regular",
        price: Number(obj.price) || 0,
        stock: Number(obj.stock) || 50,
        status: obj.status || "Aktif",
      };
    });
    await api.bulkUpsertProducts(items);
    showToast(`Import ${items.length} barang berhasil`, "success");
    await loadProducts();
  } catch (err) {
    showToast(err?.message || "Gagal import CSV", "error");
  }
  e.target.value = "";
});

loadProducts();
