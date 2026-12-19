use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::AuditEntry;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::admin::{shell::AdminShell, toast};
use crate::{api, dom, storage};

const PAGE_SIZE: usize = 50;

struct AuditState {
    items: Vec<AuditEntry>,
    search: String,
    action: String,
    page: usize,
}

fn render_table(shell: &AdminShell, state_rc: &Rc<RefCell<AuditState>>) {
    dom::set_title(&shell.i18n.t("admin.audit.pageTitle"));
    shell.i18n.apply_static_translations();

    let (filtered, page, total_pages, start_idx, end_idx) = {
        let mut st = state_rc.borrow_mut();
        let q = st.search.trim().to_ascii_lowercase();
        let list: Vec<AuditEntry> = st
            .items
            .iter()
            .filter(|a| {
                if !st.action.is_empty() && !a.action.eq_ignore_ascii_case(&st.action) {
                    return false;
                }
                if !q.is_empty() {
                    let hay = format!("{} {} {} {}", a.admin, a.action, a.target, a.details).to_ascii_lowercase();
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

    let Some(tbody) = dom::by_id("audit-tbody") else {
        return;
    };
    tbody.set_inner_html("");

    if filtered.is_empty() {
        if let Ok(tr) = dom::create_el("tr", "", None) {
            if let Ok(td) = dom::create_el("td", "empty-state", Some(&shell.i18n.t("admin.audit.empty"))) {
                dom::set_attr(&td, "colspan", "6");
                let _ = tr.append_child(&td);
            }
            let _ = tbody.append_child(&tr);
        }
    } else {
        for a in &filtered[start_idx..end_idx] {
            let Ok(tr) = dom::create_el("tr", "", None) else { continue };
            let _ = tr.append_child(
                &dom::create_el("td", "", Some(&storage::format_datetime_locale(&a.timestamp, shell.i18n.lang()))).unwrap(),
            );
            let _ = tr.append_child(&dom::create_el("td", "", Some(&a.admin)).unwrap());
            if let Ok(td_a) = dom::create_el("td", "", None) {
                let _ = td_a.append_child(&dom::create_el("span", "badge badge-info", Some(&a.action)).unwrap());
                let _ = tr.append_child(&td_a);
            }
            let _ = tr.append_child(&dom::create_el("td", "", Some(&a.target)).unwrap());
            if let Ok(td_s) = dom::create_el("td", "", None) {
                let cls = if a.status.eq_ignore_ascii_case("SUCCESS") {
                    "badge badge-success"
                } else {
                    "badge badge-danger"
                };
                let _ = td_s.append_child(&dom::create_el("span", cls, Some(&a.status)).unwrap());
                let _ = tr.append_child(&td_s);
            }
            let _ = tr.append_child(&dom::create_el("td", "", Some(&a.details)).unwrap());
            let _ = tbody.append_child(&tr);
        }
    }

    if let Some(pag) = dom::by_id("audit-pagination") {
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
                prev.set_id("aud-prev");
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
                next.set_id("aud-next");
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
    let Some(shell) = AdminShell::init("audit") else {
        return;
    };
    let state = Rc::new(RefCell::new(AuditState {
        items: Vec::new(),
        search: String::new(),
        action: String::new(),
        page: 1,
    }));

    dom::set_title(&shell.i18n.t("admin.audit.pageTitle"));
    shell.i18n.apply_static_translations();

    let sh_l = shell.clone();
    let st_l = Rc::clone(&state);
    shell.i18n.on_change(move |_| render_table(&sh_l, &st_l));

    if let Some(el) = dom::input_by_id("audit-admin-filter") {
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
    if let Some(el) = dom::select_by_id("audit-action-filter") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok()).map(|i| i.value()).unwrap_or_default();
            let mut s = st.borrow_mut();
            s.action = val;
            s.page = 1;
            drop(s);
            render_table(&sh, &st);
        });
    }

    let sh_init = shell;
    let st_init = state;
    spawn_local(async move {
        match api::get_audit_logs(false).await {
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
