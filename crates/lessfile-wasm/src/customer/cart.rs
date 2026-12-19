use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::whatsapp::{
    build_whatsapp_url, format_whatsapp_message, normalize_wa_number, WhatsAppOrder,
    WhatsAppOrderItem,
};
use wasm_bindgen::JsCast;
use wasm_bindgen::JsValue;
use wasm_bindgen_futures::spawn_local;
use web_sys::{Event, HtmlAnchorElement, HtmlButtonElement, HtmlImageElement, HtmlInputElement};

use crate::bridge;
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
}

#[derive(Clone)]
struct CartCtx {
    state: Rc<RefCell<CartState>>,
    i18n: I18nState,
    theme: ThemeState,
    cart: CartStore,
}

struct OrderPayload {
    branch_val: String,
    customer_name: String,
    customer_email: String,
    order_type_key: String,
    payment_key: String,
    general_notes: String,
    items: Vec<CartItem>,
    subtotal: i64,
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

fn render_cart_items(ctx: &CartCtx) {
    let Some(container) = dom::by_id("cart-items-container") else {
        return;
    };
    let clear_btn = dom::html_by_id("clear-cart-btn");
    let items = ctx.cart.get_items();
    let totals = ctx.cart.get_totals();

    if let Some(el) = dom::by_id("summary-count") {
        el.set_text_content(Some(&totals.total_items.to_string()));
    }
    if let Some(el) = dom::by_id("summary-subtotal") {
        el.set_text_content(Some(&ctx.i18n.format_idr(totals.subtotal)));
    }
    if let Some(el) = dom::by_id("summary-total") {
        el.set_text_content(Some(&ctx.i18n.format_idr(totals.subtotal)));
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

    let order = WhatsAppOrder {
        branch_name: &branch_val,
        branch_address: branch_addr.as_deref(),
        customer_name: Some(&customer_name),
        order_type_key: &order_type_key,
        payment_method_key: Some(&payment_key),
        items: &wa_items,
        subtotal: totals.subtotal,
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
        order_type_key,
        payment_key,
        general_notes,
        items,
        subtotal: totals.subtotal,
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
    if let Some(branch_el) = dom::select_by_id("branch-select") {
        if branch_el.value().is_empty() && !saved.branch.is_empty() {
            let exists = ctx
                .state
                .borrow()
                .data
                .as_ref()
                .map(|d| d.branches.iter().any(|b| b.name == saved.branch))
                .unwrap_or(false);
            if exists {
                branch_el.set_value(&saved.branch);
            }
            update_branch_address_preview(ctx);
        }
    }
    if let Some(name_el) = dom::input_by_id("customer-name") {
        if name_el.value().is_empty() && !saved.name.is_empty() {
            name_el.set_value(&saved.name);
        }
    }
    if let Some(email_el) = dom::input_by_id("customer-email") {
        if email_el.value().is_empty() && !saved.email.is_empty() {
            email_el.set_value(&saved.email);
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

    let rec_res = record_customer_order(RecordOrderInput {
        customer_name: payload.customer_name,
        customer_email: payload.customer_email,
        phone: String::new(),
        address: String::new(),
        branch: payload.branch_val,
        order_type: payload.order_type_key,
        payment_method: payload.payment_key,
        general_notes: payload.general_notes,
        items: payload.items,
        subtotal: payload.subtotal,
    })
    .await;

    match rec_res {
        Ok(RecordOrderOutcome::Blocked) => {
            set_feedback(&ctx.i18n.t("cart.orderBlocked"), "error");
        }
        Ok(RecordOrderOutcome::Success { transaction }) => {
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

    i18n.mount_toggle("#lang-toggle");
    theme.mount_toggle("[data-theme-toggle]", &i18n);
    i18n.apply_static_translations();
    theme.sync_buttons(&i18n);

    let ctx = CartCtx {
        state: Rc::new(RefCell::new(CartState {
            base_path: base_path.clone(),
            data: None,
        })),
        i18n: i18n.clone(),
        theme: theme.clone(),
        cart: cart.clone(),
    };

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
            mount_maintenance_banner(&ctx.i18n).await;
        }
        Err(err) => {
            web_sys::console::error_1(&JsValue::from_str(&err));
            render_cart_items(&ctx);
        }
    }
}
