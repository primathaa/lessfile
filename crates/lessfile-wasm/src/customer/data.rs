use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll};

use lessfile_core::models::{
    Branch, Business, MenuCategory, MenuImage, MenuItem, MenuVariant, Product, SiteData,
};
use lessfile_core::normalize_menu_code;
use lessfile_core::parser::{parse_business_text, parse_menu_text};
use wasm_bindgen::closure::Closure;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::spawn_local;
use web_sys::HtmlImageElement;

use crate::api;
use crate::cache::{self, CacheResource, Freshness};
use crate::storage;

fn slugify_category(value: &str) -> String {
    let s = lessfile_core::parser::slugify(value);
    if s.is_empty() {
        "menu".to_string()
    } else {
        s
    }
}

pub fn apply_products_overlay(menu: &mut Vec<MenuCategory>, product_rows: &[Product]) {
    if menu.is_empty() || product_rows.is_empty() {
        return;
    }

    let mut by_code: HashMap<String, &Product> = HashMap::new();
    for p in product_rows {
        let code = normalize_menu_code(&p.code);
        if !code.is_empty() {
            by_code.insert(code, p);
        }
    }

    let mut matched_codes: HashSet<String> = HashSet::new();

    for cat in menu.iter_mut() {
        let old_items = std::mem::take(&mut cat.items);
        let mut next_items = Vec::with_capacity(old_items.len());

        for mut item in old_items {
            let mut updated_variants = Vec::with_capacity(item.variants.len());
            for mut variant in item.variants {
                let code = normalize_menu_code(&variant.menu_code);
                variant.menu_code = code.clone();
                if let Some(&prod) = by_code.get(&code) {
                    matched_codes.insert(code.clone());
                    let status = if prod.status.trim().is_empty() {
                        "Aktif"
                    } else {
                        prod.status.trim()
                    };
                    if status == "Nonaktif" {
                        continue;
                    }
                    let next_price = if prod.price > 0 {
                        prod.price
                    } else {
                        variant.price_idr
                    };
                    let next_stock = prod.stock;
                    if !prod.variant.trim().is_empty() {
                        variant.variant_name = prod.variant.trim().to_string();
                    }
                    variant.price_idr = next_price;
                    variant.stock = Some(next_stock);
                    variant.is_available = next_stock > 0;
                    updated_variants.push(variant);
                } else {
                    if variant.stock.is_none() {
                        variant.stock = Some(50);
                    }
                    updated_variants.push(variant);
                }
            }

            if updated_variants.is_empty() {
                continue;
            }
            if updated_variants.len() == 1 {
                let single_code = normalize_menu_code(&updated_variants[0].menu_code);
                if let Some(&prod) = by_code.get(&single_code) {
                    if !prod.name.trim().is_empty() {
                        item.name = prod.name.trim().to_string();
                    }
                }
            }
            item.variants = updated_variants;
            next_items.push(item);
        }

        cat.items = next_items;
    }

    for prod in product_rows {
        let code = normalize_menu_code(&prod.code);
        let status = if prod.status.trim().is_empty() {
            "Aktif"
        } else {
            prod.status.trim()
        };
        if code.is_empty() || matched_codes.contains(&code) || status == "Nonaktif" {
            continue;
        }

        let cat_name = if prod.category.trim().is_empty() {
            "Menu Tambahan".to_string()
        } else {
            prod.category.trim().to_string()
        };
        let cat_slug = slugify_category(&cat_name);

        let pos = menu
            .iter()
            .position(|c| c.slug == cat_slug || c.name.eq_ignore_ascii_case(&cat_name));
        let cat_idx = match pos {
            Some(i) => i,
            None => {
                menu.push(MenuCategory {
                    slug: cat_slug,
                    name: cat_name,
                    badge: String::new(),
                    description: String::new(),
                    upgrade: None,
                    items: Vec::new(),
                });
                menu.len() - 1
            }
        };

        let variant_name = if prod.variant.trim().is_empty() {
            "Regular".to_string()
        } else {
            prod.variant.trim().to_string()
        };
        let item_name = if prod.name.trim().is_empty() {
            code.clone()
        } else {
            prod.name.trim().to_string()
        };

        let new_variant = MenuVariant {
            menu_code: code.clone(),
            variant_name,
            price_idr: prod.price,
            is_available: prod.stock > 0,
            image: MenuImage {
                menu_code: code.clone(),
                file_name: None,
                url: format!("material/{code}.webp"),
                available: None,
            },
            stock: Some(prod.stock),
        };

        let target_cat = &mut menu[cat_idx];
        if let Some(existing_item) = target_cat
            .items
            .iter_mut()
            .find(|it| it.name.eq_ignore_ascii_case(&item_name))
        {
            existing_item.variants.push(new_variant);
        } else {
            target_cat.items.push(MenuItem {
                slug: slugify_category(&item_name),
                name: item_name,
                flavor_note: String::new(),
                availability_note: String::new(),
                group_label: String::new(),
                variants: vec![new_variant],
            });
        }
    }

    menu.retain(|cat| !cat.items.is_empty());
}

