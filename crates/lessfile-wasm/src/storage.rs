use lessfile_core::crypto::sha256_hex;
use lessfile_core::i18n::Lang;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use wasm_bindgen::JsValue;

use crate::dom;

pub const DB_STORAGE_KEY: &str = "lessfile_sheets_db_v1";
pub const SESSION_STORAGE_KEY: &str = "lessfile_admin_session";
pub const API_BASE_STORAGE_KEY: &str = "lessfile_api_base";
pub const USER_PROFILE_KEY: &str = "lessfile_user_profile";
pub const USER_SESSION_KEY: &str = "lessfile_user_session";
pub const NOTIF_READ_KEY: &str = "lessfile_notif_read_v1";
pub const ACTIVE_VOUCHER_KEY: &str = "lessfile_active_voucher_v1";
pub const CART_STORAGE_KEY: &str = "lessfille_cart_v1";
pub const LIVE_APPS_SCRIPT_URL: &str = "https://script.google.com/macros/s/AKfycbwXIqGbURQ_-blxMro9LpigP3ElPiunMHsuLpqLNuNL_MtbcgVuSC9jkl85zY4OGJGy/exec";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApiTarget {
    Local,
    AppsScript(String),
    Rest(String),
}

impl ApiTarget {
    pub fn canonical(&self) -> String {
        match self {
            ApiTarget::Local => "local".to_string(),
            ApiTarget::AppsScript(u) | ApiTarget::Rest(u) => {
                u.trim().trim_end_matches('/').to_string()
            }
        }
    }

    pub fn display_base(&self) -> String {
        match self {
            ApiTarget::Local => String::new(),
            ApiTarget::AppsScript(u) | ApiTarget::Rest(u) => u.clone(),
        }
    }

    pub fn is_local(&self) -> bool {
        matches!(self, ApiTarget::Local)
    }

    pub fn is_apps_script(&self) -> bool {
        matches!(self, ApiTarget::AppsScript(_))
    }
}

pub fn resolve_api_target_for(raw_override: Option<&str>, hostname: &str) -> ApiTarget {
    let trimmed = raw_override.map(str::trim).unwrap_or("");
    if trimmed.eq_ignore_ascii_case("local") {
        return ApiTarget::Local;
    }
    if !trimmed.is_empty() {
        let lower = trimmed.to_ascii_lowercase();
        let clean = lower.trim_end_matches('/');
        if clean.contains("script.google.com")
            || clean.contains("/macros/s/")
            || clean.ends_with("/exec")
        {
            return ApiTarget::AppsScript(trimmed.to_string());
        }
        return ApiTarget::Rest(trimmed.to_string());
    }

    let host = hostname.trim().to_ascii_lowercase();
    if host.is_empty() || host == "localhost" || host == "127.0.0.1" || host == "[::1]" {
        ApiTarget::Local
    } else {
        ApiTarget::AppsScript(LIVE_APPS_SCRIPT_URL.to_string())
    }
}

pub fn base_hash(target: &ApiTarget) -> String {
    let hex = sha256_hex(&target.canonical());
    hex[..12].to_string()
}

pub fn local_storage() -> Option<web_sys::Storage> {
    dom::window().ok()?.local_storage().ok().flatten()
}

pub fn get_raw(key: &str) -> Option<String> {
    local_storage()?.get_item(key).ok().flatten()
}

pub fn set_raw(key: &str, value: &str) -> Result<(), String> {
    let storage = local_storage().ok_or_else(|| "localStorage unavailable".to_string())?;
    storage
        .set_item(key, value)
        .map_err(|e| format!("localStorage set_item failed: {e:?}"))
}

pub fn remove_raw(key: &str) {
    if let Some(storage) = local_storage() {
        let _ = storage.remove_item(key);
    }
}

pub fn get_json<T: DeserializeOwned>(key: &str) -> Option<T> {
    let raw = get_raw(key)?;
    serde_json::from_str(&raw).ok()
}

pub fn set_json<T: Serialize>(key: &str, val: &T) -> Result<(), String> {
    let raw = serde_json::to_string(val).map_err(|e| e.to_string())?;
    set_raw(key, &raw)
}

pub fn hostname() -> String {
    dom::window()
        .ok()
        .and_then(|w| w.location().hostname().ok())
        .unwrap_or_default()
}

pub fn resolve_api_target() -> ApiTarget {
    let override_val = get_raw(API_BASE_STORAGE_KEY);
    resolve_api_target_for(override_val.as_deref(), &hostname())
}

#[allow(dead_code)]
pub fn get_api_base_display() -> String {
    resolve_api_target().display_base()
}

#[allow(dead_code)]
pub fn set_api_base_override(url: &str) {
    let clean = url.trim();
    if clean.eq_ignore_ascii_case("local") {
        let _ = set_raw(API_BASE_STORAGE_KEY, "local");
    } else if clean.is_empty() {
        remove_raw(API_BASE_STORAGE_KEY);
    } else {
        let _ = set_raw(API_BASE_STORAGE_KEY, clean);
    }
}

