use std::cell::RefCell;
use std::rc::Rc;

use lessfile_core::models::{Announcement, User};
use serde_json::json;
use wasm_bindgen::closure::Closure;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::spawn_local;
use web_sys::{Event, KeyboardEvent};

use crate::api;
use crate::dom;
use crate::i18n::I18nState;
use crate::storage;

const BELL_SVG: &str = r#"<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>"#;
const USER_SVG: &str = r#"<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>"#;

type ChangeCallback = Rc<dyn Fn()>;
type VoucherApplyCallback = Rc<dyn Fn(String)>;

#[derive(Clone)]
pub struct AccountWidget {
    pub i18n: I18nState,
    pub base_path: String,
    announcements: Rc<RefCell<Vec<Announcement>>>,
    notif_filter: Rc<RefCell<String>>,
    auth_tab: Rc<RefCell<String>>,
    on_change: Rc<RefCell<Vec<ChangeCallback>>>,
    on_apply_voucher: Rc<RefCell<Option<VoucherApplyCallback>>>,
}

pub fn show_customer_toast(message: &str) {
    let Ok(doc) = dom::document() else {
        return;
    };
    let Some(body) = doc.body() else {
        return;
    };
    let host = match dom::by_id("lf-toast-host") {
        Some(h) => h,
        None => {
            let Ok(h) = dom::create_raw_el("div", "lf-toast-host", None) else {
                return;
            };
            h.set_id("lf-toast-host");
            dom::set_attr(&h, "role", "status");
            dom::set_attr(&h, "aria-live", "polite");
            let _ = body.append_child(&h);
            h
        }
    };
    let Ok(toast) = dom::create_el("div", "lf-toast", Some(message)) else {
        return;
    };
    let _ = host.append_child(&toast);
    if let Ok(win) = dom::window() {
        let t_c = toast;
        let cb = Closure::once(Box::new(move || {
            t_c.remove();
        }) as Box<dyn FnOnce()>);
        let _ = win.set_timeout_with_callback_and_timeout_and_arguments_0(
            cb.as_ref().unchecked_ref(),
            3000,
        );
        cb.forget();
    }
}

fn category_label(i18n: &I18nState, cat: &str) -> String {
    match cat.trim().to_ascii_lowercase().as_str() {
        "update" => i18n.t("notif.catUpdate"),
        "promo" => i18n.t("notif.catPromo"),
        "voucher" => i18n.t("notif.catVoucher"),
        "maintenance" => i18n.t("notif.catMaintenance"),
        "milestone" => i18n.t("notif.catMilestone"),
        _ => i18n.t("notif.catInfo"),
    }
}

fn category_pill_class(cat: &str) -> &'static str {
    match cat.trim().to_ascii_lowercase().as_str() {
        "voucher" | "milestone" => "lf-pill lf-pill-yellow",
        "maintenance" | "promo" => "lf-pill lf-pill-red",
        _ => "lf-pill lf-pill-muted",
    }
}

fn visible_announcements(items: &[Announcement], user: Option<&User>) -> Vec<Announcement> {
    let today = storage::iso_date_offset(0);
    items
        .iter()
        .filter(|a| a.is_visible_to(user, &today))
        .cloned()
        .collect()
}

pub fn mount_account_controls(i18n: I18nState, base_path: String) -> AccountWidget {
    let widget = AccountWidget {
        i18n,
        base_path,
        announcements: Rc::new(RefCell::new(Vec::new())),
        notif_filter: Rc::new(RefCell::new("all".to_string())),
        auth_tab: Rc::new(RefCell::new("login".to_string())),
        on_change: Rc::new(RefCell::new(Vec::new())),
        on_apply_voucher: Rc::new(RefCell::new(None)),
    };

    widget.render_header_controls();
    widget.ensure_modals();
    widget.bind_global_escape();

    let w_lang = widget.clone();
    widget.i18n.on_change(move |_| {
        w_lang.render_header_controls();
        w_lang.render_notif_modal_content();
        w_lang.render_auth_modal_content();
        w_lang.render_home_strip();
    });

    let w_load = widget.clone();
    spawn_local(async move {
        w_load.refresh_announcements(false).await;
    });

    widget
}