async fn join2<F1, F2, T1, T2>(f1: F1, f2: F2) -> (T1, T2)
where
    F1: Future<Output = T1>,
    F2: Future<Output = T2>,
    T1: Unpin,
    T2: Unpin,
{
    struct Join2<F1: Future, F2: Future> {
        f1: Pin<Box<F1>>,
        f2: Pin<Box<F2>>,
        o1: Option<F1::Output>,
        o2: Option<F2::Output>,
    }
    impl<F1: Future, F2: Future> Future for Join2<F1, F2>
    where
        F1::Output: Unpin,
        F2::Output: Unpin,
    {
        type Output = (F1::Output, F2::Output);
        fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
            let me = self.get_mut();
            if me.o1.is_none() {
                if let Poll::Ready(v) = me.f1.as_mut().poll(cx) {
                    me.o1 = Some(v);
                }
            }
            if me.o2.is_none() {
                if let Poll::Ready(v) = me.f2.as_mut().poll(cx) {
                    me.o2 = Some(v);
                }
            }
            if me.o1.is_some() && me.o2.is_some() {
                let v1 = me.o1.take().expect("o1 present");
                let v2 = me.o2.take().expect("o2 present");
                Poll::Ready((v1, v2))
            } else {
                Poll::Pending
            }
        }
    }
    Join2 {
        f1: Box::pin(f1),
        f2: Box::pin(f2),
        o1: None,
        o2: None,
    }
    .await
}

async fn fetch_base_site_data_network(base_path: &str) -> Result<SiteData, String> {
    let api_url = format!("{base_path}api/site-data");
    if let Ok(resp) = api::fetch_text_url(&api_url, true).await {
        if resp.ok && resp.content_type.to_ascii_lowercase().contains("json") {
            if let Ok(mut parsed) = serde_json::from_str::<SiteData>(&resp.text) {
                parsed.mode = Some("api".to_string());
                return Ok(parsed);
            }
        }
    }

    let biz_url = format!("{base_path}data/Chicken%20LessFille%20Solo.txt");
    let menu_url = format!("{base_path}data/lessfilemenu.txt");
    let (biz_res, menu_res) = join2(
        api::fetch_text_url(&biz_url, false),
        api::fetch_text_url(&menu_url, false),
    )
    .await;

    let biz_resp = biz_res?;
    let menu_resp = menu_res?;
    if !biz_resp.ok || !menu_resp.ok {
        return Err("Unable to load business or menu source files.".to_string());
    }

    let business = parse_business_text(&biz_resp.text);
    let branches = business.branches.clone();
    let menu = parse_menu_text(&menu_resp.text);

    Ok(SiteData {
        source: "static-files".to_string(),
        mode: Some("static".to_string()),
        business,
        branches,
        menu,
    })
}

