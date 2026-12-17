export const DEFAULT_CONFIG = {
  API_BASE: "",
  IDLE_TIMEOUT_MS: 30 * 60 * 1000,
  RATE_LIMIT_MS: 1000,
  RETRY_DELAYS_MS: [1000, 2000, 4000],
  WHATSAPP_ADMIN: "0856-4103-7428",
  DB_STORAGE_KEY: "lessfile_sheets_db_v1",
  SESSION_STORAGE_KEY: "lessfile_admin_session",
  API_BASE_STORAGE_KEY: "lessfile_api_base",
};

export function getApiBase() {
  try {
    const override = localStorage.getItem(DEFAULT_CONFIG.API_BASE_STORAGE_KEY);
    if (override !== null && override.trim() !== "") {
      return override.trim();
    }
  } catch (_) {}
  return DEFAULT_CONFIG.API_BASE;
}

export function setApiBaseOverride(url) {
  try {
    const cleaned = String(url || "").trim();
    if (!cleaned) {
      localStorage.removeItem(DEFAULT_CONFIG.API_BASE_STORAGE_KEY);
    } else {
      localStorage.setItem(DEFAULT_CONFIG.API_BASE_STORAGE_KEY, cleaned);
    }
  } catch (_) {}
}
