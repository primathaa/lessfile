use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::{Announcement, SavedAddress};
use lessfile_core::whatsapp::{
    build_whatsapp_url, format_whatsapp_message, normalize_wa_number, WhatsAppOrder,
    WhatsAppOrderItem,
};
use wasm_bindgen::JsCast;
use wasm_bindgen::JsValue;
use wasm_bindgen_futures::spawn_local;
use web_sys::{Event, HtmlAnchorElement, HtmlButtonElement, HtmlImageElement, HtmlInputElement};

use crate::api;
use crate::bridge;
use crate::customer::account::{self, AccountWidget};
use crate::customer::bridge::{
    mount_maintenance_banner, record_customer_order, RecordOrderInput, RecordOrderOutcome,
};
use crate::customer::cart_store::{CartItem, CartStore};
use crate::customer::data::{bind_menu_image, load_business_and_branches, BusinessAndBranches};
use crate::dom;
use crate::i18n::I18nState;
use crate::storage;
use crate::theme::ThemeState;

struct CartState {
    base_path: String,
    data: Option<BusinessAndBranches>,
    applied_voucher: Option<Announcement>,
}

#[derive(Clone)]
struct CartCtx {
    state: Rc<RefCell<CartState>>,
    i18n: I18nState,
    theme: ThemeState,
    cart: CartStore,
    acct: AccountWidget,
}

struct OrderPayload {
    branch_val: String,
    customer_name: String,
    customer_email: String,
    delivery_address: String,
    order_type_key: String,
    payment_key: String,
    general_notes: String,
    items: Vec<CartItem>,
    subtotal: i64,
    discount_idr: i64,
    total_idr: i64,
    wa_text: String,
}