async fn load_base_site_data(base_path: &str) -> Result<SiteData, String> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let now = storage::now_ms();

    if let Some((cached, freshness)) =
        cache::read_cached::<SiteData>(&b_hash, CacheResource::SiteData, now)
    {
        match freshness {
            Freshness::Fresh => return Ok(cached),
            Freshness::StaleSwr => {
                let bp = base_path.to_string();
                let bh = b_hash.clone();
                spawn_local(async move {
                    if let Ok(fresh) = fetch_base_site_data_network(&bp).await {
                        cache::write_cached(&bh, CacheResource::SiteData, &fresh, storage::now_ms());
                    }
                });
                return Ok(cached);
            }
            Freshness::Expired => {}
        }
    }

    let coalesce_key = cache::cache_key(&b_hash, CacheResource::SiteData);
    let bp = base_path.to_string();
    let bh = b_hash.clone();
    let outcome = cache::coalesce_fetch(coalesce_key, || async move {
        let data = fetch_base_site_data_network(&bp)
            .await
            .map_err(|msg| cache::CachedApiError {
                code: 500,
                network_error: true,
                message: msg,
            })?;
        cache::write_cached(&bh, CacheResource::SiteData, &data, storage::now_ms());
        serde_json::to_value(data).map_err(|e| cache::CachedApiError {
            code: 500,
            network_error: false,
            message: e.to_string(),
        })
    })
    .await;

    match outcome {
        Ok(val) => serde_json::from_value(val).map_err(|e| e.to_string()),
        Err(e) => Err(e.message),
    }
}

pub async fn load_site_data(base_path: &str) -> Result<SiteData, String> {
    let mut payload = load_base_site_data(base_path).await?;
    if let Ok(products) = api::get_products(false).await {
        if !products.is_empty() {
            apply_products_overlay(&mut payload.menu, &products);
        }
    }
    Ok(payload)
}

#[derive(Debug, Clone)]
pub struct BusinessAndBranches {
    pub mode: String,
    pub business: Business,
    pub branches: Vec<Branch>,
}

/// Loads Business & Branches without ever calling `GET /products`.
pub async fn load_business_and_branches(base_path: &str) -> Result<BusinessAndBranches, String> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let now = storage::now_ms();

    if let Some((cached, freshness)) =
        cache::read_cached::<SiteData>(&b_hash, CacheResource::SiteData, now)
    {
        if freshness != Freshness::Expired {
            if freshness == Freshness::StaleSwr {
                let bp = base_path.to_string();
                let bh = b_hash.clone();
                spawn_local(async move {
                    if let Ok(fresh) = fetch_base_site_data_network(&bp).await {
                        cache::write_cached(
                            &bh,
                            CacheResource::SiteData,
                            &fresh,
                            storage::now_ms(),
                        );
                    }
                });
            }
            return Ok(BusinessAndBranches {
                mode: cached.mode.unwrap_or_else(|| "static".to_string()),
                business: cached.business,
                branches: cached.branches,
            });
        }
    }

    // Try /api/site-data first (warms site_data cache too, zero /products fetch)
    let api_url = format!("{base_path}api/site-data");
    if let Ok(resp) = api::fetch_text_url(&api_url, true).await {
        if resp.ok && resp.content_type.to_ascii_lowercase().contains("json") {
            if let Ok(mut parsed) = serde_json::from_str::<SiteData>(&resp.text) {
                parsed.mode = Some("api".to_string());
                cache::write_cached(&b_hash, CacheResource::SiteData, &parsed, storage::now_ms());
                return Ok(BusinessAndBranches {
                    mode: "api".to_string(),
                    business: parsed.business,
                    branches: parsed.branches,
                });
            }
        }
    }

    // Static fallback: fetch ONLY Chicken LessFille Solo.txt (NO lessfilemenu.txt, NO /products)
    let biz_url = format!("{base_path}data/Chicken%20LessFille%20Solo.txt");
    let biz_resp = api::fetch_text_url(&biz_url, false).await?;
    if !biz_resp.ok {
        return Err("Unable to load business source file.".to_string());
    }
    let business = parse_business_text(&biz_resp.text);
    let branches = business.branches.clone();
    Ok(BusinessAndBranches {
        mode: "static".to_string(),
        business,
        branches,
    })
}

