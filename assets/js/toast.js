function ensureContainer() {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container";
    container.setAttribute("aria-live", "polite");
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(message, type = "success", duration = 3500) {
  const container = ensureContainer();
  const toast = document.createElement("div");
  const typeClass =
    type === "error" ? "is-error" : type === "warn" ? "is-warn" : "is-success";
  toast.className = `toast ${typeClass}`;
  toast.role = "status";

  const msgSpan = document.createElement("span");
  msgSpan.textContent = message;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "btn btn-ghost btn-sm";
  closeBtn.style.minHeight = "24px";
  closeBtn.style.padding = "2px 6px";
  closeBtn.textContent = "×";
  closeBtn.setAttribute("aria-label", "Tutup notifikasi");
  closeBtn.addEventListener("click", () => toast.remove());

  toast.append(msgSpan, closeBtn);
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => toast.remove(), duration);
  }
}

export function openConfirmModal({
  title = "Konfirmasi",
  message = "Apakah Anda yakin?",
  confirmText = "Ya, Lanjutkan",
  cancelText = "Batal",
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop is-open";
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="card-title"></h3>
        </div>
        <p class="text-muted" style="font-size: 0.92rem; line-height: 1.5;"></p>
        <div class="modal-footer">
          <button type="button" class="btn btn-ghost" data-cancel></button>
          <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" data-confirm></button>
        </div>
      </div>
    `;
    backdrop.querySelector(".card-title").textContent = title;
    backdrop.querySelector("p").textContent = message;
    backdrop.querySelector("[data-cancel]").textContent = cancelText;
    backdrop.querySelector("[data-confirm]").textContent = confirmText;

    const cleanup = (result) => {
      backdrop.remove();
      resolve(result);
    };

    backdrop.querySelector("[data-cancel]").addEventListener("click", () => cleanup(false));
    backdrop.querySelector("[data-confirm]").addEventListener("click", () => cleanup(true));
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) cleanup(false);
    });

    document.body.appendChild(backdrop);
  });
}
