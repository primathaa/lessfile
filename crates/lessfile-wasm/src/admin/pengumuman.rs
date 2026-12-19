use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::{Announcement, User};
use serde_json::json;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::admin::{shell::AdminShell, toast};
use crate::{api, dom};

struct PengumumanState {
    items: Vec<Announcement>,
    users: Vec<User>,
    search: String,
    audience: String,
    category: String,
}

fn cat_label(shell: &AdminShell, cat: &str) -> String {
    match cat.trim().to_ascii_lowercase().as_str() {
        "update" => shell.i18n.t("notif.catUpdate"),
        "promo" => shell.i18n.t("notif.catPromo"),
        "voucher" => shell.i18n.t("notif.catVoucher"),
        "maintenance" => shell.i18n.t("notif.catMaintenance"),
        "milestone" => shell.i18n.t("notif.catMilestone"),
        _ => shell.i18n.t("notif.catInfo"),
    }
}

fn cat_badge_class(cat: &str) -> &'static str {
    match cat.trim().to_ascii_lowercase().as_str() {
        "voucher" | "milestone" => "badge badge-warn",
        "maintenance" | "promo" => "badge badge-danger",
        "update" => "badge badge-success",
        _ => "badge badge-info",
    }
}

fn sync_targets_visibility() {
    let aud = dom::select_by_id("ann-audience")
        .map(|s| s.value())
        .unwrap_or_else(|| "all".to_string());
    if let Some(wrap) = dom::html_by_id("ann-targets-wrap") {
        wrap.set_hidden(aud != "specific");
    }
}

fn parse_targets_csv(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect()
}

fn render_user_chips(state_rc: &Rc<RefCell<PengumumanState>>) {
    let Some(host) = dom::by_id("ann-user-chips") else {
        return;
    };
    host.set_inner_html("");
    let selected = dom::input_by_id("ann-targets")
        .map(|i| parse_targets_csv(&i.value()))
        .unwrap_or_default();
    let users = state_rc.borrow().users.clone();

    for u in users {
        let email_low = u.email.trim().to_ascii_lowercase();
        let is_selected = selected.iter().any(|s| s == &email_low);
        let label = if !u.username.is_empty() {
            format!("@{} ({})", u.username, u.email)
        } else {
            format!("{} ({})", u.name, u.email)
        };
        let cls = if is_selected {
            "btn btn-accent btn-sm"
        } else {
            "btn btn-ghost btn-sm"
        };
        if let Ok(chip) = dom::create_el("button", cls, Some(&label)) {
            dom::set_attr(&chip, "type", "button");
            dom::set_attr(&chip, "data-user-chip", &email_low);
            let st_c = Rc::clone(state_rc);
            dom::add_listener(&chip, "click", move |_: Event| {
                if let Some(inp) = dom::input_by_id("ann-targets") {
                    let mut list = parse_targets_csv(&inp.value());
                    if let Some(pos) = list.iter().position(|x| x == &email_low) {
                        list.remove(pos);
                    } else {
                        list.push(email_low.clone());
                    }
                    inp.set_value(&list.join(", "));
                }
                render_user_chips(&st_c);
            });
            let _ = host.append_child(&chip);
        }
    }
}

fn close_modal() {
    if let Some(bd) = dom::by_id("ann-modal-backdrop") {
        let _ = bd.class_list().remove_1("is-open");
    }
}

