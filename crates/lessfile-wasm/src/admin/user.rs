use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::User;
use serde_json::json;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::admin::{shell::AdminShell, toast};
use crate::{api, dom, storage};

const PAGE_SIZE: usize = 20;

struct UserState {
    items: Vec<User>,
    search: String,
    status: String,
    page: usize,
}

fn close_modal() {
    if let Some(bd) = dom::by_id("user-modal-backdrop") {
        let _ = bd.class_list().remove_1("is-open");
    }
}

fn open_modal(shell: &AdminShell, user: Option<&User>) {
    if let Some(title) = dom::by_id("user-modal-title") {
        title.set_text_content(Some(&if user.is_some() {
            shell.i18n.t("admin.user.modalEdit")
        } else {
            shell.i18n.t("admin.user.modalAdd")
        }));
    }
    if let Some(el) = dom::input_by_id("u-name") {
        el.set_value(user.map(|u| u.name.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("u-email") {
        el.set_value(user.map(|u| u.email.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("u-phone") {
        el.set_value(user.map(|u| u.phone.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("u-address") {
        el.set_value(user.map(|u| u.address.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::select_by_id("u-branch") {
        el.set_value(
            user.map(|u| u.branch.as_str())
                .filter(|b| !b.is_empty())
                .unwrap_or("LessFille 1 – Colomadu"),
        );
    }
    if let Some(bd) = dom::by_id("user-modal-backdrop") {
        let _ = bd.class_list().add_1("is-open");
    }
}

fn render_table(shell: &AdminShell, state_rc: &Rc<RefCell<UserState>>) {
    dom::set_title(&shell.i18n.t("admin.user.pageTitle"));
    shell.i18n.apply_static_translations();

    let (filtered, page, total_pages, start_idx, end_idx) = {
        let mut st = state_rc.borrow_mut();
        let q = st.search.trim().to_ascii_lowercase();
        let list: Vec<User> = st
            .items
            .iter()
            .filter(|u| {
                if !st.status.is_empty() && u.status != st.status {
                    return false;
                }
                if !q.is_empty() {
                    let hay = format!("{} {} {} {}", u.id, u.name, u.email, u.phone).to_ascii_lowercase();
                    if !hay.contains(&q) {
                        return false;
                    }
                }
                true
            })
            .cloned()
            .collect();
        let tp = list.len().div_ceil(PAGE_SIZE).max(1);
        if st.page > tp {
            st.page = tp;
        }
        let s_idx = (st.page - 1) * PAGE_SIZE;
        let e_idx = (s_idx + PAGE_SIZE).min(list.len());
        (list, st.page, tp, s_idx, e_idx)
    };

    let Some(tbody) = dom::by_id("user-tbody") else {
        return;
    };
    tbody.set_inner_html("");

    if filtered.is_empty() {
        if let Ok(tr) = dom::create_el("tr", "", None) {
            if let Ok(td) = dom::create_el("td", "empty-state", Some(&shell.i18n.t("admin.user.empty"))) {
                dom::set_attr(&td, "colspan", "8");
                let _ = tr.append_child(&td);
            }
            let _ = tbody.append_child(&tr);
        }
    } else {
        for u in &filtered[start_idx..end_idx] {
            let Ok(tr) = dom::create_el("tr", "", None) else { continue };
            let _ = tr.append_child(&dom::create_el("td", "tabular-nums", Some(&u.id)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "", Some(&u.name)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "", Some(&u.email)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "tabular-nums", Some(&u.phone)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "", Some(&u.branch)).unwrap());
            let _ = tr.append_child(
                &dom::create_el("td", "", Some(&storage::format_datetime_locale(&u.last_login, shell.i18n.lang()))).unwrap(),
            );

            let is_blocked = u.status == "Blocked";
            if let Ok(td_st) = dom::create_el("td", "", None) {
                let cls = if is_blocked { "badge badge-danger" } else { "badge badge-success" };
                let lbl = if is_blocked {
                    shell.i18n.t("admin.user.statusBlocked")
                } else {
                    shell.i18n.t("admin.user.statusActive")
                };
                let _ = td_st.append_child(&dom::create_el("span", cls, Some(&lbl)).unwrap());
                let _ = tr.append_child(&td_st);
            }

            if let Ok(td_act) = dom::create_el("td", "", None) {
                if let Ok(wrap) = dom::create_el("div", "flex gap-2", None) {
                    if let Ok(edit_btn) = dom::create_el("button", "btn btn-ghost btn-sm", Some(&shell.i18n.t("admin.edit"))) {
                        dom::set_attr(&edit_btn, "type", "button");
                        dom::set_attr(&edit_btn, "data-edit", &u.id);
                        let sh = shell.clone();
                        let u_clone = u.clone();
                        dom::add_listener(&edit_btn, "click", move |_: Event| {
                            open_modal(&sh, Some(&u_clone));
                        });
                        let _ = wrap.append_child(&edit_btn);
                    }
                    let (btn_cls, btn_lbl, next_status) = if is_blocked {
                        ("btn btn-accent btn-sm", shell.i18n.t("admin.user.btnUnblock"), "Aktif")
                    } else {
                        ("btn btn-danger btn-sm", shell.i18n.t("admin.user.btnBlock"), "Blocked")
                    };
                    if let Ok(tgl_btn) = dom::create_el("button", btn_cls, Some(&btn_lbl)) {
                        dom::set_attr(&tgl_btn, "type", "button");
                        dom::set_attr(&tgl_btn, "data-toggle-block", &u.id);
                        let sh = shell.clone();
                        let st = Rc::clone(state_rc);
                        let id_c = u.id.clone();
                        let u_name = u.name.clone();
                        dom::add_listener(&tgl_btn, "click", move |_: Event| {
                            let sh_c = sh.clone();
                            let st_c = Rc::clone(&st);
                            let id_in = id_c.clone();
                            let msg = format!("{btn_lbl} {u_name}?");
                            toast::open_confirm_modal(&sh.i18n, &msg, move || {
                                spawn_local(async move {
                                    match api::update_user_status(&id_in, next_status).await {
                                        Ok(updated) => {
                                            if let Some(x) = st_c.borrow_mut().items.iter_mut().find(|r| r.id == updated.id) {
                                                *x = updated;
                                            }
                                            toast::show_toast(&sh_c.i18n.t("admin.toastSuccessSaved"), "success");
                                            render_table(&sh_c, &st_c);
                                        }
                                        Err(err) => toast::show_toast(&err.message, "error"),
                                    }
                                });
                            });
                        });
                        let _ = wrap.append_child(&tgl_btn);
                    }
                    let _ = td_act.append_child(&wrap);
                }
                let _ = tr.append_child(&td_act);
            }

            let _ = tbody.append_child(&tr);
        }
    }

    if let Some(pag) = dom::by_id("user-pagination") {
        pag.set_inner_html("");
        let shown_start = if filtered.is_empty() { 0 } else { start_idx + 1 };
        let info_txt = shell.i18n.t_vars(
            "admin.showingRange",
            &[
                ("start", &shown_start.to_string()),
                ("end", &end_idx.to_string()),
                ("count", &filtered.len().to_string()),
            ],
        );
        if let Ok(sp) = dom::create_el("span", "", Some(&info_txt)) {
            let _ = pag.append_child(&sp);
        }
        if let Ok(btns) = dom::create_el("div", "pagination-btns", None) {
            if let Ok(prev) = dom::create_el("button", "btn btn-ghost btn-sm", Some(&shell.i18n.t("admin.prev"))) {
                prev.set_id("u-prev");
                dom::set_attr(&prev, "type", "button");
                if page <= 1 {
                    dom::set_attr(&prev, "disabled", "true");
                }
                let sh = shell.clone();
                let st = Rc::clone(state_rc);
                dom::add_listener(&prev, "click", move |_: Event| {
                    let mut s = st.borrow_mut();
                    if s.page > 1 {
                        s.page -= 1;
                    }
                    drop(s);
                    render_table(&sh, &st);
                });
                let _ = btns.append_child(&prev);
            }
            let page_txt = shell.i18n.t_vars(
                "admin.pageOf",
                &[("page", &page.to_string()), ("total", &total_pages.to_string())],
            );
            if let Ok(sp) = dom::create_el("span", "", Some(&page_txt)) {
                let _ = btns.append_child(&sp);
            }
            if let Ok(next) = dom::create_el("button", "btn btn-ghost btn-sm", Some(&shell.i18n.t("admin.next"))) {
                next.set_id("u-next");
                dom::set_attr(&next, "type", "button");
                if page >= total_pages {
                    dom::set_attr(&next, "disabled", "true");
                }
                let sh = shell.clone();
                let st = Rc::clone(state_rc);
                dom::add_listener(&next, "click", move |_: Event| {
                    let mut s = st.borrow_mut();
                    if s.page < total_pages {
                        s.page += 1;
                    }
                    drop(s);
                    render_table(&sh, &st);
                });
                let _ = btns.append_child(&next);
            }
            let _ = pag.append_child(&btns);
        }
    }
}

pub fn boot() {
    let Some(shell) = AdminShell::init("user") else {
        return;
    };
    let state = Rc::new(RefCell::new(UserState {
        items: Vec::new(),
        search: String::new(),
        status: String::new(),
        page: 1,
    }));

    dom::set_title(&shell.i18n.t("admin.user.pageTitle"));
    shell.i18n.apply_static_translations();

    let sh_l = shell.clone();
    let st_l = Rc::clone(&state);
    shell.i18n.on_change(move |_| render_table(&sh_l, &st_l));

    if let Some(el) = dom::input_by_id("user-search") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "input", move |e: Event| {
            let val = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlInputElement>().ok()).map(|i| i.value()).unwrap_or_default();
            let mut s = st.borrow_mut();
            s.search = val;
            s.page = 1;
            drop(s);
            render_table(&sh, &st);
        });
    }
    if let Some(el) = dom::select_by_id("user-status-filter") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok()).map(|i| i.value()).unwrap_or_default();
            let mut s = st.borrow_mut();
            s.status = val;
            s.page = 1;
            drop(s);
            render_table(&sh, &st);
        });
    }

    if let Some(btn) = dom::by_id("add-user-btn") {
        let sh = shell.clone();
        dom::add_listener(&btn, "click", move |_: Event| open_modal(&sh, None));
    }
    if let Some(btn) = dom::by_id("close-user-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    if let Some(btn) = dom::by_id("cancel-user-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    toast::attach_modal_dismiss("user-modal-backdrop", close_modal);

    if let Some(form) = dom::by_id("user-form") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&form, "submit", move |e: Event| {
            e.prevent_default();
            let name = dom::input_by_id("u-name").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let email = dom::input_by_id("u-email").map(|i| i.value().trim().to_ascii_lowercase()).unwrap_or_default();
            let phone = dom::input_by_id("u-phone").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let address = dom::input_by_id("u-address").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let branch = dom::select_by_id("u-branch").map(|i| i.value()).unwrap_or_default();

            if name.is_empty() || email.is_empty() {
                toast::show_toast(&sh.i18n.t("admin.user.validationRequired"), "error");
                return;
            }
            let payload = json!({
                "name": name,
                "email": email,
                "phone": phone,
                "address": address,
                "branch": branch,
            });
            let sh_c = sh.clone();
            let st_c = Rc::clone(&st);
            spawn_local(async move {
                match api::upsert_user(payload).await {
                    Ok(saved) => {
                        {
                            let mut s = st_c.borrow_mut();
                            if let Some(ex) = s.items.iter_mut().find(|r| r.id == saved.id || r.email.eq_ignore_ascii_case(&saved.email)) {
                                *ex = saved;
                            } else {
                                s.items.insert(0, saved);
                            }
                        }
                        close_modal();
                        toast::show_toast(&sh_c.i18n.t("admin.toastSuccessSaved"), "success");
                        render_table(&sh_c, &st_c);
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    let sh_init = shell;
    let st_init = state;
    spawn_local(async move {
        match api::get_users(false).await {
            Ok(items) => {
                st_init.borrow_mut().items = items;
                render_table(&sh_init, &st_init);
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