impl AccountWidget {
    pub fn on_change(&self, cb: impl Fn() + 'static) {
        self.on_change.borrow_mut().push(Rc::new(cb));
    }

    pub fn set_voucher_apply_handler(&self, cb: impl Fn(String) + 'static) {
        *self.on_apply_voucher.borrow_mut() = Some(Rc::new(cb));
    }

    fn emit_change(&self) {
        let cbs = self.on_change.borrow().clone();
        for cb in cbs {
            cb();
        }
    }

    pub async fn refresh_announcements(&self, force: bool) {
        if let Ok(items) = api::get_announcements(force).await {
            *self.announcements.borrow_mut() = items;
            self.render_header_controls();
            self.render_notif_modal_content();
            self.render_home_strip();
            self.emit_change();
        }
    }

    pub fn eligible_announcements(&self) -> Vec<Announcement> {
        let user = storage::get_customer_session().map(|s| s.user);
        visible_announcements(&self.announcements.borrow(), user.as_ref())
    }

    pub fn render_header_controls(&self) {
        let Some(host) = dom::by_id("lf-account-controls") else {
            return;
        };
        host.set_inner_html("");

        let user = storage::get_customer_session().map(|s| s.user);
        let vis = visible_announcements(&self.announcements.borrow(), user.as_ref());
        let read_ids = storage::get_read_notif_ids();
        let unread = vis.iter().filter(|a| !read_ids.contains(&a.id)).count();

        if let Ok(bell) = dom::create_el("button", "lf-icon-btn", None) {
            bell.set_id("user-notif-btn");
            dom::set_attr(&bell, "type", "button");
            dom::set_attr(&bell, "aria-label", &self.i18n.t("notif.aria"));
            bell.set_inner_html(BELL_SVG);
            if let Ok(badge) = dom::create_el("span", "lf-notif-badge", Some(&unread.to_string())) {
                badge.set_id("user-notif-badge");
                badge.set_hidden(unread == 0);
                let _ = bell.append_child(&badge);
            }
            let w_c = self.clone();
            dom::add_listener(&bell, "click", move |_: Event| {
                w_c.open_notif_modal();
            });
            let _ = host.append_child(&bell);
        }

        if let Some(u) = user {
            let label = if !u.username.is_empty() {
                format!("@{}", u.username)
            } else {
                u.name.split_whitespace().next().unwrap_or("Member").to_string()
            };
            let href = format!("{}user/profil.html", self.base_path);
            if let Ok(link) = dom::create_el("a", "lf-auth-btn is-member", None) {
                link.set_id("user-auth-btn");
                dom::set_attr(&link, "href", &href);
                dom::set_attr(&link, "aria-label", &label);
                link.set_inner_html(USER_SVG);
                if let Ok(sp) = dom::create_el("span", "lf-auth-btn-label", Some(&label)) {
                    let _ = link.append_child(&sp);
                }
                let _ = host.append_child(&link);
            }
        } else if let Ok(btn) = dom::create_el("button", "lf-auth-btn", None) {
            btn.set_id("user-auth-btn");
            dom::set_attr(&btn, "type", "button");
            btn.set_inner_html(USER_SVG);
            if let Ok(sp) = dom::create_el("span", "lf-auth-btn-label", Some(&self.i18n.t("account.signInBtn"))) {
                let _ = btn.append_child(&sp);
            }
            let w_c = self.clone();
            dom::add_listener(&btn, "click", move |_: Event| {
                w_c.open_auth_modal("login");
            });
            let _ = host.append_child(&btn);
        }
    }

    pub fn open_notif_modal(&self) {
        self.ensure_modals();
        self.render_notif_modal_content();
        if let Some(bd) = dom::html_by_id("user-notif-modal") {
            bd.set_hidden(false);
        }
    }

    pub fn open_auth_modal(&self, tab: &str) {
        *self.auth_tab.borrow_mut() = tab.to_string();
        self.ensure_modals();
        self.render_auth_modal_content();
        if let Some(bd) = dom::html_by_id("user-auth-modal") {
            bd.set_hidden(false);
        }
    }

