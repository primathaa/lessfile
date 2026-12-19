use lessfile_core::models::{AdminSession, Product, Settings, Transaction};
use web_sys::Event;

use crate::admin::{auth, toast};
use crate::cache::{self, CacheResource};
use crate::{dom, i18n::I18nState, storage, theme::ThemeState};

struct NavItem {
    id: &'static str,
    label_key: &'static str,
    href: &'static str,
    icon: &'static str,
}

const NAV_ITEMS: &[NavItem] = &[
    NavItem { id: "home", label_key: "admin.nav.home", href: "./home.html", icon: "grid" },
    NavItem { id: "barang", label_key: "admin.nav.barang", href: "./barang.html", icon: "box" },
    NavItem { id: "uang", label_key: "admin.nav.uang", href: "./uang.html", icon: "wallet" },
    NavItem { id: "jam", label_key: "admin.nav.jam", href: "./jam.html", icon: "clock" },
    NavItem { id: "user", label_key: "admin.nav.user", href: "./user.html", icon: "users" },
    NavItem { id: "pengumuman", label_key: "admin.nav.pengumuman", href: "./pengumuman.html", icon: "megaphone" },
    NavItem { id: "pengaturan", label_key: "admin.nav.pengaturan", href: "./pengaturan.html", icon: "sliders" },
    NavItem { id: "audit", label_key: "admin.nav.audit", href: "./audit.html", icon: "list" },
];

fn icon_svg(name: &str) -> &'static str {
    match name {
        "grid" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>"#,
        "box" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>"#,
        "wallet" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>"#,
        "clock" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>"#,
        "users" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>"#,
        "megaphone" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m3 11 18-5v12L3 13v-2z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>"#,
        "sliders" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>"#,
        "list" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>"#,
        "store" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>"#,
        "logout" => r#"<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>"#,
        _ => "",
    }
}

pub fn initials_for(name: &str) -> String {
    let out: String = name
        .split_whitespace()
        .filter_map(|s| s.chars().next())
        .take(2)
        .collect::<String>()
        .to_uppercase();
    if out.is_empty() {
        "A".to_string()
    } else {
        out
    }
}

#[derive(Clone)]
pub struct AdminShell {
    pub session: AdminSession,
    pub i18n: I18nState,
    pub theme: ThemeState,
    active_page: &'static str,
}

impl AdminShell {
    pub fn init(active_page: &'static str) -> Option<Self> {
        let i18n = I18nState::new_admin();
        let theme = ThemeState::new_admin();
        let session = auth::guard()?;

        let shell = Self {
            session,
            i18n,
            theme,
            active_page,
        };

        shell.ensure_skip_link();
        shell.render_sidebar();
        shell.render_topbar();
        shell.sync_cached_status();

        let s_lang = shell.clone();
        shell.i18n.on_change(move |_| {
            s_lang.render_sidebar();
            s_lang.sync_topbar_text();
            s_lang.sync_cached_status();
            s_lang.i18n.apply_static_translations();
        });

        Some(shell)
    }

    fn ensure_skip_link(&self) {
        if let Some(main) = dom::qs("main.admin-content") {
            if main.id().is_empty() {
                main.set_id("main-content");
            }
        }
        if dom::qs(".skip-link").is_none() {
            if let Ok(Some(body)) = dom::document().map(|d| d.body()) {
                if let Ok(link) = dom::create_el("a", "skip-link", Some(&self.i18n.t("admin.skipToContent"))) {
                    dom::set_attr(&link, "href", "#main-content");
                    let _ = body.insert_before(&link, body.first_child().as_ref());
                }
            }
        }
    }

    pub fn update_admin_chip(&self, name: &str) {
        if let Some(avatar) = dom::by_id("admin-chip-avatar") {
            avatar.set_text_content(Some(&initials_for(name)));
        }
        if let Some(name_el) = dom::by_id("admin-chip-name") {
            name_el.set_text_content(Some(name));
        }
    }

    pub fn update_connection_badge(&self) {
        if let Some(pill) = dom::by_id("conn-pill-text") {
            let target = storage::resolve_api_target();
            let text = if target.is_local() {
                self.i18n.t("admin.connLocal")
            } else {
                self.i18n.t("admin.connSheets")
            };
            pill.set_text_content(Some(&text));
        }
    }

