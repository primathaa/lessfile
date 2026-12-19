use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::admin::{auth, toast};
use crate::{api, dom, i18n::I18nState, theme::ThemeState};

pub fn boot() {
    let i18n = I18nState::new_admin();
    let theme = ThemeState::new_admin();

    if let Ok(win) = dom::window() {
        if let Ok(search) = win.location().search() {
            if search.contains("reason=expired") {
                toast::show_toast(&i18n.t("admin.sessionExpired"), "warn");
            }
        }
    }

    if !auth::is_session_expired(auth::get_session().as_ref()) {
        auth::redirect_to("./home.html");
        return;
    }

    i18n.mount_admin_toggle("#admin-lang-toggle");
    theme.mount_admin_toggle("#admin-theme-toggle", &i18n);

    let sync_texts = {
        let i18n_c = i18n.clone();
        move || {
            dom::set_title(&i18n_c.t("admin.login.pageTitle"));
            i18n_c.apply_static_translations();
        }
    };
    sync_texts();
    i18n.on_change(move |_| sync_texts());

    if let (Some(tgl), Some(pwd)) = (dom::by_id("toggle-password-btn"), dom::input_by_id("login-password")) {
        let tgl_c = tgl.clone();
        dom::add_listener(&tgl, "click", move |_: Event| {
            let show = pwd.type_() == "password";
            pwd.set_type(if show { "text" } else { "password" });
            dom::set_attr(&tgl_c, "aria-pressed", if show { "true" } else { "false" });
        });
    }

    let Some(form) = dom::by_id("login-form") else {
        return;
    };
    let i18n_sub = i18n;
    dom::add_listener(&form, "submit", move |evt: Event| {
        evt.prevent_default();
        let email = dom::input_by_id("login-email")
            .map(|el| el.value().trim().to_string())
            .unwrap_or_default();
        let password = dom::input_by_id("login-password")
            .map(|el| el.value())
            .unwrap_or_default();

        if let Some(err_box) = dom::html_by_id("login-error") {
            err_box.set_hidden(true);
            err_box.set_text_content(Some(""));
        }

        if email.is_empty() || password.is_empty() {
            let msg = i18n_sub.t("admin.login.validationRequired");
            if let Some(err_box) = dom::html_by_id("login-error") {
                err_box.set_text_content(Some(&msg));
                err_box.set_hidden(false);
            }
            toast::show_toast(&msg, "error");
            return;
        }

        let btn = dom::html_by_id("login-submit");
        if let Some(b) = &btn {
            dom::set_attr(b, "disabled", "true");
            b.set_text_content(Some(&i18n_sub.t("admin.login.checking")));
        }

        let i18n_res = i18n_sub.clone();
        spawn_local(async move {
            match api::login(&email, &password).await {
                Ok((token, admin)) => {
                    auth::save_session(token, admin);
                    auth::redirect_to("./home.html");
                }
                Err(err) => {
                    let msg = if err.code == 401 {
                        i18n_res.t("admin.login.invalidCreds")
                    } else {
                        err.message
                    };
                    if let Some(err_box) = dom::html_by_id("login-error") {
                        err_box.set_text_content(Some(&msg));
                        err_box.set_hidden(false);
                    }
                    toast::show_toast(&msg, "error");
                    if let Some(b) = &btn {
                        let _ = b.remove_attribute("disabled");
                        b.set_text_content(Some(&i18n_res.t("admin.login.submitBtn")));
                    }
                }
            }
        });
    });
}
