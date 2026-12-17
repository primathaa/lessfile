import { DEFAULT_CONFIG } from "./config.js";
import { api } from "./api.js";

const SESSION_KEY = DEFAULT_CONFIG.SESSION_STORAGE_KEY;
let idleTimer = null;

export function getSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function isSessionExpired(session) {
  if (!session || !session.token) return true;
  const now = Date.now();
  if (session.expiresAt && now > session.expiresAt) return true;
  if (session.lastActivity && now - session.lastActivity > DEFAULT_CONFIG.IDLE_TIMEOUT_MS) {
    return true;
  }
  return false;
}

export function touchActivity() {
  const session = getSession();
  if (!session) return;
  session.lastActivity = Date.now();
  session.expiresAt = Date.now() + DEFAULT_CONFIG.IDLE_TIMEOUT_MS;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (_) {}
}

export async function login(email, password) {
  const res = await api.login(email, password);
  const now = Date.now();
  const session = {
    token: res.token,
    admin: res.admin,
    lastActivity: now,
    expiresAt: now + DEFAULT_CONFIG.IDLE_TIMEOUT_MS,
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

export async function logout(reason = "") {
  const session = getSession();
  if (session) {
    try {
      await api.appendAudit("LOGOUT", "AdminAuth", "SUCCESS", `Logout ${session.admin?.email || ""}`);
    } catch (_) {}
  }
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch (_) {}
  if (idleTimer) {
    clearInterval(idleTimer);
    idleTimer = null;
  }
  const suffix = reason ? `?reason=${encodeURIComponent(reason)}` : "";
  window.location.href = `./index.html${suffix}`;
}

export function guard() {
  const session = getSession();
  if (isSessionExpired(session)) {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (_) {}
    window.location.replace("./index.html?reason=expired");
    return null;
  }
  touchActivity();

  const onAct = () => touchActivity();
  window.addEventListener("pointerdown", onAct, { passive: true });
  window.addEventListener("keydown", onAct, { passive: true });

  if (!idleTimer) {
    idleTimer = setInterval(() => {
      const current = getSession();
      if (isSessionExpired(current)) {
        logout("expired");
      }
    }, 30000);
  }
  return session;
}