fn set_feedback(message: &str, kind: &str) {
    let Some(box_el) = dom::html_by_id("form-feedback") else {
        return;
    };
    if message.is_empty() {
        box_el.set_hidden(true);
        box_el.set_text_content(Some(""));
        box_el.set_class_name(
            "rounded-[var(--radius-element)] border px-3 py-2.5 text-xs font-semibold",
        );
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

fn update_branch_address_preview(ctx: &CartCtx) {
    let Some(select) = dom::select_by_id("branch-select") else {
        return;
    };
    let Some(preview) = dom::html_by_id("branch-address-preview") else {
        return;
    };
    let st = ctx.state.borrow();
    let Some(ref data) = st.data else {
        return;
    };
    let val = select.value();
    if let Some(selected) = data.branches.iter().find(|b| b.name == val) {
        if !selected.address.is_empty() {
            preview.set_hidden(false);
            preview.set_text_content(Some(&selected.address));
            return;
        }
    }
    preview.set_hidden(true);
    preview.set_text_content(Some(""));
}

fn populate_branches(ctx: &CartCtx) {
    let Some(select) = dom::select_by_id("branch-select") else {
        return;
    };
    {
        let st = ctx.state.borrow();
        let Some(ref data) = st.data else {
            return;
        };
        let previous = select.value();
        select.set_inner_html("");

        if let Ok(ph) = dom::create_el("option", "", Some(&ctx.i18n.t("cart.branchPlaceholder"))) {
            dom::set_attr(&ph, "value", "");
            let _ = select.append_child(&ph);
        }

        for branch in &data.branches {
            if let Ok(opt) = dom::create_el("option", "", Some(&branch.name)) {
                dom::set_attr(&opt, "value", &branch.name);
                let _ = select.append_child(&opt);
            }
        }

        if !previous.is_empty() {
            select.set_value(&previous);
        }
    }
    update_branch_address_preview(ctx);
}

fn set_btn_disabled(id: &str, disabled: bool) {
    if let Some(el) = dom::by_id(id) {
        if let Ok(btn) = el.dyn_into::<HtmlButtonElement>() {
            btn.set_disabled(disabled);
        }
    }
}

fn set_voucher_feedback(message: &str, ok: bool) {
    let Some(el) = dom::html_by_id("voucher-feedback") else {
        return;
    };
    if message.is_empty() {
        el.set_hidden(true);
        el.set_text_content(Some(""));
        return;
    }
    el.set_hidden(false);
    el.set_text_content(Some(message));
    el.set_class_name(if ok {
        "lf-feedback is-success"
    } else {
        "lf-feedback"
    });
}

fn compute_active_discount(ctx: &CartCtx, subtotal: i64) -> (Option<String>, i64) {
    let maybe_ann = ctx.state.borrow().applied_voucher.clone();
    let Some(ann) = maybe_ann else {
        return (None, 0);
    };
    let user = storage::get_customer_session().map(|s| s.user);
    let today = storage::iso_date_offset(0);
    match ann.compute_discount(subtotal, user.as_ref(), &today) {
        Ok(disc) if disc > 0 => (Some(ann.voucher_code), disc),
        _ => (None, 0),
    }
}

fn render_saved_addresses_picker(ctx: &CartCtx) {
    let Some(wrap) = dom::html_by_id("saved-address-wrap") else {
        return;
    };
    let Some(sel) = dom::select_by_id("saved-address-select") else {
        return;
    };
    let addrs: Vec<SavedAddress> = storage::get_customer_session()
        .map(|s| s.user.saved_addresses)
        .unwrap_or_default();
    if addrs.is_empty() {
        wrap.set_hidden(true);
        sel.set_inner_html("");
        return;
    }
    wrap.set_hidden(false);
    let prev = sel.value();
    sel.set_inner_html("");
    if let Ok(ph) = dom::create_el("option", "", Some(&ctx.i18n.t("cart.savedAddressPlaceholder"))) {
        dom::set_attr(&ph, "value", "");
        let _ = sel.append_child(&ph);
    }
    for addr in &addrs {
        let label = if addr.label.is_empty() {
            addr.address.clone()
        } else {
            format!("{} — {}", addr.label, addr.address)
        };
        if let Ok(opt) = dom::create_el("option", "", Some(&label)) {
            dom::set_attr(&opt, "value", &addr.id);
            let _ = sel.append_child(&opt);
        }
    }
    if !prev.is_empty() && addrs.iter().any(|a| a.id == prev) {
        sel.set_value(&prev);
    } else if let Some(def) = addrs.iter().find(|a| a.is_default) {
        sel.set_value(&def.id);
    }
}

fn apply_selected_saved_address(ctx: &CartCtx, addr_id: &str) {
    let Some(session) = storage::get_customer_session() else {
        return;
    };
    let Some(addr) = session.user.saved_addresses.iter().find(|a| a.id == addr_id) else {
        return;
    };
    if let Some(da) = dom::textarea_by_id("delivery-address") {
        da.set_value(&addr.address);
    }
    if !addr.recipient.is_empty() {
        if let Some(name_el) = dom::input_by_id("customer-name") {
            name_el.set_value(&addr.recipient);
        }
    }
    if !addr.branch.is_empty() {
        let exists = ctx
            .state
            .borrow()
            .data
            .as_ref()
            .map(|d| d.branches.iter().any(|b| b.name == addr.branch))
            .unwrap_or(false);
        if exists {
            if let Some(b_el) = dom::select_by_id("branch-select") {
                b_el.set_value(&addr.branch);
                update_branch_address_preview(ctx);
            }
        }
    }
}

async fn apply_voucher_code(ctx: CartCtx, raw_code: String, silent_if_empty: bool) {
    let code = raw_code.trim().to_ascii_uppercase();
    if code.is_empty() {
        ctx.state.borrow_mut().applied_voucher = None;
        storage::set_active_voucher_code("");
        if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
            rm.set_hidden(true);
        }
        if silent_if_empty {
            set_voucher_feedback("", false);
        } else {
            set_voucher_feedback(&ctx.i18n.t("voucher.notFound"), false);
        }
        render_cart_items(&ctx);
        return;
    }

    let list = api::get_announcements(false)
        .await
        .unwrap_or_else(|_| ctx.acct.eligible_announcements());
    let Some(found) = list
        .into_iter()
        .find(|a| a.voucher_code.trim().eq_ignore_ascii_case(&code))
    else {
        ctx.state.borrow_mut().applied_voucher = None;
        storage::set_active_voucher_code("");
        if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
            rm.set_hidden(true);
        }
        set_voucher_feedback(&ctx.i18n.t("voucher.notFound"), false);
        render_cart_items(&ctx);
        return;
    };

    let subtotal = ctx.cart.get_totals().subtotal;
    let user = storage::get_customer_session().map(|s| s.user);
    let today = storage::iso_date_offset(0);
    match found.compute_discount(subtotal, user.as_ref(), &today) {
        Ok(disc) => {
            if let Some(inp) = dom::input_by_id("voucher-code-input") {
                inp.set_value(&found.voucher_code);
            }
            if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
                rm.set_hidden(false);
            }
            storage::set_active_voucher_code(&found.voucher_code);
            let msg = ctx.i18n.t_vars(
                "voucher.applied",
                &[
                    ("code", &found.voucher_code),
                    ("discount", &ctx.i18n.format_idr(disc)),
                ],
            );
            ctx.state.borrow_mut().applied_voucher = Some(found);
            set_voucher_feedback(&msg, true);
        }
        Err("expired") => {
            ctx.state.borrow_mut().applied_voucher = None;
            storage::set_active_voucher_code("");
            if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
                rm.set_hidden(true);
            }
            set_voucher_feedback(&ctx.i18n.t("voucher.expired"), false);
        }
        Err("not_eligible") => {
            ctx.state.borrow_mut().applied_voucher = None;
            storage::set_active_voucher_code("");
            if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
                rm.set_hidden(true);
            }
            set_voucher_feedback(&ctx.i18n.t("voucher.notEligible"), false);
        }
        Err("min_order") => {
            // Keep selected voucher saved so it auto-applies cleanly once cart hits min_order.
            ctx.state.borrow_mut().applied_voucher = Some(found.clone());
            storage::set_active_voucher_code(&found.voucher_code);
            if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
                rm.set_hidden(false);
            }
            let msg = ctx.i18n.t_vars(
                "voucher.minOrder",
                &[
                    ("min", &ctx.i18n.format_idr(found.min_order)),
                    ("code", &found.voucher_code),
                ],
            );
            set_voucher_feedback(&msg, false);
        }
        Err(_) => {
            ctx.state.borrow_mut().applied_voucher = None;
            storage::set_active_voucher_code("");
            if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
                rm.set_hidden(true);
            }
            set_voucher_feedback(&ctx.i18n.t("voucher.notFound"), false);
        }
    }
    render_cart_items(&ctx);
}

