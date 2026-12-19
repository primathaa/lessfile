use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::{Branch, SavedAddress};
use serde_json::json;
use wasm_bindgen::JsValue;
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::api;
use crate::bridge;
use crate::customer::account::{self, AccountWidget};
use crate::customer::bridge::mount_maintenance_banner;
use crate::customer::data::load_business_and_branches;
use crate::dom;
use crate::i18n::I18nState;
use crate::storage::{self, UserProfilePatch};
use crate::theme::ThemeState;

#[derive(Clone)]
struct ProfilCtx {
    i18n: I18nState,
    theme: ThemeState,
    acct: AccountWidget,
    branches: Rc<RefCell<Vec<Branch>>>,
}

fn set_feedback(id: &str, message: &str, kind: &str) {
    let Some(box_el) = dom::html_by_id(id) else {
        return;
    };
    if message.is_empty() {
        box_el.set_hidden(true);
        box_el.set_text_content(Some(""));
        return;
    }
    box_el.set_hidden(false);
    box_el.set_text_content(Some(message));
    if id == "addr-feedback" {
        box_el.set_class_name(if kind == "success" {
            "lf-feedback is-success"
        } else {
            "lf-feedback"
        });
    } else if kind == "success" {
        box_el.set_class_name("rounded-[var(--radius-element)] border border-success/40 bg-[var(--color-success-muted)] px-3 py-2.5 text-xs font-semibold text-success");
    } else {
        box_el.set_class_name("rounded-[var(--radius-element)] border border-accent/40 bg-accent-muted px-3 py-2.5 text-xs font-semibold text-text-accent");
    }
}

