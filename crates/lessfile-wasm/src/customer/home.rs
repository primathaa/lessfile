use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use lessfile_core::models::{MenuCategory, MenuItem, SiteData};
use lessfile_core::whatsapp::{build_whatsapp_url, format_whatsapp_message, normalize_wa_number, WhatsAppOrder, WhatsAppOrderItem};
use wasm_bindgen::JsCast;
use wasm_bindgen::JsValue;
use wasm_bindgen_futures::spawn_local;
use web_sys::{Event, HtmlAnchorElement, HtmlButtonElement, HtmlElement, HtmlImageElement, HtmlInputElement};

use crate::customer::account;
use crate::customer::bridge::{
    mount_maintenance_banner, record_customer_order, RecordOrderInput, RecordOrderOutcome,
};
use crate::customer::cart_store::{CartStore, NewCartEntry};
use crate::customer::data::{bind_menu_image, load_site_data};
use crate::dom;
use crate::i18n::I18nState;
use crate::storage;
use crate::theme::ThemeState;

#[derive(Clone, Copy, Default)]
struct CardSelection {
    variant_idx: usize,
    upgrade_combo: bool,
}

struct HomeState {
    base_path: String,
    data: Option<SiteData>,
    active_category: String,
    search_query: String,
    order_mode: String,
    card_selections: HashMap<String, CardSelection>,
}

#[derive(Clone)]
struct HomeCtx {
    state: Rc<RefCell<HomeState>>,
    i18n: I18nState,
    theme: ThemeState,
    cart: CartStore,
}

fn is_addon_category(cat: &MenuCategory) -> bool {
    let slug = cat.slug.to_ascii_lowercase();
    let name = cat.name.to_ascii_lowercase();
    slug.contains("add-on") || name.contains("add-on")
}

fn get_category_badge_meta(i18n: &I18nState, cat: &MenuCategory, item: &MenuItem) -> Option<(String, &'static str)> {
    if !cat.badge.is_empty() {
        let cls = if cat.slug.contains("reguler") {
            "ax-badge-success"
        } else {
            "ax-badge-primary"
        };
        return Some((i18n.tx(&cat.badge), cls));
    }
    if cat.slug.contains("ekonomis") {
        return Some(("EKONOMIS".to_string(), "ax-badge-soft"));
    }
    if cat.slug.contains("alacarte") {
        return Some(("ALACARTE".to_string(), "ax-badge-muted"));
    }
    if !item.flavor_note.is_empty() {
        return Some((i18n.tx(&item.flavor_note), "ax-badge-warning"));
    }
    None
}

fn strip_leading_chicken(name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("chicken") {
        let rest = &trimmed[7..];
        if rest.is_empty() || rest.starts_with(char::is_whitespace) {
            return rest.trim_start().to_string();
        }
    }
    trimmed.to_string()
}

fn format_sidenav_category_label(i18n: &I18nState, cat: &MenuCategory) -> String {
    let tx_name = i18n.tx(&cat.name);
    let cleaned = if let Some(pos) = tx_name.to_ascii_lowercase().find(" by lessfille") {
        format!("{}{}", &tx_name[..pos], &tx_name[pos + " by lessfille".len()..])
    } else {
        tx_name
    };

    let mut title = String::with_capacity(cleaned.len());
    let mut prev_is_word = false;
    for ch in cleaned.to_lowercase().chars() {
        let is_word = ch.is_alphanumeric() || ch == '_';
        if is_word && !prev_is_word {
            for up in ch.to_uppercase() {
                title.push(up);
            }
        } else {
            title.push(ch);
        }
        prev_is_word = is_word;
    }

    let formatted = title.replace("Lessfille", "LessFille");
    if !cat.badge.is_empty() {
        format!("{formatted} ({})", i18n.tx(&cat.badge))
    } else {
        formatted
    }
}

fn render_hero_and_highlights(ctx: &HomeCtx) {
    let st = ctx.state.borrow();
    let Some(ref data) = st.data else {
        return;
    };
    dom::set_title(&ctx.i18n.t("meta.homeTitle"));

    if let Some(el) = dom::by_id("brand-name-header") {
        el.set_text_content(Some(&data.business.name));
    }
    if let Some(el) = dom::by_id("brand-name-sidenav") {
        el.set_text_content(Some(&strip_leading_chicken(&data.business.name)));
    }
    if let Some(el) = dom::by_id("brand-name-footer") {
        el.set_text_content(Some(&data.business.name));
    }
    if let Some(el) = dom::by_id("hero-title") {
        el.set_text_content(Some(&data.business.name));
    }
    if let Some(el) = dom::by_id("hero-lead") {
        let src = if data.business.summary.is_empty() {
            &data.business.profile_history
        } else {
            &data.business.summary
        };
        el.set_text_content(Some(&ctx.i18n.tx(src)));
    }
    if let Some(el) = dom::by_id("sidenav-branches-summary") {
        if !data.branches.is_empty() {
            let areas: Vec<&str> = data.branches.iter().map(|b| b.area.as_str()).collect();
            el.set_text_content(Some(&areas.join(" · ")));
        }
    }

    if let Some(reg_banner) = dom::by_id("reguler-guarantee-text") {
        if let Some(reg_cat) = data.menu.iter().find(|c| c.slug.contains("reguler")) {
            if !reg_cat.description.is_empty() {
                reg_banner.set_text_content(Some(&ctx.i18n.tx(&reg_cat.description)));
            }
        }
    }

    let Some(strip) = dom::by_id("highlights-strip") else {
        return;
    };
    strip.set_inner_html("");

    let mut entries: Vec<(String, String)> = data
        .business
        .packages
        .iter()
        .map(|pkg| {
            let val = if !pkg.starting_price_note.is_empty() {
                pkg.starting_price_note.as_str()
            } else {
                pkg.features.first().map(String::as_str).unwrap_or("")
            };
            (ctx.i18n.tx(&pkg.name), ctx.i18n.tx(val))
        })
        .collect();

    if !data.branches.is_empty() {
        let areas: Vec<&str> = data.branches.iter().map(|b| b.area.as_str()).collect();
        entries.push((
            ctx.i18n.t("branches.sectionEyebrow"),
            areas.join(" · "),
        ));
    }

    for (label, value) in entries.into_iter().take(3) {
        if let Ok(card) = dom::create_el("div", "ax-card flex flex-col justify-center", None) {
            if let Ok(cap) = dom::create_el("div", "ax-caption text-text-accent mb-0.5", Some(&label)) {
                let _ = card.append_child(&cap);
            }
            if let Ok(val_el) = dom::create_el(
                "div",
                "text-xs sm:text-sm font-extrabold text-text-primary leading-snug",
                Some(&value),
            ) {
                let _ = card.append_child(&val_el);
            }
            let _ = strip.append_child(&card);
        }
    }
}