fn open_modal(
    shell: &AdminShell,
    state_rc: &Rc<RefCell<PengumumanState>>,
    ann: Option<&Announcement>,
) {
    if let Some(title) = dom::by_id("ann-modal-title") {
        title.set_text_content(Some(&if ann.is_some() {
            shell.i18n.t("admin.pengumuman.modalEditTitle")
        } else {
            shell.i18n.t("admin.pengumuman.modalAddTitle")
        }));
    }
    if let Some(el) = dom::input_by_id("ann-id") {
        el.set_value(ann.map(|a| a.id.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("ann-title") {
        el.set_value(ann.map(|a| a.title.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::textarea_by_id("ann-message") {
        el.set_value(ann.map(|a| a.message.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::select_by_id("ann-category") {
        el.set_value(ann.map(|a| a.category.as_str()).unwrap_or("info"));
    }
    if let Some(el) = dom::select_by_id("ann-audience") {
        el.set_value(ann.map(|a| a.audience.as_str()).unwrap_or("all"));
    }
    if let Some(el) = dom::input_by_id("ann-targets") {
        el.set_value(ann.map(|a| a.target_emails.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("ann-voucher-code") {
        el.set_value(ann.map(|a| a.voucher_code.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::select_by_id("ann-discount-type") {
        el.set_value(ann.map(|a| a.discount_type.as_str()).unwrap_or("fixed"));
    }
    if let Some(el) = dom::input_by_id("ann-discount-value") {
        el.set_value(&ann.map(|a| a.discount_value.to_string()).unwrap_or_else(|| "0".to_string()));
    }
    if let Some(el) = dom::input_by_id("ann-min-order") {
        el.set_value(&ann.map(|a| a.min_order.to_string()).unwrap_or_else(|| "0".to_string()));
    }
    if let Some(el) = dom::input_by_id("ann-expires-at") {
        el.set_value(ann.map(|a| a.expires_at.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("ann-active") {
        el.set_checked(ann.map(|a| a.active).unwrap_or(true));
    }
    sync_targets_visibility();
    render_user_chips(state_rc);
    if let Some(bd) = dom::by_id("ann-modal-backdrop") {
        let _ = bd.class_list().add_1("is-open");
    }
}

fn render_all(shell: &AdminShell, state_rc: &Rc<RefCell<PengumumanState>>) {
    dom::set_title(&shell.i18n.t("admin.pengumuman.pageTitle"));
    shell.i18n.apply_static_translations();

    let (all_items, filtered) = {
        let st = state_rc.borrow();
        let q = st.search.trim().to_ascii_lowercase();
        let list: Vec<Announcement> = st
            .items
            .iter()
            .filter(|a| {
                if !st.audience.is_empty() && a.audience.to_ascii_lowercase() != st.audience {
                    return false;
                }
                if !st.category.is_empty() && a.category.to_ascii_lowercase() != st.category {
                    return false;
                }
                if !q.is_empty() {
                    let hay = format!("{} {} {} {}", a.title, a.message, a.voucher_code, a.target_emails)
                        .to_ascii_lowercase();
                    if !hay.contains(&q) {
                        return false;
                    }
                }
                true
            })
            .cloned()
            .collect();
        (st.items.clone(), list)
    };

    let total = all_items.len();
    let specific_cnt = all_items.iter().filter(|a| a.is_specific()).count();
    let general_cnt = total.saturating_sub(specific_cnt);
    let vouchers_cnt = all_items.iter().filter(|a| a.active && a.has_voucher()).count();

    if let Some(el) = dom::by_id("ann-kpi-total") { el.set_text_content(Some(&total.to_string())); }
    if let Some(el) = dom::by_id("ann-kpi-general") { el.set_text_content(Some(&general_cnt.to_string())); }
    if let Some(el) = dom::by_id("ann-kpi-specific") { el.set_text_content(Some(&specific_cnt.to_string())); }
    if let Some(el) = dom::by_id("ann-kpi-vouchers") { el.set_text_content(Some(&vouchers_cnt.to_string())); }

    let Some(tbody) = dom::by_id("ann-tbody") else {
        return;
    };
    tbody.set_inner_html("");

    if filtered.is_empty() {
        if let Ok(tr) = dom::create_el("tr", "", None) {
            if let Ok(td) = dom::create_el("td", "empty-state", Some(&shell.i18n.t("admin.pengumuman.empty"))) {
                dom::set_attr(&td, "colspan", "6");
                let _ = tr.append_child(&td);
            }
            let _ = tbody.append_child(&tr);
        }
        return;
    }

    for ann in filtered {
        let Ok(tr) = dom::create_el("tr", "", None) else { continue };

        if let Ok(td_t) = dom::create_el("td", "", None) {
            if let Ok(t) = dom::create_el("div", "", Some(&ann.title)) {
                let _ = t.style().set_property("font-weight", "700");
                let _ = td_t.append_child(&t);
            }
            if let Ok(m) = dom::create_el("div", "text-muted", Some(&ann.message)) {
                let _ = m.style().set_property("font-size", "0.78rem");
                let _ = m.style().set_property("max-width", "340px");
                let _ = td_t.append_child(&m);
            }
            let _ = tr.append_child(&td_t);
        }

        if let Ok(td_c) = dom::create_el("td", "", None) {
            if let Ok(b) = dom::create_el("span", cat_badge_class(&ann.category), Some(&cat_label(shell, &ann.category))) {
                let _ = td_c.append_child(&b);
            }
            let _ = tr.append_child(&td_c);
        }

        if let Ok(td_a) = dom::create_el("td", "", None) {
            if ann.is_specific() {
                if let Ok(b) = dom::create_el("span", "badge badge-warn", Some(&shell.i18n.t("admin.pengumuman.audSpecific"))) {
                    let _ = td_a.append_child(&b);
                }
                if !ann.target_emails.is_empty() {
                    if let Ok(sub) = dom::create_el("div", "text-muted", Some(&ann.target_emails)) {
                        let _ = sub.style().set_property("font-size", "0.72rem");
                        let _ = sub.style().set_property("margin-top", "3px");
                        let _ = td_a.append_child(&sub);
                    }
                }
            } else if let Ok(b) = dom::create_el("span", "badge badge-success", Some(&shell.i18n.t("admin.pengumuman.audAll"))) {
                let _ = td_a.append_child(&b);
            }
            let _ = tr.append_child(&td_a);
        }

        if let Ok(td_v) = dom::create_el("td", "tabular-nums", None) {
            if ann.has_voucher() {
                let disc_txt = if ann.discount_type.eq_ignore_ascii_case("percent") {
                    format!("{} ({}%)", ann.voucher_code, ann.discount_value)
                } else {
                    format!("{} (-{})", ann.voucher_code, shell.i18n.format_idr(ann.discount_value))
                };
                if let Ok(b) = dom::create_el("span", "badge badge-info", Some(&disc_txt)) {
                    let _ = td_v.append_child(&b);
                }
                if !ann.expires_at.is_empty() {
                    if let Ok(exp) = dom::create_el("div", "text-muted", Some(&ann.expires_at)) {
                        let _ = exp.style().set_property("font-size", "0.72rem");
                        let _ = exp.style().set_property("margin-top", "3px");
                        let _ = td_v.append_child(&exp);
                    }
                }
            } else {
                td_v.set_text_content(Some("-"));
            }
            let _ = tr.append_child(&td_v);
        }

        if let Ok(td_actv) = dom::create_el("td", "", None) {
            let toggle_cls = if ann.active { "btn btn-accent btn-sm" } else { "btn btn-ghost btn-sm" };
            let toggle_lbl = if ann.active {
                shell.i18n.t("admin.barang.statusActive")
            } else {
                shell.i18n.t("admin.barang.statusInactive")
            };
            if let Ok(tb) = dom::create_el("button", toggle_cls, Some(&toggle_lbl)) {
                dom::set_attr(&tb, "type", "button");
                dom::set_attr(&tb, "data-toggle", &ann.id);
                let sh = shell.clone();
                let st = Rc::clone(state_rc);
                let id_c = ann.id.clone();
                let next_active = !ann.active;
                dom::add_listener(&tb, "click", move |_: Event| {
                    let sh_in = sh.clone();
                    let st_in = Rc::clone(&st);
                    let id_in = id_c.clone();
                    spawn_local(async move {
                        match api::update_announcement(&id_in, json!({ "active": next_active })).await {
                            Ok(updated) => {
                                if let Some(slot) = st_in.borrow_mut().items.iter_mut().find(|x| x.id == updated.id) {
                                    *slot = updated;
                                }
                                toast::show_toast(&sh_in.i18n.t("admin.toastSuccessSaved"), "success");
                                render_all(&sh_in, &st_in);
                            }
                            Err(err) => toast::show_toast(&err.message, "error"),
                        }
                    });
                });
                let _ = td_actv.append_child(&tb);
            }
            let _ = tr.append_child(&td_actv);
        }

        if let Ok(td_ops) = dom::create_el("td", "", None) {
            if let Ok(wrap) = dom::create_el("div", "flex gap-2", None) {
                if let Ok(edit_btn) = dom::create_el("button", "btn btn-ghost btn-sm", Some(&shell.i18n.t("admin.edit"))) {
                    dom::set_attr(&edit_btn, "type", "button");
                    dom::set_attr(&edit_btn, "data-edit", &ann.id);
                    let sh = shell.clone();
                    let st = Rc::clone(state_rc);
                    let a_clone = ann.clone();
                    dom::add_listener(&edit_btn, "click", move |_: Event| {
                        open_modal(&sh, &st, Some(&a_clone));
                    });
                    let _ = wrap.append_child(&edit_btn);
                }
                if let Ok(del_btn) = dom::create_el("button", "btn btn-danger btn-sm", Some(&shell.i18n.t("admin.delete"))) {
                    dom::set_attr(&del_btn, "type", "button");
                    dom::set_attr(&del_btn, "data-del", &ann.id);
                    let sh = shell.clone();
                    let st = Rc::clone(state_rc);
                    let id_c = ann.id.clone();
                    let msg = shell.i18n.t_vars("admin.pengumuman.deleteConfirm", &[("title", &ann.title)]);
                    dom::add_listener(&del_btn, "click", move |_: Event| {
                        let sh_in = sh.clone();
                        let st_in = Rc::clone(&st);
                        let id_in = id_c.clone();
                        toast::open_confirm_modal(&sh.i18n, &msg, move || {
                            spawn_local(async move {
                                match api::delete_announcement(&id_in).await {
                                    Ok(()) => {
                                        st_in.borrow_mut().items.retain(|x| x.id != id_in);
                                        toast::show_toast(&sh_in.i18n.t("admin.toastSuccessSaved"), "success");
                                        render_all(&sh_in, &st_in);
                                    }
                                    Err(err) => toast::show_toast(&err.message, "error"),
                                }
                            });
                        });
                    });
                    let _ = wrap.append_child(&del_btn);
                }
                let _ = td_ops.append_child(&wrap);
            }
            let _ = tr.append_child(&td_ops);
        }

        let _ = tbody.append_child(&tr);
    }
}

pub fn boot() {
    let Some(shell) = AdminShell::init("pengumuman") else {
        return;
    };
    let state = Rc::new(RefCell::new(PengumumanState {
        items: Vec::new(),
        users: Vec::new(),
        search: String::new(),
        audience: String::new(),
        category: String::new(),
    }));

    dom::set_title(&shell.i18n.t("admin.pengumuman.pageTitle"));
    shell.i18n.apply_static_translations();

    let sh_l = shell.clone();
    let st_l = Rc::clone(&state);
    shell.i18n.on_change(move |_| render_all(&sh_l, &st_l));

    if let Some(el) = dom::input_by_id("ann-search") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "input", move |e: Event| {
            let val = e
                .target()
                .and_then(|t| t.dyn_into::<web_sys::HtmlInputElement>().ok())
                .map(|i| i.value())
                .unwrap_or_default();
            st.borrow_mut().search = val;
            render_all(&sh, &st);
        });
    }
    if let Some(el) = dom::select_by_id("ann-audience-filter") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e
                .target()
                .and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok())
                .map(|i| i.value())
                .unwrap_or_default();
            st.borrow_mut().audience = val;
            render_all(&sh, &st);
        });
    }
    if let Some(el) = dom::select_by_id("ann-category-filter") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e
                .target()
                .and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok())
                .map(|i| i.value())
                .unwrap_or_default();
            st.borrow_mut().category = val;
            render_all(&sh, &st);
        });
    }
    if let Some(el) = dom::select_by_id("ann-audience") {
        dom::add_listener(&el, "change", |_: Event| sync_targets_visibility());
    }
    if let Some(el) = dom::input_by_id("ann-targets") {
        let st = Rc::clone(&state);
        dom::add_listener(&el, "input", move |_: Event| render_user_chips(&st));
    }

    if let Some(btn) = dom::by_id("add-ann-btn") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&btn, "click", move |_: Event| open_modal(&sh, &st, None));
    }
    if let Some(btn) = dom::by_id("close-ann-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    if let Some(btn) = dom::by_id("cancel-ann-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    toast::attach_modal_dismiss("ann-modal-backdrop", close_modal);

    if let Some(form) = dom::by_id("ann-form") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&form, "submit", move |e: Event| {
            e.prevent_default();
            let id = dom::input_by_id("ann-id").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let title = dom::input_by_id("ann-title").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let message = dom::textarea_by_id("ann-message").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let category = dom::select_by_id("ann-category").map(|s| s.value()).unwrap_or_else(|| "info".to_string());
            let audience = dom::select_by_id("ann-audience").map(|s| s.value()).unwrap_or_else(|| "all".to_string());
            let target_emails = if audience == "specific" {
                dom::input_by_id("ann-targets")
                    .map(|i| parse_targets_csv(&i.value()).join(", "))
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let voucher_code = dom::input_by_id("ann-voucher-code")
                .map(|i| i.value().trim().to_ascii_uppercase())
                .unwrap_or_default();
            let discount_type = dom::select_by_id("ann-discount-type").map(|s| s.value()).unwrap_or_else(|| "fixed".to_string());
            let discount_value = dom::input_by_id("ann-discount-value")
                .and_then(|i| i.value().parse::<i64>().ok())
                .unwrap_or(0)
                .max(0);
            let min_order = dom::input_by_id("ann-min-order")
                .and_then(|i| i.value().parse::<i64>().ok())
                .unwrap_or(0)
                .max(0);
            let expires_at = dom::input_by_id("ann-expires-at")
                .map(|i| i.value().trim().to_string())
                .unwrap_or_default();
            let active = dom::input_by_id("ann-active").map(|i| i.checked()).unwrap_or(true);

            if title.is_empty() || message.is_empty() {
                toast::show_toast(&sh.i18n.t("admin.pengumuman.validationTitle"), "error");
                return;
            }

            let payload = json!({
                "title": title,
                "message": message,
                "category": category,
                "audience": audience,
                "target_emails": target_emails,
                "voucher_code": voucher_code,
                "discount_type": discount_type,
                "discount_value": discount_value,
                "min_order": min_order,
                "expires_at": expires_at,
                "active": active,
            });
            let sh_c = sh.clone();
            let st_c = Rc::clone(&st);
            spawn_local(async move {
                let res = if id.is_empty() {
                    api::create_announcement(payload).await
                } else {
                    api::update_announcement(&id, payload).await
                };
                match res {
                    Ok(saved) => {
                        {
                            let mut s = st_c.borrow_mut();
                            if let Some(ex) = s.items.iter_mut().find(|r| r.id == saved.id) {
                                *ex = saved;
                            } else {
                                s.items.insert(0, saved);
                            }
                        }
                        close_modal();
                        toast::show_toast(&sh_c.i18n.t("admin.toastSuccessSaved"), "success");
                        render_all(&sh_c, &st_c);
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    let sh_init = shell;
    let st_init = state;
    spawn_local(async move {
        let (anns_res, users_res) = futures_join_load().await;
        if let Ok(users) = users_res {
            st_init.borrow_mut().users = users;
        }
        match anns_res {
            Ok(items) => {
                st_init.borrow_mut().items = items;
                render_all(&sh_init, &st_init);
            }
            Err(err) => {
                toast::show_toast(
                    &sh_init.i18n.t_vars("admin.toastErrorPrefix", &[("msg", &err.message)]),
                    "error",
                );
            }
        }
    });
}

async fn futures_join_load() -> (Result<Vec<Announcement>, api::ApiError>, Result<Vec<User>, api::ApiError>) {
    let anns = api::get_announcements(false).await;
    let users = api::get_users(false).await;
    (anns, users)
}
