use lessfile_core::models::{AdminSession, AdminUser};
use wasm_bindgen::closure::Closure;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::{api, dom, storage};

const IDLE_TIMEOUT_MS: i64 = 30 * 60 * 1000;

pub fn get_session() -> Option<AdminSession> {
    storage::get_json::<AdminSession>(storage::SESSION_STORAGE_KEY)
}

pub fn is_session_expired(session: Option<&AdminSession>) -> bool {
    let Some(s) = session else {
        return true;
    };
    if s.token.trim().is_empty() {
        return true;
    }
    let now = storage::now_ms() as i64;
    if s.expires_at > 0 && now > s.expires_at {
        return true;
    }
    if s.last_activity > 0 && (now - s.last_activity) > IDLE_TIMEOUT_MS {
        return true;
    }
    false
}

pub fn save_session(token: String, admin: AdminUser) -> AdminSession {
    let now = storage::now_ms() as i64;
    let session = AdminSession {
        token,
        admin,
        last_activity: now,
        expires_at: now + IDLE_TIMEOUT_MS,
    };
    let _ = storage::set_json(storage::SESSION_STORAGE_KEY, &session);
    session
}

pub fn update_session_admin(admin: AdminUser) {
    if let Some(mut s) = get_session() {
        s.admin = admin;
        let _ = storage::set_json(storage::SESSION_STORAGE_KEY, &s);
    }
}

pub fn touch_activity() {
    if let Some(mut s) = get_session() {
        let now = storage::now_ms() as i64;
        s.last_activity = now;
        s.expires_at = now + IDLE_TIMEOUT_MS;
        let _ = storage::set_json(storage::SESSION_STORAGE_KEY, &s);
    }
}

pub fn clear_session() {
    storage::remove_raw(storage::SESSION_STORAGE_KEY);
}

pub fn redirect_to(url: &str) {
    if let Ok(win) = dom::window() {
        let _ = win.location().replace(url);
    }
}

pub fn logout(reason: &str) {
    let email = get_session()
        .map(|s| s.admin.email)
        .unwrap_or_default();
    let suffix = if reason.is_empty() {
        String::new()
    } else {
        format!("?reason={reason}")
    };
    let target_url = format!("./index.html{suffix}");
    clear_session();
    if !email.is_empty() {
        spawn_local(async move {
            let _ = api::log_audit("LOGOUT", "AdminAuth", "SUCCESS", &format!("Logout {email}")).await;
            redirect_to(&target_url);
        });
    } else {
        redirect_to(&target_url);
    }
}

pub fn guard() -> Option<AdminSession> {
    let session = get_session();
    if is_session_expired(session.as_ref()) {
        clear_session();
        redirect_to("./index.html?reason=expired");
        return None;
    }
    let session = session?;
    touch_activity();

    if let Ok(win) = dom::window() {
        dom::add_listener(&win, "pointerdown", |_: Event| touch_activity());
        dom::add_listener(&win, "keydown", |_: Event| touch_activity());

        let cb = Closure::wrap(Box::new(|| {
            if is_session_expired(get_session().as_ref()) {
                logout("expired");
            }
        }) as Box<dyn FnMut()>);
        let _ = win.set_interval_with_callback_and_timeout_and_arguments_0(
            cb.as_ref().unchecked_ref(),
            30_000,
        );
        cb.forget();
    }

    Some(session)
}
