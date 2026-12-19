use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use lessfile_core::csv::serialize_csv;
use lessfile_core::models::Transaction;
use serde_json::json;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::admin::{shell::AdminShell, toast};
use crate::{api, bridge, dom, storage};

const PAGE_SIZE: usize = 20;
const PIE_COLORS: &[&str] = &[
    "#C81922", "#F5B400", "#116339", "#A61C12", "#D96B27", "#6B4E9B", "#8A5300", "#5B6E7D",
    "#EF3B43", "#DDA100",
];

struct UangState {
    items: Vec<Transaction>,
    search: String,
    tx_type: String,
    date_start: String,
    date_end: String,
    page: usize,
}

fn local_ymd_from_iso(iso: &str) -> String {
    let d = js_sys::Date::new(&JsValue::from_str(iso));
    if d.get_time().is_nan() {
        return iso.chars().take(10).collect();
    }
    format!(
        "{:04}-{:02}-{:02}",
        d.get_full_year(),
        d.get_month() + 1,
        d.get_date()
    )
}

fn current_year_month() -> String {
    let d = js_sys::Date::new_0();
    format!("{:04}-{:02}", d.get_full_year(), d.get_month() + 1)
}

fn close_modal() {
    if let Some(bd) = dom::by_id("tx-modal-backdrop") {
        let _ = bd.class_list().remove_1("is-open");
    }
}

fn filtered_items(st: &UangState) -> Vec<Transaction> {
    let q = st.search.trim().to_ascii_lowercase();
    st.items
        .iter()
        .filter(|t| {
            if !st.tx_type.is_empty() && !t.tx_type.eq_ignore_ascii_case(&st.tx_type) {
                return false;
            }
            let ymd = local_ymd_from_iso(&t.timestamp);
            if !st.date_start.is_empty() && ymd < st.date_start {
                return false;
            }
            if !st.date_end.is_empty() && ymd > st.date_end {
                return false;
            }
            if !q.is_empty() {
                let hay = format!(
                    "{} {} {} {} {}",
                    t.id, t.user_name, t.user_email, t.category, t.description
                )
                .to_ascii_lowercase();
                if !hay.contains(&q) {
                    return false;
                }
            }
            true
        })
        .cloned()
        .collect()
}