fn render_category_navigation(ctx: &HomeCtx) {
    let (tabs, active_cat) = {
        let st = ctx.state.borrow();
        let Some(ref data) = st.data else {
            return;
        };
        let mut tabs = vec![(
            "all".to_string(),
            ctx.i18n.t("menu.allCategories"),
            ctx.i18n.t("menu.allCategories"),
        )];
        for cat in &data.menu {
            tabs.push((
                cat.slug.clone(),
                ctx.i18n.tx(&cat.name),
                format_sidenav_category_label(&ctx.i18n, cat),
            ));
        }
        (tabs, st.active_category.clone())
    };

    if let Some(mobile_tabs) = dom::by_id("category-tabs") {
        mobile_tabs.set_inner_html("");
        for (slug, label, _) in &tabs {
            let is_active = &active_cat == slug;
            let cls = if is_active {
                "ax-pill-tab is-active"
            } else {
                "ax-pill-tab"
            };
            if let Ok(btn) = dom::create_el("button", cls, Some(label)) {
                dom::set_attr(&btn, "type", "button");
                dom::set_attr(&btn, "data-cat", slug);
                dom::set_attr(&btn, "role", "tab");
                dom::set_attr(&btn, "aria-selected", if is_active { "true" } else { "false" });
                let ctx_c = ctx.clone();
                let slug_c = slug.clone();
                dom::add_listener(&btn, "click", move |_: Event| {
                    ctx_c.state.borrow_mut().active_category = slug_c.clone();
                    render_category_navigation(&ctx_c);
                    render_menu(&ctx_c);
                });
                let _ = mobile_tabs.append_child(&btn);
            }
        }
    }

    if let Some(side_nav) = dom::by_id("sidenav-categories") {
        side_nav.set_inner_html("");
        for (slug, _, side_label) in &tabs {
            let is_active = &active_cat == slug;
            let cls = if is_active {
                "ax-nav-item is-active"
            } else {
                "ax-nav-item"
            };
            if let Ok(btn) = dom::create_el("button", cls, None) {
                dom::set_attr(&btn, "type", "button");
                dom::set_attr(&btn, "data-cat", slug);
                if let Ok(span) = dom::create_el("span", "truncate", Some(side_label)) {
                    let _ = btn.append_child(&span);
                }
                let ctx_c = ctx.clone();
                let slug_c = slug.clone();
                dom::add_listener(&btn, "click", move |_: Event| {
                    ctx_c.state.borrow_mut().active_category = slug_c.clone();
                    render_category_navigation(&ctx_c);
                    render_menu(&ctx_c);
                    if let Some(menu_el) = dom::by_id("menu") {
                        dom::scroll_into_view_smooth(&menu_el);
                    }
                });
                let _ = side_nav.append_child(&btn);
            }
        }
    }
}

fn build_stepper_control(ctx: &HomeCtx, cart_key: &str, qty: i64) -> Result<HtmlElement, JsValue> {
    let stepper = dom::create_el("div", "ax-stepper", None)?;

    let dec = dom::create_el("button", "ax-stepper-dec", Some("−"))?;
    dom::set_attr(&dec, "type", "button");
    dom::set_attr(&dec, "aria-label", "Decrease quantity");
    {
        let cart_c = ctx.cart.clone();
        let key_c = cart_key.to_string();
        dom::add_listener(&dec, "click", move |_: Event| {
            cart_c.update_qty(&key_c, -1);
        });
    }

    let val = dom::create_el("span", "ax-stepper-val", Some(&qty.to_string()))?;

    let inc = dom::create_el("button", "ax-stepper-inc", Some("+"))?;
    dom::set_attr(&inc, "type", "button");
    dom::set_attr(&inc, "aria-label", "Increase quantity");
    {
        let cart_c = ctx.cart.clone();
        let key_c = cart_key.to_string();
        dom::add_listener(&inc, "click", move |_: Event| {
            cart_c.update_qty(&key_c, 1);
        });
    }

    stepper.append_child(&dec)?;
    stepper.append_child(&val)?;
    stepper.append_child(&inc)?;
    Ok(stepper)
}

