use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::{Product, Schedule, Settings, Transaction, User};
use serde_json::json;
use wasm_bindgen::closure::Closure;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::admin::{shell::AdminShell, toast};
use crate::{api, bridge, dom, storage};

#[derive(Default)]
struct HomeState {
    products: Vec<Product>,
    transactions: Vec<Transaction>,
    schedules: Vec<Schedule>,
    users: Vec<User>,
    settings: Settings,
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

fn day_short_label(ymd: &str, lang: lessfile_core::i18n::Lang) -> String {
    let d = js_sys::Date::new(&JsValue::from_str(&format!("{ymd}T12:00:00")));
    if d.get_time().is_nan() {
        return ymd.to_string();
    }
    let locale = match lang {
        lessfile_core::i18n::Lang::En => "en-GB",
        lessfile_core::i18n::Lang::Id => "id-ID",
    };
    let opts = js_sys::Object::new();
    let _ = js_sys::Reflect::set(&opts, &JsValue::from_str("weekday"), &JsValue::from_str("short"));
    let _ = js_sys::Reflect::set(&opts, &JsValue::from_str("day"), &JsValue::from_str("numeric"));
    d.to_locale_string(locale, &opts)
        .as_string()
        .unwrap_or_else(|| ymd.to_string())
}

fn render_home(shell: &AdminShell, state: &HomeState) {
    dom::set_title(&shell.i18n.t("admin.home.pageTitle"));
    shell.i18n.apply_static_translations();
    shell.sync_cached_status();

    let threshold = state.settings.low_stock_threshold.parse::<i64>().unwrap_or(10);
    let active_products = state.products.iter().filter(|p| p.status == "Aktif").count();
    let low_stock = state
        .products
        .iter()
        .filter(|p| p.status == "Aktif" && p.stock < threshold)
        .count();

    if let Some(el) = dom::by_id("kpi-products") {
        el.set_text_content(Some(&state.products.len().to_string()));
    }
    if let Some(el) = dom::by_id("kpi-products-sub") {
        el.set_text_content(Some(&shell.i18n.t_vars(
            "admin.home.kpiProductsSub",
            &[
                ("active", &active_products.to_string()),
                ("low", &low_stock.to_string()),
            ],
        )));
    }

    let total_in: i64 = state
        .transactions
        .iter()
        .filter(|t| t.tx_type.eq_ignore_ascii_case("IN"))
        .map(|t| t.amount)
        .sum();
    if let Some(el) = dom::by_id("kpi-transactions") {
        el.set_text_content(Some(&shell.i18n.format_idr(total_in)));
    }
    if let Some(el) = dom::by_id("kpi-transactions-sub") {
        el.set_text_content(Some(&shell.i18n.t_vars(
            "admin.home.kpiTransactionsSub",
            &[("count", &state.transactions.len().to_string())],
        )));
    }

    let today = storage::iso_date_offset(0);
    let today_shifts: Vec<&Schedule> = state
        .schedules
        .iter()
        .filter(|s| s.date == today && s.active)
        .collect();
    let total_hours: f64 = today_shifts.iter().map(|s| s.duration_hours).sum();
    let hours_str = if (total_hours.fract()).abs() < 0.01 {
        format!("{:.0}", total_hours)
    } else {
        format!("{:.1}", total_hours)
    };
    if let Some(el) = dom::by_id("kpi-hours") {
        el.set_text_content(Some(&shell.i18n.t_vars(
            "admin.home.kpiHoursVal",
            &[("hours", &hours_str)],
        )));
    }
    if let Some(el) = dom::by_id("kpi-hours-sub") {
        el.set_text_content(Some(&shell.i18n.t_vars(
            "admin.home.kpiHoursSub",
            &[("count", &today_shifts.len().to_string())],
        )));
    }

    let active_users = state.users.iter().filter(|u| u.status != "Blocked").count();
    if let Some(el) = dom::by_id("kpi-users") {
        el.set_text_content(Some(&active_users.to_string()));
    }
    if let Some(el) = dom::by_id("kpi-users-sub") {
        el.set_text_content(Some(&shell.i18n.t_vars(
            "admin.home.kpiUsersSub",
            &[("count", &state.users.len().to_string())],
        )));
    }

    // 7-day bar chart (local dates)
    let mut labels = Vec::with_capacity(7);
    let mut data_in = Vec::with_capacity(7);
    let mut data_out = Vec::with_capacity(7);
    for offset in -6..=0 {
        let ymd = storage::iso_date_offset(offset);
        let mut s_in = 0i64;
        let mut s_out = 0i64;
        for tx in &state.transactions {
            if local_ymd_from_iso(&tx.timestamp) == ymd {
                if tx.tx_type.eq_ignore_ascii_case("OUT") {
                    s_out += tx.amount;
                } else {
                    s_in += tx.amount;
                }
            }
        }
        labels.push(day_short_label(&ymd, shell.i18n.lang()));
        data_in.push(s_in);
        data_out.push(s_out);
    }

    let chart_cfg = json!({
        "type": "bar",
        "data": {
            "labels": labels,
            "datasets": [
                {
                    "label": shell.i18n.t("admin.home.chartIn"),
                    "data": data_in,
                    "backgroundColor": "#16587B",
                    "borderRadius": 6
                },
                {
                    "label": shell.i18n.t("admin.home.chartOut"),
                    "data": data_out,
                    "backgroundColor": "#84B3CE",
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
    bridge::render_bar_chart("dashboard-tx-chart", &chart_cfg.to_string());

    // 5 recent transactions
    let Some(tbody) = dom::by_id("recent-tx-body") else {
        return;
    };
    tbody.set_inner_html("");
    if state.transactions.is_empty() {
        if let Ok(tr) = dom::create_el("tr", "", None) {
            if let Ok(td) = dom::create_el("td", "empty-state", Some(&shell.i18n.t("admin.home.emptyTx"))) {
                dom::set_attr(&td, "colspan", "7");
                let _ = tr.append_child(&td);
            }
            let _ = tbody.append_child(&tr);
        }
        return;
    }

    for tx in state.transactions.iter().take(5) {
        let Ok(tr) = dom::create_el("tr", "", None) else { continue };
        let is_out = tx.tx_type.eq_ignore_ascii_case("OUT");
        let type_badge_cls = if is_out { "badge badge-danger" } else { "badge badge-success" };
        let status_lower = tx.status.to_ascii_lowercase();
        let (status_cls, status_lbl) = if status_lower == "selesai" || status_lower == "completed" {
            ("badge badge-info", shell.i18n.t("admin.uang.statusSelesai"))
        } else if status_lower == "batal" || status_lower == "cancelled" {
            ("badge badge-danger", shell.i18n.t("admin.uang.statusBatal"))
        } else {
            ("badge badge-warn", shell.i18n.t("admin.uang.statusProses"))
        };

        let _ = tr.append_child(&dom::create_el("td", "tabular-nums", Some(&tx.id)).unwrap());
        let _ = tr.append_child(
            &dom::create_el("td", "", Some(&storage::format_datetime_locale(&tx.timestamp, shell.i18n.lang()))).unwrap(),
        );
        let _ = tr.append_child(&dom::create_el("td", "", Some(&tx.user_name)).unwrap());
        let _ = tr.append_child(&dom::create_el("td", "", Some(&tx.description)).unwrap());

        if let Ok(td_type) = dom::create_el("td", "", None) {
            if let Ok(sp) = dom::create_el("span", type_badge_cls, Some(if is_out { "OUT" } else { "IN" })) {
                let _ = td_type.append_child(&sp);
            }
            let _ = tr.append_child(&td_type);
        }

        let _ = tr.append_child(
            &dom::create_el("td", "tabular-nums", Some(&shell.i18n.format_idr(tx.amount))).unwrap(),
        );

        if let Ok(td_st) = dom::create_el("td", "", None) {
            if let Ok(sp) = dom::create_el("span", status_cls, Some(&status_lbl)) {
                let _ = td_st.append_child(&sp);
            }
            let _ = tr.append_child(&td_st);
        }

        let _ = tbody.append_child(&tr);
    }
}

async fn load_and_render(shell: AdminShell, state: Rc<RefCell<HomeState>>, force: bool) {
    let p_res = api::get_products(force).await;
    let t_res = api::get_transactions(force).await;
    let s_res = api::get_schedules(force).await;
    let u_res = api::get_users(force).await;
    let cfg_res = api::get_settings(force).await;

    let mut had_err = None;
    {
        let mut st = state.borrow_mut();
        match p_res {
            Ok(v) => st.products = v,
            Err(e) => had_err = Some(e.message),
        }
        match t_res {
            Ok(v) => st.transactions = v,
            Err(e) => had_err = Some(e.message),
        }
        match s_res {
            Ok(v) => st.schedules = v,
            Err(e) => had_err = Some(e.message),
        }
        match u_res {
            Ok(v) => st.users = v,
            Err(e) => had_err = Some(e.message),
        }
        if let Ok(v) = cfg_res {
            st.settings = v;
        }
    }

    if let Some(msg) = had_err {
        toast::show_toast(
            &shell.i18n.t_vars("admin.toastErrorPrefix", &[("msg", &msg)]),
            "error",
        );
    }
    render_home(&shell, &state.borrow());
}

pub fn boot() {
    let Some(shell) = AdminShell::init("home") else {
        return;
    };
    dom::set_title(&shell.i18n.t("admin.home.pageTitle"));
    shell.i18n.apply_static_translations();

    let state = Rc::new(RefCell::new(HomeState::default()));

    let sh_lang = shell.clone();
    let st_lang = Rc::clone(&state);
    shell.i18n.on_change(move |_| {
        render_home(&sh_lang, &st_lang.borrow());
    });

    let sh_theme = shell.clone();
    let st_theme = Rc::clone(&state);
    shell.theme.on_change(move |_| {
        render_home(&sh_theme, &st_theme.borrow());
    });

    if let Some(btn) = dom::by_id("refresh-dashboard-btn") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&btn, "click", move |_: Event| {
            let sh_c = sh.clone();
            let st_c = Rc::clone(&st);
            spawn_local(async move {
                load_and_render(sh_c, st_c, true).await;
            });
        });
    }

    let sh_init = shell.clone();
    let st_init = Rc::clone(&state);
    spawn_local(async move {
        load_and_render(sh_init, st_init, false).await;
    });

    // Auto-refresh every 60 seconds
    if let Ok(win) = dom::window() {
        let sh_int = shell;
        let st_int = state;
        let cb = Closure::wrap(Box::new(move || {
            let sh_c = sh_int.clone();
            let st_c = Rc::clone(&st_int);
            spawn_local(async move {
                load_and_render(sh_c, st_c, true).await;
            });
        }) as Box<dyn FnMut()>);
        let _ = win.set_interval_with_callback_and_timeout_and_arguments_0(
            cb.as_ref().unchecked_ref(),
            60_000,
        );
        cb.forget();
    }
}