#[allow(dead_code)]
pub fn reset_to_local_mode() {
    let _ = set_raw(API_BASE_STORAGE_KEY, "local");
}

pub fn now_ms() -> f64 {
    js_sys::Date::now()
}

pub fn now_iso() -> String {
    js_sys::Date::new_0()
        .to_iso_string()
        .as_string()
        .unwrap_or_else(|| "2026-01-01T00:00:00.000Z".to_string())
}

pub fn iso_date_offset(days_offset: i32) -> String {
    let d = js_sys::Date::new_0();
    d.set_date(d.get_date().saturating_add_signed(days_offset));
    let y = d.get_full_year();
    let m = d.get_month() + 1;
    let day = d.get_date();
    format!("{y:04}-{m:02}-{day:02}")
}

pub fn iso_timestamp_offset(days_offset: i32, hour: i32) -> String {
    let d = js_sys::Date::new_0();
    d.set_date(d.get_date().saturating_add_signed(days_offset));
    d.set_hours(hour.max(0) as u32);
    d.set_minutes(15);
    d.set_seconds(0);
    d.set_milliseconds(0);
    d.to_iso_string().as_string().unwrap_or_else(now_iso)
}

pub fn format_datetime_locale(iso: &str, lang: Lang) -> String {
    let trimmed = iso.trim();
    if trimmed.is_empty() {
        return "-".to_string();
    }
    let date = js_sys::Date::new(&JsValue::from_str(trimmed));
    if date.get_time().is_nan() {
        return trimmed.to_string();
    }
    let locale = match lang {
        Lang::En => "en-GB",
        Lang::Id => "id-ID",
    };
    let opts = js_sys::Object::new();
    let _ = js_sys::Reflect::set(&opts, &JsValue::from_str("day"), &JsValue::from_str("2-digit"));
    let _ = js_sys::Reflect::set(
        &opts,
        &JsValue::from_str("month"),
        &JsValue::from_str("short"),
    );
    let _ = js_sys::Reflect::set(
        &opts,
        &JsValue::from_str("year"),
        &JsValue::from_str("numeric"),
    );
    let _ = js_sys::Reflect::set(
        &opts,
        &JsValue::from_str("hour"),
        &JsValue::from_str("2-digit"),
    );
    let _ = js_sys::Reflect::set(
        &opts,
        &JsValue::from_str("minute"),
        &JsValue::from_str("2-digit"),
    );
    date.to_locale_string(locale, &opts)
        .as_string()
        .unwrap_or_else(|| trimmed.to_string())
}

pub fn base64_encode_nopad(input: &str) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        }
    }
    out
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserProfile {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub branch: String,
}

impl UserProfile {
    pub fn normalized(self) -> Self {
        Self {
            name: self.name.trim().to_string(),
            email: self.email.trim().to_ascii_lowercase(),
            phone: self.phone.trim().to_string(),
            address: self.address.trim().to_string(),
            branch: self.branch.trim().to_string(),
        }
    }
}

pub fn get_saved_user_profile() -> UserProfile {
    get_json::<UserProfile>(USER_PROFILE_KEY)
        .map(UserProfile::normalized)
        .unwrap_or_default()
}

pub fn save_user_profile(patch: UserProfilePatch) -> UserProfile {
    let prev = get_saved_user_profile();
    let next = UserProfile {
        name: patch.name.unwrap_or(prev.name).trim().to_string(),
        email: patch
            .email
            .unwrap_or(prev.email)
            .trim()
            .to_ascii_lowercase(),
        phone: patch.phone.unwrap_or(prev.phone).trim().to_string(),
        address: patch.address.unwrap_or(prev.address).trim().to_string(),
        branch: patch.branch.unwrap_or(prev.branch).trim().to_string(),
    };
    let _ = set_json(USER_PROFILE_KEY, &next);
    next
}

#[derive(Debug, Clone, Default)]
pub struct UserProfilePatch {
    pub name: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub branch: Option<String>,
}

pub fn get_session_token() -> String {
    get_json::<lessfile_core::models::AdminSession>(SESSION_STORAGE_KEY)
        .map(|s| s.token)
        .unwrap_or_default()
}

pub fn get_session_admin_email() -> String {
    get_json::<lessfile_core::models::AdminSession>(SESSION_STORAGE_KEY)
        .map(|s| s.admin.email)
        .filter(|e| !e.is_empty())
        .unwrap_or_else(|| "admin@lessfille.com".to_string())
}