fn create_menu_card(
    ctx: &HomeCtx,
    cat: &MenuCategory,
    item: &MenuItem,
    base_path: &str,
    mode: &str,
) -> Result<HtmlElement, JsValue> {
    let item_key = format!("{}::{}", cat.slug, item.slug);
    let sel = {
        let mut st = ctx.state.borrow_mut();
        *st.card_selections.entry(item_key.clone()).or_default()
    };
    let variant = item
        .variants
        .get(sel.variant_idx)
        .unwrap_or(&item.variants[0]);
    let variant_stock = variant.stock.unwrap_or(50);
    let is_out_of_stock = variant_stock <= 0 || !variant.is_available;
    let upgrade_active = cat.upgrade.is_some() && sel.upgrade_combo;
    let upgrade_extra = if upgrade_active {
        cat.upgrade.as_ref().map(|u| u.price_idr).unwrap_or(0)
    } else {
        0
    };
    let active_price = variant.price_idr + upgrade_extra;
    let cart_key = CartStore::build_key(&variant.menu_code, upgrade_active);
    let qty = ctx.cart.get_qty(&cart_key);

    let card = dom::create_el("article", "ax-card flex flex-col justify-between gap-2.5", None)?;
    dom::set_attr(&card, "data-code", &variant.menu_code);
    let top_group = dom::create_el("div", "flex flex-col gap-2", None)?;
    let media = dom::create_el("div", "ax-card-media aspect-[4/3] w-full", None)?;

    let img_el = dom::create_el("img", "menu-img h-full w-full object-cover", None)?;
    if let Ok(img) = img_el.clone().dyn_into::<HtmlImageElement>() {
        img.set_alt(&format!(
            "{} — {}",
            ctx.i18n.tx(&item.name),
            ctx.i18n.tx(&variant.variant_name)
        ));
        bind_menu_image(&img, &variant.menu_code, base_path, mode);
    }
    media.append_child(&img_el)?;

    if let Some((badge_text, badge_cls)) = get_category_badge_meta(&ctx.i18n, cat, item) {
        let badge = dom::create_el(
            "span",
            &format!("ax-badge {badge_cls} absolute top-2 left-2 shadow-2xs"),
            Some(&badge_text),
        )?;
        media.append_child(&badge)?;
    }
    top_group.append_child(&media)?;

    let info = dom::create_el("div", "space-y-0.5", None)?;
    let h4 = dom::create_el(
        "h4",
        "text-xs sm:text-sm lg:text-[15px] font-extrabold leading-snug text-text-primary break-words",
        Some(&ctx.i18n.tx(&item.name)),
    )?;
    info.append_child(&h4)?;

    let mut sub_parts = vec![format!("{} {}", ctx.i18n.t("menu.codePrefix"), variant.menu_code)];
    if !item.flavor_note.is_empty() {
        sub_parts.push(ctx.i18n.tx(&item.flavor_note));
    } else if !cat.badge.is_empty() {
        sub_parts.push(ctx.i18n.tx(&cat.badge));
    }
    let sub_p = dom::create_el(
        "p",
        "text-[11px] sm:text-xs text-text-secondary leading-snug",
        Some(&sub_parts.join(" · ")),
    )?;
    info.append_child(&sub_p)?;

    if !item.availability_note.is_empty() {
        let avail_div = dom::create_el(
            "div",
            "pt-0.5 text-[10px] font-bold text-text-secondary",
            Some(&ctx.i18n.tx(&item.availability_note)),
        )?;
        info.append_child(&avail_div)?;
    }
    if is_out_of_stock {
        let out_badge = dom::create_el(
            "span",
            "ax-badge ax-badge-soft mt-1",
            Some(&ctx.i18n.t("menu.outOfStock")),
        )?;
        info.append_child(&out_badge)?;
    }
    top_group.append_child(&info)?;

    if item.variants.len() > 1 {
        let v_row = dom::create_el("div", "ax-segmented grid grid-cols-2 w-full", None)?;
        for (idx, v) in item.variants.iter().enumerate() {
            let active = idx == sel.variant_idx;
            let cls = if active {
                "ax-segmented-btn text-[11px] min-h-[30px] px-1.5 py-0.5 is-active"
            } else {
                "ax-segmented-btn text-[11px] min-h-[30px] px-1.5 py-0.5"
            };
            let v_btn = dom::create_el("button", cls, Some(&ctx.i18n.tx(&v.variant_name)))?;
            dom::set_attr(&v_btn, "type", "button");
            dom::set_attr(&v_btn, "data-sel-var", &format!("{item_key}:{idx}"));
            dom::set_attr(&v_btn, "aria-pressed", if active { "true" } else { "false" });
            let ctx_c = ctx.clone();
            let item_key_c = item_key.clone();
            dom::add_listener(&v_btn, "click", move |_: Event| {
                {
                    let mut st = ctx_c.state.borrow_mut();
                    let entry = st.card_selections.entry(item_key_c.clone()).or_default();
                    entry.variant_idx = idx;
                }
                render_menu(&ctx_c);
            });
            v_row.append_child(&v_btn)?;
        }
        top_group.append_child(&v_row)?;
    }

    if cat.upgrade.is_some() {
        let cls = format!(
            "ax-btn w-full min-h-[32px] px-2 py-1 text-[11px] {}",
            if sel.upgrade_combo {
                "ax-btn-primary"
            } else {
                "ax-btn-soft"
            }
        );
        let up_btn = dom::create_el("button", &cls, Some(&ctx.i18n.t("menu.upgradeToggle")))?;
        dom::set_attr(&up_btn, "type", "button");
        dom::set_attr(&up_btn, "data-sel-upg", &item_key);
        dom::set_attr(
            &up_btn,
            "aria-pressed",
            if sel.upgrade_combo { "true" } else { "false" },
        );
        let ctx_c = ctx.clone();
        let item_key_c = item_key.clone();
        dom::add_listener(&up_btn, "click", move |_: Event| {
            {
                let mut st = ctx_c.state.borrow_mut();
                let entry = st.card_selections.entry(item_key_c.clone()).or_default();
                entry.upgrade_combo = !entry.upgrade_combo;
            }
            render_menu(&ctx_c);
        });
        top_group.append_child(&up_btn)?;
    }

    card.append_child(&top_group)?;

    let footer = dom::create_el(
        "div",
        "mt-auto flex flex-wrap items-center justify-between gap-1.5 border-t border-border-subtle pt-2",
        None,
    )?;
    let price_block = dom::create_el("div", "min-w-0", None)?;
    let price_val = dom::create_el(
        "div",
        "text-xs sm:text-sm lg:text-[15px] font-extrabold text-text-accent tabular-nums",
        Some(&ctx.i18n.format_idr(active_price)),
    )?;
    price_block.append_child(&price_val)?;
    let price_code = dom::create_el(
        "div",
        "text-[10px] text-text-secondary hidden sm:block",
        Some(&format!("{} {}", ctx.i18n.t("menu.codePrefix"), variant.menu_code)),
    )?;
    price_block.append_child(&price_code)?;
    footer.append_child(&price_block)?;

    if qty > 0 {
        let stepper = build_stepper_control(ctx, &cart_key, qty)?;
        footer.append_child(&stepper)?;
    } else if is_out_of_stock {
        let out_btn = dom::create_el(
            "button",
            "ax-btn ax-btn-muted min-h-[34px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-extrabold opacity-60 cursor-not-allowed",
            Some(&ctx.i18n.t("menu.outOfStock")),
        )?;
        dom::set_attr(&out_btn, "type", "button");
        if let Ok(b) = out_btn.clone().dyn_into::<HtmlButtonElement>() {
            b.set_disabled(true);
        }
        footer.append_child(&out_btn)?;
    } else {
        let add_btn = dom::create_el(
            "button",
            "ax-btn ax-btn-primary min-h-[34px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-extrabold",
            Some(&format!("+ {}", ctx.i18n.t("menu.addToCart"))),
        )?;
        dom::set_attr(&add_btn, "type", "button");
        dom::set_attr(&add_btn, "data-add-item", &variant.menu_code);
        let cart_c = ctx.cart.clone();
        let entry = NewCartEntry {
            menu_code: variant.menu_code.clone(),
            item_name: item.name.clone(),
            variant_name: variant.variant_name.clone(),
            category_name: cat.name.clone(),
            upgrade_combo: upgrade_active,
            unit_price: active_price,
        };
        dom::add_listener(&add_btn, "click", move |_: Event| {
            cart_c.add_item(entry.clone());
        });
        footer.append_child(&add_btn)?;
    }

    card.append_child(&footer)?;
    Ok(card)
}

