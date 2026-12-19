use std::cell::RefCell;
use std::collections::HashSet;
use std::rc::Rc;

use lessfile_core::i18n::Lang;
use lessfile_core::models::Schedule;
use serde_json::json;
use wasm_bindgen::closure::Closure;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::admin::{shell::AdminShell, toast};
use crate::{api, bridge, dom, storage};

struct JamState {
    items: Vec<Schedule>,
    date_filter: String,
    branch_filter: String,
    cal_year: i32,
    cal_month: i32, // 0..11
}

fn days_in_month(year: i32, month_zero: i32) -> i32 {
    let d = js_sys::Date::new_with_year_month_day(year as u32, month_zero + 1, 0);
    d.get_date() as i32
}

fn first_weekday_of_month(year: i32, month_zero: i32) -> i32 {
    let d = js_sys::Date::new_with_year_month_day(year as u32, month_zero, 1);
    d.get_day() as i32
}

fn month_title(year: i32, month_zero: i32, lang: Lang) -> String {
    let d = js_sys::Date::new_with_year_month_day(year as u32, month_zero, 1);
    let locale = match lang {
        Lang::En => "en-GB",
        Lang::Id => "id-ID",
    };
    let opts = js_sys::Object::new();
    let _ = js_sys::Reflect::set(&opts, &JsValue::from_str("month"), &JsValue::from_str("long"));
    let _ = js_sys::Reflect::set(&opts, &JsValue::from_str("year"), &JsValue::from_str("numeric"));
    d.to_locale_string(locale, &opts)
        .as_string()
        .unwrap_or_else(|| format!("{year}-{:02}", month_zero + 1))
}

fn shift_display(shift: &str, shell: &AdminShell) -> String {
    match shift.trim().to_ascii_lowercase().as_str() {
        "pagi" | "morning" => shell.i18n.t("admin.jam.shiftPagi"),
        "siang" | "afternoon" => shell.i18n.t("admin.jam.shiftSiang"),
        "malam" | "evening" => shell.i18n.t("admin.jam.shiftMalam"),
        _ => shift.to_string(),
    }
}

fn close_modal() {
    if let Some(bd) = dom::by_id("shift-modal-backdrop") {
        let _ = bd.class_list().remove_1("is-open");
    }
}

