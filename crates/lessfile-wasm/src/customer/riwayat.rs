use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::Transaction;
use wasm_bindgen::JsValue;
use wasm_bindgen_futures::spawn_local;
use web_sys::Event;

use crate::api;
use crate::customer::account;
use crate::customer::bridge::mount_maintenance_banner;
use crate::dom;
use crate::i18n::I18nState;
use crate::storage;
use crate::theme::ThemeState;

struct RiwayatState {
    transactions: Vec<Transaction>,
    email_filter: String,
}

#[derive(Clone)]
struct RiwayatCtx {
    state: Rc<RefCell<RiwayatState>>,
    i18n: I18nState,
    theme: ThemeState,
}

fn status_badge_class(status: &str) -> &'static str {
    let s = status.trim().to_ascii_lowercase();
    if s == "selesai" || s == "completed" {
        "ax-badge ax-badge-success"
    } else if s == "batal" || s == "cancelled" {
        "ax-badge ax-badge-primary"
    } else {
        "ax-badge ax-badge-soft"
    }
}

fn render_history(ctx: &RiwayatCtx) {
    dom::set_title(&ctx.i18n.t("meta.historyTitle"));
    ctx.i18n.apply_static_translations();
    ctx.theme.sync_buttons(&ctx.i18n);

    let Some(tbody) = dom::by_id("history-tbody") else {
        return;
    };
    let Some(table_wrap) = dom::html_by_id("history-table-wrap") else {
        return;
    };
    let Some(empty_el) = dom::html_by_id("history-empty") else {
        return;
    };

    let st = ctx.state.borrow();
    let filter = st.email_filter.trim().to_ascii_lowercase();
    let filtered: Vec<&Transaction> = st
        .transactions
        .iter()
        .filter(|tx| {
            let t_type = if tx.tx_type.trim().is_empty() {
                "IN"
            } else {
                tx.tx_type.trim()
            };
            if t_type.eq_ignore_ascii_case("OUT") {
                return false;
            }
            if filter.is_empty() {
                return true;
            }
            tx.user_email.to_ascii_lowercase().contains(&filter)
                || tx.user_name.to_ascii_lowercase().contains(&filter)
        })
        .collect();

    tbody.set_inner_html("");
    if filtered.is_empty() {
        table_wrap.set_hidden(true);
        empty_el.set_hidden(false);
        return;
    }

    table_wrap.set_hidden(false);
    empty_el.set_hidden(true);

    for tx in filtered {
        let Ok(tr) = dom::create_el("tr", "hover:bg-bg-muted/50 transition-colors", None) else {
            continue;
        };
        let id_str = if tx.id.is_empty() { "-" } else { &tx.id };
        if let Ok(td) = dom::create_el(
            "td",
            "py-3 pr-3 font-bold text-text-primary whitespace-nowrap",
            Some(id_str),
        ) {
            let _ = tr.append_child(&td);
        }

        let date_str = storage::format_datetime_locale(&tx.timestamp, ctx.i18n.lang());
        if let Ok(td) = dom::create_el(
            "td",
            "py-3 px-3 text-text-secondary whitespace-nowrap",
            Some(&date_str),
        ) {
            let _ = tr.append_child(&td);
        }

        if let Ok(desc_td) = dom::create_el("td", "py-3 px-3 text-text-primary min-w-[200px]", None) {
            let desc_str = if tx.description.is_empty() {
                "-"
            } else {
                &tx.description
            };
            if let Ok(d) = dom::create_el("div", "font-bold break-words", Some(desc_str)) {
                let _ = desc_td.append_child(&d);
            }
            let sub_parts: Vec<&str> = [tx.user_name.as_str(), tx.user_email.as_str()]
                .into_iter()
                .filter(|s| !s.trim().is_empty())
                .collect();
            if !sub_parts.is_empty() {
                if let Ok(s) = dom::create_el(
                    "div",
                    "text-[11px] text-text-secondary",
                    Some(&sub_parts.join(" · ")),
                ) {
                    let _ = desc_td.append_child(&s);
                }
            }
            let _ = tr.append_child(&desc_td);
        }

        let branch_str = if tx.branch.is_empty() { "-" } else { &tx.branch };
        if let Ok(td) = dom::create_el("td", "py-3 px-3 text-text-secondary", Some(branch_str)) {
            let _ = tr.append_child(&td);
        }

        if let Ok(td) = dom::create_el(
            "td",
            "py-3 px-3 text-right font-extrabold text-text-accent tabular-nums whitespace-nowrap",
            Some(&ctx.i18n.format_idr(tx.amount)),
        ) {
            let _ = tr.append_child(&td);
        }

        if let Ok(status_td) = dom::create_el("td", "py-3 pl-3 text-right whitespace-nowrap", None) {
            let status_txt = if tx.status.trim().is_empty() {
                "Proses"
            } else {
                tx.status.trim()
            };
            if let Ok(badge) = dom::create_el("span", status_badge_class(status_txt), Some(status_txt)) {
                let _ = status_td.append_child(&badge);
            }
            let _ = tr.append_child(&status_td);
        }

        let _ = tbody.append_child(&tr);
    }
}