fn create_addon_row(
    ctx: &HomeCtx,
    cat: &MenuCategory,
    item: &MenuItem,
    base_path: &str,
    mode: &str,
) -> Result<HtmlElement, JsValue> {
    let variant = &item.variants[0];
    let variant_stock = variant.stock.unwrap_or(50);
    let is_out_of_stock = variant_stock <= 0 || !variant.is_available;
    let cart_key = CartStore::build_key(&variant.menu_code, false);
    let qty = ctx.cart.get_qty(&cart_key);

    let row = dom::create_el("article", "ax-list-item", None)?;
    dom::set_attr(&row, "data-code", &variant.menu_code);
    let left = dom::create_el("div", "flex min-w-0 items-center gap-3", None)?;
    let thumb_wrap = dom::create_el("div", "ax-card-media h-10 w-10 shrink-0", None)?;
    let img_el = dom::create_el("img", "menu-img h-full w-full object-cover", None)?;
    if let Ok(img) = img_el.clone().dyn_into::<HtmlImageElement>() {
        img.set_alt(&ctx.i18n.tx(&item.name));
        bind_menu_image(&img, &variant.menu_code, base_path, mode);
    }
    thumb_wrap.append_child(&img_el)?;
    left.append_child(&thumb_wrap)?;

    let meta = dom::create_el("div", "min-w-0", None)?;
    let meta_h4 = dom::create_el(
        "h4",
        "text-xs sm:text-sm font-extrabold text-text-primary truncate",
        Some(&ctx.i18n.tx(&item.name)),
    )?;
    meta.append_child(&meta_h4)?;
    let sub_parts = [
        format!("{} {}", ctx.i18n.t("menu.codePrefix"), variant.menu_code),
        if !item.group_label.is_empty() {
            ctx.i18n.tx(&item.group_label)
        } else {
            ctx.i18n.tx(&cat.name)
        },
    ];
    let meta_p = dom::create_el(
        "p",
        "text-[11px] text-text-secondary truncate",
        Some(&sub_parts.join(" · ")),
    )?;
    meta.append_child(&meta_p)?;
    left.append_child(&meta)?;

    let right = dom::create_el("div", "flex shrink-0 items-center gap-3", None)?;
    let price_span = dom::create_el(
        "span",
        "text-xs sm:text-sm font-extrabold text-text-primary tabular-nums",
        Some(&ctx.i18n.format_idr(variant.price_idr)),
    )?;
    right.append_child(&price_span)?;

    if qty > 0 {
        let stepper = build_stepper_control(ctx, &cart_key, qty)?;
        right.append_child(&stepper)?;
    } else if is_out_of_stock {
        let out_btn = dom::create_el(
            "button",
            "ax-btn ax-btn-muted min-h-[34px] px-3 py-1.5 text-xs font-extrabold opacity-60 cursor-not-allowed",
            Some(&ctx.i18n.t("menu.outOfStock")),
        )?;
        dom::set_attr(&out_btn, "type", "button");
        if let Ok(b) = out_btn.clone().dyn_into::<HtmlButtonElement>() {
            b.set_disabled(true);
        }
        right.append_child(&out_btn)?;
    } else {
        let add_btn = dom::create_el(
            "button",
            "ax-btn ax-btn-soft min-h-[34px] px-3 py-1.5 text-xs font-extrabold",
            Some(&format!("+ {}", ctx.i18n.t("menu.addToCart"))),
        )?;
        dom::set_attr(&add_btn, "type", "button");
        dom::set_attr(&add_btn, "data-add-item", &variant.menu_code);
        let cart_c = ctx.cart.clone();
        let entry = NewCartEntry {
            menu_code: variant.menu_code.clone(),
            item_name: item.name.clone(),
            variant_name: variant.variant_name.clone(),
            category_name: cat.name.clone(),
            upgrade_combo: false,
            unit_price: variant.price_idr,
        };
        dom::add_listener(&add_btn, "click", move |_: Event| {
            cart_c.add_item(entry.clone());
        });
        right.append_child(&add_btn)?;
    }

    row.append_child(&left)?;
    row.append_child(&right)?;
    Ok(row)
}

fn render_menu(ctx: &HomeCtx) {
    let Some(container) = dom::by_id("menu-container") else {
        return;
    };
    let (data_opt, active_category, search_query, base_path) = {
        let st = ctx.state.borrow();
        (
            st.data.clone(),
            st.active_category.clone(),
            st.search_query.clone(),
            st.base_path.clone(),
        )
    };
    let Some(data) = data_opt else {
        return;
    };

    container.set_inner_html("");
    let total_items_count: usize = data.menu.iter().map(|c| c.items.len()).sum();
    if let Some(sub_el) = dom::by_id("menu-section-subtitle") {
        let count_str = total_items_count.to_string();
        sub_el.set_text_content(Some(&ctx.i18n.t_vars("shell.allPickedSub", &[("count", &count_str)])));
    }

    let mode = data.mode.as_deref().unwrap_or("static");
    let q = search_query.trim().to_ascii_lowercase();
    let mut matched_categories = 0usize;

    for cat in &data.menu {
        if active_category != "all" && active_category != cat.slug {
            continue;
        }

        let filtered_items: Vec<&MenuItem> = cat
            .items
            .iter()
            .filter(|item| {
                if q.is_empty() {
                    return true;
                }
                let mut parts = vec![
                    cat.name.clone(),
                    ctx.i18n.tx(&cat.name),
                    item.name.clone(),
                    ctx.i18n.tx(&item.name),
                    item.flavor_note.clone(),
                    ctx.i18n.tx(&item.flavor_note),
                    item.group_label.clone(),
                ];
                for v in &item.variants {
                    parts.push(v.menu_code.clone());
                    parts.push(v.variant_name.clone());
                }
                parts.join(" ").to_ascii_lowercase().contains(&q)
            })
            .collect();

        if filtered_items.is_empty() {
            continue;
        }
        matched_categories += 1;

        let Ok(block) = dom::create_el("section", "mb-7 last:mb-0", None) else {
            continue;
        };
        block.set_id(&format!("cat-{}", cat.slug));

        if let Ok(head) = dom::create_el("div", "mb-2.5 flex flex-wrap items-center gap-2", None) {
            if let Ok(h3) = dom::create_el(
                "h3",
                "text-base sm:text-lg font-extrabold text-text-primary",
                Some(&ctx.i18n.tx(&cat.name)),
            ) {
                let _ = head.append_child(&h3);
            }
            if !cat.badge.is_empty() {
                if let Ok(badge) = dom::create_el("span", "ax-badge ax-badge-primary", Some(&ctx.i18n.tx(&cat.badge))) {
                    let _ = head.append_child(&badge);
                }
            }
            let count_str = filtered_items.len().to_string();
            if let Ok(cnt) = dom::create_el(
                "span",
                "ml-auto text-xs font-bold text-text-secondary",
                Some(&ctx.i18n.t_vars("menu.itemCount", &[("count", &count_str)])),
            ) {
                let _ = head.append_child(&cnt);
            }
            let _ = block.append_child(&head);
        }

        if !cat.description.is_empty() {
            if let Ok(p) = dom::create_el(
                "p",
                "mb-3 rounded-[var(--radius-element)] border-l-4 border-accent bg-bg-card px-3.5 py-2.5 text-xs leading-relaxed text-text-secondary shadow-[var(--shadow-low)]",
                Some(&ctx.i18n.tx(&cat.description)),
            ) {
                let _ = block.append_child(&p);
            }
        }
        if let Some(ref up) = cat.upgrade {
            if !up.description.is_empty() {
                if let Ok(p) = dom::create_el(
                    "p",
                    "mb-3 rounded-[var(--radius-element)] border-l-4 border-accent bg-bg-card px-3.5 py-2.5 text-xs leading-relaxed text-text-secondary shadow-[var(--shadow-low)]",
                    Some(&ctx.i18n.tx(&up.description)),
                ) {
                    let _ = block.append_child(&p);
                }
            }
        }

        if is_addon_category(cat) {
            if let Ok(list) = dom::create_el("div", "ax-list", None) {
                for item in filtered_items {
                    if !item.variants.is_empty() {
                        if let Ok(row) = create_addon_row(ctx, cat, item, &base_path, mode) {
                            let _ = list.append_child(&row);
                        }
                    }
                }
                let _ = block.append_child(&list);
            }
        } else if let Ok(grid) = dom::create_el("div", "grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-3", None) {
            for item in filtered_items {
                if !item.variants.is_empty() {
                    if let Ok(card) = create_menu_card(ctx, cat, item, &base_path, mode) {
                        let _ = grid.append_child(&card);
                    }
                }
            }
            let _ = block.append_child(&grid);
        }

        let _ = container.append_child(&block);
    }

    if matched_categories == 0 {
        if let Ok(empty) = dom::create_el("div", "ax-card-padded flex flex-col items-center gap-3 py-8 text-center", None) {
            if let Ok(p) = dom::create_el("p", "text-sm text-text-secondary", Some(&ctx.i18n.t("menu.emptySearch"))) {
                let _ = empty.append_child(&p);
            }
            if let Ok(reset_btn) = dom::create_el("button", "ax-btn ax-btn-outline", Some(&ctx.i18n.t("menu.resetFilter"))) {
                reset_btn.set_id("reset-search-btn");
                dom::set_attr(&reset_btn, "type", "button");
                let ctx_c = ctx.clone();
                dom::add_listener(&reset_btn, "click", move |_: Event| {
                    {
                        let mut st = ctx_c.state.borrow_mut();
                        st.active_category = "all".to_string();
                        st.search_query.clear();
                    }
                    if let Some(el) = dom::input_by_id("menu-search") {
                        el.set_value("");
                    }
                    if let Some(el) = dom::input_by_id("menu-search-mobile") {
                        el.set_value("");
                    }
                    render_category_navigation(&ctx_c);
                    render_menu(&ctx_c);
                });
                let _ = empty.append_child(&reset_btn);
            }
            let _ = container.append_child(&empty);
        }
    }
}