fn open_modal(shell: &AdminShell, sched: Option<&Schedule>) {
    if let Some(title) = dom::by_id("shift-modal-title") {
        title.set_text_content(Some(&if sched.is_some() {
            shell.i18n.t("admin.jam.modalEdit")
        } else {
            shell.i18n.t("admin.jam.modalAdd")
        }));
    }
    let today = storage::iso_date_offset(0);
    let date_val = sched.map(|s| s.date.as_str()).unwrap_or(&today);

    if let Some(el) = dom::input_by_id("shift-id") {
        el.set_value(sched.map(|s| s.id.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("shift-date") {
        el.set_value(date_val);
    }
    bridge::set_date_picker_value("#shift-date", date_val);

    if let Some(el) = dom::select_by_id("shift-name") {
        el.set_value(sched.map(|s| s.shift.as_str()).unwrap_or("Pagi"));
    }
    if let Some(el) = dom::input_by_id("shift-start") {
        el.set_value(sched.map(|s| s.start_time.as_str()).unwrap_or("09:00"));
    }
    if let Some(el) = dom::input_by_id("shift-end") {
        el.set_value(sched.map(|s| s.end_time.as_str()).unwrap_or("15:00"));
    }
    if let Some(el) = dom::input_by_id("shift-duration") {
        let dur = sched.map(|s| s.duration_hours).unwrap_or(6.0);
        el.set_value(&format!("{dur}"));
    }
    if let Some(el) = dom::select_by_id("shift-branch") {
        el.set_value(
            sched
                .map(|s| s.branch.as_str())
                .unwrap_or("LessFille 1 – Colomadu"),
        );
    }
    if let Some(el) = dom::input_by_id("shift-staff") {
        el.set_value(sched.map(|s| s.staff.as_str()).unwrap_or(""));
    }
    if let Some(bd) = dom::by_id("shift-modal-backdrop") {
        let _ = bd.class_list().add_1("is-open");
    }
}

fn render_all(shell: &AdminShell, state_rc: &Rc<RefCell<JamState>>) {
    dom::set_title(&shell.i18n.t("admin.jam.pageTitle"));
    shell.i18n.apply_static_translations();

    let (items, date_filter, branch_filter, cal_year, cal_month) = {
        let st = state_rc.borrow();
        (
            st.items.clone(),
            st.date_filter.clone(),
            st.branch_filter.clone(),
            st.cal_year,
            st.cal_month,
        )
    };

    if let Some(lbl) = dom::by_id("cal-filter-label") {
        let txt = if date_filter.is_empty() {
            shell.i18n.t("admin.jam.allDates")
        } else {
            shell.i18n.t_vars("admin.jam.filterDateLabel", &[("date", &date_filter)])
        };
        lbl.set_text_content(Some(&txt));
    }

    // Mini Calendar
    if let Some(m_el) = dom::by_id("mini-cal-month") {
        m_el.set_text_content(Some(&month_title(cal_year, cal_month, shell.i18n.lang())));
    }
    if let Some(grid) = dom::by_id("mini-cal-grid") {
        grid.set_inner_html("");
        let day_names = match shell.i18n.lang() {
            Lang::En => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
            Lang::Id => ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"],
        };
        for dn in day_names {
            if let Ok(el) = dom::create_el("div", "mini-cal-day-name", Some(dn)) {
                let _ = grid.append_child(&el);
            }
        }

        let shift_dates: HashSet<String> = items.iter().map(|s| s.date.clone()).collect();
        let today = storage::iso_date_offset(0);
        let first_wd = first_weekday_of_month(cal_year, cal_month);
        let total_days = days_in_month(cal_year, cal_month);

        for _ in 0..first_wd {
            if let Ok(empty) = dom::create_el("div", "", None) {
                let _ = grid.append_child(&empty);
            }
        }

        for day in 1..=total_days {
            let ymd = format!("{cal_year:04}-{:02}-{day:02}", cal_month + 1);
            let mut cls = "mini-cal-cell".to_string();
            if ymd == today {
                cls.push_str(" is-today");
            }
            if ymd == date_filter {
                cls.push_str(" is-selected");
            }
            if let Ok(btn) = dom::create_el("button", &cls, Some(&day.to_string())) {
                dom::set_attr(&btn, "type", "button");
                dom::set_attr(&btn, "data-cal-day", &ymd);
                dom::set_attr(&btn, "aria-label", &ymd);
                if shift_dates.contains(&ymd) {
                    if let Ok(dot) = dom::create_el("span", "mini-cal-dot", None) {
                        dom::set_attr(&dot, "aria-hidden", "true");
                        let _ = btn.append_child(&dot);
                    }
                }
                let sh = shell.clone();
                let st = Rc::clone(state_rc);
                let ymd_c = ymd;
                dom::add_listener(&btn, "click", move |_: Event| {
                    {
                        let mut s = st.borrow_mut();
                        if s.date_filter == ymd_c {
                            s.date_filter.clear();
                            bridge::clear_date_picker("#shift-date-filter");
                        } else {
                            s.date_filter = ymd_c.clone();
                            bridge::set_date_picker_value("#shift-date-filter", &ymd_c);
                        }
                    }
                    render_all(&sh, &st);
                });
                let _ = grid.append_child(&btn);
            }
        }
    }

    // Shift Table
    let Some(tbody) = dom::by_id("shift-tbody") else {
        return;
    };
    tbody.set_inner_html("");

    let filtered: Vec<&Schedule> = items
        .iter()
        .filter(|s| {
            if !date_filter.is_empty() && s.date != date_filter {
                return false;
            }
            if !branch_filter.is_empty() && s.branch != branch_filter {
                return false;
            }
            true
        })
        .collect();

    if filtered.is_empty() {
        if let Ok(tr) = dom::create_el("tr", "", None) {
            if let Ok(td) = dom::create_el("td", "empty-state", Some(&shell.i18n.t("admin.jam.empty"))) {
                dom::set_attr(&td, "colspan", "8");
                let _ = tr.append_child(&td);
            }
            let _ = tbody.append_child(&tr);
        }
        return;
    }

    for s in filtered {
        let Ok(tr) = dom::create_el("tr", "", None) else { continue };
        let _ = tr.append_child(&dom::create_el("td", "tabular-nums", Some(&s.date)).unwrap());
        if let Ok(td_sh) = dom::create_el("td", "", None) {
            let _ = td_sh.append_child(
                &dom::create_el("span", "badge badge-info", Some(&shift_display(&s.shift, shell))).unwrap(),
            );
            let _ = tr.append_child(&td_sh);
        }
        let _ = tr.append_child(
            &dom::create_el("td", "tabular-nums", Some(&format!("{} - {}", s.start_time, s.end_time))).unwrap(),
        );
        let dur_lbl = shell.i18n.t_vars(
            "admin.jam.durationHours",
            &[("hours", &format!("{}", s.duration_hours))],
        );
        let _ = tr.append_child(&dom::create_el("td", "tabular-nums", Some(&dur_lbl)).unwrap());
        let _ = tr.append_child(&dom::create_el("td", "", Some(&s.staff)).unwrap());
        let _ = tr.append_child(&dom::create_el("td", "", Some(&s.branch)).unwrap());

        if let Ok(td_tg) = dom::create_el("td", "", None) {
            if let Ok(chk) = dom::create_el("input", "toggle-input", None) {
                dom::set_attr(&chk, "type", "checkbox");
                dom::set_attr(&chk, "data-toggle", &s.id);
                dom::set_attr(&chk, "aria-label", &shell.i18n.t("admin.jam.toggleAria"));
                if let Ok(inp) = chk.clone().dyn_into::<web_sys::HtmlInputElement>() {
                    inp.set_checked(s.active);
                }
                let sh = shell.clone();
                let st = Rc::clone(state_rc);
                let id_c = s.id.clone();
                dom::add_listener(&chk, "change", move |e: Event| {
                    let next_active = e
                        .target()
                        .and_then(|t| t.dyn_into::<web_sys::HtmlInputElement>().ok())
                        .map(|i| i.checked())
                        .unwrap_or(false);
                    let sh_c = sh.clone();
                    let st_c = Rc::clone(&st);
                    let id_in = id_c.clone();
                    spawn_local(async move {
                        match api::update_schedule(&id_in, json!({ "active": next_active })).await {
                            Ok(updated) => {
                                if let Some(x) = st_c.borrow_mut().items.iter_mut().find(|r| r.id == updated.id) {
                                    *x = updated;
                                }
                                render_all(&sh_c, &st_c);
                            }
                            Err(err) => toast::show_toast(&err.message, "error"),
                        }
                    });
                });
                let _ = td_tg.append_child(&chk);
            }
            let _ = tr.append_child(&td_tg);
        }

        if let Ok(td_act) = dom::create_el("td", "", None) {
            if let Ok(wrap) = dom::create_el("div", "flex gap-2", None) {
                if let Ok(edit_btn) = dom::create_el("button", "btn btn-ghost btn-sm", Some(&shell.i18n.t("admin.edit"))) {
                    dom::set_attr(&edit_btn, "type", "button");
                    dom::set_attr(&edit_btn, "data-edit", &s.id);
                    let sh = shell.clone();
                    let s_clone = s.clone();
                    dom::add_listener(&edit_btn, "click", move |_: Event| open_modal(&sh, Some(&s_clone)));
                    let _ = wrap.append_child(&edit_btn);
                }
                if let Ok(del_btn) = dom::create_el("button", "btn btn-danger btn-sm", Some(&shell.i18n.t("admin.delete"))) {
                    dom::set_attr(&del_btn, "type", "button");
                    dom::set_attr(&del_btn, "data-del", &s.id);
                    let sh = shell.clone();
                    let st = Rc::clone(state_rc);
                    let id_c = s.id.clone();
                    let msg = sh.i18n.t_vars(
                        "admin.jam.deleteConfirm",
                        &[("staff", &s.staff), ("date", &s.date)],
                    );
                    dom::add_listener(&del_btn, "click", move |_: Event| {
                        let sh_c = sh.clone();
                        let st_c = Rc::clone(&st);
                        let id_in = id_c.clone();
                        toast::open_confirm_modal(&sh.i18n, &msg, move || {
                            spawn_local(async move {
                                match api::delete_schedule(&id_in).await {
                                    Ok(()) => {
                                        st_c.borrow_mut().items.retain(|x| x.id != id_in);
                                        toast::show_toast(&sh_c.i18n.t("admin.toastSuccessDeleted"), "success");
                                        render_all(&sh_c, &st_c);
                                    }
                                    Err(err) => toast::show_toast(&err.message, "error"),
                                }
                            });
                        });
                    });
                    let _ = wrap.append_child(&del_btn);
                }
                let _ = td_act.append_child(&wrap);
            }
            let _ = tr.append_child(&td_act);
        }

        let _ = tbody.append_child(&tr);
    }
}

pub fn boot() {
    let Some(shell) = AdminShell::init("jam") else {
        return;
    };
    let now = js_sys::Date::new_0();
    let state = Rc::new(RefCell::new(JamState {
        items: Vec::new(),
        date_filter: String::new(),
        branch_filter: String::new(),
        cal_year: now.get_full_year() as i32,
        cal_month: now.get_month() as i32,
    }));

    dom::set_title(&shell.i18n.t("admin.jam.pageTitle"));
    shell.i18n.apply_static_translations();

    let sh_l = shell.clone();
    let st_l = Rc::clone(&state);
    shell.i18n.on_change(move |_| render_all(&sh_l, &st_l));

    // Flatpickr date pickers
    {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        let cb = Closure::wrap(Box::new(move |date_str: String| {
            st.borrow_mut().date_filter = date_str;
            render_all(&sh, &st);
        }) as Box<dyn FnMut(String)>);
        bridge::init_date_picker(
            "#shift-date-filter",
            r#"{"dateFormat":"Y-m-d","allowInput":true}"#,
            cb.as_ref().unchecked_ref(),
        );
        cb.forget();
    }
    {
        let cb = Closure::wrap(Box::new(move |_date_str: String| {}) as Box<dyn FnMut(String)>);
        bridge::init_date_picker(
            "#shift-date",
            r#"{"dateFormat":"Y-m-d","allowInput":true}"#,
            cb.as_ref().unchecked_ref(),
        );
        cb.forget();
    }

    if let Some(el) = dom::by_id("cal-prev") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "click", move |_: Event| {
            let mut s = st.borrow_mut();
            s.cal_month -= 1;
            if s.cal_month < 0 {
                s.cal_month = 11;
                s.cal_year -= 1;
            }
            drop(s);
            render_all(&sh, &st);
        });
    }
    if let Some(el) = dom::by_id("cal-next") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "click", move |_: Event| {
            let mut s = st.borrow_mut();
            s.cal_month += 1;
            if s.cal_month > 11 {
                s.cal_month = 0;
                s.cal_year += 1;
            }
            drop(s);
            render_all(&sh, &st);
        });
    }
    if let Some(el) = dom::by_id("cal-clear-filter") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "click", move |_: Event| {
            st.borrow_mut().date_filter.clear();
            bridge::clear_date_picker("#shift-date-filter");
            if let Some(i) = dom::input_by_id("shift-date-filter") {
                i.set_value("");
            }
            render_all(&sh, &st);
        });
    }

    if let Some(el) = dom::select_by_id("shift-branch-filter") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok()).map(|i| i.value()).unwrap_or_default();
            st.borrow_mut().branch_filter = val;
            render_all(&sh, &st);
        });
    }

    if let Some(btn) = dom::by_id("add-shift-btn") {
        let sh = shell.clone();
        dom::add_listener(&btn, "click", move |_: Event| open_modal(&sh, None));
    }
    if let Some(btn) = dom::by_id("close-shift-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    if let Some(btn) = dom::by_id("cancel-shift-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    toast::attach_modal_dismiss("shift-modal-backdrop", close_modal);

    if let Some(form) = dom::by_id("shift-form") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&form, "submit", move |e: Event| {
            e.prevent_default();
            let id = dom::input_by_id("shift-id").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let date = dom::input_by_id("shift-date").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let shift = dom::select_by_id("shift-name").map(|i| i.value()).unwrap_or_else(|| "Pagi".to_string());
            let start_time = dom::input_by_id("shift-start").map(|i| i.value()).unwrap_or_else(|| "09:00".to_string());
            let end_time = dom::input_by_id("shift-end").map(|i| i.value()).unwrap_or_else(|| "15:00".to_string());
            let duration_hours = dom::input_by_id("shift-duration").and_then(|i| i.value().parse::<f64>().ok()).unwrap_or(6.0);
            let branch = dom::select_by_id("shift-branch").map(|i| i.value()).unwrap_or_else(|| "LessFille 1 – Colomadu".to_string());
            let staff = dom::input_by_id("shift-staff").map(|i| i.value().trim().to_string()).unwrap_or_default();

            if date.is_empty() || staff.is_empty() {
                toast::show_toast(&sh.i18n.t("admin.jam.validationRequired"), "error");
                return;
            }
            let payload = json!({
                "date": date,
                "shift": shift,
                "start_time": start_time,
                "end_time": end_time,
                "duration_hours": duration_hours,
                "branch": branch,
                "staff": staff,
                "active": true,
            });
            let sh_c = sh.clone();
            let st_c = Rc::clone(&st);
            spawn_local(async move {
                let res = if id.is_empty() {
                    api::create_schedule(payload).await
                } else {
                    api::update_schedule(&id, payload).await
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
        match api::get_schedules(false).await {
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
