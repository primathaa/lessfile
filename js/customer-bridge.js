import { api } from "../assets/js/api.js";

const PROFILE_STORAGE_KEY = "lessfile_user_profile";

let cachedSettings = null;
let cachedSettingsAt = 0;

export function getSavedUserProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return { name: "", email: "", phone: "", address: "", branch: "" };
    const parsed = JSON.parse(raw);
    return {
      name: String(parsed?.name || "").trim(),
      email: String(parsed?.email || "").trim().toLowerCase(),
      phone: String(parsed?.phone || "").trim(),
      address: String(parsed?.address || "").trim(),
      branch: String(parsed?.branch || "").trim(),
    };
  } catch (_) {
    return { name: "", email: "", phone: "", address: "", branch: "" };
  }
}

export function saveUserProfile(profile = {}) {
  const prev = getSavedUserProfile();
  const next = {
    name: String(profile.name ?? prev.name ?? "").trim(),
    email: String(profile.email ?? prev.email ?? "").trim().toLowerCase(),
    phone: String(profile.phone ?? prev.phone ?? "").trim(),
    address: String(profile.address ?? prev.address ?? "").trim(),
    branch: String(profile.branch ?? prev.branch ?? "").trim(),
  };
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(next));
  } catch (_) {
    // Ignore storage quota errors in restricted browsing modes
  }
  return next;
}

export async function getStoreSettings({ force = false } = {}) {
  const now = Date.now();
  if (!force && cachedSettings && now - cachedSettingsAt < 10000) {
    return cachedSettings;
  }
  const res = await api.getSettings();
  cachedSettings = res?.settings || {};
  cachedSettingsAt = now;
  return cachedSettings;
}

export async function mountMaintenanceBanner(i18n, options = {}) {
  try {
    const settings = await getStoreSettings(options);
    const active =
      settings?.maintenance_mode === true ||
      settings?.maintenance_mode === "true" ||
      settings?.maintenance_mode === 1 ||
      settings?.maintenance_mode === "1";

    const existing = document.getElementById("maintenance-banner");
    if (!active) {
      if (existing) existing.remove();
      return false;
    }

    const lang = i18n?.lang || "id";
    const fallbackText =
      i18n?.t?.("maintenance.banner") ||
      "Situs sedang dalam pemeliharaan. Terima kasih atas pengertiannya.";
    const customMsg = String(settings?.maintenance_message || "").trim();
    const message =
      lang === "en" && (!customMsg || customMsg.toLowerCase().includes("pemeliharaan"))
        ? fallbackText
        : customMsg || fallbackText;

    const banner = existing || document.createElement("div");
    banner.id = "maintenance-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    banner.className =
      "w-full border-b border-black/15 bg-[#FF2C2C] px-4 py-2 text-center text-xs sm:text-sm font-bold text-white shadow-xs";
    banner.textContent = message;

    if (!existing) {
      document.body.insertBefore(banner, document.body.firstChild);
    }
    return true;
  } catch (_) {
    return false;
  }
}

export async function recordCustomerOrder({
  customerName = "",
  customerEmail = "",
  phone = "",
  address = "",
  branch = "",
  orderType = "takeAway",
  paymentMethod = "",
  generalNotes = "",
  items = [],
  subtotal = 0,
} = {}) {
  const saved = getSavedUserProfile();
  const effectiveName = String(customerName || saved.name || "Pelanggan").trim();
  const effectiveEmail = String(customerEmail || saved.email || "").trim().toLowerCase();
  const effectiveBranch = String(branch || saved.branch || "").trim();
  const effectivePhone = String(phone || saved.phone || "").trim();
  const effectiveAddress = String(address || saved.address || "").trim();

  saveUserProfile({
    name: effectiveName,
    email: effectiveEmail,
    phone: effectivePhone,
    address: effectiveAddress,
    branch: effectiveBranch,
  });

  if (effectiveEmail) {
    try {
      await api.upsertUser({
        name: effectiveName,
        email: effectiveEmail,
        phone: effectivePhone,
        address: effectiveAddress,
        branch: effectiveBranch,
      });
    } catch (err) {
      if (err?.code === 403) {
        return {
          ok: false,
          blocked: true,
          message: err.message || "Akun pengguna sedang diblokir.",
        };
      }
      throw err;
    }
  }

  const itemSummary = items
    .map((item) => {
      const variantPart =
        item.variantName && item.variantName !== "Regular" ? ` (${item.variantName})` : "";
      const upgradePart = item.upgradeCombo ? " +Combo" : "";
      return `${item.itemName}${variantPart}${upgradePart} x${item.qty}`;
    })
    .join(", ");

  const branchSuffix = effectiveBranch ? ` — ${effectiveBranch}` : "";
  const description = `${itemSummary}${branchSuffix}`.slice(0, 260);

  const txPayload = {
    user_name: effectiveName,
    user_email: effectiveEmail,
    description: description || "Pesanan Menu LessFille",
    category: "Penjualan Menu",
    type: "IN",
    amount: Number(subtotal) || 0,
    status: "Proses",
    branch: effectiveBranch,
    order_type: orderType,
    payment_method: paymentMethod,
    notes: generalNotes,
    items: items.map((it) => ({
      menuCode: it.menuCode,
      qty: Number(it.qty) || 1,
    })),
  };

  const res = await api.createTransaction(txPayload);
  return {
    ok: true,
    blocked: false,
    transaction: res?.item || null,
    email: effectiveEmail,
    name: effectiveName,
    branch: effectiveBranch,
  };
}