fn render_cart_items(ctx: &CartCtx) {
    let Some(container) = dom::by_id("cart-items-container") else {
        return;
    };
    let clear_btn = dom::html_by_id("clear-cart-btn");
    let items = ctx.cart.get_items();
    let totals = ctx.cart.get_totals();
    let (_, discount) = compute_active_discount(ctx, totals.subtotal);
    let final_total = (totals.subtotal - discount).max(0);

    if let Some(el) = dom::by_id("summary-count") {
        el.set_text_content(Some(&totals.total_items.to_string()));
    }
    if let Some(el) = dom::by_id("summary-subtotal") {
        el.set_text_content(Some(&ctx.i18n.format_idr(totals.subtotal)));
    }
    if let Some(row) = dom::html_by_id("summary-discount-row") {
        row.set_hidden(discount <= 0);
    }
    if let Some(el) = dom::by_id("summary-discount") {
        el.set_text_content(Some(&format!("-{}", ctx.i18n.format_idr(discount))));
    }
    if let Some(el) = dom::by_id("summary-total") {
        el.set_text_content(Some(&ctx.i18n.format_idr(final_total)));
    }

    container.set_inner_html("");
    if items.is_empty() {
        if let Some(ref btn) = clear_btn {
            btn.set_hidden(true);
        }
        set_btn_disabled("whatsapp-submit-btn", true);
        set_btn_disabled("record-only-btn", true);
        set_btn_disabled("copy-summary-btn", true);

        if let Ok(empty) = dom::create_el("div", "flex flex-col items-center py-9 px-4 text-center", None) {
            if let Ok(h3) = dom::create_el(
                "h3",
                "mb-1.5 text-base font-extrabold text-text-primary",
                Some(&ctx.i18n.t("cart.emptyTitle")),
            ) {
                let _ = empty.append_child(&h3);
            }
            if let Ok(p) = dom::create_el(
                "p",
                "mb-5 max-w-sm text-xs sm:text-sm leading-relaxed text-text-secondary",
                Some(&ctx.i18n.t("cart.emptyText")),
            ) {
                let _ = empty.append_child(&p);
            }
            if let Ok(link) = dom::create_el("a", "ax-btn ax-btn-primary px-5", Some(&ctx.i18n.t("cart.browseMenu"))) {
                if let Ok(a) = link.clone().dyn_into::<HtmlAnchorElement>() {
                    a.set_href("../#menu");
                }
                let _ = empty.append_child(&link);
            }
            let _ = container.append_child(&empty);
        }
        return;
    }

    if let Some(ref btn) = clear_btn {
        btn.set_hidden(false);
    }
    set_btn_disabled("whatsapp-submit-btn", false);
    set_btn_disabled("record-only-btn", false);
    set_btn_disabled("copy-summary-btn", false);

    let Ok(list) = dom::create_el("div", "divide-y divide-border-subtle", None) else {
        return;
    };
    let (base_path, mode) = {
        let st = ctx.state.borrow();
        (
            st.base_path.clone(),
            st.data
                .as_ref()
                .map(|d| d.mode.clone())
                .unwrap_or_else(|| "static".to_string()),
        )
    };

    for (idx, item) in items.iter().enumerate() {
        let idx_str = idx.to_string();
        let Ok(row) = dom::create_el("article", "flex flex-col gap-2.5 py-3.5 first:pt-0 last:pb-0", None) else {
            continue;
        };

        if let Ok(top_row) = dom::create_el("div", "flex items-start gap-3", None) {
            if let Ok(thumb_wrap) = dom::create_el("div", "ax-card-media h-16 w-16 shrink-0", None) {
                if let Ok(img_el) = dom::create_el("img", "menu-img h-full w-full object-cover", None) {
                    if let Ok(img) = img_el.clone().dyn_into::<HtmlImageElement>() {
                        img.set_alt(&ctx.i18n.tx(&item.item_name));
                        bind_menu_image(&img, &item.menu_code, &base_path, &mode);
                    }
                    let _ = thumb_wrap.append_child(&img_el);
                }
                let _ = top_row.append_child(&thumb_wrap);
            }

            if let Ok(info) = dom::create_el("div", "min-w-0 flex-1", None) {
                if let Ok(h3) = dom::create_el(
                    "h3",
                    "text-xs sm:text-sm font-extrabold leading-snug text-text-primary break-words",
                    Some(&ctx.i18n.tx(&item.item_name)),
                ) {
                    let _ = info.append_child(&h3);
                }
                let mut meta_parts = vec![
                    format!("{} {}", ctx.i18n.t("menu.codePrefix"), item.menu_code),
                    ctx.i18n.tx(&item.category_name),
                ];
                if !item.variant_name.is_empty() && item.variant_name != "Regular" {
                    meta_parts.push(ctx.i18n.tx(&item.variant_name));
                }
                if item.upgrade_combo {
                    meta_parts.push(ctx.i18n.t("menu.upgradeShort"));
                }
                meta_parts.push(ctx.i18n.format_idr(item.unit_price));
                if let Ok(meta_el) = dom::create_el(
                    "div",
                    "mt-0.5 text-[11px] sm:text-xs text-text-secondary leading-relaxed break-words",
                    Some(&meta_parts.join(" · ")),
                ) {
                    let _ = info.append_child(&meta_el);
                }
                let _ = top_row.append_child(&info);
            }

            if let Ok(rem_btn) = dom::create_el(
                "button",
                "ax-btn ax-btn-outline min-h-[34px] shrink-0 px-2.5 py-1 text-xs",
                Some(&ctx.i18n.t("cart.removeItem")),
            ) {
                dom::set_attr(&rem_btn, "type", "button");
                dom::set_attr(&rem_btn, "data-rm", &idx_str);
                let cart_c = ctx.cart.clone();
                let key_c = item.key.clone();
                dom::add_listener(&rem_btn, "click", move |_: Event| {
                    cart_c.remove_item(&key_c);
                });
                let _ = top_row.append_child(&rem_btn);
            }
            let _ = row.append_child(&top_row);
        }

        if let Ok(controls) = dom::create_el("div", "flex items-center justify-between gap-3", None) {
            if let Ok(stepper) = dom::create_el("div", "ax-stepper", None) {
                if let Ok(dec) = dom::create_el("button", "ax-stepper-dec", Some("−")) {
                    dom::set_attr(&dec, "type", "button");
                    dom::set_attr(&dec, "data-dec", &idx_str);
                    dom::set_attr(&dec, "aria-label", "Decrease quantity");
                    let cart_c = ctx.cart.clone();
                    let key_c = item.key.clone();
                    dom::add_listener(&dec, "click", move |_: Event| {
                        cart_c.update_qty(&key_c, -1);
                    });
                    let _ = stepper.append_child(&dec);
                }
                if let Ok(val) = dom::create_el("span", "ax-stepper-val", Some(&item.qty.to_string())) {
                    let _ = stepper.append_child(&val);
                }
                if let Ok(inc) = dom::create_el("button", "ax-stepper-inc", Some("+")) {
                    dom::set_attr(&inc, "type", "button");
                    dom::set_attr(&inc, "data-inc", &idx_str);
                    dom::set_attr(&inc, "aria-label", "Increase quantity");
                    let cart_c = ctx.cart.clone();
                    let key_c = item.key.clone();
                    dom::add_listener(&inc, "click", move |_: Event| {
                        cart_c.update_qty(&key_c, 1);
                    });
                    let _ = stepper.append_child(&inc);
                }
                let _ = controls.append_child(&stepper);
            }

            if let Ok(sub_span) = dom::create_el(
                "span",
                "text-sm sm:text-base font-extrabold text-text-accent tabular-nums",
                Some(&ctx.i18n.format_idr(item.qty.saturating_mul(item.unit_price))),
            ) {
                let _ = controls.append_child(&sub_span);
            }
            let _ = row.append_child(&controls);
        }

        if let Ok(note_el) = dom::create_el("input", "ax-input text-xs py-2 min-h-[38px]", None) {
            if let Ok(inp) = note_el.clone().dyn_into::<HtmlInputElement>() {
                inp.set_type("text");
                dom::set_attr(&inp, "data-note", &idx_str);
                inp.set_value(&item.note);
                inp.set_placeholder(&ctx.i18n.t("cart.itemNotePlaceholder"));
                let cart_c = ctx.cart.clone();
                let key_c = item.key.clone();
                let inp_c = inp.clone();
                dom::add_listener(&inp, "input", move |_: Event| {
                    cart_c.set_note(&key_c, &inp_c.value());
                });
            }
            let _ = row.append_child(&note_el);
        }

        let _ = list.append_child(&row);
    }

    let _ = container.append_child(&list);
}