pub fn get_customer_session() -> Option<lessfile_core::models::CustomerSession> {
    let s = get_json::<lessfile_core::models::CustomerSession>(USER_SESSION_KEY)?;
    if s.token.trim().is_empty() || s.user.email.trim().is_empty() {
        return None;
    }
    if s.expires_at > 0 && (s.expires_at as f64) <= now_ms() {
        remove_raw(USER_SESSION_KEY);
        return None;
    }
    Some(s)
}

pub fn save_customer_session(token: String, user: lessfile_core::models::User) {
    let expires_at = (now_ms() + 30.0 * 24.0 * 60.0 * 60.0 * 1000.0) as i64;
    let session = lessfile_core::models::CustomerSession {
        token,
        user: user.public_clone(),
        expires_at,
    };
    let _ = set_json(USER_SESSION_KEY, &session);
}

pub fn update_customer_session_user(user: lessfile_core::models::User) {
    if let Some(mut s) = get_customer_session() {
        s.user = user.public_clone();
        let _ = set_json(USER_SESSION_KEY, &s);
    }
}

pub fn clear_customer_session() {
    remove_raw(USER_SESSION_KEY);
}

pub fn get_read_notif_ids() -> Vec<String> {
    get_json::<Vec<String>>(NOTIF_READ_KEY).unwrap_or_default()
}

pub fn mark_notif_read(id: &str) {
    let mut ids = get_read_notif_ids();
    if !ids.iter().any(|x| x == id) {
        ids.push(id.to_string());
        let _ = set_json(NOTIF_READ_KEY, &ids);
    }
}

pub fn mark_all_notifs_read(all_ids: &[String]) {
    let mut ids = get_read_notif_ids();
    for id in all_ids {
        if !ids.iter().any(|x| x == id) {
            ids.push(id.clone());
        }
    }
    let _ = set_json(NOTIF_READ_KEY, &ids);
}

pub fn get_active_voucher_code() -> String {
    get_raw(ACTIVE_VOUCHER_KEY)
        .map(|s| s.trim().to_ascii_uppercase())
        .unwrap_or_default()
}

pub fn set_active_voucher_code(code: &str) {
    let clean = code.trim().to_ascii_uppercase();
    if clean.is_empty() {
        remove_raw(ACTIVE_VOUCHER_KEY);
    } else {
        let _ = set_raw(ACTIVE_VOUCHER_KEY, &clean);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_api_target_for_hosts_and_overrides() {
        assert_eq!(resolve_api_target_for(None, "localhost"), ApiTarget::Local);
        assert_eq!(resolve_api_target_for(None, "127.0.0.1"), ApiTarget::Local);
        assert_eq!(resolve_api_target_for(None, "[::1]"), ApiTarget::Local);
        assert_eq!(resolve_api_target_for(None, ""), ApiTarget::Local);

        assert_eq!(
            resolve_api_target_for(None, "primathaa.github.io"),
            ApiTarget::AppsScript(LIVE_APPS_SCRIPT_URL.to_string())
        );

        assert_eq!(
            resolve_api_target_for(Some("local"), "primathaa.github.io"),
            ApiTarget::Local
        );
        assert_eq!(
            resolve_api_target_for(Some(" LOCAL "), "primathaa.github.io"),
            ApiTarget::Local
        );

        assert_eq!(
            resolve_api_target_for(Some("https://script.google.com/macros/s/abc/exec"), "localhost"),
            ApiTarget::AppsScript("https://script.google.com/macros/s/abc/exec".to_string())
        );

        assert_eq!(
            resolve_api_target_for(Some("http://127.0.0.1:9000/exec"), "localhost"),
            ApiTarget::AppsScript("http://127.0.0.1:9000/exec".to_string())
        );

        assert_eq!(
            resolve_api_target_for(Some("http://127.0.0.1:9000/api"), "localhost"),
            ApiTarget::Rest("http://127.0.0.1:9000/api".to_string())
        );
    }

    #[test]
    fn test_base_hash_isolation() {
        let local_hash = base_hash(&ApiTarget::Local);
        let gas_hash = base_hash(&ApiTarget::AppsScript(LIVE_APPS_SCRIPT_URL.to_string()));
        let gas_slash_hash = base_hash(&ApiTarget::AppsScript(format!("{LIVE_APPS_SCRIPT_URL}/")));
        let rest_hash = base_hash(&ApiTarget::Rest("http://127.0.0.1:9000/api".to_string()));

        assert_eq!(local_hash.len(), 12);
        assert_eq!(gas_hash.len(), 12);
        assert_eq!(gas_hash, gas_slash_hash);
        assert_ne!(local_hash, gas_hash);
        assert_ne!(local_hash, rest_hash);
        assert_ne!(gas_hash, rest_hash);
    }

    #[test]
    fn test_base64_encode_nopad() {
        assert_eq!(
            base64_encode_nopad("admin@lessfille.com:1700000000000"),
            "YWRtaW5AbGVzc2ZpbGxlLmNvbToxNzAwMDAwMDAwMDAw"
        );
    }
}