    fn close_modals(&self) {
        if let Some(bd) = dom::html_by_id("user-notif-modal") {
            bd.set_hidden(true);
        }
        if let Some(bd) = dom::html_by_id("user-auth-modal") {
            bd.set_hidden(true);
        }
    }

    fn bind_global_escape(&self) {
        if let Ok(doc) = dom::document() {
            let w_c = self.clone();
            dom::add_listener(&doc, "keydown", move |e: Event| {
                if let Ok(ke) = e.dyn_into::<KeyboardEvent>() {
                    if ke.key() == "Escape" {
                        w_c.close_modals();
                    }
                }
            });
        }
    }

    fn ensure_modals(&self) {
        let Ok(doc) = dom::document() else {
            return;
        };
        let Some(body) = doc.body() else {
            return;
        };

        if dom::by_id("user-notif-modal").is_none() {
            if let Ok(bd) = dom::create_el("div", "lf-modal-backdrop", None) {
                bd.set_id("user-notif-modal");
                bd.set_hidden(true);
                let w_bd = self.clone();
                let bd_c = bd.clone();
                dom::add_listener(&bd, "click", move |e: Event| {
                    if let Some(t) = e.target().and_then(|x| x.dyn_into::<web_sys::Element>().ok()) {
                        if t == *bd_c {
                            w_bd.close_modals();
                        }
                    }
                });
                if let Ok(dialog) = dom::create_el("div", "lf-modal", None) {
                    dialog.set_id("user-notif-dialog");
                    dom::set_attr(&dialog, "role", "dialog");
                    dom::set_attr(&dialog, "aria-modal", "true");
                    dom::set_attr(&dialog, "aria-labelledby", "user-notif-title");
                    let _ = bd.append_child(&dialog);
                }
                let _ = body.append_child(&bd);
            }
        }

        if dom::by_id("user-auth-modal").is_none() {
            if let Ok(bd) = dom::create_el("div", "lf-modal-backdrop", None) {
                bd.set_id("user-auth-modal");
                bd.set_hidden(true);
                let w_bd = self.clone();
                let bd_c = bd.clone();
                dom::add_listener(&bd, "click", move |e: Event| {
                    if let Some(t) = e.target().and_then(|x| x.dyn_into::<web_sys::Element>().ok()) {
                        if t == *bd_c {
                            w_bd.close_modals();
                        }
                    }
                });
                if let Ok(dialog) = dom::create_el("div", "lf-modal", None) {
                    dialog.set_id("user-auth-dialog");
                    dom::set_attr(&dialog, "role", "dialog");
                    dom::set_attr(&dialog, "aria-modal", "true");
                    dom::set_attr(&dialog, "aria-labelledby", "user-auth-title");
                    let _ = bd.append_child(&dialog);
                }
                let _ = body.append_child(&bd);
            }
        }
    }

    fn render_home_strip(&self) {
        let Some(strip) = dom::html_by_id("announcements-strip") else {
            return;
        };
        let vis = self.eligible_announcements();
        strip.set_inner_html("");
        if vis.is_empty() {
            strip.set_hidden(true);
            return;
        }
        strip.set_hidden(false);

        for ann in vis.iter().take(3) {
            let cls = if ann.is_specific() {
                "lf-ann-card is-personal"
            } else {
                "lf-ann-card"
            };
            let Ok(card) = dom::create_el("article", cls, None) else { continue };
            if let Ok(head) = dom::create_el("div", "lf-ann-card-head", None) {
                if let Ok(pill) = dom::create_el(
                    "span",
                    category_pill_class(&ann.category),
                    Some(&category_label(&self.i18n, &ann.category)),
                ) {
                    let _ = head.append_child(&pill);
                }
                let aud_lbl = if ann.is_specific() {
                    self.i18n.t("voucher.personalBadge")
                } else {
                    self.i18n.t("voucher.generalBadge")
                };
                if let Ok(aud) = dom::create_el("span", "text-[10px] font-bold text-text-secondary", Some(&aud_lbl)) {
                    let _ = head.append_child(&aud);
                }
                let _ = card.append_child(&head);
            }
            if let Ok(t) = dom::create_el("div", "lf-ann-card-title", Some(&ann.title)) {
                let _ = card.append_child(&t);
            }
            if let Ok(m) = dom::create_el("div", "lf-ann-card-msg", Some(&ann.message)) {
                let _ = card.append_child(&m);
            }
            let w_c = self.clone();
            dom::set_attr(&card, "role", "button");
            dom::set_attr(&card, "tabindex", "0");
            card.style().set_property("cursor", "pointer").ok();
            dom::add_listener(&card, "click", move |_: Event| {
                w_c.open_notif_modal();
            });
            let _ = strip.append_child(&card);
        }
    }

