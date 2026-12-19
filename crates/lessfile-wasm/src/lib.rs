use wasm_bindgen::prelude::*;

mod admin;
mod api;
mod bridge;
mod cache;
mod customer;
mod dom;
mod i18n;
mod storage;
mod theme;

#[wasm_bindgen(start)]
pub fn start() {
    std::panic::set_hook(Box::new(|info| {
        let msg = info.to_string();
        web_sys::console::error_1(&JsValue::from_str(&format!("lessfile-wasm panic: {msg}")));
    }));
    if let Some(win) = web_sys::window() {
        let api_obj = js_sys::Object::new();
        let get_settings_fn = wasm_bindgen::closure::Closure::wrap(Box::new(|| {
            wasm_bindgen_futures::future_to_promise(async {
                match api::get_settings(false).await {
                    Ok(settings) => {
                        let s = serde_json::to_string(&settings)
                            .map_err(|e| JsValue::from_str(&e.to_string()))?;
                        js_sys::JSON::parse(&s)
                    }
                    Err(err) => Err(JsValue::from_str(&err.message)),
                }
            })
        }) as Box<dyn Fn() -> js_sys::Promise>);
        let _ = js_sys::Reflect::set(
            &api_obj,
            &JsValue::from_str("getSettings"),
            get_settings_fn.as_ref(),
        );
        get_settings_fn.forget();
        let _ = js_sys::Reflect::set(&win, &JsValue::from_str("__lessfileApi"), &api_obj);
        let _ = js_sys::Reflect::set(&win, &JsValue::from_str("__wasmLoaded"), &JsValue::TRUE);
    }
}

#[wasm_bindgen]
pub fn lessfile_wasm_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[wasm_bindgen]
pub fn normalize_menu_code(raw: &str) -> String {
    lessfile_core::normalize_menu_code(raw)
}

#[wasm_bindgen]
pub async fn boot_home(base_path: String) {
    customer::home::boot(base_path).await;
}

#[wasm_bindgen]
pub async fn boot_cart(base_path: String) {
    customer::cart::boot(base_path).await;
}

#[wasm_bindgen]
pub async fn boot_user_riwayat(base_path: String) {
    customer::riwayat::boot(base_path).await;
}

#[wasm_bindgen]
pub async fn boot_user_profil(base_path: String) {
    customer::profil::boot(base_path).await;
}

#[wasm_bindgen]
pub fn boot_admin_login() {
    admin::login::boot();
}

#[wasm_bindgen]
pub fn boot_admin_home() {
    admin::home::boot();
}

#[wasm_bindgen]
pub fn boot_admin_barang() {
    admin::barang::boot();
}

#[wasm_bindgen]
pub fn boot_admin_uang() {
    admin::uang::boot();
}

#[wasm_bindgen]
pub fn boot_admin_jam() {
    admin::jam::boot();
}

#[wasm_bindgen]
pub fn boot_admin_user() {
    admin::user::boot();
}

#[wasm_bindgen]
pub fn boot_admin_pengumuman() {
    admin::pengumuman::boot();
}

#[wasm_bindgen]
pub fn boot_admin_pengaturan() {
    admin::pengaturan::boot();
}

#[wasm_bindgen]
pub fn boot_admin_audit() {
    admin::audit::boot();
}

#[cfg(test)]
mod tests {
    use super::{lessfile_wasm_version, normalize_menu_code};

    #[test]
    fn test_wasm_skeleton_helpers() {
        assert_eq!(lessfile_wasm_version(), "0.1.0");
        assert_eq!(normalize_menu_code("47"), "0047");
        assert_eq!(normalize_menu_code("00046"), "00046");
    }
}
