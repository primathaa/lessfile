use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::Rc;

use lessfile_core::csv::{parse_csv_with_headers, serialize_csv};
use lessfile_core::models::Product;
use lessfile_core::normalize_menu_code;
use serde_json::json;
use wasm_bindgen::closure::Closure;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::spawn_local;
use web_sys::{Event, FileReader};

use crate::admin::{shell::AdminShell, toast};
use crate::{api, bridge, dom};

const PAGE_SIZE: usize = 20;
const DEFAULT_CATEGORIES: &[&str] = &[
    "CHICKEN BURGER BY LESSFILLE",
    "LESSFILLE EKONOMIS",
    "LESSFILLE REGULER",
    "LESSFILLE ALACARTE",
    "LESSFILLE ADD-ON",
];

struct BarangState {
    items: Vec<Product>,
    search: String,
    category: String,
    status: String,
    page: usize,
    low_stock_threshold: i64,
}

fn sync_category_selects(shell: &AdminShell, state: &BarangState) {
    let mut cats: BTreeSet<String> = DEFAULT_CATEGORIES.iter().map(|s| s.to_string()).collect();
    for p in &state.items {
        if !p.category.trim().is_empty() {
            cats.insert(p.category.trim().to_string());
        }
    }

    if let Some(filter) = dom::select_by_id("filter-category") {
        let prev = state.category.clone();
        filter.set_inner_html("");
        if let Ok(all_opt) = dom::create_el("option", "", Some(&shell.i18n.t("admin.barang.allCategories"))) {
            dom::set_attr(&all_opt, "value", "");
            let _ = filter.append_child(&all_opt);
        }
        for c in &cats {
            if let Ok(opt) = dom::create_el("option", "", Some(c)) {
                dom::set_attr(&opt, "value", c);
                let _ = filter.append_child(&opt);
            }
        }
        filter.set_value(&prev);
    }

    if let Some(form_sel) = dom::select_by_id("barang-category") {
        let prev = form_sel.value();
        form_sel.set_inner_html("");
        for c in &cats {
            if let Ok(opt) = dom::create_el("option", "", Some(c)) {
                dom::set_attr(&opt, "value", c);
                let _ = form_sel.append_child(&opt);
            }
        }
        if !prev.is_empty() && cats.contains(&prev) {
            form_sel.set_value(&prev);
        }
    }
}