fn populate_inspector_branches(ctx: &HomeCtx) {
    let Some(select) = dom::select_by_id("inspector-branch") else {
        return;
    };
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

    let saved = storage::get_saved_user_profile();
    let session_user = storage::get_customer_session().map(|s| s.user);
    let preferred_branch = session_user
        .as_ref()
        .and_then(|u| {
            u.saved_addresses
                .iter()
                .find(|a| a.is_default && !a.branch.is_empty())
                .map(|a| a.branch.clone())
                .or_else(|| {
                    if u.branch.is_empty() {
                        None
                    } else {
                        Some(u.branch.clone())
                    }
                })
        })
        .unwrap_or_else(|| saved.branch.clone());
    let preferred_name = session_user
        .as_ref()
        .map(|u| u.name.clone())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| saved.name.clone());

    if !previous.is_empty() {
        select.set_value(&previous);
    } else if !preferred_branch.is_empty() && data.branches.iter().any(|b| b.name == preferred_branch) {
        select.set_value(&preferred_branch);
    } else if let Some(first) = data.branches.first() {
        select.set_value(&first.name);
    }

    if let Some(name_input) = dom::input_by_id("inspector-customer-name") {
        if name_input.value().is_empty() && !preferred_name.is_empty() {
            name_input.set_value(&preferred_name);
        }
    }
}

fn update_cart_chrome(ctx: &HomeCtx) {
    let totals = ctx.cart.get_totals();
    let items = ctx.cart.get_items();
    let total_str = totals.total_items.to_string();

    if let Some(badge) = dom::by_id("header-cart-badge") {
        badge.set_text_content(Some(&total_str));
    }
    if let Some(bnav_badge) = dom::html_by_id("bottom-nav-cart-badge") {
        bnav_badge.set_text_content(Some(&total_str));
        bnav_badge.set_hidden(totals.total_items <= 0);
    }

    if let Some(float_wrap) = dom::html_by_id("floating-cart") {
        if totals.total_items > 0 {
            float_wrap.set_hidden(false);
            if let Some(fb) = dom::by_id("floating-cart-badge") {
                fb.set_text_content(Some(&total_str));
            }
            if let Some(fc) = dom::by_id("floating-cart-count") {
                fc.set_text_content(Some(&ctx.i18n.t_vars("floatingCart.items", &[("count", &total_str)])));
            }
            if let Some(ft) = dom::by_id("floating-cart-total") {
                ft.set_text_content(Some(&ctx.i18n.format_idr(totals.subtotal)));
            }
        } else {
            float_wrap.set_hidden(true);
        }
    }

    if let Some(el) = dom::by_id("inspector-count-badge") {
        el.set_text_content(Some(&ctx.i18n.t_vars("cart.itemBadge", &[("count", &total_str)])));
    }
    if let Some(el) = dom::by_id("inspector-subtotal-label") {
        el.set_text_content(Some(&ctx.i18n.t_vars("cart.subtotalItems", &[("count", &total_str)])));
    }
    if let Some(el) = dom::by_id("inspector-subtotal") {
        el.set_text_content(Some(&ctx.i18n.format_idr(totals.subtotal)));
    }
    if let Some(el) = dom::by_id("inspector-total") {
        el.set_text_content(Some(&ctx.i18n.format_idr(totals.subtotal)));
    }
    if let Some(el) = dom::by_id("inspector-checkout-btn") {
        if let Ok(btn) = el.dyn_into::<HtmlButtonElement>() {
            btn.set_disabled(items.is_empty());
        }
    }

    let Some(insp_items) = dom::by_id("inspector-items") else {
        return;
    };
    insp_items.set_inner_html("");

    if items.is_empty() {
        if let Ok(empty) = dom::create_el("div", "py-8 text-center space-y-1", None) {
            if let Ok(t) = dom::create_el("div", "text-xs font-bold text-text-primary", Some(&ctx.i18n.t("cart.emptyTitle"))) {
                let _ = empty.append_child(&t);
            }
            if let Ok(p) = dom::create_el("p", "text-[11px] text-text-secondary leading-relaxed", Some(&ctx.i18n.t("cart.emptyText"))) {
                let _ = empty.append_child(&p);
            }
            let _ = insp_items.append_child(&empty);
        }
        return;
    }

    for item in items {
        let Ok(row) = dom::create_el("div", "py-3 flex items-start justify-between gap-2.5", None) else {
            continue;
        };
        if let Ok(left) = dom::create_el("div", "min-w-0 flex-1 space-y-0.5", None) {
            if let Ok(name_el) = dom::create_el("div", "text-xs font-extrabold text-text-primary break-words", Some(&ctx.i18n.tx(&item.item_name))) {
                let _ = left.append_child(&name_el);
            }
            let mut sub_parts = Vec::new();
            if item.upgrade_combo {
                sub_parts.push(ctx.i18n.t("menu.upgradeShort"));
            }
            if !item.variant_name.is_empty() && item.variant_name != "Regular" {
                sub_parts.push(ctx.i18n.tx(&item.variant_name));
            }
            sub_parts.push(item.menu_code.clone());
            if let Ok(sub_el) = dom::create_el("div", "text-[11px] text-text-secondary", Some(&sub_parts.join(" · "))) {
                let _ = left.append_child(&sub_el);
            }
            if let Ok(price_el) = dom::create_el(
                "div",
                "text-xs font-extrabold text-text-accent pt-0.5 tabular-nums",
                Some(&ctx.i18n.format_idr(item.qty.saturating_mul(item.unit_price))),
            ) {
                let _ = left.append_child(&price_el);
            }
            let _ = row.append_child(&left);
        }
        if let Ok(right) = dom::create_el("div", "shrink-0 pt-1", None) {
            if let Ok(stepper) = build_stepper_control(ctx, &item.key, item.qty) {
                let _ = right.append_child(&stepper);
            }
            let _ = row.append_child(&right);
        }
        let _ = insp_items.append_child(&row);
    }
}

