use lessfile_core::csv::serialize_csv;
use serde_json::{json, Value};
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::admin::{auth, shell::AdminShell, toast};
use crate::{api, bridge, cache, dom, storage};

fn is_truthy(val: &str) -> bool {
    matches!(val.trim().to_ascii_lowercase().as_str(), "true" | "1")
}

fn sync_conn_badge(shell: &AdminShell) {
    if let Some(badge) = dom::by_id("conn-mode-badge") {
        let txt = if storage::resolve_api_target().is_local() {
            "Local"
        } else {
            "Apps Script"
        };
        badge.set_text_content(Some(txt));
    }
    shell.update_connection_badge();
}

pub fn boot() {
    let Some(shell) = AdminShell::init("pengaturan") else {
        return;
    };
    let sync_texts = {
        let sh = shell.clone();
        move || {
            dom::set_title(&sh.i18n.t("admin.pengaturan.pageTitle"));
            sh.i18n.apply_static_translations();
            sync_conn_badge(&sh);
        }
    };
    sync_texts();
    let sync_c = sync_texts.clone();
    shell.i18n.on_change(move |_| sync_c());

    // Prefill admin profile
    if let Some(el) = dom::input_by_id("admin-name") {
        el.set_value(&shell.session.admin.name);
    }
    if let Some(el) = dom::input_by_id("admin-email") {
        el.set_value(&shell.session.admin.email);
    }
    if let Some(el) = dom::input_by_id("api-base-url") {
        el.set_value(&storage::get_api_base_display());
    }

    // (a) Admin Profile
    if let Some(form) = dom::by_id("profile-form") {
        let sh = shell.clone();
        dom::add_listener(&form, "submit", move |e: Event| {
            e.prevent_default();
            let name = dom::input_by_id("admin-name").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let email = dom::input_by_id("admin-email").map(|i| i.value().trim().to_ascii_lowercase()).unwrap_or_default();
            if name.is_empty() || email.is_empty() {
                toast::show_toast(&sh.i18n.t("admin.login.validationRequired"), "error");
                return;
            }
            let sh_c = sh.clone();
            spawn_local(async move {
                match api::update_admin_profile(&name, &email).await {
                    Ok(updated) => {
                        sh_c.update_admin_chip(&updated.name);
                        auth::update_session_admin(updated);
                        toast::show_toast(&sh_c.i18n.t("admin.pengaturan.profileSaved"), "success");
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    // (b) Password
    if let Some(form) = dom::by_id("password-form") {
        let sh = shell.clone();
        dom::add_listener(&form, "submit", move |e: Event| {
            e.prevent_default();
            let old_p = dom::input_by_id("pwd-old").map(|i| i.value()).unwrap_or_default();
            let new_p = dom::input_by_id("pwd-new").map(|i| i.value()).unwrap_or_default();
            let conf_p = dom::input_by_id("pwd-confirm").map(|i| i.value()).unwrap_or_default();
            if new_p.len() < 6 {
                toast::show_toast(&sh.i18n.t("admin.pengaturan.pwdTooShort"), "error");
                return;
            }
            if new_p != conf_p {
                toast::show_toast(&sh.i18n.t("admin.pengaturan.pwdMismatch"), "error");
                return;
            }
            let sh_c = sh.clone();
            spawn_local(async move {
                match api::change_password(&old_p, &new_p).await {
                    Ok(()) => {
                        for id in ["pwd-old", "pwd-new", "pwd-confirm"] {
                            if let Some(i) = dom::input_by_id(id) {
                                i.set_value("");
                            }
                        }
                        toast::show_toast(&sh_c.i18n.t("admin.pengaturan.pwdSaved"), "success");
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    // (c) Google Sheets API connection
    if let Some(btn) = dom::by_id("save-api-btn") {
        let sh = shell.clone();
        dom::add_listener(&btn, "click", move |_: Event| {
            let raw = dom::input_by_id("api-base-url").map(|i| i.value().trim().to_string()).unwrap_or_default();
            if !raw.is_empty() && !raw.starts_with("https://") && !raw.starts_with("http://") {
                toast::show_toast(&sh.i18n.t("admin.pengaturan.apiInvalidUrl"), "error");
                return;
            }
            let sh_c = sh.clone();
            spawn_local(async move {
                if raw.is_empty() {
                    storage::set_api_base_override("");
                    sync_conn_badge(&sh_c);
                    toast::show_toast(&sh_c.i18n.t("admin.pengaturan.apiLocalActive"), "success");
                    return;
                }
                toast::show_toast(&sh_c.i18n.t("admin.pengaturan.apiTesting"), "info");
                match api::test_connection(&raw).await {
                    Ok(_) => {
                        let prev = storage::resolve_api_target();
                        cache::invalidate_all(&storage::base_hash(&prev));
                        storage::set_api_base_override(&raw);
                        sync_conn_badge(&sh_c);
                        toast::show_toast(&sh_c.i18n.t("admin.pengaturan.apiConnected"), "success");
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    if let Some(btn) = dom::by_id("sync-remote-btn") {
        let sh = shell.clone();
        dom::add_listener(&btn, "click", move |_: Event| {
            let sh_c = sh.clone();
            spawn_local(async move {
                match api::init_sheets("").await {
                    Ok(()) => {
                        let _ = api::get_settings(true).await;
                        sh_c.sync_cached_status();
                        toast::show_toast(&sh_c.i18n.t("admin.pengaturan.apiSynced"), "success");
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    if let Some(btn) = dom::by_id("reset-api-btn") {
        let sh = shell.clone();
        dom::add_listener(&btn, "click", move |_: Event| {
            let prev = storage::resolve_api_target();
            cache::invalidate_all(&storage::base_hash(&prev));
            storage::reset_to_local_mode();
            if let Some(i) = dom::input_by_id("api-base-url") {
                i.set_value("");
            }
            sync_conn_badge(&sh);
            toast::show_toast(&sh.i18n.t("admin.pengaturan.apiLocalActive"), "success");
        });
    }

    // (d) & (e) System Settings
    if let Some(form) = dom::by_id("system-settings-form") {
        let sh = shell.clone();
        dom::add_listener(&form, "submit", move |e: Event| {
            e.prevent_default();
            let maint = dom::input_by_id("set-maint").map(|i| i.checked()).unwrap_or(false);
            let maint_msg = dom::input_by_id("set-maint-msg").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let n_tx = dom::input_by_id("set-notif-tx").map(|i| i.checked()).unwrap_or(true);
            let n_stock = dom::input_by_id("set-notif-stock").map(|i| i.checked()).unwrap_or(true);
            let n_shift = dom::input_by_id("set-notif-shift").map(|i| i.checked()).unwrap_or(true);
            let threshold = dom::input_by_id("set-stock-threshold").map(|i| i.value().trim().to_string()).unwrap_or_else(|| "10".to_string());

            let patch = json!({
                "maintenance_mode": if maint { "true" } else { "false" },
                "maintenance_message": maint_msg,
                "notif_new_tx": if n_tx { "true" } else { "false" },
                "notif_low_stock": if n_stock { "true" } else { "false" },
                "notif_shift": if n_shift { "true" } else { "false" },
                "low_stock_threshold": threshold,
            });
            let sh_c = sh.clone();
            spawn_local(async move {
                match api::update_settings(patch).await {
                    Ok(_) => {
                        sh_c.sync_cached_status();
                        toast::show_toast(&sh_c.i18n.t("admin.pengaturan.systemSaved"), "success");
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    // (f) Backup CSV Export
    if let Some(btn) = dom::by_id("backup-export-btn") {
        let sh = shell.clone();
        dom::add_listener(&btn, "click", move |_: Event| {
            let sh_c = sh.clone();
            spawn_local(async move {
                match api::get_backup().await {
                    Ok(dump) => {
                        for sheet_name in ["Products", "Transactions", "Schedules", "Users", "AuditLog"] {
                            let csv_text = if let Some(arr) = dump.get(sheet_name).and_then(Value::as_array) {
                                if let Some(first_obj) = arr.first().and_then(Value::as_object) {
                                    let keys: Vec<String> = first_obj.keys().cloned().collect();
                                    let key_refs: Vec<&str> = keys.iter().map(String::as_str).collect();
                                    let rows: Vec<Vec<String>> = arr
                                        .iter()
                                        .map(|item| {
                                            keys.iter()
                                                .map(|k| match item.get(k) {
                                                    Some(Value::String(s)) => s.clone(),
                                                    Some(Value::Null) | None => String::new(),
                                                    Some(other) => other.to_string(),
                                                })
                                                .collect()
                                        })
                                        .collect();
                                    serialize_csv(&key_refs, &rows)
                                } else {
                                    String::new()
                                }
                            } else {
                                String::new()
                            };
                            bridge::download_text_file(
                                &format!("lessfille-backup-{sheet_name}.csv"),
                                &csv_text,
                                "text/csv;charset=utf-8",
                            );
                        }
                        toast::show_toast(&sh_c.i18n.t("admin.pengaturan.backupDone"), "success");
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    // (g) Hard Reset (2x confirm)
    if let Some(btn) = dom::by_id("reset-data-btn") {
        let sh = shell.clone();
        dom::add_listener(&btn, "click", move |_: Event| {
            let checked = dom::input_by_id("reset-check").map(|i| i.checked()).unwrap_or(false);
            let word = dom::input_by_id("reset-word").map(|i| i.value().trim().to_string()).unwrap_or_default();
            if !checked || word != "RESET" {
                toast::show_toast(&sh.i18n.t("admin.pengaturan.resetNeedConfirm"), "error");
                return;
            }
            let sh_c = sh.clone();
            toast::open_confirm_modal(&sh.i18n, &sh.i18n.t("admin.pengaturan.resetConfirmPrompt"), move || {
                spawn_local(async move {
                    match api::reset_db("RESET").await {
                        Ok(()) => {
                            if let Some(c) = dom::input_by_id("reset-check") { c.set_checked(false); }
                            if let Some(w) = dom::input_by_id("reset-word") { w.set_value(""); }
                            sh_c.sync_cached_status();
                            toast::show_toast(&sh_c.i18n.t("admin.pengaturan.resetDone"), "success");
                        }
                        Err(err) => toast::show_toast(&err.message, "error"),
                    }
                });
            });
        });
    }

    // (h) Logout
    if let Some(btn) = dom::by_id("settings-logout-btn") {
        dom::add_listener(&btn, "click", |_: Event| auth::logout(""));
    }

    // Load settings to populate toggles
    let sh_init = shell;
    spawn_local(async move {
        if let Ok(settings) = api::get_settings(false).await {
            if let Some(i) = dom::input_by_id("set-maint") {
                i.set_checked(is_truthy(&settings.maintenance_mode));
            }
            if let Some(i) = dom::input_by_id("set-maint-msg") {
                i.set_value(&settings.maintenance_message);
            }
            if let Some(i) = dom::input_by_id("set-notif-tx") {
                i.set_checked(is_truthy(&settings.notif_new_tx));
            }
            if let Some(i) = dom::input_by_id("set-notif-stock") {
                i.set_checked(is_truthy(&settings.notif_low_stock));
            }
            if let Some(i) = dom::input_by_id("set-notif-shift") {
                i.set_checked(is_truthy(&settings.notif_shift));
            }
            if let Some(i) = dom::input_by_id("set-stock-threshold") {
                i.set_value(&settings.low_stock_threshold);
            }
            sh_init.sync_cached_status();
        }
    });
}
