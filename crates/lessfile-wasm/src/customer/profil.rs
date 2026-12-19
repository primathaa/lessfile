use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::Branch;
use serde_json::json;
use wasm_bindgen::JsValue;
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::api;
use crate::customer::bridge::mount_maintenance_banner;
use crate::customer::data::load_business_and_branches;
use crate::dom;
use crate::i18n::I18nState;
use crate::storage::{self, UserProfilePatch};
use crate::theme::ThemeState;

fn set_feedback(message: &str, kind: &str) {
    let Some(box_el) = dom::html_by_id("profile-feedback") else {
        return;
    };
    if message.is_empty() {
        box_el.set_hidden(true);
        box_el.set_text_content(Some(""));
        return;
    }
    box_el.set_hidden(false);
    box_el.set_text_content(Some(message));
    if kind == "success" {
        box_el.set_class_name("rounded-[var(--radius-element)] border border-success/40 bg-[var(--color-success-muted)] px-3 py-2.5 text-xs font-semibold text-success");
    } else {
        box_el.set_class_name("rounded-[var(--radius-element)] border border-accent/40 bg-accent-muted px-3 py-2.5 text-xs font-semibold text-text-accent");
    }
}

fn populate_branch_options(i18n: &I18nState, branches: &[Branch], selected_branch: &str) {
    let Some(select) = dom::select_by_id("profile-branch") else {
        return;
    };
    let current = select.value();
    let target_val = if current.is_empty() {
        selected_branch.to_string()
    } else {
        current
    };
    select.set_inner_html("");

    if let Ok(ph) = dom::create_el("option", "", Some(&i18n.t("cart.branchPlaceholder"))) {
        dom::set_attr(&ph, "value", "");
        let _ = select.append_child(&ph);
    }

    for b in branches {
        if let Ok(opt) = dom::create_el("option", "", Some(&b.name)) {
            dom::set_attr(&opt, "value", &b.name);
            let _ = select.append_child(&opt);
        }
    }

    if !target_val.is_empty() && branches.iter().any(|b| b.name == target_val) {
        select.set_value(&target_val);
    }
}

fn render_static_texts(i18n: &I18nState, theme: &ThemeState, branches: &[Branch]) {
    dom::set_title(&i18n.t("meta.profileTitle"));
    i18n.apply_static_translations();
    theme.sync_buttons(i18n);
    populate_branch_options(i18n, branches, "");
}

pub async fn boot(base_path: String) {
    let i18n = I18nState::new_customer();
    let theme = ThemeState::new_customer();
    let cached_branches: Rc<RefCell<Vec<Branch>>> = Rc::new(RefCell::new(Vec::new()));

    i18n.mount_toggle("#lang-toggle");
    theme.mount_toggle("[data-theme-toggle]", &i18n);
    render_static_texts(&i18n, &theme, &[]);

    let saved = storage::get_saved_user_profile();
    let name_el = dom::input_by_id("profile-name");
    let email_el = dom::input_by_id("profile-email");
    let phone_el = dom::input_by_id("profile-phone");
    let branch_el = dom::select_by_id("profile-branch");
    let addr_el = dom::textarea_by_id("profile-address");

    if let Some(ref el) = name_el {
        el.set_value(&saved.name);
    }
    if let Some(ref el) = email_el {
        el.set_value(&saved.email);
    }
    if let Some(ref el) = phone_el {
        el.set_value(&saved.phone);
    }
    if let Some(ref el) = addr_el {
        el.set_value(&saved.address);
    }

    // Load branches WITHOUT calling GET /products
    match load_business_and_branches(&base_path).await {
        Ok(data) => {
            *cached_branches.borrow_mut() = data.branches.clone();
            populate_branch_options(&i18n, &data.branches, &saved.branch);
        }
        Err(err) => {
            web_sys::console::error_1(&JsValue::from_str(&err));
        }
    }

    // Hydrate latest profile record if saved email exists; gracefully ignore 401/errors
    if !saved.email.is_empty() {
        if let Ok(users) = api::get_users(false).await {
            if let Some(found) = users
                .into_iter()
                .find(|u| u.email.trim().eq_ignore_ascii_case(&saved.email))
            {
                if let Some(ref el) = name_el {
                    if el.value().is_empty() && !found.name.is_empty() {
                        el.set_value(&found.name);
                    }
                }
                if let Some(ref el) = phone_el {
                    if el.value().is_empty() && !found.phone.is_empty() {
                        el.set_value(&found.phone);
                    }
                }
                if let Some(ref el) = addr_el {
                    if el.value().is_empty() && !found.address.is_empty() {
                        el.set_value(&found.address);
                    }
                }
                if !found.branch.is_empty() {
                    let branches = cached_branches.borrow();
                    populate_branch_options(&i18n, &branches, &found.branch);
                }
            }
        }
    }

    if let Some(form) = dom::by_id("profile-form") {
        let i18n_c = i18n.clone();
        let name_c = name_el.clone();
        let email_c = email_el.clone();
        let phone_c = phone_el.clone();
        let branch_c = branch_el.clone();
        let addr_c = addr_el.clone();

        dom::add_listener(&form, "submit", move |event: Event| {
            event.prevent_default();
            let name = name_c
                .as_ref()
                .map(|i| i.value().trim().to_string())
                .unwrap_or_default();
            let email = email_c
                .as_ref()
                .map(|i| i.value().trim().to_ascii_lowercase())
                .unwrap_or_default();
            let phone = phone_c
                .as_ref()
                .map(|i| i.value().trim().to_string())
                .unwrap_or_default();
            let branch = branch_c
                .as_ref()
                .map(|s| s.value().trim().to_string())
                .unwrap_or_default();
            let address = addr_c
                .as_ref()
                .map(|t| t.value().trim().to_string())
                .unwrap_or_default();

            if name.is_empty() || email.is_empty() {
                set_feedback(&i18n_c.t("user.profileValidation"), "error");
                return;
            }

            let i18n_async = i18n_c.clone();
            spawn_local(async move {
                let payload = json!({
                    "name": name,
                    "email": email,
                    "phone": phone,
                    "branch": branch,
                    "address": address,
                });
                match api::upsert_user(payload).await {
                    Ok(_) => {
                        storage::save_user_profile(UserProfilePatch {
                            name: Some(name),
                            email: Some(email),
                            phone: Some(phone),
                            address: Some(address),
                            branch: Some(branch),
                        });
                        set_feedback(&i18n_async.t("user.profileSaved"), "success");
                    }
                    Err(err) => {
                        if err.code == 403 {
                            set_feedback(&i18n_async.t("user.profileBlocked"), "error");
                        } else if err.message.is_empty() {
                            set_feedback(&i18n_async.t("cart.orderFailed"), "error");
                        } else {
                            set_feedback(&err.message, "error");
                        }
                    }
                }
            });
        });
    }

    {
        let i18n_c = i18n.clone();
        let theme_c = theme.clone();
        let branches_c = Rc::clone(&cached_branches);
        i18n.on_change(move |_| {
            {
                let b = branches_c.borrow();
                render_static_texts(&i18n_c, &theme_c, &b);
            }
            let i18n_m = i18n_c.clone();
            spawn_local(async move {
                mount_maintenance_banner(&i18n_m).await;
            });
        });
    }

    mount_maintenance_banner(&i18n).await;
}