    pub fn render_notif_modal_content(&self) {
        let Some(dialog) = dom::by_id("user-notif-dialog") else {
            return;
        };
        dialog.set_inner_html("");

        let user = storage::get_customer_session().map(|s| s.user);
        let vis = visible_announcements(&self.announcements.borrow(), user.as_ref());
        let read_ids = storage::get_read_notif_ids();
        let active_filter = self.notif_filter.borrow().clone();

        // Header
        if let Ok(hdr) = dom::create_el("div", "lf-modal-header", None) {
            if let Ok(h2) = dom::create_el("h2", "lf-modal-title", Some(&self.i18n.t("notif.modalTitle"))) {
                h2.set_id("user-notif-title");
                let _ = hdr.append_child(&h2);
            }
            if let Ok(close) = dom::create_el("button", "ax-btn ax-btn-outline min-h-[34px] px-2.5 py-1 text-xs", Some("×")) {
                dom::set_attr(&close, "type", "button");
                dom::set_attr(&close, "aria-label", "Close");
                let w_c = self.clone();
                dom::add_listener(&close, "click", move |_: Event| w_c.close_modals());
                let _ = hdr.append_child(&close);
            }
            let _ = dialog.append_child(&hdr);
        }

        // Body
        let Ok(body) = dom::create_el("div", "lf-modal-body", None) else { return };

        if user.is_none() {
            if let Ok(banner) = dom::create_el("div", "lf-perks-box flex flex-col gap-2", None) {
                if let Ok(p) = dom::create_el("div", "font-bold", Some(&self.i18n.t("notif.guestBanner"))) {
                    let _ = banner.append_child(&p);
                }
                if let Ok(btn) = dom::create_el("button", "ax-btn ax-btn-primary min-h-[34px] px-3 py-1.5 text-xs w-fit", Some(&self.i18n.t("account.openAuthBtn"))) {
                    dom::set_attr(&btn, "type", "button");
                    let w_c = self.clone();
                    dom::add_listener(&btn, "click", move |_: Event| {
                        w_c.close_modals();
                        w_c.open_auth_modal("register");
                    });
                    let _ = banner.append_child(&btn);
                }
                let _ = body.append_child(&banner);
            }
        }

        if let Ok(tabs) = dom::create_el("div", "lf-tabs is-3", None) {
            for (key, lbl_key) in [
                ("all", "notif.tabAll"),
                ("personal", "notif.tabPersonal"),
                ("general", "notif.tabGeneral"),
            ] {
                let cls = if active_filter == key { "lf-tab is-active" } else { "lf-tab" };
                if let Ok(tb) = dom::create_el("button", cls, Some(&self.i18n.t(lbl_key))) {
                    dom::set_attr(&tb, "type", "button");
                    dom::set_attr(&tb, "data-notif-tab", key);
                    let w_c = self.clone();
                    let k = key.to_string();
                    dom::add_listener(&tb, "click", move |_: Event| {
                        *w_c.notif_filter.borrow_mut() = k.clone();
                        w_c.render_notif_modal_content();
                    });
                    let _ = tabs.append_child(&tb);
                }
            }
            let _ = body.append_child(&tabs);
        }

        let filtered: Vec<&Announcement> = vis
            .iter()
            .filter(|a| match active_filter.as_str() {
                "personal" => a.is_specific(),
                "general" => !a.is_specific(),
                _ => true,
            })
            .collect();

        if filtered.is_empty() {
            if let Ok(empty) = dom::create_el("p", "text-xs text-text-secondary text-center py-6", Some(&self.i18n.t("notif.empty"))) {
                let _ = body.append_child(&empty);
            }
        } else {
            for ann in filtered {
                let is_unread = !read_ids.contains(&ann.id);
                let mut cls = "lf-notif-item".to_string();
                if is_unread {
                    cls.push_str(" is-unread");
                }
                if ann.is_specific() {
                    cls.push_str(" is-personal");
                }
                let Ok(item) = dom::create_el("article", &cls, None) else { continue };
                if let Ok(meta) = dom::create_el("div", "lf-notif-meta", None) {
                    if let Ok(pill) = dom::create_el(
                        "span",
                        category_pill_class(&ann.category),
                        Some(&category_label(&self.i18n, &ann.category)),
                    ) {
                        let _ = meta.append_child(&pill);
                    }
                    let aud_txt = if ann.is_specific() {
                        self.i18n.t("voucher.personalBadge")
                    } else {
                        self.i18n.t("voucher.generalBadge")
                    };
                    if let Ok(ap) = dom::create_el("span", "lf-pill lf-pill-muted", Some(&aud_txt)) {
                        let _ = meta.append_child(&ap);
                    }
                    if !ann.created_at.is_empty() {
                        let dt = storage::format_datetime_locale(&ann.created_at, self.i18n.lang());
                        if let Ok(ds) = dom::create_el("span", "", Some(&dt)) {
                            let _ = meta.append_child(&ds);
                        }
                    }
                    let _ = item.append_child(&meta);
                }
                if let Ok(t) = dom::create_el("div", "text-sm font-extrabold text-text-primary", Some(&ann.title)) {
                    let _ = item.append_child(&t);
                }
                if let Ok(m) = dom::create_el("p", "text-xs leading-relaxed text-text-secondary", Some(&ann.message)) {
                    let _ = item.append_child(&m);
                }

                if ann.has_voucher() {
                    if let Ok(vb) = dom::create_el("div", "lf-voucher-box", None) {
                        if let Ok(left) = dom::create_el("div", "flex flex-col gap-0.5", None) {
                            if let Ok(code) = dom::create_el("span", "lf-voucher-code", Some(&ann.voucher_code)) {
                                let _ = left.append_child(&code);
                            }
                            let mut note_parts = Vec::new();
                            if ann.min_order > 0 {
                                note_parts.push(self.i18n.t_vars(
                                    "voucher.minOrderNote",
                                    &[("min", &self.i18n.format_idr(ann.min_order))],
                                ));
                            }
                            if !ann.expires_at.is_empty() {
                                note_parts.push(self.i18n.t_vars(
                                    "voucher.expiresNote",
                                    &[("date", &ann.expires_at)],
                                ));
                            }
                            if !note_parts.is_empty() {
                                if let Ok(np) = dom::create_el("span", "text-[11px] text-text-secondary", Some(&note_parts.join(" · "))) {
                                    let _ = left.append_child(&np);
                                }
                            }
                            let _ = vb.append_child(&left);
                        }
                        if let Ok(actions) = dom::create_el("div", "flex gap-1.5", None) {
                            if let Ok(copy_btn) = dom::create_el("button", "ax-btn ax-btn-outline min-h-[32px] px-2.5 py-1 text-[11px]", Some(&self.i18n.t("voucher.copyBtn"))) {
                                dom::set_attr(&copy_btn, "type", "button");
                                let code_c = ann.voucher_code.clone();
                                let msg_c = self.i18n.t_vars("voucher.copied", &[("code", &code_c)]);
                                dom::add_listener(&copy_btn, "click", move |_: Event| {
                                    let code_in = code_c.clone();
                                    let msg_in = msg_c.clone();
                                    spawn_local(async move {
                                        let _ = crate::bridge::copy_to_clipboard(&code_in).await;
                                        show_customer_toast(&msg_in);
                                    });
                                });
                                let _ = actions.append_child(&copy_btn);
                            }
                            if let Ok(use_btn) = dom::create_el("button", "ax-btn ax-btn-primary min-h-[32px] px-2.5 py-1 text-[11px]", Some(&self.i18n.t("voucher.useBtn"))) {
                                dom::set_attr(&use_btn, "type", "button");
                                let code_c = ann.voucher_code.clone();
                                let id_c = ann.id.clone();
                                let w_c = self.clone();
                                dom::add_listener(&use_btn, "click", move |_: Event| {
                                    storage::mark_notif_read(&id_c);
                                    storage::set_active_voucher_code(&code_c);
                                    w_c.close_modals();
                                    w_c.render_header_controls();
                                    let maybe_cb = w_c.on_apply_voucher.borrow().clone();
                                    if let Some(cb) = maybe_cb {
                                        cb(code_c.clone());
                                    } else {
                                        let cart_url = format!("{}cart/", w_c.base_path);
                                        if let Ok(win) = dom::window() {
                                            let _ = win.location().set_href(&cart_url);
                                        }
                                    }
                                });
                                let _ = actions.append_child(&use_btn);
                            }
                            let _ = vb.append_child(&actions);
                        }
                        let _ = item.append_child(&vb);
                    }
                }
                let _ = body.append_child(&item);
            }
        }
        let _ = dialog.append_child(&body);

        // Footer
        if let Ok(ftr) = dom::create_el("div", "lf-modal-footer", None) {
            if !vis.is_empty() {
                if let Ok(mark_btn) = dom::create_el("button", "ax-btn ax-btn-yellow min-h-[36px] px-3.5 text-xs", Some(&self.i18n.t("notif.markAllRead"))) {
                    dom::set_attr(&mark_btn, "type", "button");
                    let all_ids: Vec<String> = vis.iter().map(|a| a.id.clone()).collect();
                    let w_c = self.clone();
                    dom::add_listener(&mark_btn, "click", move |_: Event| {
                        storage::mark_all_notifs_read(&all_ids);
                        w_c.render_header_controls();
                        w_c.render_notif_modal_content();
                    });
                    let _ = ftr.append_child(&mark_btn);
                }
            }
            let _ = dialog.append_child(&ftr);
        }
    }