fn open_modal(shell: &AdminShell, product: Option<&Product>) {
    if let Some(title) = dom::by_id("barang-modal-title") {
        title.set_text_content(Some(&if product.is_some() {
            shell.i18n.t("admin.barang.modalEdit")
        } else {
            shell.i18n.t("admin.barang.modalAdd")
        }));
    }
    if let Some(el) = dom::input_by_id("barang-id") {
        el.set_value(product.map(|p| p.id.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("barang-code") {
        el.set_value(product.map(|p| p.code.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::select_by_id("barang-category") {
        if let Some(p) = product {
            el.set_value(&p.category);
        }
    }
    if let Some(el) = dom::input_by_id("barang-name") {
        el.set_value(product.map(|p| p.name.as_str()).unwrap_or(""));
    }
    if let Some(el) = dom::input_by_id("barang-variant") {
        el.set_value(product.map(|p| p.variant.as_str()).unwrap_or("Regular"));
    }
    if let Some(el) = dom::input_by_id("barang-price") {
        el.set_value(&product.map(|p| p.price.to_string()).unwrap_or_default());
    }
    if let Some(el) = dom::input_by_id("barang-stock") {
        el.set_value(&product.map(|p| p.stock.to_string()).unwrap_or_else(|| "50".to_string()));
    }
    if let Some(el) = dom::select_by_id("barang-status") {
        el.set_value(product.map(|p| p.status.as_str()).unwrap_or("Aktif"));
    }
    if let Some(bd) = dom::by_id("barang-modal-backdrop") {
        let _ = bd.class_list().add_1("is-open");
    }
}

fn close_modal() {
    if let Some(bd) = dom::by_id("barang-modal-backdrop") {
        let _ = bd.class_list().remove_1("is-open");
    }
}

fn render_table(shell: &AdminShell, state_rc: &Rc<RefCell<BarangState>>) {
    dom::set_title(&shell.i18n.t("admin.barang.pageTitle"));
    shell.i18n.apply_static_translations();

    let (filtered, page, total_pages, start_idx, end_idx, is_db_empty, low_threshold) = {
        let mut st = state_rc.borrow_mut();
        sync_category_selects(shell, &st);
        let q = st.search.trim().to_ascii_lowercase();
        let list: Vec<Product> = st
            .items
            .iter()
            .filter(|p| {
                if !st.category.is_empty() && p.category != st.category {
                    return false;
                }
                if !st.status.is_empty() && p.status != st.status {
                    return false;
                }
                if !q.is_empty() {
                    let hay = format!("{} {} {} {}", p.id, p.code, p.name, p.variant).to_ascii_lowercase();
                    if !hay.contains(&q) {
                        return false;
                    }
                }
                true
            })
            .cloned()
            .collect();
        let total_pages = list.len().div_ceil(PAGE_SIZE).max(1);
        if st.page > total_pages {
            st.page = total_pages;
        }
        let start = (st.page - 1) * PAGE_SIZE;
        let end = (start + PAGE_SIZE).min(list.len());
        let is_empty = st.items.is_empty();
        (list, st.page, total_pages, start, end, is_empty, st.low_stock_threshold)
    };

    let Some(tbody) = dom::by_id("barang-tbody") else {
        return;
    };
    tbody.set_inner_html("");

    if filtered.is_empty() {
        if let Ok(tr) = dom::create_el("tr", "", None) {
            if let Ok(td) = dom::create_el("td", "empty-state", None) {
                dom::set_attr(&td, "colspan", "9");
                if let Ok(p) = dom::create_el("p", "mb-3", Some(&shell.i18n.t("admin.barang.empty"))) {
                    let _ = td.append_child(&p);
                }
                if is_db_empty {
                    if let Ok(init_btn) = dom::create_el(
                        "button",
                        "btn btn-primary btn-sm",
                        Some(&shell.i18n.t("admin.barang.initSheetBtn")),
                    ) {
                        init_btn.set_id("init-products-btn");
                        dom::set_attr(&init_btn, "type", "button");
                        let sh = shell.clone();
                        let st = Rc::clone(state_rc);
                        dom::add_listener(&init_btn, "click", move |_: Event| {
                            let sh_c = sh.clone();
                            let st_c = Rc::clone(&st);
                            spawn_local(async move {
                                match api::init_sheets("Products").await {
                                    Ok(()) => {
                                        toast::show_toast(&sh_c.i18n.t("admin.barang.initSheetOk"), "success");
                                        if let Ok(items) = api::get_products(true).await {
                                            st_c.borrow_mut().items = items;
                                            render_table(&sh_c, &st_c);
                                        }
                                    }
                                    Err(err) => toast::show_toast(&err.message, "error"),
                                }
                            });
                        });
                        let _ = td.append_child(&init_btn);
                    }
                }
                let _ = tr.append_child(&td);
            }
            let _ = tbody.append_child(&tr);
        }
    } else {
        for prod in &filtered[start_idx..end_idx] {
            let Ok(tr) = dom::create_el("tr", "", None) else { continue };
            let _ = tr.append_child(&dom::create_el("td", "tabular-nums", Some(&prod.id)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "tabular-nums", Some(&prod.code)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "", Some(&prod.name)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "", Some(&prod.category)).unwrap());
            let _ = tr.append_child(&dom::create_el("td", "", Some(&prod.variant)).unwrap());
            let _ = tr.append_child(
                &dom::create_el("td", "tabular-nums", Some(&shell.i18n.format_idr(prod.price))).unwrap(),
            );
            let stock_cls = if prod.stock < low_threshold {
                "badge badge-warn tabular-nums"
            } else {
                "badge badge-info tabular-nums"
            };
            if let Ok(td_s) = dom::create_el("td", "", None) {
                if let Ok(sp) = dom::create_el("span", stock_cls, Some(&prod.stock.to_string())) {
                    let _ = td_s.append_child(&sp);
                }
                let _ = tr.append_child(&td_s);
            }

            let is_active = prod.status != "Nonaktif";
            let status_cls = if is_active { "badge badge-success" } else { "badge badge-danger" };
            let status_lbl = if is_active {
                shell.i18n.t("admin.barang.statusActive")
            } else {
                shell.i18n.t("admin.barang.statusInactive")
            };
            if let Ok(td_st) = dom::create_el("td", "", None) {
                if let Ok(sp) = dom::create_el("span", status_cls, Some(&status_lbl)) {
                    let _ = td_st.append_child(&sp);
                }
                let _ = tr.append_child(&td_st);
            }

            if let Ok(td_act) = dom::create_el("td", "", None) {
                if let Ok(wrap) = dom::create_el("div", "flex gap-2", None) {
                    if let Ok(edit_btn) = dom::create_el("button", "btn btn-ghost btn-sm", Some(&shell.i18n.t("admin.edit"))) {
                        dom::set_attr(&edit_btn, "type", "button");
                        dom::set_attr(&edit_btn, "data-edit", &prod.id);
                        let sh = shell.clone();
                        let p_clone = prod.clone();
                        dom::add_listener(&edit_btn, "click", move |_: Event| {
                            open_modal(&sh, Some(&p_clone));
                        });
                        let _ = wrap.append_child(&edit_btn);
                    }
                    if let Ok(del_btn) = dom::create_el("button", "btn btn-danger btn-sm", Some(&shell.i18n.t("admin.delete"))) {
                        dom::set_attr(&del_btn, "type", "button");
                        dom::set_attr(&del_btn, "data-del", &prod.id);
                        let sh = shell.clone();
                        let st = Rc::clone(state_rc);
                        let p_id = prod.id.clone();
                        let p_name = prod.name.clone();
                        dom::add_listener(&del_btn, "click", move |_: Event| {
                            let sh_c = sh.clone();
                            let st_c = Rc::clone(&st);
                            let id_c = p_id.clone();
                            let msg = sh.i18n.t_vars("admin.barang.deleteConfirm", &[("name", &p_name)]);
                            toast::open_confirm_modal(&sh.i18n, &msg, move || {
                                spawn_local(async move {
                                    match api::delete_product(&id_c).await {
                                        Ok(()) => {
                                            st_c.borrow_mut().items.retain(|p| p.id != id_c);
                                            toast::show_toast(&sh_c.i18n.t("admin.toastSuccessDeleted"), "success");
                                            render_table(&sh_c, &st_c);
                                        }
                                        Err(e) => toast::show_toast(&e.message, "error"),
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

    if let Some(pag) = dom::by_id("barang-pagination") {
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
                prev.set_id("prev-page");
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
                next.set_id("next-page");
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
    let Some(shell) = AdminShell::init("barang") else {
        return;
    };
    let state = Rc::new(RefCell::new(BarangState {
        items: Vec::new(),
        search: String::new(),
        category: String::new(),
        status: String::new(),
        page: 1,
        low_stock_threshold: 10,
    }));

    dom::set_title(&shell.i18n.t("admin.barang.pageTitle"));
    shell.i18n.apply_static_translations();

    let sh_l = shell.clone();
    let st_l = Rc::clone(&state);
    shell.i18n.on_change(move |_| render_table(&sh_l, &st_l));

    if let Some(el) = dom::input_by_id("search-barang") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "input", move |e: Event| {
            let val = e
                .target()
                .and_then(|t| t.dyn_into::<web_sys::HtmlInputElement>().ok())
                .map(|i| i.value())
                .unwrap_or_default();
            let mut s = st.borrow_mut();
            s.search = val;
            s.page = 1;
            drop(s);
            render_table(&sh, &st);
        });
    }

    if let Some(el) = dom::select_by_id("filter-category") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e
                .target()
                .and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok())
                .map(|i| i.value())
                .unwrap_or_default();
            let mut s = st.borrow_mut();
            s.category = val;
            s.page = 1;
            drop(s);
            render_table(&sh, &st);
        });
    }

    if let Some(el) = dom::select_by_id("filter-status") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&el, "change", move |e: Event| {
            let val = e
                .target()
                .and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok())
                .map(|i| i.value())
                .unwrap_or_default();
            let mut s = st.borrow_mut();
            s.status = val;
            s.page = 1;
            drop(s);
            render_table(&sh, &st);
        });
    }

    if let Some(btn) = dom::by_id("add-barang-btn") {
        let sh = shell.clone();
        dom::add_listener(&btn, "click", move |_: Event| open_modal(&sh, None));
    }
    if let Some(btn) = dom::by_id("close-barang-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    if let Some(btn) = dom::by_id("cancel-barang-modal") {
        dom::add_listener(&btn, "click", |_: Event| close_modal());
    }
    toast::attach_modal_dismiss("barang-modal-backdrop", close_modal);

    if let Some(form) = dom::by_id("barang-form") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&form, "submit", move |e: Event| {
            e.prevent_default();
            let id = dom::input_by_id("barang-id").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let code_raw = dom::input_by_id("barang-code").map(|i| i.value()).unwrap_or_default();
            let code = normalize_menu_code(&code_raw);
            let category = dom::select_by_id("barang-category").map(|i| i.value()).unwrap_or_default();
            let name = dom::input_by_id("barang-name").map(|i| i.value().trim().to_string()).unwrap_or_default();
            let variant = dom::input_by_id("barang-variant").map(|i| i.value().trim().to_string()).unwrap_or_else(|| "Regular".to_string());
            let price = dom::input_by_id("barang-price").and_then(|i| i.value().parse::<i64>().ok()).unwrap_or(0);
            let stock = dom::input_by_id("barang-stock").and_then(|i| i.value().parse::<i64>().ok()).unwrap_or(0);
            let status = dom::select_by_id("barang-status").map(|i| i.value()).unwrap_or_else(|| "Aktif".to_string());

            if code.is_empty() || name.is_empty() || category.is_empty() {
                toast::show_toast(&sh.i18n.t("admin.barang.validationRequired"), "error");
                return;
            }

            let payload = json!({
                "code": code,
                "name": name,
                "category": category,
                "variant": if variant.is_empty() { "Regular".to_string() } else { variant },
                "price": price,
                "stock": stock,
                "status": status,
            });
            let sh_c = sh.clone();
            let st_c = Rc::clone(&st);
            spawn_local(async move {
                let res = if id.is_empty() {
                    api::create_product(payload).await
                } else {
                    api::update_product(&id, payload).await
                };
                match res {
                    Ok(saved) => {
                        {
                            let mut s = st_c.borrow_mut();
                            if let Some(existing) = s.items.iter_mut().find(|p| p.id == saved.id) {
                                *existing = saved;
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

    if let Some(exp_btn) = dom::by_id("export-csv-btn") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&exp_btn, "click", move |_: Event| {
            let headers = ["id", "code", "name", "category", "variant", "price", "stock", "status"];
            let rows: Vec<Vec<String>> = st
                .borrow()
                .items
                .iter()
                .map(|p| {
                    vec![
                        p.id.clone(),
                        p.code.clone(),
                        p.name.clone(),
                        p.category.clone(),
                        p.variant.clone(),
                        p.price.to_string(),
                        p.stock.to_string(),
                        p.status.clone(),
                    ]
                })
                .collect();
            let csv_str = serialize_csv(&headers, &rows);
            bridge::download_text_file("lessfille-products.csv", &csv_str, "text/csv;charset=utf-8");
            toast::show_toast(&sh.i18n.t("admin.barang.csvExported"), "success");
        });
    }

    if let Some(imp_input) = dom::input_by_id("import-csv-input") {
        let sh = shell.clone();
        let st = Rc::clone(&state);
        dom::add_listener(&imp_input, "change", move |e: Event| {
            let Some(input) = e.target().and_then(|t| t.dyn_into::<web_sys::HtmlInputElement>().ok()) else {
                return;
            };
            let Some(files) = input.files() else { return };
            let Some(file) = files.get(0) else { return };
            input.set_value("");

            let Ok(reader) = FileReader::new() else { return };
            let reader_c = reader.clone();
            let sh_c = sh.clone();
            let st_c = Rc::clone(&st);
            let onload = Closure::once(Box::new(move || {
                let text = reader_c
                    .result()
                    .ok()
                    .and_then(|v| v.as_string())
                    .unwrap_or_default();
                match parse_csv_with_headers(&text) {
                    Ok((headers, rows)) if !rows.is_empty() => {
                        let col_idx = |name: &str| {
                            headers
                                .iter()
                                .position(|h| h.trim().eq_ignore_ascii_case(name))
                        };
                        let mut payloads = Vec::with_capacity(rows.len());
                        for row in rows {
                            let get_col = |name: &str| {
                                col_idx(name)
                                    .and_then(|i| row.get(i))
                                    .map(|s| s.trim().to_string())
                                    .unwrap_or_default()
                            };
                            let id = get_col("id");
                            let code = normalize_menu_code(&get_col("code"));
                            let name = get_col("name");
                            if name.is_empty() && code.is_empty() {
                                continue;
                            }
                            let category = get_col("category");
                            let variant = get_col("variant");
                            let price = get_col("price").parse::<i64>().unwrap_or(0);
                            let stock_str = get_col("stock");
                            let stock = if stock_str.is_empty() { 0 } else { stock_str.parse::<i64>().unwrap_or(0) };
                            let status = get_col("status");
                            payloads.push(json!({
                                "id": id,
                                "code": code,
                                "name": name,
                                "category": category,
                                "variant": if variant.is_empty() { "Regular".to_string() } else { variant },
                                "price": price,
                                "stock": stock,
                                "status": if status.is_empty() { "Aktif".to_string() } else { status },
                            }));
                        }
                        if payloads.is_empty() {
                            toast::show_toast(
                                &sh_c.i18n.t_vars("admin.barang.csvInvalid", &[("msg", "empty rows")]),
                                "error",
                            );
                            return;
                        }
                        spawn_local(async move {
                            match api::bulk_upsert_products(payloads).await {
                                Ok(count) => {
                                    toast::show_toast(
                                        &sh_c.i18n.t_vars("admin.barang.csvImported", &[("count", &count.to_string())]),
                                        "success",
                                    );
                                    if let Ok(items) = api::get_products(true).await {
                                        st_c.borrow_mut().items = items;
                                        render_table(&sh_c, &st_c);
                                    }
                                }
                                Err(err) => toast::show_toast(&err.message, "error"),
                            }
                        });
                    }
                    Ok(_) => {
                        toast::show_toast(
                            &sh_c.i18n.t_vars("admin.barang.csvInvalid", &[("msg", "no data rows")]),
                            "error",
                        );
                    }
                    Err(err) => {
                        toast::show_toast(
                            &sh_c.i18n.t_vars("admin.barang.csvInvalid", &[("msg", &err.to_string())]),
                            "error",
                        );
                    }
                }
            }) as Box<dyn FnOnce()>);
            reader.set_onload(Some(onload.as_ref().unchecked_ref()));
            onload.forget();
            let _ = reader.read_as_text(&file);
        });
    }

    let sh_init = shell;
    let st_init = state;
    spawn_local(async move {
        if let Ok(settings) = api::get_settings(false).await {
            let thr = settings.low_stock_threshold.trim().parse::<i64>().unwrap_or(10).max(1);
            st_init.borrow_mut().low_stock_threshold = thr;
        }
        match api::get_products(false).await {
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
