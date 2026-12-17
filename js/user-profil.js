import { api } from "../assets/js/api.js";
import { getSavedUserProfile, mountMaintenanceBanner, saveUserProfile } from "./customer-bridge.js";
import { loadSiteData } from "./data-loader.js";
import { I18n } from "./i18n.js";

const BASE_PATH = "../";
const i18n = new I18n(BASE_PATH);

let cachedBranches = [];

function setFeedback(message, type) {
  const box = document.getElementById("profile-feedback");
  if (!box) return;
  if (!message) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.hidden = false;
  box.textContent = message;
  box.className =
    type === "success"
      ? "rounded-[var(--radius-element)] border border-success/40 bg-[var(--color-success-muted)] px-3 py-2.5 text-xs font-semibold text-success"
      : "rounded-[var(--radius-element)] border border-accent/40 bg-accent-muted px-3 py-2.5 text-xs font-semibold text-text-accent";
}

function populateBranchOptions(branches, selectedBranch = "") {
  const select = document.getElementById("profile-branch");
  if (!select) return;
  const currentVal = select.value || selectedBranch;
  select.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = i18n.t("cart.branchPlaceholder");
  select.appendChild(placeholder);

  branches.forEach((b) => {
    const opt = document.createElement("option");
    opt.value = b.name;
    opt.textContent = b.name;
    select.appendChild(opt);
  });

  if (currentVal && branches.some((b) => b.name === currentVal)) {
    select.value = currentVal;
  }
}

function renderStaticTexts() {
  document.title = i18n.t("meta.profileTitle");
  i18n.applyStaticTranslations();
  populateBranchOptions(cachedBranches);
}

async function boot() {
  await i18n.init();
  i18n.mountToggle("#lang-toggle");
  i18n.mountThemeToggle("[data-theme-toggle]");
  renderStaticTexts();

  const saved = getSavedUserProfile();
  const nameEl = document.getElementById("profile-name");
  const emailEl = document.getElementById("profile-email");
  const phoneEl = document.getElementById("profile-phone");
  const branchEl = document.getElementById("profile-branch");
  const addrEl = document.getElementById("profile-address");

  if (nameEl) nameEl.value = saved.name;
  if (emailEl) emailEl.value = saved.email;
  if (phoneEl) phoneEl.value = saved.phone;
  if (addrEl) addrEl.value = saved.address;

  try {
    const siteData = await loadSiteData(BASE_PATH);
    cachedBranches = siteData?.branches || [];
    populateBranchOptions(cachedBranches, saved.branch);
  } catch (err) {
    console.error(err);
  }

  // Hydrate latest profile record if saved email exists
  if (saved.email) {
    try {
      const usersRes = await api.getUsers();
      const found = (usersRes?.items || []).find(
        (u) => String(u.email || "").toLowerCase() === saved.email.toLowerCase()
      );
      if (found) {
        if (nameEl && !nameEl.value && found.name) nameEl.value = found.name;
        if (phoneEl && !phoneEl.value && found.phone) phoneEl.value = found.phone;
        if (addrEl && !addrEl.value && found.address) addrEl.value = found.address;
        if (branchEl && found.branch) populateBranchOptions(cachedBranches, found.branch);
      }
    } catch (_) {
      // Ignore silent lookup failures
    }
  }

  document.getElementById("profile-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = {
      name: nameEl?.value.trim() || "",
      email: emailEl?.value.trim().toLowerCase() || "",
      phone: phoneEl?.value.trim() || "",
      branch: branchEl?.value.trim() || "",
      address: addrEl?.value.trim() || "",
    };

    if (!payload.name || !payload.email) {
      setFeedback(i18n.t("user.profileValidation"), "error");
      return;
    }

    try {
      await api.upsertUser(payload);
      saveUserProfile(payload);
      setFeedback(i18n.t("user.profileSaved"), "success");
    } catch (err) {
      if (err?.code === 403) {
        setFeedback(i18n.t("user.profileBlocked"), "error");
      } else {
        setFeedback(err?.message || i18n.t("cart.orderFailed"), "error");
      }
    }
  });

  i18n.onChange(() => {
    renderStaticTexts();
    mountMaintenanceBanner(i18n);
  });

  mountMaintenanceBanner(i18n);
}

boot();