fn render_inspector_feedback_link(ctx: &HomeCtx, tx_id: &str, wa_url: &str) {
    let Some(feedback) = dom::html_by_id("inspector-feedback") else {
        return;
    };
    feedback.set_hidden(false);
    feedback.set_class_name(
        "rounded-[var(--radius-element)] border border-success/40 bg-[var(--color-success-muted)] px-2.5 py-1.5 text-[11px] font-semibold text-success",
    );
    feedback.set_inner_html("");
    if let Ok(doc) = dom::document() {
        let id_str = if tx_id.is_empty() { "OK" } else { tx_id };
        let txt = ctx.i18n.t_vars("cart.orderRecorded", &[("id", id_str)]);
        let _ = feedback.append_child(&doc.create_text_node(&txt));
        if let Ok(hist) = dom::create_el("a", "underline font-extrabold", Some(&ctx.i18n.t("cart.viewHistory"))) {
            if let Ok(a) = hist.clone().dyn_into::<HtmlAnchorElement>() {
                a.set_href("./user/riwayat.html");
            }
            let _ = feedback.append_child(&hist);
        }
        if !wa_url.is_empty() {
            let _ = feedback.append_child(&doc.create_text_node(" · "));
            if let Ok(wa) = dom::create_el("a", "underline font-bold", Some(&ctx.i18n.t("contact.chatWa"))) {
                if let Ok(a) = wa.clone().dyn_into::<HtmlAnchorElement>() {
                    a.set_href(wa_url);
                    a.set_target("_blank");
                    a.set_rel("noopener noreferrer");
                }
                let _ = feedback.append_child(&wa);
            }
        }
    }
}

async fn handle_inspector_checkout(ctx: HomeCtx) {
    let feedback = dom::html_by_id("inspector-feedback");
    let branch_val = dom::select_by_id("inspector-branch")
        .map(|s| s.value().trim().to_string())
        .unwrap_or_default();
    let customer_name = dom::input_by_id("inspector-customer-name")
        .map(|i| i.value().trim().to_string())
        .unwrap_or_default();
    let items = ctx.cart.get_items();
    let data_opt = ctx.state.borrow().data.clone();
    let Some(data) = data_opt else {
        return;
    };
    if items.is_empty() {
        return;
    }

    if branch_val.is_empty() {
        if let Some(ref fb) = feedback {
            fb.set_hidden(false);
            fb.set_class_name(
                "rounded-[var(--radius-element)] border border-accent/30 bg-accent-muted px-2.5 py-1.5 text-[11px] font-semibold text-text-accent",
            );
            fb.set_text_content(Some(&ctx.i18n.t("cart.validationBranch")));
        }
        if let Some(sel) = dom::select_by_id("inspector-branch") {
            let _ = sel.focus();
        }
        return;
    }

    if let Some(ref fb) = feedback {
        fb.set_hidden(true);
    }

    let totals = ctx.cart.get_totals();
    let order_mode = ctx.state.borrow().order_mode.clone();
    let branch_addr = data
        .branches
        .iter()
        .find(|b| b.name == branch_val)
        .map(|b| b.address.as_str());

    let wa_items: Vec<WhatsAppOrderItem<'_>> = items
        .iter()
        .map(|it| WhatsAppOrderItem {
            item_name: &it.item_name,
            variant_name: &it.variant_name,
            menu_code: &it.menu_code,
            qty: it.qty,
            unit_price: it.unit_price,
            upgrade_combo: it.upgrade_combo,
            note: None,
        })
        .collect();

    let order = WhatsAppOrder {
        branch_name: &branch_val,
        branch_address: branch_addr,
        customer_name: if customer_name.is_empty() {
            None
        } else {
            Some(&customer_name)
        },
        delivery_address: None,
        order_type_key: &order_mode,
        payment_method_key: None,
        items: &wa_items,
        subtotal: totals.subtotal,
        voucher_code: None,
        discount_idr: 0,
        general_notes: None,
    };

    let dict = ctx.i18n.dict_clone();
    let msg = format_whatsapp_message(&order, &dict, ctx.i18n.lang());
    let wa_raw = data.business.contact.whatsapp.as_deref().unwrap_or("");
    let wa_url = build_whatsapp_url(wa_raw, &msg);
    let session_email = storage::get_customer_session()
        .map(|s| s.user.email)
        .unwrap_or_default();

    let rec_res = record_customer_order(RecordOrderInput {
        customer_name,
        customer_email: session_email,
        phone: String::new(),
        address: String::new(),
        branch: branch_val,
        order_type: order_mode,
        payment_method: String::new(),
        general_notes: String::new(),
        items,
        subtotal: totals.subtotal,
    })
    .await;

    match rec_res {
        Ok(RecordOrderOutcome::Blocked) => {
            if let Some(ref fb) = feedback {
                fb.set_hidden(false);
                fb.set_class_name(
                    "rounded-[var(--radius-element)] border border-accent/30 bg-accent-muted px-2.5 py-1.5 text-[11px] font-semibold text-text-accent",
                );
                fb.set_text_content(Some(&ctx.i18n.t("cart.orderBlocked")));
            }
        }
        Ok(RecordOrderOutcome::Success { transaction }) => {
            ctx.cart.clear();
            render_inspector_feedback_link(&ctx, &transaction.id, &wa_url);
            dom::open_blank(&wa_url);
            let base_path = ctx.state.borrow().base_path.clone();
            if let Ok(reloaded) = load_site_data(&base_path).await {
                ctx.state.borrow_mut().data = Some(reloaded);
                render_menu(&ctx);
            }
        }
        Err(err) => {
            web_sys::console::warn_1(&JsValue::from_str(&err.message));
            dom::open_blank(&wa_url);
        }
    }
}