pub async fn boot(_base_path: String) {
    let i18n = I18nState::new_customer();
    let theme = ThemeState::new_customer();

    i18n.mount_toggle("#lang-toggle");
    theme.mount_toggle("[data-theme-toggle]", &i18n);
    i18n.apply_static_translations();
    theme.sync_buttons(&i18n);

    let acct = account::mount_account_controls(i18n.clone(), "../".to_string());
    let saved = storage::get_saved_user_profile();
    let session_email = storage::get_customer_session()
        .map(|s| s.user.email)
        .unwrap_or_default();
    let prefill_email = if !session_email.is_empty() {
        session_email
    } else {
        saved.email
    };
    let email_input = dom::input_by_id("history-email-input");
    let mut initial_filter = String::new();
    if let Some(ref inp) = email_input {
        if !prefill_email.is_empty() {
            inp.set_value(&prefill_email);
            initial_filter = prefill_email;
        }
    }

    let ctx = RiwayatCtx {
        state: Rc::new(RefCell::new(RiwayatState {
            transactions: Vec::new(),
            email_filter: initial_filter,
        })),
        i18n: i18n.clone(),
        theme: theme.clone(),
    };

    {
        let ctx_a = ctx.clone();
        let inp_a = email_input.clone();
        acct.on_change(move || {
            if let Some(sess) = storage::get_customer_session() {
                let mut st = ctx_a.state.borrow_mut();
                if st.email_filter.is_empty() {
                    st.email_filter = sess.user.email.clone();
                    if let Some(ref inp) = inp_a {
                        inp.set_value(&sess.user.email);
                    }
                    drop(st);
                    render_history(&ctx_a);
                }
            }
        });
    }

    if let Some(form) = dom::by_id("history-filter-form") {
        let ctx_c = ctx.clone();
        let inp_c = email_input.clone();
        dom::add_listener(&form, "submit", move |event: Event| {
            event.prevent_default();
            let val = inp_c
                .as_ref()
                .map(|i| i.value().trim().to_string())
                .unwrap_or_default();
            ctx_c.state.borrow_mut().email_filter = val;
            render_history(&ctx_c);
        });
    }

    if let Some(reset_btn) = dom::by_id("history-reset-btn") {
        let ctx_c = ctx.clone();
        let inp_c = email_input.clone();
        dom::add_listener(&reset_btn, "click", move |_: Event| {
            if let Some(ref i) = inp_c {
                i.set_value("");
            }
            ctx_c.state.borrow_mut().email_filter.clear();
            render_history(&ctx_c);
        });
    }

    {
        let ctx_c = ctx.clone();
        i18n.on_change(move |_| {
            render_history(&ctx_c);
            let i18n_m = ctx_c.i18n.clone();
            spawn_local(async move {
                mount_maintenance_banner(&i18n_m).await;
            });
        });
    }

    match api::get_transactions(false).await {
        Ok(txs) => {
            ctx.state.borrow_mut().transactions = txs;
        }
        Err(err) => {
            web_sys::console::error_1(&JsValue::from_str(&err.message));
            ctx.state.borrow_mut().transactions.clear();
        }
    }
    render_history(&ctx);
    mount_maintenance_banner(&ctx.i18n).await;
}