pub fn bind_menu_image(img: &HtmlImageElement, menu_code: &str, base_path: &str, mode: &str) {
    let code = menu_code.trim();
    let candidates: Vec<String> = if mode == "api" {
        vec![
            format!("{base_path}material/{code}"),
            format!("{base_path}material/{code}.webp"),
            format!("{base_path}material/0{code}.webp"),
        ]
    } else {
        vec![
            format!("{base_path}material/{code}.webp"),
            format!("{base_path}material/0{code}.webp"),
            format!("{base_path}material/{code}.png"),
            format!("{base_path}material/{code}.jpg"),
        ]
    };

    let idx = Rc::new(Cell::new(0usize));
    let img_clone = img.clone();
    let candidates_rc = Rc::new(candidates);

    let first_src = candidates_rc[0].clone();
    let on_err = Closure::wrap(Box::new(move || {
        let next = idx.get() + 1;
        idx.set(next);
        if next < candidates_rc.len() {
            img_clone.set_src(&candidates_rc[next]);
        } else {
            img_clone.set_onerror(None);
            let _ = img_clone.class_list().add_1("is-missing");
        }
    }) as Box<dyn FnMut()>);

    img.set_onerror(Some(on_err.as_ref().unchecked_ref()));
    on_err.forget();
    img.set_src(&first_src);
}

#[cfg(test)]
mod tests {
    use super::*;
    use lessfile_core::parser::parse_menu_text;

    #[test]
    fn test_apply_products_overlay_normalizes_unpadded_codes_and_deactivates() {
        let menu_txt = include_str!("../../../../data/lessfilemenu.txt");
        let mut menu = parse_menu_text(menu_txt);

        // Find Brown Melt Burger (code 0047) and Cheesy Burger (code 0048)
        let rows = vec![
            Product {
                id: "PRD-001".to_string(),
                code: "47".to_string(), // Unpadded from Sheets!
                name: "Brown Melt Burger".to_string(),
                category: "CHICKEN BURGER BY LESSFILLE".to_string(),
                variant: "Regular".to_string(),
                price: 29000,
                stock: 0,
                status: "Aktif".to_string(),
                updated_at: "2026-12-18T00:00:00Z".to_string(),
            },
            Product {
                id: "PRD-002".to_string(),
                code: "48".to_string(), // Unpadded from Sheets!
                name: "Crispy Chicken Burger".to_string(),
                category: "CHICKEN BURGER BY LESSFILLE".to_string(),
                variant: "Regular".to_string(),
                price: 24000,
                stock: 15,
                status: "Nonaktif".to_string(),
                updated_at: "2026-12-18T00:00:00Z".to_string(),
            },
            Product {
                id: "PRD-999".to_string(),
                code: "99".to_string(), // New product not in .txt
                name: "Limited Honey Chicken".to_string(),
                category: "Special Promo".to_string(),
                variant: "Jumbo".to_string(),
                price: 35000,
                stock: 8,
                status: "Aktif".to_string(),
                updated_at: "2026-12-18T00:00:00Z".to_string(),
            },
        ];

        apply_products_overlay(&mut menu, &rows);

        let burger_cat = menu
            .iter()
            .find(|c| c.name == "CHICKEN BURGER BY LESSFILLE")
            .unwrap();
        let brown_melt = burger_cat
            .items
            .iter()
            .find(|i| i.name == "Brown Melt Burger")
            .unwrap();
        assert_eq!(brown_melt.variants[0].price_idr, 29000);
        assert_eq!(brown_melt.variants[0].stock, Some(0));
        assert!(!brown_melt.variants[0].is_available);

        // Nonaktif product 0048 was removed
        assert!(!burger_cat
            .items
            .iter()
            .any(|i| i.variants.iter().any(|v| v.menu_code == "0048")));

        // New dynamic product added with normalized code "0099"
        let promo_cat = menu.iter().find(|c| c.name == "Special Promo").unwrap();
        assert_eq!(promo_cat.items[0].name, "Limited Honey Chicken");
        assert_eq!(promo_cat.items[0].variants[0].menu_code, "0099");
        assert_eq!(
            promo_cat.items[0].variants[0].image.url,
            "material/0099.webp"
        );
    }
}