fn render_uang(shell: &AdminShell, state_rc: &Rc<RefCell<UangState>>) {
    dom::set_title(&shell.i18n.t("admin.uang.pageTitle"));
    shell.i18n.apply_static_translations();

    let (all_items, filtered, page, total_pages, start_idx, end_idx) = {
        let mut st = state_rc.borrow_mut();
        let flt = filtered_items(&st);
        let tp = flt.len().div_ceil(PAGE_SIZE).max(1);
        if st.page > tp {
            st.page = tp;
        }
        let s_idx = (st.page - 1) * PAGE_SIZE;
        let e_idx = (s_idx + PAGE_SIZE).min(flt.len());
        (st.items.clone(), flt, st.page, tp, s_idx, e_idx)
    };

    // KPIs
    let ym = current_year_month();
    let mut balance = 0i64;
    let mut month_in = 0i64;
    let mut month_out = 0i64;
    for tx in &all_items {
        let is_out = tx.tx_type.eq_ignore_ascii_case("OUT");
        balance += if is_out { -tx.amount } else { tx.amount };
        if local_ymd_from_iso(&tx.timestamp).starts_with(&ym) {
            if is_out {
                month_out += tx.amount;
            } else {
                month_in += tx.amount;
            }
        }
    }
    if let Some(el) = dom::by_id("uang-balance") {
        el.set_text_content(Some(&shell.i18n.format_idr(balance)));
    }
    if let Some(el) = dom::by_id("uang-in") {
        el.set_text_content(Some(&shell.i18n.format_idr(month_in)));
    }
    if let Some(el) = dom::by_id("uang-out") {
        el.set_text_content(Some(&shell.i18n.format_idr(month_out)));
    }

    // Pie Chart by Category
    let mut by_cat: BTreeMap<String, i64> = BTreeMap::new();
    for tx in &filtered {
        let key = if tx.category.trim().is_empty() {
            "Other".to_string()
        } else {
            tx.category.trim().to_string()
        };
        *by_cat.entry(key).or_insert(0) += tx.amount;
    }
    let pie_labels: Vec<String> = by_cat.keys().cloned().collect();
    let pie_values: Vec<i64> = by_cat.values().copied().collect();
    let pie_colors: Vec<&str> = (0..pie_labels.len())
        .map(|i| PIE_COLORS[i % PIE_COLORS.len()])
        .collect();
    let pie_cfg = json!({
        "type": "pie",
        "data": {
            "labels": pie_labels,
            "datasets": [{
                "data": pie_values,
                "backgroundColor": pie_colors,
                "borderWidth": 1
            }]
        },
        "options": {
            "responsive": true,
            "maintainAspectRatio": false,
            "plugins": {
                "legend": { "position": "bottom" }
            }
        }
    });
    bridge::render_pie_chart("uang-pie-chart", &pie_cfg.to_string());

    // Weekly Accumulation Bar Chart (4 weeks)
    let mut wk_in = [0i64; 4];
    let mut wk_out = [0i64; 4];
    let today_ms = js_sys::Date::new(&JsValue::from_str(&format!("{}T23:59:59", storage::iso_date_offset(0)))).get_time();
    for tx in &filtered {
        let t_ms = js_sys::Date::new(&JsValue::from_str(&tx.timestamp)).get_time();
        if t_ms.is_nan() {
            continue;
        }
        let days_ago = ((today_ms - t_ms) / 86_400_000.0).floor() as i64;
        if (0..28).contains(&days_ago) {
            let bucket = 3 - (days_ago / 7) as usize;
            if tx.tx_type.eq_ignore_ascii_case("OUT") {
                wk_out[bucket] += tx.amount;
            } else {
                wk_in[bucket] += tx.amount;
            }
        }
    }
    let bar_cfg = json!({
        "type": "bar",
        "data": {
            "labels": [
                shell.i18n.t("admin.uang.weekAgo3"),
                shell.i18n.t("admin.uang.weekAgo2"),
                shell.i18n.t("admin.uang.weekAgo1"),
                shell.i18n.t("admin.uang.weekNow")
            ],
            "datasets": [
                {
                    "label": shell.i18n.t("admin.uang.chartIn"),
                    "data": wk_in,
                    "backgroundColor": "#C81922",
                    "borderRadius": 6
                },
                {
                    "label": shell.i18n.t("admin.uang.chartOut"),
                    "data": wk_out,
                    "backgroundColor": "#F5B400",
                    "borderRadius": 6
                }
            ]
        },
        "options": {
            "responsive": true,
            "maintainAspectRatio": false,
            "plugins": {
                "legend": { "position": "bottom" }
            },
            "scales": {
                "y": { "beginAtZero": true }
            }
        }
    });
    bridge::render_bar_chart("uang-bar-chart", &bar_cfg.to_string());

    // Running balance calculated chronologically across filtered list
    let mut running_vec = vec![0i64; filtered.len()];
    let mut acc = 0i64;
    for (i, tx) in filtered.iter().enumerate() {
        acc += if tx.tx_type.eq_ignore_ascii_case("OUT") {
            -tx.amount
        } else {
            tx.amount
        };
        running_vec[i] = acc;
    }

    let Some(tbody) = dom::by_id("uang-tbody") else {
        return;
    };
    tbody.set_inner_html("");

    if filtered.is_empty() {
        if let Ok(tr) = dom::create_el("tr", "", None) {
            if let Ok(td) = dom::create_el("td", "empty-state", Some(&shell.i18n.t("admin.uang.empty"))) {
                dom::set_attr(&td, "colspan", "10");
                let _ = tr.append_child(&td);
            }
            let _ = tbody.append_child(&tr);
        }
    } else {
        for (offset, tx) in filtered[start_idx..end_idx].iter().enumerate() {
            let run_bal = running_vec[start_idx + offset];
            let Ok(tr) = dom::create_el("tr", "", None) else { continue };
            let is_out = tx.tx_type.eq_ignore_ascii_case("OUT");

            let _ = tr.append_child(&dom::create_el("td", "tabular-nums", Some(&tx.id)).unwrap());
            let _ = tr.append_child(
                &dom::create_el("td", "", Some(&storage::format_datetime_locale(&tx.timestamp, shell.i18n.lang()))).unwrap(),
            );
            if let Ok(td_u) = dom::create_el("td", "", None) {
                let _ = td_u.append_child(&dom::create_el("div", "", Some(&tx.user_name)).unwrap());
                if !tx.user_email.is_empty() {
                    let _ = td_u.append_child(&dom::create_el("div", "text-muted", Some(&tx.user_email)).unwrap());
                }
                let _ = tr.append_child(&td_u);
            }
            let _ = tr.append_child(&dom::create_el("td", "", Some(&tx.category)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "", Some(&tx.description)).unwrap());
            if let Ok(td_t) = dom::create_el("td", "", None) {
                let cls = if is_out { "badge badge-danger" } else { "badge badge-success" };
                let _ = td_t.append_child(&dom::create_el("span", cls, Some(if is_out { "OUT" } else { "IN" })).unwrap());
                let _ = tr.append_child(&td_t);
            }
            let _ = tr.append_child(
                &dom::create_el("td", "tabular-nums", Some(&shell.i18n.format_idr(tx.amount))).unwrap(),
            );
            let _ = tr.append_child(
                &dom::create_el("td", "tabular-nums", Some(&shell.i18n.format_idr(run_bal))).unwrap(),
            );

            // Clickable status toggle badge
            let status_lower = tx.status.to_ascii_lowercase();
            let (st_cls, st_lbl, next_status) = if status_lower == "selesai" || status_lower == "completed" {
                ("badge badge-info", shell.i18n.t("admin.uang.statusSelesai"), "Proses")
            } else {
                ("badge badge-warn", shell.i18n.t("admin.uang.statusProses"), "Selesai")
            };
            if let Ok(td_st) = dom::create_el("td", "", None) {
                if let Ok(st_btn) = dom::create_el("button", st_cls, Some(&st_lbl)) {
                    dom::set_attr(&st_btn, "type", "button");
                    dom::set_attr(&st_btn, "data-toggle-status", &tx.id);
                    st_btn.style().set_property("border", "0").ok();
                    st_btn.style().set_property("cursor", "pointer").ok();
                    let sh = shell.clone();
                    let st = Rc::clone(state_rc);
                    let id_c = tx.id.clone();
                    dom::add_listener(&st_btn, "click", move |_: Event| {
                        let sh_c = sh.clone();
                        let st_c = Rc::clone(&st);
                        let id_inner = id_c.clone();
                        spawn_local(async move {
                            match api::update_transaction(&id_inner, json!({ "status": next_status })).await {
                                Ok(updated) => {
                                    if let Some(it) = st_c.borrow_mut().items.iter_mut().find(|x| x.id == updated.id) {
                                        *it = updated;
                                    }
                                    render_uang(&sh_c, &st_c);
                                }
                                Err(err) => toast::show_toast(&err.message, "error"),
                            }
                        });
                    });
                    let _ = td_st.append_child(&st_btn);
                }
                let _ = tr.append_child(&td_st);
            }

            if let Ok(td_act) = dom::create_el("td", "", None) {
                if let Ok(del_btn) = dom::create_el("button", "btn btn-danger btn-sm", Some(&shell.i18n.t("admin.delete"))) {
                    dom::set_attr(&del_btn, "type", "button");
                    dom::set_attr(&del_btn, "data-del", &tx.id);
                    let sh = shell.clone();
                    let st = Rc::clone(state_rc);
                    let id_c = tx.id.clone();
                    dom::add_listener(&del_btn, "click", move |_: Event| {
                        let sh_c = sh.clone();
                        let st_c = Rc::clone(&st);
                        let id_inner = id_c.clone();
                        let msg = sh.i18n.t_vars("admin.uang.deleteConfirm", &[("id", &id_c)]);
                        toast::open_confirm_modal(&sh.i18n, &msg, move || {
                            spawn_local(async move {
                                match api::delete_transaction(&id_inner).await {
                                    Ok(()) => {
                                        st_c.borrow_mut().items.retain(|t| t.id != id_inner);
                                        toast::show_toast(&sh_c.i18n.t("admin.toastSuccessDeleted"), "success");
                                        render_uang(&sh_c, &st_c);
                                    }
                                    Err(err) => toast::show_toast(&err.message, "error"),
                                }
                            });
                        });
                    });
                    let _ = td_act.append_child(&del_btn);
                }
                let _ = tr.append_child(&td_act);
            }

            let _ = tbody.append_child(&tr);
        }
    }

    if let Some(pag) = dom::by_id("uang-pagination") {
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
                prev.set_id("uang-prev");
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
                    render_uang(&sh, &st);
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
                next.set_id("uang-next");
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
                    render_uang(&sh, &st);
                });
                let _ = btns.append_child(&next);
            }
            let _ = pag.append_child(&btns);
        }
    }
}

