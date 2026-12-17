import { CartStore } from "./cart-store.js";
import { getSavedUserProfile, mountMaintenanceBanner, recordCustomerOrder } from "./customer-bridge.js";
import { bindMenuImage, loadSiteData } from "./data-loader.js";
import { I18n } from "./i18n.js";

const BASE_PATH = "../";
const i18n = new I18n(BASE_PATH);
const cart = new CartStore();

const state = {
  data: null,
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function normalizeWaNumber(raw) {
  const digits = String(raw || "").replace(/\D+/g, "");
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  return digits;
}

function setFeedback(message, type) {
  const box = document.getElementById("form-feedback");
  if (!box) return;
  if (!message) {
    box.hidden = true;
    box.textContent = "";
    box.className = "rounded-[var(--radius-element)] border px-3 py-2.5 text-xs font-semibold";
    return;
  }
  box.hidden = false;
  box.textContent = message;
  box.className =
    type === "success"
      ? "rounded-[var(--radius-element)] border border-success/40 bg-[var(--color-success-muted)] px-3 py-2.5 text-xs font-semibold text-success"
      : "rounded-[var(--radius-element)] border border-accent/40 bg-accent-muted px-3 py-2.5 text-xs font-semibold text-text-accent";
}

function updateBranchAddressPreview() {
  const select = document.getElementById("branch-select");
  const preview = document.getElementById("branch-address-preview");
  if (!select || !preview || !state.data) return;
  const selected = state.data.branches.find((b) => b.name === select.value);
  if (selected && selected.address) {
    preview.hidden = false;
    preview.textContent = selected.address;
  } else {
    preview.hidden = true;
    preview.textContent = "";
  }
}

function populateBranches() {
  const select = document.getElementById("branch-select");
  if (!select || !state.data) return;
  const previous = select.value;
  select.innerHTML = "";

  const placeholder = el("option", "", i18n.t("cart.branchPlaceholder"));
  placeholder.value = "";
  select.appendChild(placeholder);

  state.data.branches.forEach((branch) => {
    const opt = el("option", "", branch.name);
    opt.value = branch.name;
    select.appendChild(opt);
  });

  if (previous) select.value = previous;
  updateBranchAddressPreview();
}

function renderCartItems() {
  const container = document.getElementById("cart-items-container");
  const clearBtn = document.getElementById("clear-cart-btn");
  const submitBtn = document.getElementById("whatsapp-submit-btn");
  const recordOnlyBtn = document.getElementById("record-only-btn");
  const copyBtn = document.getElementById("copy-summary-btn");

  const items = cart.getItems();
  const { totalItems, subtotal } = cart.getTotals();

  document.getElementById("summary-count").textContent = String(totalItems);
  document.getElementById("summary-subtotal").textContent = i18n.formatIDR(subtotal);
  document.getElementById("summary-total").textContent = i18n.formatIDR(subtotal);

  container.innerHTML = "";
  if (items.length === 0) {
    if (clearBtn) clearBtn.hidden = true;
    if (submitBtn) submitBtn.disabled = true;
    if (recordOnlyBtn) recordOnlyBtn.disabled = true;
    if (copyBtn) copyBtn.disabled = true;

    const empty = el("div", "flex flex-col items-center py-9 px-4 text-center");
    empty.appendChild(el("h3", "mb-1.5 text-base font-extrabold text-text-primary", i18n.t("cart.emptyTitle")));
    empty.appendChild(el("p", "mb-5 max-w-sm text-xs sm:text-sm leading-relaxed text-text-secondary", i18n.t("cart.emptyText")));
    const link = el("a", "ax-btn ax-btn-primary px-5", i18n.t("cart.browseMenu"));
    link.href = "../#menu";
    empty.appendChild(link);
    container.appendChild(empty);
    return;
  }

  if (clearBtn) clearBtn.hidden = false;
  if (submitBtn) submitBtn.disabled = false;
  if (recordOnlyBtn) recordOnlyBtn.disabled = false;
  if (copyBtn) copyBtn.disabled = false;

  const list = el("div", "divide-y divide-border-subtle");
  const mode = state.data ? state.data.mode : "static";

  items.forEach((item) => {
    const row = el("article", "flex flex-col gap-2.5 py-3.5 first:pt-0 last:pb-0");

    const topRow = el("div", "flex items-start gap-3");
    const thumbWrap = el("div", "ax-card-media h-16 w-16 shrink-0");
    const img = el("img", "menu-img h-full w-full object-cover");
    img.alt = i18n.tx(item.itemName);
    bindMenuImage(img, item.menuCode, BASE_PATH, mode);
    thumbWrap.appendChild(img);
    topRow.appendChild(thumbWrap);

    const info = el("div", "min-w-0 flex-1");
    info.appendChild(el("h3", "text-xs sm:text-sm font-extrabold leading-snug text-text-primary break-words", i18n.tx(item.itemName)));

    const metaParts = [`${i18n.t("menu.codePrefix")} ${item.menuCode}`, i18n.tx(item.categoryName)];
    if (item.variantName && item.variantName !== "Regular") {
      metaParts.push(i18n.tx(item.variantName));
    }
    if (item.upgradeCombo) {
      metaParts.push(i18n.t("menu.upgradeShort"));
    }
    metaParts.push(i18n.formatIDR(item.unitPrice));
    info.appendChild(el("div", "mt-0.5 text-[11px] sm:text-xs text-text-secondary leading-relaxed break-words", metaParts.join(" · ")));

    const removeBtn = el(
      "button",
      "ax-btn ax-btn-outline min-h-[34px] shrink-0 px-2.5 py-1 text-xs",
      i18n.t("cart.removeItem")
    );
    removeBtn.type = "button";
    removeBtn.addEventListener("click", () => cart.removeItem(item.key));

    topRow.append(info, removeBtn);
    row.appendChild(topRow);

    const controls = el("div", "flex items-center justify-between gap-3");
    const stepper = el("div", "ax-stepper");

    const dec = el("button", "ax-stepper-dec", "−");
    dec.type = "button";
    dec.setAttribute("aria-label", "Decrease quantity");
    dec.addEventListener("click", () => cart.updateQty(item.key, -1));

    const val = el("span", "ax-stepper-val", String(item.qty));

    const inc = el("button", "ax-stepper-inc", "+");
    inc.type = "button";
    inc.setAttribute("aria-label", "Increase quantity");
    inc.addEventListener("click", () => cart.updateQty(item.key, 1));

    stepper.append(dec, val, inc);
    controls.append(
      stepper,
      el("span", "text-sm sm:text-base font-extrabold text-text-accent tabular-nums", i18n.formatIDR(item.qty * item.unitPrice))
    );
    row.appendChild(controls);

    const noteInput = el("input", "ax-input text-xs py-2 min-h-[38px]");
    noteInput.type = "text";
    noteInput.value = item.note || "";
    noteInput.placeholder = i18n.t("cart.itemNotePlaceholder");
    noteInput.addEventListener("input", (event) => cart.setNote(item.key, event.target.value));
    row.appendChild(noteInput);

    list.appendChild(row);
  });

  container.appendChild(list);
}

function getValidatedOrderPayload() {
  const branchVal = document.getElementById("branch-select").value.trim();
  const customerName = document.getElementById("customer-name").value.trim();
  const customerEmail = document.getElementById("customer-email")?.value.trim() || "";
  const orderTypeKey = document.querySelector('input[name="orderType"]:checked')?.value || "takeAway";
  const paymentKey =
    document.querySelector('input[name="paymentMethod"]:checked')?.value || "paymentCash";
  const generalNotes = document.getElementById("order-notes").value.trim();

  if (!branchVal) {
    setFeedback(i18n.t("cart.validationBranch"), "error");
    document.getElementById("branch-select").focus();
    return null;
  }
  if (!customerName) {
    setFeedback(i18n.t("cart.validationName"), "error");
    document.getElementById("customer-name").focus();
    return null;
  }

  setFeedback("", "");
  const items = cart.getItems();
  const { subtotal } = cart.getTotals();
  const branchObj = state.data?.branches?.find((b) => b.name === branchVal);
  const branchLine = branchObj && branchObj.address ? `${branchVal} (${branchObj.address})` : branchVal;

  const lines = [
    i18n.t("cart.waGreeting"),
    "",
    `${i18n.t("cart.waBranch")}: ${branchLine}`,
    `${i18n.t("cart.waCustomer")}: ${customerName}`,
    `${i18n.t("cart.waOrderType")}: ${i18n.t(`cart.${orderTypeKey}`)}`,
    `${i18n.t("cart.waPayment")}: ${i18n.t(`cart.${paymentKey}`)}`,
    "",
    `${i18n.t("cart.waItems")}:`,
  ];

  items.forEach((item, idx) => {
    const extras = [];
    if (item.variantName && item.variantName !== "Regular") extras.push(i18n.tx(item.variantName));
    if (item.upgradeCombo) extras.push(i18n.t("menu.upgradeShort"));
    const extraText = extras.length ? ` (${extras.join(", ")})` : "";
    lines.push(
      `${idx + 1}. ${i18n.tx(item.itemName)}${extraText} [${item.menuCode}] x${item.qty} = ${i18n.formatIDR(
        item.qty * item.unitPrice
      )}`
    );
    if (item.note) {
      lines.push(`   ${i18n.t("cart.waItemNote")}: ${item.note}`);
    }
  });

  lines.push("", `${i18n.t("cart.waTotal")}: ${i18n.formatIDR(subtotal)}`);
  if (generalNotes) {
    lines.push(`${i18n.t("cart.waGeneralNote")}: ${generalNotes}`);
  }

  return {
    branchVal,
    customerName,
    customerEmail,
    orderTypeKey,
    paymentKey,
    generalNotes,
    items,
    subtotal,
    waText: lines.join("\n"),
  };
}

function buildOrderMessage() {
  const payload = getValidatedOrderPayload();
  return payload ? payload.waText : null;
}

function renderOrderSuccessFeedback(txId, waUrl) {
  const box = document.getElementById("form-feedback");
  if (!box) return;
  box.hidden = false;
  box.className =
    "rounded-[var(--radius-element)] border border-success/40 bg-[var(--color-success-muted)] px-3 py-2.5 text-xs font-semibold text-success";
  box.innerHTML = "";
  box.appendChild(document.createTextNode(i18n.t("cart.orderRecorded", { id: txId || "OK" })));

  const histLink = el("a", "underline font-extrabold", i18n.t("cart.viewHistory"));
  histLink.href = "../user/riwayat.html";
  box.appendChild(histLink);

  if (waUrl) {
    box.appendChild(document.createTextNode(" · "));
    const waLink = el("a", "underline font-bold", i18n.t("contact.chatWa"));
    waLink.href = waUrl;
    waLink.target = "_blank";
    waLink.rel = "noopener noreferrer";
    box.appendChild(waLink);
  }
}

function prefillCartProfile() {
  const saved = getSavedUserProfile();
  const branchEl = document.getElementById("branch-select");
  const nameEl = document.getElementById("customer-name");
  const emailEl = document.getElementById("customer-email");

  if (branchEl && !branchEl.value && saved.branch) {
    const exists = Array.from(branchEl.options).some((opt) => opt.value === saved.branch);
    if (exists) branchEl.value = saved.branch;
    updateBranchAddressPreview();
  }
  if (nameEl && !nameEl.value && saved.name) nameEl.value = saved.name;
  if (emailEl && !emailEl.value && saved.email) emailEl.value = saved.email;
}

function renderBrand() {
  document.title = i18n.t("meta.cartTitle");
  if (!state.data) return;
  const headerBrand = document.getElementById("brand-name-header");
  const footerBrand = document.getElementById("brand-name-footer");
  if (headerBrand) headerBrand.textContent = state.data.business.name;
  if (footerBrand) footerBrand.textContent = state.data.business.name;
}

function renderAll() {
  i18n.applyStaticTranslations();
  renderBrand();
  populateBranches();
  renderCartItems();
}

async function boot() {
  await i18n.init();
  i18n.mountToggle("#lang-toggle");
  i18n.mountThemeToggle("[data-theme-toggle]");
  i18n.applyStaticTranslations();

  document.getElementById("branch-select").addEventListener("change", updateBranchAddressPreview);

  document.getElementById("clear-cart-btn").addEventListener("click", () => {
    cart.clear();
    setFeedback("", "");
  });

  async function submitOrder({ openWhatsApp }) {
    const payload = getValidatedOrderPayload();
    if (!payload || !state.data) return;

    const waNumber = normalizeWaNumber(state.data.business.contact.whatsapp);
    const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(payload.waText)}`;

    try {
      const rec = await recordCustomerOrder({
        customerName: payload.customerName,
        customerEmail: payload.customerEmail,
        branch: payload.branchVal,
        orderType: payload.orderTypeKey,
        paymentMethod: payload.paymentKey,
        generalNotes: payload.generalNotes,
        items: payload.items,
        subtotal: payload.subtotal,
      });

      if (!rec.ok && rec.blocked) {
        setFeedback(i18n.t("cart.orderBlocked"), "error");
        return;
      }

      cart.clear();
      renderOrderSuccessFeedback(rec.transaction?.id, waUrl);
      if (openWhatsApp) {
        window.open(waUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      console.error(err);
      setFeedback(i18n.t("cart.orderFailed"), "error");
      if (openWhatsApp) {
        window.open(waUrl, "_blank", "noopener,noreferrer");
      }
    }
  }

  document.getElementById("checkout-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitOrder({ openWhatsApp: true });
  });

  document.getElementById("record-only-btn")?.addEventListener("click", async () => {
    await submitOrder({ openWhatsApp: false });
  });

  document.getElementById("copy-summary-btn").addEventListener("click", async () => {
    const message = buildOrderMessage();
    if (!message) return;
    try {
      await navigator.clipboard.writeText(message);
      setFeedback(i18n.t("cart.copied"), "success");
    } catch (_) {
      setFeedback(message, "success");
    }
  });

  i18n.onChange(() => {
    renderAll();
    mountMaintenanceBanner(i18n);
  });
  cart.subscribe(() => renderCartItems());

  try {
    state.data = await loadSiteData(BASE_PATH);
    renderAll();
    prefillCartProfile();
    mountMaintenanceBanner(i18n);
  } catch (err) {
    console.error(err);
    renderCartItems();
  }
}

boot();