fn render_business_section(ctx: &HomeCtx) {
    let Some(container) = dom::by_id("business-container") else {
        return;
    };
    let st = ctx.state.borrow();
    let Some(ref data) = st.data else {
        return;
    };
    let business = &data.business;
    container.set_inner_html("");

    if let Ok(history_card) = dom::create_el("article", "ax-card-padded min-w-0 lg:col-span-12", None) {
        if let Ok(h3) = dom::create_el("h3", "mb-2 text-sm sm:text-base font-extrabold text-text-primary", Some(&ctx.i18n.t("business.historyTitle"))) {
            let _ = history_card.append_child(&h3);
        }
        if let Ok(p) = dom::create_el("p", "text-xs sm:text-sm leading-relaxed text-text-secondary", Some(&ctx.i18n.tx(&business.profile_history))) {
            let _ = history_card.append_child(&p);
        }

        if !business.packages.is_empty() {
            if let Ok(pkg_wrap) = dom::create_el("div", "mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2", None) {
                for pkg in &business.packages {
                    if let Ok(box_el) = dom::create_el("div", "min-w-0 overflow-hidden rounded-[var(--radius-element)] border border-border-default bg-bg-muted p-4", None) {
                        if let Ok(head) = dom::create_el("div", "mb-2.5 flex flex-col items-start gap-1.5", None) {
                            if let Ok(h4) = dom::create_el("h4", "text-xs sm:text-sm font-extrabold text-text-primary", Some(&ctx.i18n.tx(&pkg.name))) {
                                let _ = head.append_child(&h4);
                            }
                            if !pkg.starting_price_note.is_empty() {
                                if let Ok(badge) = dom::create_el("span", "ax-badge ax-badge-soft", Some(&ctx.i18n.tx(&pkg.starting_price_note))) {
                                    let _ = head.append_child(&badge);
                                }
                            }
                            let _ = box_el.append_child(&head);
                        }
                        if let Ok(list) = dom::create_el("ul", "list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-text-secondary", None) {
                            for feat in &pkg.features {
                                if let Ok(li) = dom::create_el("li", "break-words", Some(&ctx.i18n.tx(feat))) {
                                    let _ = list.append_child(&li);
                                }
                            }
                            let _ = box_el.append_child(&list);
                        }
                        let _ = pkg_wrap.append_child(&box_el);
                    }
                }
                let _ = history_card.append_child(&pkg_wrap);
            }
        }
        let _ = container.append_child(&history_card);
    }

    if let Ok(exp_card) = dom::create_el("article", "ax-card-padded min-w-0 lg:col-span-6", None) {
        if let Ok(h3) = dom::create_el("h3", "mb-2 text-sm sm:text-base font-extrabold text-text-primary", Some(&ctx.i18n.t("business.experienceTitle"))) {
            let _ = exp_card.append_child(&h3);
        }
        if let Ok(exp_list) = dom::create_el("ul", "list-disc space-y-2 pl-4 text-xs sm:text-sm leading-relaxed text-text-secondary", None) {
            for line in &business.dining_experience {
                if let Ok(li) = dom::create_el("li", "break-words", Some(&ctx.i18n.tx(line))) {
                    let _ = exp_list.append_child(&li);
                }
            }
            let _ = exp_card.append_child(&exp_list);
        }
        if !business.sauces.is_empty() {
            let sauce_title = {
                let s = ctx.i18n.tx(&business.sauces_note);
                if s.is_empty() {
                    ctx.i18n.t("business.saucesTitle")
                } else {
                    s
                }
            };
            if let Ok(h3) = dom::create_el("h3", "mt-4 mb-2 text-xs sm:text-sm font-extrabold text-text-primary", Some(&sauce_title)) {
                let _ = exp_card.append_child(&h3);
            }
            if let Ok(pills) = dom::create_el("div", "flex flex-wrap gap-1.5", None) {
                for s in &business.sauces {
                    if let Ok(pill) = dom::create_el("span", "ax-badge ax-badge-muted", Some(&ctx.i18n.tx(s))) {
                        let _ = pills.append_child(&pill);
                    }
                }
                let _ = exp_card.append_child(&pills);
            }
        }
        let _ = container.append_child(&exp_card);
    }

    if !business.additional_notes.is_empty() {
        if let Ok(notes_card) = dom::create_el("article", "ax-card-padded min-w-0 lg:col-span-6", None) {
            if let Ok(h3) = dom::create_el("h3", "mb-2 text-sm sm:text-base font-extrabold text-text-primary", Some(&ctx.i18n.t("business.notesTitle"))) {
                let _ = notes_card.append_child(&h3);
            }
            if let Ok(list) = dom::create_el("ul", "list-disc space-y-2 pl-4 text-xs sm:text-sm leading-relaxed text-text-secondary", None) {
                for note in &business.additional_notes {
                    if let Ok(li) = dom::create_el("li", "break-words", Some(&ctx.i18n.tx(note))) {
                        let _ = list.append_child(&li);
                    }
                }
                let _ = notes_card.append_child(&list);
            }
            let _ = container.append_child(&notes_card);
        }
    }

    if !business.summary.is_empty() {
        if let Ok(sum_card) = dom::create_el("article", "ax-hero-card min-w-0 p-4 sm:p-5 lg:col-span-12", None) {
            if let Ok(h3) = dom::create_el("h3", "mb-2 text-sm sm:text-base font-extrabold text-white", Some(&ctx.i18n.t("business.summaryTitle"))) {
                let _ = sum_card.append_child(&h3);
            }
            if let Ok(p) = dom::create_el("p", "text-xs sm:text-sm leading-relaxed text-[#DDE4E2]", Some(&ctx.i18n.tx(&business.summary))) {
                let _ = sum_card.append_child(&p);
            }
            let _ = container.append_child(&sum_card);
        }
    }
}

fn render_branches(ctx: &HomeCtx) {
    let Some(container) = dom::by_id("branches-container") else {
        return;
    };
    let st = ctx.state.borrow();
    let Some(ref data) = st.data else {
        return;
    };
    container.set_inner_html("");

    for branch in &data.branches {
        if let Ok(card) = dom::create_el("article", "ax-card ax-card-padded flex flex-col gap-2.5", None) {
            let num_str = branch.branch_number.to_string();
            if let Ok(badge) = dom::create_el(
                "span",
                "ax-badge ax-badge-soft w-fit",
                Some(&ctx.i18n.t_vars("branches.branchLabel", &[("num", &num_str)])),
            ) {
                let _ = card.append_child(&badge);
            }
            if let Ok(h3) = dom::create_el("h3", "text-sm sm:text-base font-extrabold text-text-primary", Some(&branch.name)) {
                let _ = card.append_child(&h3);
            }
            if let Ok(p) = dom::create_el("p", "flex-1 text-xs sm:text-sm leading-relaxed text-text-secondary", Some(&branch.address)) {
                let _ = card.append_child(&p);
            }
            if let Ok(map_link) = dom::create_el("a", "ax-btn ax-btn-outline mt-1 w-full sm:w-fit text-xs", Some(&ctx.i18n.t("branches.openMap"))) {
                let query = dom::encode_uri_component(&format!("{} {}", branch.name, branch.address));
                if let Ok(a) = map_link.clone().dyn_into::<HtmlAnchorElement>() {
                    a.set_href(&format!("https://www.google.com/maps/search/?api=1&query={query}"));
                    a.set_target("_blank");
                    a.set_rel("noopener noreferrer");
                }
                let _ = card.append_child(&map_link);
            }
            let _ = container.append_child(&card);
        }
    }
}