pub fn boot() {
    let Some(shell) = AdminShell::init("uang") else {
        return;
    };
    let state = Rc::new(RefCell::new(UangState {
        items: Vec::new(),
        search: String::new(),
        tx_type: String::new(),
        date_start: String::new(),
        date_end: String::new(),
        page: 1,
    }));

    dom::set_title(&shell.i18n.t("admin.uang.pageTitle"));
    shell.i18n.apply_static_translations();

    let sh_l = shell.clone();
    let st_l = Rc::clone(&state);
    shell.i18n.on_change(move |_| render_uang(&sh_l, &st_l));

    let sh_t = shell.clone();
    let st_t = Rc::clone(&state);
    shell.theme.on_change(move |_| render_uang(&sh_t, &st_t));

    if let Some(el) = dom::input_by_id("tx-search") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "input", move |e: Event| {
            let val = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlInputElement>().ok()).map(|i| i.value()).unwrap_or_default();
            let mut s = st.borrow_mut();
            s.search = val;
            s.page = 1;
            drop(s);
            render_uang(&sh, &st);
        });
    }
    if let Some(el) = dom::select_by_id("tx-type-filter") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok()).map(|i| i.value()).unwrap_or_default();
            let mut s = st.borrow_mut();
            s.tx_type = val;
            s.page = 1;
            drop(s);
            render_uang(&sh, &st);
        });
    }
    if let Some(el) = dom::input_by_id("tx-date-start") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlInputElement>().ok()).map(|i| i.value()).unwrap_or_default();
            let mut s = st.borrow_mut();
            s.date_start = val;
            s.page = 1;
            drop(s);
            render_uang(&sh, &st);
        });
    }
    if let Some(el) = dom::input_by_id("tx-date-end") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlInputElement>().ok()).map(|i| i.value()).unwrap_or_default();
            let mut s = st.borrow_mut();
            s.date_end = val;
            s.page = 1;
            drop(s);
            render_uang(&sh, &st);
        });
    }

    if let Some(btn) = dom::by_id("tx-add-btn") {
        dom::add_listener(&btn, "click", |_: Event| {
            if let Some(bd) = dom::by_id("tx-modal-backdrop") {
                let _ = bd.class_list().add_1("is-open");
            }
        });
    }
    if let Some(btn) = dom::by_id("close-tx-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    if let Some(btn) = dom::by_id("cancel-tx-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    toast::attach_modal_dismiss("tx-modal-backdrop", close_modal);

    if let Some(form) = dom::by_id("tx-form") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&form, "submit", move |e: Event| {
            e.prevent_default();
            let tx_type = dom::select_by_id("tx-type").map(|i| i.value()).unwrap_or_else(|| "IN".to_string());
            let category = dom::input_by_id("tx-category").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let user_name = dom::input_by_id("tx-user").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let amount = dom::input_by_id("tx-amount").and_then(|i| i.value().parse::<i64>().ok()).unwrap_or(0);
            let description = dom::input_by_id("tx-desc").map(|i| i.value().trim().to_string()).unwrap_or_default();

            if user_name.is_empty() || description.is_empty() || amount < 0 {
                toast::show_toast(&sh.i18n.t("admin.uang.validationRequired"), "error");
                return;
            }
            let payload = json!({
                "type": tx_type,
                "category": if category.is_empty() { "Umum".to_string() } else { category },
                "user_name": user_name,
                "amount": amount,
                "description": description,
                "status": "Selesai",
            });
            let sh_c = sh.clone();
            let st_c = Rc::clone(&st);
            spawn_local(async move {
                match api::create_transaction(payload, None).await {
                    Ok(saved) => {
                        st_c.borrow_mut().items.insert(0, saved);
                        close_modal();
                        toast::show_toast(&sh_c.i18n.t("admin.toastSuccessSaved"), "success");
                        render_uang(&sh_c, &st_c);
                    }
                    Err(err) => toast::show_toast(&err.message, "error"),
                }
            });
        });
    }

    if let Some(btn) = dom::by_id("tx-export-btn") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&btn, "click", move |_: Event| {
            let headers = ["id", "timestamp", "user_name", "user_email", "category", "description", "type", "amount", "status", "branch"];
            let rows: Vec<Vec<String>> = filtered_items(&st.borrow())
                .iter()
                .map(|t| {
                    vec![
                        t.id.clone(),
                        t.timestamp.clone(),
                        t.user_name.clone(),
                        t.user_email.clone(),
                        t.category.clone(),
                        t.description.clone(),
                        t.tx_type.clone(),
                        t.amount.to_string(),
                        t.status.clone(),
                        t.branch.clone(),
                    ]
                })
                .collect();
            let csv_str = serialize_csv(&headers, &rows);
            bridge::download_text_file("lessfille-transactions.csv", &csv_str, "text/csv;charset=utf-8");
            toast::show_toast(&sh.i18n.t("admin.uang.csvExported"), "success");
        });
    }

    let sh_init = shell;
    let st_init = state;
    spawn_local(async move {
        match api::get_transactions(false).await {
            Ok(items) => {
                st_init.borrow_mut().items = items;
                render_uang(&sh_init, &st_init);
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