    fn render_sidebar(&self) {
        let Some(sidebar) = dom::by_id("admin-sidebar") else {
            return;
        };
        let mut links_html = String::new();
        for item in NAV_ITEMS {
            let active = item.id == self.active_page;
            let cls = if active {
                "sidebar-link is-active"
            } else {
                "sidebar-link"
            };
            let current_attr = if active { r#" aria-current="page""# } else { "" };
            let label = self.i18n.t(item.label_key);
            links_html.push_str(&format!(
                r#"<a href="{}" class="{}"{}>{}<span>{}</span></a>"#,
                item.href,
                cls,
                current_attr,
                icon_svg(item.icon),
                label
            ));
        }

        let brand_title = self.i18n.t("admin.brandTitle");
        let brand_sub = self.i18n.t("admin.brandSub");
        let nav_aria = self.i18n.t("admin.navAria");
        let storefront_lbl = self.i18n.t("admin.viewStorefront");
        let logout_lbl = self.i18n.t("admin.logout");

        sidebar.set_inner_html(&format!(
            r#"<div>
                <div class="sidebar-brand">
                  <img src="../assets/img/lessfille-logo.jpg" alt="Chicken LessFille Solo" width="38" height="38" style="width:38px;height:38px;border-radius:9px;object-fit:cover;border:2px solid var(--accent);background:#F5B400;flex-shrink:0;" />
                  <div>
                    <div class="sidebar-brand-title">{brand_title}</div>
                    <div class="sidebar-brand-sub">{brand_sub}</div>
                  </div>
                </div>
                <nav class="sidebar-nav" aria-label="{nav_aria}">{links_html}</nav>
              </div>
              <div class="sidebar-footer">
                <a href="../" class="sidebar-link">{}<span>{storefront_lbl}</span></a>
                <button type="button" id="sidebar-logout-btn" class="sidebar-link">{}<span>{logout_lbl}</span></button>
              </div>"#,
            icon_svg("store"),
            icon_svg("logout"),
        ));

        if let Some(btn) = dom::by_id("sidebar-logout-btn") {
            dom::add_listener(&btn, "click", |_: Event| auth::logout(""));
        }
    }

    fn render_topbar(&self) {
        let Some(topbar) = dom::by_id("admin-topbar") else {
            return;
        };
        let breadcrumb = self.i18n.t(&format!("admin.breadcrumbs.{}", self.active_page));
        let title = self.i18n.t(&format!("admin.titles.{}", self.active_page));
        let open_aria = self.i18n.t("admin.openMenuAria");
        let notif_aria = self.i18n.t("admin.notifAria");
        let current_name = auth::get_session()
            .map(|s| s.admin.name)
            .unwrap_or_else(|| self.session.admin.name.clone());
        let initials = initials_for(&current_name);
        let conn_lbl = if storage::resolve_api_target().is_local() {
            self.i18n.t("admin.connLocal")
        } else {
            self.i18n.t("admin.connSheets")
        };

        topbar.set_inner_html(&format!(
            r#"<div class="topbar-left">
                <button type="button" id="hamburger-btn" class="hamburger-btn" aria-controls="admin-sidebar" aria-expanded="false" aria-label="{open_aria}">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
                </button>
                <div class="topbar-title-group">
                  <div id="topbar-breadcrumb" class="topbar-breadcrumb">{breadcrumb}</div>
                  <h1 id="topbar-title" class="topbar-title">{title}</h1>
                </div>
              </div>
              <div class="topbar-right">
                <span class="conn-pill"><span class="conn-dot"></span><span id="conn-pill-text">{conn_lbl}</span></span>
                <div id="admin-lang-toggle" class="admin-lang-toggle" data-admin-lang-toggle></div>
                <button type="button" id="admin-theme-toggle" class="admin-theme-btn" data-admin-theme-toggle></button>
                <button type="button" id="notif-bell-btn" class="notif-btn" aria-label="{notif_aria}">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                  <span id="notif-count-badge" class="notif-badge" hidden>0</span>
                </button>
                <div class="admin-chip">
                  <span id="admin-chip-avatar" class="admin-avatar">{initials}</span>
                  <span id="admin-chip-name" class="admin-chip-name">{current_name}</span>
                </div>
              </div>"#
        ));

        self.i18n.mount_admin_toggle("#admin-lang-toggle");
        self.theme.mount_admin_toggle("#admin-theme-toggle", &self.i18n);

        if let (Some(hbg), Some(sidebar), Some(backdrop)) = (
            dom::by_id("hamburger-btn"),
            dom::by_id("admin-sidebar"),
            dom::by_id("sidebar-backdrop"),
        ) {
            let h1 = hbg.clone();
            let s1 = sidebar.clone();
            let b1 = backdrop.clone();
            let i1 = self.i18n.clone();
            dom::add_listener(&hbg, "click", move |_: Event| {
                let open = s1.class_list().contains("is-open");
                let next = !open;
                let _ = s1.class_list().toggle_with_force("is-open", next);
                let _ = b1.class_list().toggle_with_force("is-open", next);
                dom::set_attr(&h1, "aria-expanded", if next { "true" } else { "false" });
                dom::set_attr(
                    &h1,
                    "aria-label",
                    &if next {
                        i1.t("admin.closeMenuAria")
                    } else {
                        i1.t("admin.openMenuAria")
                    },
                );
            });

            let h2 = hbg;
            let s2 = sidebar;
            let b2 = backdrop.clone();
            let i2 = self.i18n.clone();
            dom::add_listener(&backdrop, "click", move |_: Event| {
                let _ = s2.class_list().remove_1("is-open");
                let _ = b2.class_list().remove_1("is-open");
                dom::set_attr(&h2, "aria-expanded", "false");
                dom::set_attr(&h2, "aria-label", &i2.t("admin.openMenuAria"));
            });
        }

        if let Some(notif_btn) = dom::by_id("notif-bell-btn") {
            let i_n = self.i18n.clone();
            dom::add_listener(&notif_btn, "click", move |_: Event| {
                let (_, msgs) = compute_cached_alerts(&i_n);
                if msgs.is_empty() {
                    toast::show_toast(&i_n.t("admin.notifNone"), "info");
                } else {
                    toast::show_toast(&msgs.join(" · "), "warn");
                }
            });
        }
    }

    fn sync_topbar_text(&self) {
        if let Some(bc) = dom::by_id("topbar-breadcrumb") {
            bc.set_text_content(Some(&self.i18n.t(&format!("admin.breadcrumbs.{}", self.active_page))));
        }
        if let Some(title) = dom::by_id("topbar-title") {
            title.set_text_content(Some(&self.i18n.t(&format!("admin.titles.{}", self.active_page))));
        }
        if let Some(hbg) = dom::by_id("hamburger-btn") {
            let is_open = hbg.get_attribute("aria-expanded").as_deref() == Some("true");
            dom::set_attr(
                &hbg,
                "aria-label",
                &if is_open {
                    self.i18n.t("admin.closeMenuAria")
                } else {
                    self.i18n.t("admin.openMenuAria")
                },
            );
        }
        if let Some(notif) = dom::by_id("notif-bell-btn") {
            dom::set_attr(&notif, "aria-label", &self.i18n.t("admin.notifAria"));
        }
        self.update_connection_badge();
    }

    /// Reads strictly from local cache without triggering any redundant network fetches on navigation.
    pub fn sync_cached_status(&self) {
        let target = storage::resolve_api_target();
        let b_hash = storage::base_hash(&target);
        let now = storage::now_ms();

        if let Some(banner) = dom::html_by_id("admin-maint-banner") {
            if let Some((settings, _)) = cache::read_cached::<Settings>(&b_hash, CacheResource::Settings, now) {
                let on = matches!(
                    settings.maintenance_mode.trim().to_ascii_lowercase().as_str(),
                    "true" | "1"
                );
                banner.set_hidden(!on);
                if on {
                    banner.set_text_content(Some(&self.i18n.t_vars(
                        "admin.maintActive",
                        &[("msg", &settings.maintenance_message)],
                    )));
                }
            }
        }

        if let Some(badge) = dom::html_by_id("notif-count-badge") {
            let (count, _) = compute_cached_alerts(&self.i18n);
            badge.set_hidden(count == 0);
            badge.set_text_content(Some(&count.to_string()));
        }
    }
}

fn compute_cached_alerts(i18n: &I18nState) -> (usize, Vec<String>) {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let now = storage::now_ms();
    let mut count = 0usize;
    let mut alerts = Vec::new();

    let threshold = cache::read_cached::<Settings>(&b_hash, CacheResource::Settings, now)
        .and_then(|(s, _)| s.low_stock_threshold.parse::<i64>().ok())
        .unwrap_or(10);

    if let Some((products, _)) = cache::read_cached::<Vec<Product>>(&b_hash, CacheResource::Products, now) {
        let low = products
            .iter()
            .filter(|p| p.status == "Aktif" && p.stock < threshold)
            .count();
        if low > 0 {
            count += low;
            alerts.push(i18n.t_vars(
                "admin.notifLowStock",
                &[
                    ("count", &low.to_string()),
                    ("threshold", &threshold.to_string()),
                ],
            ));
        }
    }

    if let Some((txs, _)) = cache::read_cached::<Vec<Transaction>>(&b_hash, CacheResource::Transactions, now) {
        let pending = txs
            .iter()
            .filter(|t| t.status.eq_ignore_ascii_case("Proses"))
            .count();
        if pending > 0 {
            count += pending;
            alerts.push(i18n.t_vars("admin.notifPendingTx", &[("count", &pending.to_string())]));
        }
    }

    (count, alerts)
}