    fn render_auth_modal_content(&self) {
        let Some(dialog) = dom::by_id("user-auth-dialog") else {
            return;
        };
        dialog.set_inner_html("");
        let active_tab = self.auth_tab.borrow().clone();

        if let Ok(hdr) = dom::create_el("div", "lf-modal-header", None) {
            if let Ok(title_wrap) = dom::create_el("h2", "lf-modal-title", None) {
                title_wrap.set_id("user-auth-title");
                if let Ok(img) = dom::create_el("img", "lf-logo-img lf-logo-sm", None) {
                    dom::set_attr(&img, "src", &format!("{}assets/img/lessfille-logo.jpg", self.base_path));
                    dom::set_attr(&img, "alt", "Chicken LessFille Solo");
                    let _ = title_wrap.append_child(&img);
                }
                if let Ok(sp) = dom::create_el("span", "", Some(&self.i18n.t("account.modalTitle"))) {
                    let _ = title_wrap.append_child(&sp);
                }
                let _ = hdr.append_child(&title_wrap);
            }
            if let Ok(close) = dom::create_el("button", "ax-btn ax-btn-outline min-h-[34px] px-2.5 py-1 text-xs", Some("×")) {
                dom::set_attr(&close, "type", "button");
                dom::set_attr(&close, "aria-label", "Close");
                let w_c = self.clone();
                dom::add_listener(&close, "click", move |_: Event| w_c.close_modals());
                let _ = hdr.append_child(&close);
            }
            let _ = dialog.append_child(&hdr);
        }

        let Ok(body) = dom::create_el("div", "lf-modal-body", None) else { return };

        if let Ok(tabs) = dom::create_el("div", "lf-tabs", None) {
            for (k, lbl) in [("login", "account.tabLogin"), ("register", "account.tabRegister")] {
                let cls = if active_tab == k { "lf-tab is-active" } else { "lf-tab" };
                if let Ok(tb) = dom::create_el("button", cls, Some(&self.i18n.t(lbl))) {
                    dom::set_attr(&tb, "type", "button");
                    dom::set_attr(&tb, "data-auth-tab", k);
                    let w_c = self.clone();
                    let tab_k = k.to_string();
                    dom::add_listener(&tb, "click", move |_: Event| {
                        *w_c.auth_tab.borrow_mut() = tab_k.clone();
                        w_c.render_auth_modal_content();
                    });
                    let _ = tabs.append_child(&tb);
                }
            }
            let _ = body.append_child(&tabs);
        }

        if let Ok(perks) = dom::create_el("div", "lf-perks-box", None) {
            if let Ok(pt) = dom::create_el("div", "font-extrabold", Some(&self.i18n.t("account.perksTitle"))) {
                let _ = perks.append_child(&pt);
            }
            if let Ok(ul) = dom::create_el("ul", "", None) {
                for pk in ["account.perk1", "account.perk2", "account.perk3", "account.perk4"] {
                    if let Ok(li) = dom::create_el("li", "", Some(&self.i18n.t(pk))) {
                        let _ = ul.append_child(&li);
                    }
                }
                let _ = perks.append_child(&ul);
            }
            let _ = body.append_child(&perks);
        }

        let fb_id = "lf-auth-feedback";
        if active_tab == "register" {
            let Ok(form) = dom::create_el("form", "space-y-3", None) else { return };
            form.set_id("lf-register-form");
            dom::set_attr(&form, "novalidate", "true");
            form.set_inner_html(&format!(
                r#"<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div class="lf-field-group"><label class="lf-field-label" for="reg-name">{}</label><input id="reg-name" type="text" class="ax-input min-h-[40px] py-2 text-xs" required /></div>
                    <div class="lf-field-group"><label class="lf-field-label" for="reg-username">{}</label><input id="reg-username" type="text" class="ax-input min-h-[40px] py-2 text-xs" placeholder="@username" required /></div>
                  </div>
                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div class="lf-field-group"><label class="lf-field-label" for="reg-email">{}</label><input id="reg-email" type="email" class="ax-input min-h-[40px] py-2 text-xs" required /></div>
                    <div class="lf-field-group"><label class="lf-field-label" for="reg-phone">{}</label><input id="reg-phone" type="tel" class="ax-input min-h-[40px] py-2 text-xs" placeholder="08..." /></div>
                  </div>
                  <div class="lf-field-group"><label class="lf-field-label" for="reg-password">{}</label><input id="reg-password" type="password" class="ax-input min-h-[40px] py-2 text-xs" required /></div>
                  <div class="lf-field-group"><label class="lf-field-label" for="reg-address">{}</label><textarea id="reg-address" rows="2" class="ax-textarea text-xs"></textarea></div>
                  <p id="{fb_id}" class="lf-feedback" hidden></p>
                  <button type="submit" class="ax-btn-lg ax-btn-primary w-full">{}</button>"#,
                self.i18n.t("account.nameLabel"),
                self.i18n.t("account.usernameLabel"),
                self.i18n.t("account.emailLabel"),
                self.i18n.t("account.phoneLabel"),
                self.i18n.t("account.passwordLabel"),
                self.i18n.t("account.addressLabel"),
                self.i18n.t("account.submitRegister"),
            ));
            let w_c = self.clone();
            dom::add_listener(&form, "submit", move |e: Event| {
                e.prevent_default();
                let name = dom::input_by_id("reg-name").map(|i| i.value().trim().to_string()).unwrap_or_default();
                let username = dom::input_by_id("reg-username").map(|i| i.value().trim().trim_start_matches('@').to_ascii_lowercase()).unwrap_or_default();
                let email = dom::input_by_id("reg-email").map(|i| i.value().trim().to_ascii_lowercase()).unwrap_or_default();
                let phone = dom::input_by_id("reg-phone").map(|i| i.value().trim().to_string()).unwrap_or_default();
                let password = dom::input_by_id("reg-password").map(|i| i.value()).unwrap_or_default();
                let address = dom::textarea_by_id("reg-address").map(|i| i.value().trim().to_string()).unwrap_or_default();
                if name.is_empty() || username.is_empty() || email.is_empty() {
                    set_auth_feedback(fb_id, &w_c.i18n.t("account.errRequired"), false);
                    return;
                }
                if password.len() < 6 {
                    set_auth_feedback(fb_id, &w_c.i18n.t("account.errPasswordLen"), false);
                    return;
                }
                let w_in = w_c.clone();
                spawn_local(async move {
                    let payload = json!({
                        "name": name, "username": username, "email": email,
                        "phone": phone, "password": password, "address": address,
                    });
                    match api::register_customer(payload).await {
                        Ok((token, user)) => {
                            storage::save_customer_session(token, user.clone());
                            storage::save_user_profile(storage::UserProfilePatch {
                                name: Some(user.name.clone()),
                                email: Some(user.email.clone()),
                                phone: Some(user.phone.clone()),
                                address: Some(user.address.clone()),
                                branch: if user.branch.is_empty() { None } else { Some(user.branch.clone()) },
                            });
                            w_in.close_modals();
                            w_in.refresh_announcements(true).await;
                            w_in.render_header_controls();
                            w_in.emit_change();
                            show_customer_toast(&w_in.i18n.t("account.registerSuccess"));
                        }
                        Err(err) => set_auth_feedback(fb_id, &err.message, false),
                    }
                });
            });
            let _ = body.append_child(&form);
        } else {
            let Ok(form) = dom::create_el("form", "space-y-3", None) else { return };
            form.set_id("lf-login-form");
            dom::set_attr(&form, "novalidate", "true");
            form.set_inner_html(&format!(
                r#"<div class="lf-field-group"><label class="lf-field-label" for="cust-login-ident">{}</label><input id="cust-login-ident" type="text" class="ax-input min-h-[42px] py-2 text-xs" placeholder="{}" required /></div>
                  <div class="lf-field-group"><label class="lf-field-label" for="cust-login-pwd">{}</label><input id="cust-login-pwd" type="password" class="ax-input min-h-[42px] py-2 text-xs" required /></div>
                  <p id="{fb_id}" class="lf-feedback" hidden></p>
                  <button type="submit" class="ax-btn-lg ax-btn-primary w-full">{}</button>"#,
                self.i18n.t("account.identifierLabel"),
                self.i18n.t("account.identifierPlaceholder"),
                self.i18n.t("account.passwordLabel"),
                self.i18n.t("account.submitLogin"),
            ));
            let w_c = self.clone();
            dom::add_listener(&form, "submit", move |e: Event| {
                e.prevent_default();
                let ident = dom::input_by_id("cust-login-ident").map(|i| i.value().trim().to_string()).unwrap_or_default();
                let pwd = dom::input_by_id("cust-login-pwd").map(|i| i.value()).unwrap_or_default();
                if ident.is_empty() || pwd.is_empty() {
                    set_auth_feedback(fb_id, &w_c.i18n.t("account.errRequired"), false);
                    return;
                }
                let w_in = w_c.clone();
                spawn_local(async move {
                    match api::login_customer(&ident, &pwd).await {
                        Ok((token, user)) => {
                            storage::save_customer_session(token, user.clone());
                            storage::save_user_profile(storage::UserProfilePatch {
                                name: Some(user.name.clone()),
                                email: Some(user.email.clone()),
                                phone: Some(user.phone.clone()),
                                address: Some(user.address.clone()),
                                branch: if user.branch.is_empty() { None } else { Some(user.branch.clone()) },
                            });
                            let uname = if user.username.is_empty() { user.name.clone() } else { user.username.clone() };
                            w_in.close_modals();
                            w_in.refresh_announcements(false).await;
                            w_in.render_header_controls();
                            w_in.emit_change();
                            show_customer_toast(&w_in.i18n.t_vars("account.loginSuccess", &[("username", &uname)]));
                        }
                        Err(err) => set_auth_feedback(fb_id, &err.message, false),
                    }
                });
            });
            let _ = body.append_child(&form);
        }

        let _ = dialog.append_child(&body);
    }
}

fn set_auth_feedback(id: &str, msg: &str, ok: bool) {
    if let Some(el) = dom::html_by_id(id) {
        el.set_hidden(msg.is_empty());
        el.set_text_content(Some(msg));
        el.set_class_name(if ok { "lf-feedback is-success" } else { "lf-feedback" });
    }
}
