use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::i18n::{format_idr, I18nDict, Lang, ADMIN_LANG_KEY, CUSTOMER_LANG_KEY};
use wasm_bindgen::JsCast;
use web_sys::{Element, Event};

use crate::{dom, storage};

struct I18nInner {
    lang: Lang,
    storage_key: &'static str,
    dict: I18nDict,
    listeners: Vec<Rc<dyn Fn(Lang)>>,
}

#[derive(Clone)]
pub struct I18nState {
    inner: Rc<RefCell<I18nInner>>,
}

impl I18nState {
    pub fn new_customer() -> Self {
        Self::with_storage_key(CUSTOMER_LANG_KEY)
    }

    pub fn new_admin() -> Self {
        Self::with_storage_key(ADMIN_LANG_KEY)
    }

    fn with_storage_key(storage_key: &'static str) -> Self {
        let saved = storage::get_raw(storage_key);
        let lang = saved
            .as_deref()
            .map(Lang::from_str_lossy)
            .unwrap_or(Lang::Id);
        let state = Self {
            inner: Rc::new(RefCell::new(I18nInner {
                lang,
                storage_key,
                dict: I18nDict::new(),
                listeners: Vec::new(),
            })),
        };
        state.sync_document_lang();
        state
    }

    pub fn lang(&self) -> Lang {
        self.inner.borrow().lang
    }

    pub fn t(&self, key: &str) -> String {
        let inner = self.inner.borrow();
        inner.dict.t(inner.lang, key, &[])
    }

    pub fn t_vars(&self, key: &str, vars: &[(&str, &str)]) -> String {
        let inner = self.inner.borrow();
        inner.dict.t(inner.lang, key, vars)
    }

    pub fn tx(&self, raw_text: &str) -> String {
        let inner = self.inner.borrow();
        inner.dict.tx(inner.lang, raw_text)
    }

    pub fn format_idr(&self, amount: i64) -> String {
        format_idr(amount, self.lang())
    }

    pub fn dict_clone(&self) -> I18nDict {
        self.inner.borrow().dict.clone()
    }

    fn sync_document_lang(&self) {
        if let Ok(doc) = dom::document() {
            if let Some(root) = doc.document_element() {
                let _ = root.set_attribute("lang", self.lang().as_str());
            }
        }
    }

    pub fn set_lang(&self, next_lang: Lang) {
        let listeners = {
            let mut inner = self.inner.borrow_mut();
            let key = inner.storage_key;
            if inner.lang == next_lang {
                return;
            }
            inner.lang = next_lang;
            let _ = storage::set_raw(key, next_lang.as_str());
            inner.listeners.clone()
        };
        self.sync_document_lang();
        for cb in listeners {
            cb(next_lang);
        }
    }

    pub fn on_change<F>(&self, cb: F)
    where
        F: Fn(Lang) + 'static,
    {
        self.inner.borrow_mut().listeners.push(Rc::new(cb));
    }

    pub fn apply_static_translations(&self) {
        for el in dom::qsa("[data-i18n]") {
            if let Some(key) = el.get_attribute("data-i18n") {
                el.set_text_content(Some(&self.t(&key)));
            }
        }
        for el in dom::qsa("[data-i18n-placeholder]") {
            if let Some(key) = el.get_attribute("data-i18n-placeholder") {
                dom::set_attr(&el, "placeholder", &self.t(&key));
            }
        }
        for el in dom::qsa("[data-i18n-aria]") {
            if let Some(key) = el.get_attribute("data-i18n-aria") {
                dom::set_attr(&el, "aria-label", &self.t(&key));
            }
        }
        for el in dom::qsa("[data-i18n-alt]") {
            if let Some(key) = el.get_attribute("data-i18n-alt") {
                dom::set_attr(&el, "alt", &self.t(&key));
            }
        }
        for el in dom::qsa("[data-i18n-title]") {
            if let Some(key) = el.get_attribute("data-i18n-title") {
                dom::set_attr(&el, "title", &self.t(&key));
            }
        }
    }