fn get_validated_order_payload(ctx: &CartCtx) -> Option<OrderPayload> {
    let branch_sel = dom::select_by_id("branch-select")?;
    let name_inp = dom::input_by_id("customer-name")?;
    let branch_val = branch_sel.value().trim().to_string();
    let customer_name = name_inp.value().trim().to_string();
    let customer_email = dom::input_by_id("customer-email")
        .map(|i| i.value().trim().to_string())
        .unwrap_or_default();
    let delivery_address = dom::textarea_by_id("delivery-address")
        .map(|t| t.value().trim().to_string())
        .unwrap_or_default();
    let order_type_key = dom::qs(r#"input[name="orderType"]:checked"#)
        .and_then(|e| e.dyn_into::<HtmlInputElement>().ok())
        .map(|i| i.value())
        .unwrap_or_else(|| "takeAway".to_string());
    let payment_key = dom::qs(r#"input[name="paymentMethod"]:checked"#)
        .and_then(|e| e.dyn_into::<HtmlInputElement>().ok())
        .map(|i| i.value())
        .unwrap_or_else(|| "paymentCash".to_string());
    let general_notes = dom::textarea_by_id("order-notes")
        .map(|t| t.value().trim().to_string())
        .unwrap_or_default();

    if branch_val.is_empty() {
        set_feedback(&ctx.i18n.t("cart.validationBranch"), "error");
        let _ = branch_sel.focus();
        return None;
    }
    if customer_name.is_empty() {
        set_feedback(&ctx.i18n.t("cart.validationName"), "error");
        let _ = name_inp.focus();
        return None;
    }

    set_feedback("", "");
    let items = ctx.cart.get_items();
    let totals = ctx.cart.get_totals();

    let st = ctx.state.borrow();
    let branch_addr = st.data.as_ref().and_then(|d| {
        d.branches
            .iter()
            .find(|b| b.name == branch_val)
            .map(|b| b.address.clone())
    });

    let wa_items: Vec<WhatsAppOrderItem<'_>> = items
        .iter()
        .map(|it| WhatsAppOrderItem {
            item_name: &it.item_name,
            variant_name: &it.variant_name,
            menu_code: &it.menu_code,
            qty: it.qty,
            unit_price: it.unit_price,
            upgrade_combo: it.upgrade_combo,
            note: if it.note.trim().is_empty() {
                None
            } else {
                Some(&it.note)
            },
        })
        .collect();

    let (voucher_code, discount_idr) = compute_active_discount(ctx, totals.subtotal);
    let total_idr = (totals.subtotal - discount_idr).max(0);

    let order = WhatsAppOrder {
        branch_name: &branch_val,
        branch_address: branch_addr.as_deref(),
        customer_name: Some(&customer_name),
        delivery_address: if delivery_address.is_empty() {
            None
        } else {
            Some(&delivery_address)
        },
        order_type_key: &order_type_key,
        payment_method_key: Some(&payment_key),
        items: &wa_items,
        subtotal: totals.subtotal,
        voucher_code: voucher_code.as_deref(),
        discount_idr,
        general_notes: if general_notes.is_empty() {
            None
        } else {
            Some(&general_notes)
        },
    };
    let dict = ctx.i18n.dict_clone();
    let wa_text = format_whatsapp_message(&order, &dict, ctx.i18n.lang());

    Some(OrderPayload {
        branch_val,
        customer_name,
        customer_email,
        delivery_address,
        order_type_key,
        payment_key,
        general_notes,
        items,
        subtotal: totals.subtotal,
        discount_idr,
        total_idr,
        wa_text,
    })
}

fn render_order_success_feedback(ctx: &CartCtx, tx_id: &str, wa_url: &str) {
    let Some(box_el) = dom::html_by_id("form-feedback") else {
        return;
    };
    box_el.set_hidden(false);
    box_el.set_class_name(
        "rounded-[var(--radius-element)] border border-success/40 bg-[var(--color-success-muted)] px-3 py-2.5 text-xs font-semibold text-success",
    );
    box_el.set_inner_html("");
    if let Ok(doc) = dom::document() {
        let id_str = if tx_id.is_empty() { "OK" } else { tx_id };
        let txt = ctx.i18n.t_vars("cart.orderRecorded", &[("id", id_str)]);
        let _ = box_el.append_child(&doc.create_text_node(&txt));

        if let Ok(hist) = dom::create_el("a", "underline font-extrabold", Some(&ctx.i18n.t("cart.viewHistory"))) {
            if let Ok(a) = hist.clone().dyn_into::<HtmlAnchorElement>() {
                a.set_href("../user/riwayat.html");
            }
            let _ = box_el.append_child(&hist);
        }
        if !wa_url.is_empty() {
            let _ = box_el.append_child(&doc.create_text_node(" · "));
            if let Ok(wa) = dom::create_el("a", "underline font-bold", Some(&ctx.i18n.t("contact.chatWa"))) {
                if let Ok(a) = wa.clone().dyn_into::<HtmlAnchorElement>() {
                    a.set_href(wa_url);
                    a.set_target("_blank");
                    a.set_rel("noopener noreferrer");
                }
                let _ = box_el.append_child(&wa);
            }
        }
    }
}

fn prefill_cart_profile(ctx: &CartCtx) {
    let saved = storage::get_saved_user_profile();
    let session_user = storage::get_customer_session().map(|s| s.user);
    let default_addr = session_user.as_ref().and_then(|u| {
        u.saved_addresses
            .iter()
            .find(|a| a.is_default)
            .or_else(|| u.saved_addresses.first())
    });

    let pref_branch = default_addr
        .map(|a| a.branch.clone())
        .filter(|b| !b.is_empty())
        .or_else(|| session_user.as_ref().map(|u| u.branch.clone()).filter(|b| !b.is_empty()))
        .unwrap_or_else(|| saved.branch.clone());
    let pref_name = default_addr
        .map(|a| a.recipient.clone())
        .filter(|n| !n.is_empty())
        .or_else(|| session_user.as_ref().map(|u| u.name.clone()).filter(|n| !n.is_empty()))
        .unwrap_or_else(|| saved.name.clone());
    let pref_email = session_user
        .as_ref()
        .map(|u| u.email.clone())
        .filter(|e| !e.is_empty())
        .unwrap_or_else(|| saved.email.clone());
    let pref_addr = default_addr
        .map(|a| a.address.clone())
        .filter(|a| !a.is_empty())
        .or_else(|| session_user.as_ref().map(|u| u.address.clone()).filter(|a| !a.is_empty()))
        .unwrap_or_else(|| saved.address.clone());

    render_saved_addresses_picker(ctx);

    if let Some(branch_el) = dom::select_by_id("branch-select") {
        if branch_el.value().is_empty() && !pref_branch.is_empty() {
            let exists = ctx
                .state
                .borrow()
                .data
                .as_ref()
                .map(|d| d.branches.iter().any(|b| b.name == pref_branch))
                .unwrap_or(false);
            if exists {
                branch_el.set_value(&pref_branch);
            }
            update_branch_address_preview(ctx);
        }
    }
    if let Some(name_el) = dom::input_by_id("customer-name") {
        if name_el.value().is_empty() && !pref_name.is_empty() {
            name_el.set_value(&pref_name);
        }
    }
    if let Some(email_el) = dom::input_by_id("customer-email") {
        if email_el.value().is_empty() && !pref_email.is_empty() {
            email_el.set_value(&pref_email);
        }
    }
    if let Some(addr_el) = dom::textarea_by_id("delivery-address") {
        if addr_el.value().is_empty() && !pref_addr.is_empty() {
            addr_el.set_value(&pref_addr);
        }
    }
}

fn render_brand(ctx: &CartCtx) {
    dom::set_title(&ctx.i18n.t("meta.cartTitle"));
    let st = ctx.state.borrow();
    let Some(ref data) = st.data else {
        return;
    };
    if let Some(el) = dom::by_id("brand-name-header") {
        el.set_text_content(Some(&data.business.name));
    }
    if let Some(el) = dom::by_id("brand-name-footer") {
        el.set_text_content(Some(&data.business.name));
    }
}

fn render_all(ctx: &CartCtx) {
    ctx.i18n.apply_static_translations();
    ctx.theme.sync_buttons(&ctx.i18n);
    render_brand(ctx);
    populate_branches(ctx);
    render_cart_items(ctx);
}

async fn submit_order(ctx: CartCtx, open_whatsapp: bool) {
    let Some(payload) = get_validated_order_payload(&ctx) else {
        return;
    };
    let wa_raw = {
        let st = ctx.state.borrow();
        let Some(ref data) = st.data else {
            return;
        };
        data.business.contact.whatsapp.clone().unwrap_or_default()
    };
    let wa_num = normalize_wa_number(&wa_raw);
    let _ = wa_num;
    let wa_url = build_whatsapp_url(&wa_raw, &payload.wa_text);

    let notes_with_voucher = {
        let (v_code, disc) = compute_active_discount(&ctx, payload.subtotal);
        if let Some(code) = v_code {
            let tag = format!("[Voucher {code} -{}]", ctx.i18n.format_idr(disc));
            if payload.general_notes.is_empty() {
                tag
            } else {
                format!("{} {tag}", payload.general_notes)
            }
        } else {
            payload.general_notes.clone()
        }
    };
    let _ = payload.discount_idr;

    let rec_res = record_customer_order(RecordOrderInput {
        customer_name: payload.customer_name,
        customer_email: payload.customer_email,
        phone: String::new(),
        address: payload.delivery_address,
        branch: payload.branch_val,
        order_type: payload.order_type_key,
        payment_method: payload.payment_key,
        general_notes: notes_with_voucher,
        items: payload.items,
        subtotal: payload.total_idr,
    })
    .await;

    match rec_res {
        Ok(RecordOrderOutcome::Blocked) => {
            set_feedback(&ctx.i18n.t("cart.orderBlocked"), "error");
        }
        Ok(RecordOrderOutcome::Success { transaction }) => {
            ctx.state.borrow_mut().applied_voucher = None;
            storage::set_active_voucher_code("");
            if let Some(inp) = dom::input_by_id("voucher-code-input") {
                inp.set_value("");
            }
            if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
                rm.set_hidden(true);
            }
            set_voucher_feedback("", false);
            ctx.cart.clear();
            render_order_success_feedback(&ctx, &transaction.id, &wa_url);
            if open_whatsapp {
                dom::open_blank(&wa_url);
            }
        }
        Err(err) => {
            web_sys::console::warn_1(&JsValue::from_str(&err.message));
            set_feedback(&ctx.i18n.t("cart.orderFailed"), "error");
            if open_whatsapp {
                dom::open_blank(&wa_url);
            }
        }
    }
}

pub async fn boot(base_path: String) {
    let i18n = I18nState::new_customer();
    let theme = ThemeState::new_customer();
    let cart = CartStore::new();

    let acct = account::mount_account_controls(i18n.clone(), "../".to_string());
    i18n.mount_toggle("#lang-toggle");
    theme.mount_toggle("[data-theme-toggle]", &i18n);
    i18n.apply_static_translations();
    theme.sync_buttons(&i18n);

    let ctx = CartCtx {
        state: Rc::new(RefCell::new(CartState {
            base_path: base_path.clone(),
            data: None,
            applied_voucher: None,
        })),
        i18n: i18n.clone(),
        theme: theme.clone(),
        cart: cart.clone(),
        acct: acct.clone(),
    };

    {
        let ctx_v = ctx.clone();
        acct.set_voucher_apply_handler(move |code: String| {
            if let Some(inp) = dom::input_by_id("voucher-code-input") {
                inp.set_value(&code);
            }
            let ctx_in = ctx_v.clone();
            spawn_local(async move {
                apply_voucher_code(ctx_in, code, false).await;
            });
        });
    }

    {
        let ctx_a = ctx.clone();
        acct.on_change(move || {
            prefill_cart_profile(&ctx_a);
            let active = storage::get_active_voucher_code();
            if !active.is_empty() && ctx_a.state.borrow().applied_voucher.is_none() {
                let ctx_in = ctx_a.clone();
                spawn_local(async move {
                    apply_voucher_code(ctx_in, active, true).await;
                });
            }
        });
    }

    if let Some(sel_addr) = dom::by_id("saved-address-select") {
        let ctx_c = ctx.clone();
        dom::add_listener(&sel_addr, "change", move |_: Event| {
            let val = dom::select_by_id("saved-address-select")
                .map(|s| s.value())
                .unwrap_or_default();
            if !val.is_empty() {
                apply_selected_saved_address(&ctx_c, &val);
            }
        });
    }

    if let Some(apply_btn) = dom::by_id("apply-voucher-btn") {
        let ctx_c = ctx.clone();
        dom::add_listener(&apply_btn, "click", move |_: Event| {
            let code = dom::input_by_id("voucher-code-input")
                .map(|i| i.value())
                .unwrap_or_default();
            let ctx_in = ctx_c.clone();
            spawn_local(async move {
                apply_voucher_code(ctx_in, code, false).await;
            });
        });
    }

    if let Some(rm_btn) = dom::by_id("remove-voucher-btn") {
        let ctx_c = ctx.clone();
        dom::add_listener(&rm_btn, "click", move |_: Event| {
            ctx_c.state.borrow_mut().applied_voucher = None;
            storage::set_active_voucher_code("");
            if let Some(inp) = dom::input_by_id("voucher-code-input") {
                inp.set_value("");
            }
            if let Some(rm) = dom::html_by_id("remove-voucher-btn") {
                rm.set_hidden(true);
            }
            set_voucher_feedback(&ctx_c.i18n.t("voucher.removed"), true);
            render_cart_items(&ctx_c);
        });
    }

    if let Some(sel) = dom::by_id("branch-select") {
        let ctx_c = ctx.clone();
        dom::add_listener(&sel, "change", move |_: Event| {
            update_branch_address_preview(&ctx_c);
        });
    }

    if let Some(clear_btn) = dom::by_id("clear-cart-btn") {
        let cart_c = cart.clone();
        dom::add_listener(&clear_btn, "click", move |_: Event| {
            cart_c.clear();
            set_feedback("", "");
        });
    }

    if let Some(form) = dom::by_id("checkout-form") {
        let ctx_c = ctx.clone();
        dom::add_listener(&form, "submit", move |event: Event| {
            event.prevent_default();
            let ctx_async = ctx_c.clone();
            spawn_local(async move {
                submit_order(ctx_async, true).await;
            });
        });
    }

    if let Some(rec_btn) = dom::by_id("record-only-btn") {
        let ctx_c = ctx.clone();
        dom::add_listener(&rec_btn, "click", move |_: Event| {
            let ctx_async = ctx_c.clone();
            spawn_local(async move {
                submit_order(ctx_async, false).await;
            });
        });
    }

    if let Some(copy_btn) = dom::by_id("copy-summary-btn") {
        let ctx_c = ctx.clone();
        dom::add_listener(&copy_btn, "click", move |_: Event| {
            let Some(payload) = get_validated_order_payload(&ctx_c) else {
                return;
            };
            let i18n_c = ctx_c.i18n.clone();
            spawn_local(async move {
                if bridge::copy_to_clipboard(&payload.wa_text).await {
                    set_feedback(&i18n_c.t("cart.copied"), "success");
                } else {
                    set_feedback(&payload.wa_text, "success");
                }
            });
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

    {
        let ctx_c = ctx.clone();
        cart.subscribe(move || {
            // Skip DOM rebuild if active element is an item note input inside #cart-items-container
            // so typing notes remains smooth without losing cursor focus.
            let editing_note = dom::document()
                .ok()
                .and_then(|d| d.active_element())
                .and_then(|el| el.closest("#cart-items-container input").ok().flatten())
                .is_some();
            if !editing_note {
                render_cart_items(&ctx_c);
            }
        });
    }

    match load_business_and_branches(&base_path).await {
        Ok(data) => {
            ctx.state.borrow_mut().data = Some(data);
            render_all(&ctx);
            prefill_cart_profile(&ctx);
            let active_code = storage::get_active_voucher_code();
            if !active_code.is_empty() {
                apply_voucher_code(ctx.clone(), active_code, true).await;
            }
            mount_maintenance_banner(&ctx.i18n).await;
        }
        Err(err) => {
            web_sys::console::error_1(&JsValue::from_str(&err));
            render_cart_items(&ctx);
        }
    }
}