fn populate_branch_select(select_id: &str, i18n: &I18nState, branches: &[Branch], selected_branch: &str) {
    let Some(select) = dom::select_by_id(select_id) else {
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

fn populate_branch_options(i18n: &I18nState, branches: &[Branch], selected_branch: &str) {
    populate_branch_select("profile-branch", i18n, branches, selected_branch);
    populate_branch_select("addr-branch", i18n, branches, selected_branch);
}

fn render_member_auth_card(ctx: &ProfilCtx) {
    let Some(card) = dom::by_id("member-auth-card") else {
        return;
    };
    card.set_inner_html("");

    if let Some(sess) = storage::get_customer_session() {
        let u = sess.user;
        if let Ok(row) = dom::create_el("div", "flex flex-wrap items-center justify-between gap-3", None) {
            if let Ok(left) = dom::create_el("div", "flex items-center gap-3 min-w-0", None) {
                if let Ok(img) = dom::create_el("img", "lf-logo-img lf-logo-md", None) {
                    dom::set_attr(&img, "src", "../assets/img/lessfille-logo.jpg");
                    dom::set_attr(&img, "alt", "Chicken LessFille Solo");
                    let _ = left.append_child(&img);
                }
                if let Ok(meta) = dom::create_el("div", "min-w-0", None) {
                    if let Ok(top) = dom::create_el("div", "flex flex-wrap items-center gap-2", None) {
                        if let Ok(title) = dom::create_el("span", "text-sm font-extrabold text-text-primary", Some(&ctx.i18n.t("account.memberCardTitle"))) {
                            let _ = top.append_child(&title);
                        }
                        if !u.username.is_empty() {
                            if let Ok(pill) = dom::create_el("span", "lf-pill lf-pill-yellow", Some(&format!("@{}", u.username))) {
                                let _ = top.append_child(&pill);
                            }
                        }
                        let _ = meta.append_child(&top);
                    }
                    let sub = format!("{} · {}", u.name, u.email);
                    if let Ok(p) = dom::create_el("p", "text-xs text-text-secondary break-words", Some(&sub)) {
                        let _ = meta.append_child(&p);
                    }
                    let _ = left.append_child(&meta);
                }
                let _ = row.append_child(&left);
            }

            if let Ok(logout_btn) = dom::create_el("button", "ax-btn ax-btn-outline text-xs px-4", Some(&ctx.i18n.t("account.logoutBtn"))) {
                logout_btn.set_id("user-logout-btn");
                dom::set_attr(&logout_btn, "type", "button");
                let ctx_c = ctx.clone();
                dom::add_listener(&logout_btn, "click", move |_: Event| {
                    storage::clear_customer_session();
                    ctx_c.acct.render_header_controls();
                    let acct_r = ctx_c.acct.clone();
                    spawn_local(async move {
                        acct_r.refresh_announcements(false).await;
                    });
                    render_member_auth_card(&ctx_c);
                    render_saved_addresses(&ctx_c);
                    render_member_vouchers(&ctx_c);
                    account::show_customer_toast(&ctx_c.i18n.t("account.logoutSuccess"));
                });
                let _ = row.append_child(&logout_btn);
            }
            let _ = card.append_child(&row);
        }
        return;
    }

    if let Ok(wrap) = dom::create_el("div", "space-y-3", None) {
        if let Ok(h2) = dom::create_el("h2", "text-sm sm:text-base font-extrabold text-text-primary", Some(&ctx.i18n.t("account.guestCardTitle"))) {
            let _ = wrap.append_child(&h2);
        }
        if let Ok(desc) = dom::create_el("p", "text-xs text-text-secondary leading-relaxed", Some(&ctx.i18n.t("account.guestCardDesc"))) {
            let _ = wrap.append_child(&desc);
        }
        if let Ok(perks) = dom::create_el("div", "lf-perks-box", None) {
            if let Ok(ul) = dom::create_el("ul", "", None) {
                for key in ["account.perk1", "account.perk2", "account.perk3", "account.perk4"] {
                    if let Ok(li) = dom::create_el("li", "", Some(&ctx.i18n.t(key))) {
                        let _ = ul.append_child(&li);
                    }
                }
                let _ = perks.append_child(&ul);
            }
            let _ = wrap.append_child(&perks);
        }
        if let Ok(btn_row) = dom::create_el("div", "flex flex-wrap gap-2", None) {
            if let Ok(btn) = dom::create_el("button", "ax-btn ax-btn-primary text-xs px-4", Some(&ctx.i18n.t("account.openAuthBtn"))) {
                btn.set_id("open-auth-modal-btn");
                dom::set_attr(&btn, "type", "button");
                let acct_c = ctx.acct.clone();
                dom::add_listener(&btn, "click", move |_: Event| {
                    acct_c.open_auth_modal("register");
                });
                let _ = btn_row.append_child(&btn);
            }
            let _ = wrap.append_child(&btn_row);
        }
        let _ = card.append_child(&wrap);
    }
}

fn persist_member_addresses(ctx: ProfilCtx, email: String, next_addrs: Vec<SavedAddress>, ok_msg_key: &'static str) {
    spawn_local(async move {
        let default_addr = next_addrs
            .iter()
            .find(|a| a.is_default)
            .or_else(|| next_addrs.first())
            .cloned();
        let mut payload = json!({
            "email": email,
            "saved_addresses": next_addrs,
        });
        if let Some(ref d) = default_addr {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("address".to_string(), json!(d.address));
                if !d.branch.is_empty() {
                    obj.insert("branch".to_string(), json!(d.branch));
                }
            }
        }
        match api::update_customer_profile(payload).await {
            Ok(updated) => {
                storage::save_user_profile(UserProfilePatch {
                    name: Some(updated.name.clone()),
                    email: Some(updated.email.clone()),
                    phone: Some(updated.phone.clone()),
                    address: Some(updated.address.clone()),
                    branch: Some(updated.branch.clone()),
                });
                if let Some(el) = dom::textarea_by_id("profile-address") {
                    el.set_value(&updated.address);
                }
                set_feedback("addr-feedback", &ctx.i18n.t(ok_msg_key), "success");
                render_saved_addresses(&ctx);
                account::show_customer_toast(&ctx.i18n.t(ok_msg_key));
            }
            Err(err) => {
                set_feedback("addr-feedback", &err.message, "error");
            }
        }
    });
}

fn render_saved_addresses(ctx: &ProfilCtx) {
    let Some(list) = dom::by_id("saved-addresses-list") else {
        return;
    };
    list.set_inner_html("");

    if let Some(sess) = storage::get_customer_session() {
        let addrs = sess.user.saved_addresses;
        if addrs.is_empty() {
            if let Ok(p) = dom::create_el("p", "text-xs text-text-secondary sm:col-span-2", Some(&ctx.i18n.t("addresses.empty"))) {
                let _ = list.append_child(&p);
            }
            return;
        }
        for addr in &addrs {
            let cls = if addr.is_default {
                "lf-address-card is-default"
            } else {
                "lf-address-card"
            };
            let Ok(card) = dom::create_el("article", cls, None) else { continue };
            if let Ok(top) = dom::create_el("div", "flex items-center justify-between gap-2", None) {
                if let Ok(lbl) = dom::create_el("strong", "text-xs font-extrabold text-text-primary", Some(&addr.label)) {
                    let _ = top.append_child(&lbl);
                }
                if addr.is_default {
                    if let Ok(badge) = dom::create_el("span", "lf-pill lf-pill-yellow", Some(&ctx.i18n.t("addresses.defaultBadge"))) {
                        let _ = top.append_child(&badge);
                    }
                }
                let _ = card.append_child(&top);
            }
            let meta_parts: Vec<&str> = [addr.recipient.as_str(), addr.phone.as_str(), addr.branch.as_str()]
                .into_iter()
                .filter(|s| !s.trim().is_empty())
                .collect();
            if !meta_parts.is_empty() {
                if let Ok(mp) = dom::create_el("div", "text-[11px] font-semibold text-text-secondary", Some(&meta_parts.join(" · "))) {
                    let _ = card.append_child(&mp);
                }
            }
            if let Ok(full) = dom::create_el("p", "text-xs leading-relaxed text-text-primary", Some(&addr.address)) {
                let _ = card.append_child(&full);
            }
            if let Ok(actions) = dom::create_el("div", "flex flex-wrap gap-1.5 pt-1", None) {
                if !addr.is_default {
                    if let Ok(def_btn) = dom::create_el("button", "ax-btn ax-btn-outline min-h-[30px] px-2.5 py-1 text-[11px]", Some(&ctx.i18n.t("addresses.setDefault"))) {
                        dom::set_attr(&def_btn, "type", "button");
                        dom::set_attr(&def_btn, "data-addr-default", &addr.id);
                        let ctx_c = ctx.clone();
                        let email_c = sess.user.email.clone();
                        let addrs_c = addrs.clone();
                        let id_c = addr.id.clone();
                        dom::add_listener(&def_btn, "click", move |_: Event| {
                            let next: Vec<SavedAddress> = addrs_c
                                .iter()
                                .cloned()
                                .map(|mut a| {
                                    a.is_default = a.id == id_c;
                                    a
                                })
                                .collect();
                            persist_member_addresses(ctx_c.clone(), email_c.clone(), next, "addresses.added");
                        });
                        let _ = actions.append_child(&def_btn);
                    }
                }
                if let Ok(del_btn) = dom::create_el("button", "ax-btn ax-btn-soft min-h-[30px] px-2.5 py-1 text-[11px]", Some(&ctx.i18n.t("addresses.delete"))) {
                    dom::set_attr(&del_btn, "type", "button");
                    dom::set_attr(&del_btn, "data-addr-del", &addr.id);
                    let ctx_c = ctx.clone();
                    let email_c = sess.user.email.clone();
                    let addrs_c = addrs.clone();
                    let id_c = addr.id.clone();
                    dom::add_listener(&del_btn, "click", move |_: Event| {
                        let mut next: Vec<SavedAddress> = addrs_c
                            .iter()
                            .filter(|a| a.id != id_c)
                            .cloned()
                            .collect();
                        if !next.is_empty() && !next.iter().any(|a| a.is_default) {
                            next[0].is_default = true;
                        }
                        persist_member_addresses(ctx_c.clone(), email_c.clone(), next, "addresses.removed");
                    });
                    let _ = actions.append_child(&del_btn);
                }
                let _ = card.append_child(&actions);
            }
            let _ = list.append_child(&card);
        }
        return;
    }

    let saved = storage::get_saved_user_profile();
    if saved.address.is_empty() {
        if let Ok(p) = dom::create_el("p", "text-xs text-text-secondary sm:col-span-2", Some(&ctx.i18n.t("addresses.empty"))) {
            let _ = list.append_child(&p);
        }
    } else if let Ok(card) = dom::create_el("article", "lf-address-card is-default sm:col-span-2", None) {
        if let Ok(top) = dom::create_el("div", "flex items-center justify-between gap-2", None) {
            if let Ok(lbl) = dom::create_el("strong", "text-xs font-extrabold text-text-primary", Some(&ctx.i18n.t("addresses.defaultBadge"))) {
                let _ = top.append_child(&lbl);
            }
            if !saved.branch.is_empty() {
                if let Ok(badge) = dom::create_el("span", "lf-pill lf-pill-muted", Some(&saved.branch)) {
                    let _ = top.append_child(&badge);
                }
            }
            let _ = card.append_child(&top);
        }
        if let Ok(full) = dom::create_el("p", "text-xs leading-relaxed text-text-primary", Some(&saved.address)) {
            let _ = card.append_child(&full);
        }
        let _ = list.append_child(&card);
    }
}

fn render_member_vouchers(ctx: &ProfilCtx) {
    let Some(list) = dom::by_id("member-vouchers-list") else {
        return;
    };
    list.set_inner_html("");
    let vouchers: Vec<_> = ctx
        .acct
        .eligible_announcements()
        .into_iter()
        .filter(|a| a.has_voucher())
        .collect();

    if vouchers.is_empty() {
        if let Ok(p) = dom::create_el("p", "text-xs text-text-secondary sm:col-span-2", Some(&ctx.i18n.t("voucher.empty"))) {
            let _ = list.append_child(&p);
        }
        return;
    }

    for ann in vouchers {
        let Ok(card) = dom::create_el("article", "lf-notif-item", None) else { continue };
        if ann.is_specific() {
            let _ = card.class_list().add_1("is-personal");
        }
        if let Ok(meta) = dom::create_el("div", "lf-notif-meta", None) {
            let aud_cls = if ann.is_specific() { "lf-pill lf-pill-yellow" } else { "lf-pill lf-pill-muted" };
            let aud_lbl = if ann.is_specific() {
                ctx.i18n.t("voucher.personalBadge")
            } else {
                ctx.i18n.t("voucher.generalBadge")
            };
            if let Ok(badge) = dom::create_el("span", aud_cls, Some(&aud_lbl)) {
                let _ = meta.append_child(&badge);
            }
            if !ann.expires_at.is_empty() {
                let exp = ctx.i18n.t_vars("voucher.expiresNote", &[("date", &ann.expires_at)]);
                if let Ok(sp) = dom::create_el("span", "", Some(&exp)) {
                    let _ = meta.append_child(&sp);
                }
            }
            let _ = card.append_child(&meta);
        }
        if let Ok(t) = dom::create_el("div", "text-sm font-extrabold text-text-primary", Some(&ann.title)) {
            let _ = card.append_child(&t);
        }
        if let Ok(m) = dom::create_el("p", "text-xs leading-relaxed text-text-secondary", Some(&ann.message)) {
            let _ = card.append_child(&m);
        }
        if let Ok(vb) = dom::create_el("div", "lf-voucher-box", None) {
            if let Ok(left) = dom::create_el("div", "flex flex-col gap-0.5", None) {
                if let Ok(code) = dom::create_el("span", "lf-voucher-code", Some(&ann.voucher_code)) {
                    let _ = left.append_child(&code);
                }
                if ann.min_order > 0 {
                    let mo = ctx.i18n.t_vars("voucher.minOrderNote", &[("min", &ctx.i18n.format_idr(ann.min_order))]);
                    if let Ok(sp) = dom::create_el("span", "text-[11px] text-text-secondary", Some(&mo)) {
                        let _ = left.append_child(&sp);
                    }
                }
                let _ = vb.append_child(&left);
            }
            if let Ok(actions) = dom::create_el("div", "flex gap-1.5", None) {
                if let Ok(copy_btn) = dom::create_el("button", "ax-btn ax-btn-outline min-h-[30px] px-2.5 py-1 text-[11px]", Some(&ctx.i18n.t("voucher.copyBtn"))) {
                    dom::set_attr(&copy_btn, "type", "button");
                    let code_c = ann.voucher_code.clone();
                    let msg_c = ctx.i18n.t_vars("voucher.copied", &[("code", &code_c)]);
                    dom::add_listener(&copy_btn, "click", move |_: Event| {
                        let code_in = code_c.clone();
                        let msg_in = msg_c.clone();
                        spawn_local(async move {
                            let _ = bridge::copy_to_clipboard(&code_in).await;
                            account::show_customer_toast(&msg_in);
                        });
                    });
                    let _ = actions.append_child(&copy_btn);
                }
                if let Ok(use_btn) = dom::create_el("button", "ax-btn ax-btn-primary min-h-[30px] px-2.5 py-1 text-[11px]", Some(&ctx.i18n.t("voucher.useBtn"))) {
                    dom::set_attr(&use_btn, "type", "button");
                    let code_c = ann.voucher_code.clone();
                    dom::add_listener(&use_btn, "click", move |_: Event| {
                        storage::set_active_voucher_code(&code_c);
                        if let Ok(win) = dom::window() {
                            let _ = win.location().set_href("../cart/");
                        }
                    });
                    let _ = actions.append_child(&use_btn);
                }
                let _ = vb.append_child(&actions);
            }
            let _ = card.append_child(&vb);
        }
        let _ = list.append_child(&card);
    }
}

fn hydrate_form_from_session(ctx: &ProfilCtx, overwrite: bool) {
    let Some(sess) = storage::get_customer_session() else {
        return;
    };
    let u = sess.user;
    if let Some(el) = dom::input_by_id("profile-name") {
        if (overwrite || el.value().is_empty()) && !u.name.is_empty() {
            el.set_value(&u.name);
        }
    }
    if let Some(el) = dom::input_by_id("profile-username") {
        if (overwrite || el.value().is_empty()) && !u.username.is_empty() {
            el.set_value(&u.username);
        }
    }
    if let Some(el) = dom::input_by_id("profile-email") {
        if (overwrite || el.value().is_empty()) && !u.email.is_empty() {
            el.set_value(&u.email);
        }
    }
    if let Some(el) = dom::input_by_id("profile-phone") {
        if (overwrite || el.value().is_empty()) && !u.phone.is_empty() {
            el.set_value(&u.phone);
        }
    }
    if let Some(el) = dom::textarea_by_id("profile-address") {
        if (overwrite || el.value().is_empty()) && !u.address.is_empty() {
            el.set_value(&u.address);
        }
    }
    if !u.branch.is_empty() {
        let branches = ctx.branches.borrow();
        if !branches.is_empty() {
            populate_branch_options(&ctx.i18n, &branches, &u.branch);
        }
    }
}

fn render_all(ctx: &ProfilCtx) {
    dom::set_title(&ctx.i18n.t("meta.profileTitle"));
    ctx.i18n.apply_static_translations();
    ctx.theme.sync_buttons(&ctx.i18n);
    {
        let branches = ctx.branches.borrow();
        populate_branch_options(&ctx.i18n, &branches, "");
    }
    render_member_auth_card(ctx);
    render_saved_addresses(ctx);
    render_member_vouchers(ctx);
}

pub async fn boot(base_path: String) {
    let i18n = I18nState::new_customer();
    let theme = ThemeState::new_customer();
    let acct = account::mount_account_controls(i18n.clone(), "../".to_string());
    let cached_branches: Rc<RefCell<Vec<Branch>>> = Rc::new(RefCell::new(Vec::new()));

    let ctx = ProfilCtx {
        i18n: i18n.clone(),
        theme: theme.clone(),
        acct: acct.clone(),
        branches: Rc::clone(&cached_branches),
    };

    i18n.mount_toggle("#lang-toggle");
    theme.mount_toggle("[data-theme-toggle]", &i18n);
    render_all(&ctx);

    let saved = storage::get_saved_user_profile();
    if let Some(el) = dom::input_by_id("profile-name") {
        el.set_value(&saved.name);
    }
    if let Some(el) = dom::input_by_id("profile-email") {
        el.set_value(&saved.email);
    }
    if let Some(el) = dom::input_by_id("profile-phone") {
        el.set_value(&saved.phone);
    }
    if let Some(el) = dom::textarea_by_id("profile-address") {
        el.set_value(&saved.address);
    }
    hydrate_form_from_session(&ctx, true);

    {
        let ctx_a = ctx.clone();
        acct.on_change(move || {
            hydrate_form_from_session(&ctx_a, false);
            render_member_auth_card(&ctx_a);
            render_saved_addresses(&ctx_a);
            render_member_vouchers(&ctx_a);
        });
    }

    // Load branches WITHOUT calling GET /products
    match load_business_and_branches(&base_path).await {
        Ok(data) => {
            *cached_branches.borrow_mut() = data.branches.clone();
            let pref_branch = storage::get_customer_session()
                .map(|s| s.user.branch)
                .filter(|b| !b.is_empty())
                .unwrap_or_else(|| saved.branch.clone());
            populate_branch_options(&i18n, &data.branches, &pref_branch);
        }
        Err(err) => {
            web_sys::console::error_1(&JsValue::from_str(&err));
        }
    }

    // Hydrate latest profile record if saved email exists; gracefully ignore 401/errors
    if !saved.email.is_empty() && storage::get_customer_session().is_none() {
        if let Ok(users) = api::get_users(false).await {
            if let Some(found) = users
                .into_iter()
                .find(|u| u.email.trim().eq_ignore_ascii_case(&saved.email))
            {
                if let Some(el) = dom::input_by_id("profile-name") {
                    if el.value().is_empty() && !found.name.is_empty() {
                        el.set_value(&found.name);
                    }
                }
                if let Some(el) = dom::input_by_id("profile-username") {
                    if el.value().is_empty() && !found.username.is_empty() {
                        el.set_value(&found.username);
                    }
                }
                if let Some(el) = dom::input_by_id("profile-phone") {
                    if el.value().is_empty() && !found.phone.is_empty() {
                        el.set_value(&found.phone);
                    }
                }
                if let Some(el) = dom::textarea_by_id("profile-address") {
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
        let ctx_c = ctx.clone();
        dom::add_listener(&form, "submit", move |event: Event| {
            event.prevent_default();
            let name = dom::input_by_id("profile-name").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let username = dom::input_by_id("profile-username")
                .map(|i| i.value().trim().trim_start_matches('@').to_ascii_lowercase())
                .unwrap_or_default();
            let email = dom::input_by_id("profile-email").map(|i| i.value().trim().to_ascii_lowercase()).unwrap_or_default();
            let phone = dom::input_by_id("profile-phone").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let branch = dom::select_by_id("profile-branch").map(|s| s.value().trim().to_string()).unwrap_or_default();
            let address = dom::textarea_by_id("profile-address").map(|t| t.value().trim().to_string()).unwrap_or_default();

            if name.is_empty() || email.is_empty() {
                set_feedback("profile-feedback", &ctx_c.i18n.t("user.profileValidation"), "error");
                return;
            }

            let ctx_async = ctx_c.clone();
            spawn_local(async move {
                let maybe_sess = storage::get_customer_session();
                if let Some(sess) = maybe_sess {
                    if sess.user.email.eq_ignore_ascii_case(&email) {
                        let payload = json!({
                            "email": sess.user.email,
                            "name": name,
                            "username": username,
                            "phone": phone,
                            "branch": branch,
                            "address": address,
                        });
                        match api::update_customer_profile(payload).await {
                            Ok(updated) => {
                                storage::save_user_profile(UserProfilePatch {
                                    name: Some(updated.name.clone()),
                                    email: Some(updated.email.clone()),
                                    phone: Some(updated.phone.clone()),
                                    address: Some(updated.address.clone()),
                                    branch: Some(updated.branch.clone()),
                                });
                                ctx_async.acct.render_header_controls();
                                render_member_auth_card(&ctx_async);
                                set_feedback("profile-feedback", &ctx_async.i18n.t("user.profileSaved"), "success");
                                account::show_customer_toast(&ctx_async.i18n.t("user.profileSaved"));
                            }
                            Err(err) => {
                                set_feedback("profile-feedback", &err.message, "error");
                            }
                        }
                        return;
                    }
                }

                let payload = json!({
                    "name": name,
                    "username": username,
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
                        set_feedback("profile-feedback", &ctx_async.i18n.t("user.profileSaved"), "success");
                    }
                    Err(err) => {
                        if err.code == 403 {
                            set_feedback("profile-feedback", &ctx_async.i18n.t("user.profileBlocked"), "error");
                        } else if err.message.is_empty() {
                            set_feedback("profile-feedback", &ctx_async.i18n.t("cart.orderFailed"), "error");
                        } else {
                            set_feedback("profile-feedback", &err.message, "error");
                        }
                    }
                }
            });
        });
    }

    if let Some(addr_form) = dom::by_id("add-address-form") {
        let ctx_c = ctx.clone();
        dom::add_listener(&addr_form, "submit", move |event: Event| {
            event.prevent_default();
            let label = dom::input_by_id("addr-label").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let recipient = dom::input_by_id("addr-recipient").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let phone = dom::input_by_id("addr-phone").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let branch = dom::select_by_id("addr-branch").map(|s| s.value().trim().to_string()).unwrap_or_default();
            let full = dom::textarea_by_id("addr-full").map(|t| t.value().trim().to_string()).unwrap_or_default();

            if label.is_empty() || full.is_empty() {
                set_feedback("addr-feedback", &ctx_c.i18n.t("addresses.needFields"), "error");
                return;
            }

            if let Some(sess) = storage::get_customer_session() {
                let mut next = sess.user.saved_addresses;
                let is_first = next.is_empty();
                next.push(SavedAddress {
                    id: format!("ADR-{}", storage::now_ms() as i64),
                    label,
                    recipient: if recipient.is_empty() { sess.user.name.clone() } else { recipient },
                    phone: if phone.is_empty() { sess.user.phone.clone() } else { phone },
                    address: full,
                    branch,
                    is_default: is_first,
                });
                if let Some(el) = dom::input_by_id("addr-label") { el.set_value(""); }
                if let Some(el) = dom::input_by_id("addr-recipient") { el.set_value(""); }
                if let Some(el) = dom::input_by_id("addr-phone") { el.set_value(""); }
                if let Some(el) = dom::textarea_by_id("addr-full") { el.set_value(""); }
                persist_member_addresses(ctx_c.clone(), sess.user.email, next, "addresses.added");
            } else {
                storage::save_user_profile(UserProfilePatch {
                    name: if recipient.is_empty() { None } else { Some(recipient) },
                    email: None,
                    phone: if phone.is_empty() { None } else { Some(phone) },
                    address: Some(full.clone()),
                    branch: if branch.is_empty() { None } else { Some(branch) },
                });
                if let Some(el) = dom::textarea_by_id("profile-address") {
                    el.set_value(&full);
                }
                if let Some(el) = dom::input_by_id("addr-label") { el.set_value(""); }
                if let Some(el) = dom::textarea_by_id("addr-full") { el.set_value(""); }
                set_feedback("addr-feedback", &ctx_c.i18n.t("addresses.added"), "success");
                render_saved_addresses(&ctx_c);
            }
        });
    }

    {
        let ctx_c = ctx.clone();
        i18n.on_change(move |_| {
            render_all(&ctx_c);
            let i18n_m = ctx_c.i18n.clone();
            spawn_local(async move {
                mount_maintenance_banner(&i18n_m).await;
            });
        });
    }

    mount_maintenance_banner(&i18n).await;
}
