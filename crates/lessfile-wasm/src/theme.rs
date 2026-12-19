use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::i18n::{Theme, ADMIN_THEME_KEY, CUSTOMER_THEME_KEY};
use web_sys::Event;

use crate::{dom, i18n::I18nState, storage};

const SUN_SVG: &str = r#"<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>"#;
const MOON_SVG: &str = r#"<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>"#;

type ThemeListener = Rc<dyn Fn(Theme)>;

#[derive(Clone)]
pub struct ThemeState {
    theme: Rc<RefCell<Theme>>,
    is_admin: bool,
    listeners: Rc<RefCell<Vec<ThemeListener>>>,
}

impl ThemeState {
    pub fn new_customer() -> Self {
        let saved = storage::get_raw(CUSTOMER_THEME_KEY);
        let initial = match saved.as_deref() {
            Some("Light") => Theme::Light,
            Some("Dark") => Theme::Dark,
            _ => {
                let prefers_dark = dom::window()
                    .ok()
                    .and_then(|w| w.match_media("(prefers-color-scheme: dark)").ok().flatten())
                    .map(|mql| mql.matches())
                    .unwrap_or(false);
                if prefers_dark {
                    Theme::Dark
                } else {
                    Theme::Light
                }
            }
        };
        let state = Self {
            theme: Rc::new(RefCell::new(initial)),
            is_admin: false,
            listeners: Rc::new(RefCell::new(Vec::new())),
        };
        state.apply_attr();
        state
    }

    pub fn new_admin() -> Self {
        let saved = storage::get_raw(ADMIN_THEME_KEY);
        let initial = saved
            .as_deref()
            .map(Theme::from_str_lossy)
            .unwrap_or(Theme::Light);
        let state = Self {
            theme: Rc::new(RefCell::new(initial)),
            is_admin: true,
            listeners: Rc::new(RefCell::new(Vec::new())),
        };
        state.apply_attr();
        state
    }

    pub fn current(&self) -> Theme {
        *self.theme.borrow()
    }

    pub fn on_change<F>(&self, cb: F)
    where
        F: Fn(Theme) + 'static,
    {
        self.listeners.borrow_mut().push(Rc::new(cb));
    }

    fn apply_attr(&self) {
        if let Ok(doc) = dom::document() {
            if let Some(root) = doc.document_element() {
                if self.is_admin {
                    let _ = root.set_attribute("data-admin-theme", self.current().as_admin_str());
                } else {
                    match self.current() {
                        Theme::Dark => {
                            let _ = root.set_attribute("data-astryx-colors", "Dark");
                        }
                        Theme::Light => {
                            let _ = root.remove_attribute("data-astryx-colors");
                        }
                    }
                }
            }
        }
    }

    pub fn set_theme(&self, next: Theme, i18n: &I18nState) {
        *self.theme.borrow_mut() = next;
        if self.is_admin {
            let _ = storage::set_raw(ADMIN_THEME_KEY, next.as_admin_str());
        } else {
            let _ = storage::set_raw(CUSTOMER_THEME_KEY, next.as_customer_str());
        }
        self.apply_attr();
        if self.is_admin {
            self.sync_admin_buttons(i18n);
        } else {
            self.sync_buttons(i18n);
        }
        let cbs = self.listeners.borrow().clone();
        for cb in cbs {
            cb(next);
        }
    }

    pub fn toggle(&self, i18n: &I18nState) {
        let next = match self.current() {
            Theme::Dark => Theme::Light,
            Theme::Light => Theme::Dark,
        };
        self.set_theme(next, i18n);
    }

    pub fn sync_buttons(&self, i18n: &I18nState) {
        let is_dark = self.current() == Theme::Dark;
        let toggle_aria = i18n.t("theme.toggleAria");
        let short_lbl = if is_dark {
            i18n.t("theme.shortDark")
        } else {
            i18n.t("theme.shortLight")
        };
        let full_lbl = if is_dark {
            i18n.t("theme.dark")
        } else {
            i18n.t("theme.light")
        };

        for btn in dom::qsa("[data-theme-toggle]") {
            dom::set_attr(&btn, "aria-pressed", if is_dark { "true" } else { "false" });
            dom::set_attr(&btn, "aria-label", &toggle_aria);
            let is_compact = btn.has_attribute("data-theme-compact");
            let label_el = btn
                .query_selector("[data-theme-label]")
                .ok()
                .flatten()
                .unwrap_or_else(|| btn.clone());
            label_el.set_text_content(Some(if is_compact { &short_lbl } else { &full_lbl }));
        }
    }

    pub fn sync_admin_buttons(&self, i18n: &I18nState) {
        let is_dark = self.current() == Theme::Dark;
        let toggle_aria = i18n.t("admin.themeToggleAria");
        let lbl = if is_dark {
            i18n.t("admin.themeDark")
        } else {
            i18n.t("admin.themeLight")
        };
        let svg = if is_dark { MOON_SVG } else { SUN_SVG };

        for btn in dom::qsa("[data-admin-theme-toggle], #admin-theme-toggle") {
            dom::set_attr(&btn, "aria-pressed", if is_dark { "true" } else { "false" });
            dom::set_attr(&btn, "aria-label", &toggle_aria);
            dom::set_attr(&btn, "title", &toggle_aria);
            btn.set_inner_html(&format!(
                "{svg}<span class=\"admin-theme-label\">{lbl}</span>"
            ));
        }
    }

    pub fn mount_toggle(&self, selector: &str, i18n: &I18nState) {
        for btn in dom::qsa(selector) {
            let theme_c = self.clone();
            let i18n_c = i18n.clone();
            dom::add_listener(&btn, "click", move |_: Event| {
                theme_c.toggle(&i18n_c);
            });
        }
        self.sync_buttons(i18n);
        let theme_c = self.clone();
        let i18n_c = i18n.clone();
        i18n.on_change(move |_| {
            theme_c.sync_buttons(&i18n_c);
        });
    }

    pub fn mount_admin_toggle(&self, selector: &str, i18n: &I18nState) {
        for btn in dom::qsa(selector) {
            let theme_c = self.clone();
            let i18n_c = i18n.clone();
            dom::add_listener(&btn, "click", move |_: Event| {
                theme_c.toggle(&i18n_c);
            });
        }
        self.sync_admin_buttons(i18n);
        let theme_c = self.clone();
        let i18n_c = i18n.clone();
        i18n.on_change(move |_| {
            theme_c.sync_admin_buttons(&i18n_c);
        });
    }
}