    pub fn mount_toggle(&self, selector: &str) {
        let targets = Rc::new(dom::qsa(selector));
        if targets.is_empty() {
            return;
        }

        let render_targets = {
            let i18n = self.clone();
            let targets = Rc::clone(&targets);
            Rc::new(move || {
                let current_lang = i18n.lang();
                let group_label = i18n.t("lang.label");
                let opts = [
                    (Lang::Id, i18n.t("lang.shortId"), i18n.t("lang.id")),
                    (Lang::En, i18n.t("lang.shortEn"), i18n.t("lang.en")),
                ];

                for box_el in targets.iter() {
                    box_el.set_inner_html("");
                    dom::set_attr(box_el, "role", "group");
                    dom::set_attr(box_el, "aria-label", &group_label);

                    for (code, short_lbl, full_lbl) in &opts {
                        let is_active = current_lang == *code;
                        let class_name = if is_active {
                            "ax-segmented-btn is-active"
                        } else {
                            "ax-segmented-btn"
                        };
                        if let Ok(btn) = dom::create_el("button", class_name, Some(short_lbl)) {
                            dom::set_attr(&btn, "type", "button");
                            dom::set_attr(&btn, "data-lang", code.as_str());
                            dom::set_attr(
                                &btn,
                                "aria-pressed",
                                if is_active { "true" } else { "false" },
                            );
                            dom::set_attr(&btn, "aria-label", full_lbl);
                            dom::set_attr(&btn, "title", full_lbl);

                            let i18n_click = i18n.clone();
                            let target_lang = *code;
                            dom::add_listener(&btn, "click", move |_: Event| {
                                i18n_click.set_lang(target_lang);
                            });

                            let btn_node: &Element = btn.unchecked_ref();
                            let _ = box_el.append_child(btn_node);
                        }
                    }
                }
            })
        };

        render_targets();
        let rerender = Rc::clone(&render_targets);
        self.on_change(move |_| {
            rerender();
        });
    }

    pub fn mount_admin_toggle(&self, selector: &str) {
        let targets = Rc::new(dom::qsa(selector));
        if targets.is_empty() {
            return;
        }

        let render_targets = {
            let i18n = self.clone();
            let targets = Rc::clone(&targets);
            Rc::new(move || {
                let current_lang = i18n.lang();
                let group_label = i18n.t("admin.langLabel");
                let opts = [
                    (Lang::Id, "id", i18n.t("admin.langId"), "Bahasa Indonesia"),
                    (Lang::En, "en", i18n.t("admin.langEn"), "English"),
                ];

                for box_el in targets.iter() {
                    box_el.set_inner_html("");
                    dom::set_attr(box_el, "role", "group");
                    dom::set_attr(box_el, "aria-label", &group_label);

                    for (code, attr_code, short_lbl, full_lbl) in &opts {
                        let is_active = current_lang == *code;
                        let class_name = if is_active {
                            "admin-lang-btn is-active"
                        } else {
                            "admin-lang-btn"
                        };
                        if let Ok(btn) = dom::create_el("button", class_name, Some(short_lbl)) {
                            dom::set_attr(&btn, "type", "button");
                            dom::set_attr(&btn, "data-admin-lang", attr_code);
                            dom::set_attr(
                                &btn,
                                "aria-pressed",
                                if is_active { "true" } else { "false" },
                            );
                            dom::set_attr(&btn, "aria-label", full_lbl);
                            dom::set_attr(&btn, "title", full_lbl);

                            let i18n_click = i18n.clone();
                            let target_lang = *code;
                            dom::add_listener(&btn, "click", move |_: Event| {
                                i18n_click.set_lang(target_lang);
                            });

                            let btn_node: &Element = btn.unchecked_ref();
                            let _ = box_el.append_child(btn_node);
                        }
                    }
                }
            })
        };

        render_targets();
        let rerender = Rc::clone(&render_targets);
        self.on_change(move |_| {
            rerender();
        });
    }
}