fn render_contact(ctx: &HomeCtx) {
    let Some(container) = dom::by_id("contact-container") else {
        return;
    };
    let st = ctx.state.borrow();
    let Some(ref data) = st.data else {
        return;
    };
    let contact = &data.business.contact;
    container.set_inner_html("");

    let mut items: Vec<(String, String, String)> = Vec::new();
    if let Some(ref wa) = contact.whatsapp {
        if !wa.is_empty() {
            items.push((
                ctx.i18n.t("contact.whatsapp"),
                wa.clone(),
                format!("https://wa.me/{}", normalize_wa_number(wa)),
            ));
        }
    }
    if let Some(ref email) = contact.email {
        if !email.is_empty() {
            items.push((
                ctx.i18n.t("contact.email"),
                email.clone(),
                format!("mailto:{email}"),
            ));
        }
    }
    if let Some(ref ig) = contact.instagram {
        if !ig.is_empty() {
            let handle = ig.trim_start_matches('@');
            items.push((
                ctx.i18n.t("contact.instagram"),
                ig.clone(),
                format!("https://instagram.com/{handle}"),
            ));
        }
    }
    if let Some(ref tt) = contact.tiktok {
        if !tt.is_empty() {
            let handle = tt.trim_start_matches('@');
            items.push((
                ctx.i18n.t("contact.tiktok"),
                tt.clone(),
                format!("https://www.tiktok.com/@{handle}"),
            ));
        }
    }
    if let Some(ref lt) = contact.linktree {
        if !lt.is_empty() {
            let href = if lt.starts_with("http") {
                lt.clone()
            } else {
                format!("https://{lt}")
            };
            items.push((ctx.i18n.t("contact.linktree"), lt.clone(), href));
        }
    }

    for (label, value, href) in items {
        if let Ok(link) = dom::create_el(
            "a",
            "ax-card-padded flex flex-col justify-center gap-1 transition-colors hover:border-accent",
            None,
        ) {
            if let Ok(a) = link.clone().dyn_into::<HtmlAnchorElement>() {
                a.set_href(&href);
                if href.starts_with("http") {
                    a.set_target("_blank");
                    a.set_rel("noopener noreferrer");
                }
            }
            if let Ok(cap) = dom::create_el("span", "ax-caption text-text-secondary", Some(&label)) {
                let _ = link.append_child(&cap);
            }
            if let Ok(val_el) = dom::create_el("span", "text-xs sm:text-sm font-extrabold text-text-primary break-words", Some(&value)) {
                let _ = link.append_child(&val_el);
            }
            let _ = container.append_child(&link);
        }
    }
}

fn render_all(ctx: &HomeCtx) {
    ctx.i18n.apply_static_translations();
    ctx.theme.sync_buttons(&ctx.i18n);
    if ctx.state.borrow().data.is_none() {
        return;
    }
    render_hero_and_highlights(ctx);
    render_category_navigation(ctx);
    render_menu(ctx);
    render_business_section(ctx);
    render_branches(ctx);
    render_contact(ctx);
    populate_inspector_branches(ctx);
    update_cart_chrome(ctx);
}

pub async fn boot(base_path: String) {
    let i18n = I18nState::new_customer();
    let theme = ThemeState::new_customer();
    let cart = CartStore::new();

    let acct = account::mount_account_controls(i18n.clone(), base_path.clone());
    i18n.mount_toggle("#lang-toggle");
    theme.mount_toggle("[data-theme-toggle]", &i18n);
    i18n.apply_static_translations();
    theme.sync_buttons(&i18n);

    {
        let i18n_boot_m = i18n.clone();
        spawn_local(async move {
            mount_maintenance_banner(&i18n_boot_m).await;
        });
    }

    let ctx = HomeCtx {
        state: Rc::new(RefCell::new(HomeState {
            base_path: base_path.clone(),
            data: None,
            active_category: "all".to_string(),
            search_query: String::new(),
            order_mode: "takeAway".to_string(),
            card_selections: HashMap::new(),
        })),
        i18n: i18n.clone(),
        theme: theme.clone(),
        cart: cart.clone(),
    };

    {
        let ctx_a = ctx.clone();
        acct.on_change(move || {
            populate_inspector_branches(&ctx_a);
        });
    }

    let search_desktop = dom::input_by_id("menu-search");
    let search_mobile = dom::input_by_id("menu-search-mobile");

    let wire_search = |input: &HtmlInputElement, is_desktop: bool| {
        let ctx_c = ctx.clone();
        let d_other = search_desktop.clone();
        let m_other = search_mobile.clone();
        let inp_c = input.clone();
        dom::add_listener(input, "input", move |_: Event| {
            let val = inp_c.value();
            ctx_c.state.borrow_mut().search_query = val.clone();
            if is_desktop {
                if let Some(ref m) = m_other {
                    m.set_value(&val);
                }
            } else if let Some(ref d) = d_other {
                d.set_value(&val);
            }
            render_menu(&ctx_c);
        });
    };

    if let Some(ref d) = search_desktop {
        wire_search(d, true);
    }
    if let Some(ref m) = search_mobile {
        wire_search(m, false);
    }

    let bnav_items = Rc::new(dom::qsa("#mobile-bottom-nav [data-bnav-target]"));
    let set_active_bnav = {
        let bnav_items = Rc::clone(&bnav_items);
        Rc::new(move |target_id: &str| {
            for item in bnav_items.iter() {
                let match_target = item
                    .get_attribute("data-bnav-target")
                    .as_deref()
                    == Some(target_id);
                let cl = item.class_list();
                if match_target {
                    let _ = cl.add_1("is-active");
                } else {
                    let _ = cl.remove_1("is-active");
                }
            }
        })
    };

    for item in bnav_items.iter() {
        if let Some(target_id) = item.get_attribute("data-bnav-target") {
            if target_id != "cart" {
                let setter = Rc::clone(&set_active_bnav);
                dom::add_listener(item, "click", move |_: Event| {
                    setter(&target_id);
                });
            }
        }
    }

    {
        let setter = Rc::clone(&set_active_bnav);
        dom::observe_sections(&["menu", "hero-promo", "branches", "about"], move |id| {
            setter(&id);
        });
    }

    let mode_btns = Rc::new(dom::qsa("#inspector-order-type [data-order-mode]"));
    for btn in mode_btns.iter() {
        let ctx_c = ctx.clone();
        let btns_c = Rc::clone(&mode_btns);
        let btn_c = btn.clone();
        dom::add_listener(btn, "click", move |_: Event| {
            let mode = btn_c
                .get_attribute("data-order-mode")
                .unwrap_or_else(|| "takeAway".to_string());
            ctx_c.state.borrow_mut().order_mode = mode;
            for b in btns_c.iter() {
                let cl = b.class_list();
                if b == &btn_c {
                    let _ = cl.add_1("is-active");
                } else {
                    let _ = cl.remove_1("is-active");
                }
            }
        });
    }

    if let Some(checkout_btn) = dom::by_id("inspector-checkout-btn") {
        let ctx_c = ctx.clone();
        dom::add_listener(&checkout_btn, "click", move |_: Event| {
            let ctx_async = ctx_c.clone();
            spawn_local(async move {
                handle_inspector_checkout(ctx_async).await;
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
            update_cart_chrome(&ctx_c);
            if ctx_c.state.borrow().data.is_some() {
                render_menu(&ctx_c);
            }
        });
    }

    match load_site_data(&base_path).await {
        Ok(data) => {
            ctx.state.borrow_mut().data = Some(data);
            render_all(&ctx);
        }
        Err(err) => {
            if let Some(container) = dom::by_id("menu-container") {
                container.set_inner_html("");
                if let Ok(box_el) = dom::create_el(
                    "div",
                    "ax-card-padded text-center text-sm text-text-secondary",
                    Some(&ctx.i18n.t("menu.error")),
                ) {
                    let _ = container.append_child(&box_el);
                }
            }
            web_sys::console::error_1(&JsValue::from_str(&err));
        }
    }
}
