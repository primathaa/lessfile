use std::path::Path;

use lessfile_core::models::{
    Branch, Business, BusinessContact, BusinessPackage, MenuCategory, MenuImage, MenuItem,
    MenuUpgrade, MenuVariant, SiteData,
};
use rusqlite::{Connection, OpenFlags, OptionalExtension};

fn parse_json_list(raw: Option<String>) -> Vec<String> {
    raw.as_deref()
        .filter(|s| !s.trim().is_empty())
        .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
        .unwrap_or_default()
}

pub fn load_from_sqlite(db_path: &Path) -> Option<SiteData> {
    if !db_path.is_file() {
        return None;
    }

    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;

    struct BizRow {
        id: i64,
        name: String,
        title: String,
        profile_history: String,
        dining_experience: Option<String>,
        additional_notes: Option<String>,
        summary: Option<String>,
        whatsapp: Option<String>,
        email: Option<String>,
        instagram: Option<String>,
        tiktok: Option<String>,
        linktree: Option<String>,
    }

    let biz_row = conn
        .query_row(
            "SELECT id, name, title, profile_history, dining_experience, additional_notes, summary, whatsapp, email, instagram, tiktok, linktree FROM business LIMIT 1",
            [],
            |row| {
                Ok(BizRow {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    title: row.get(2)?,
                    profile_history: row.get(3)?,
                    dining_experience: row.get(4)?,
                    additional_notes: row.get(5)?,
                    summary: row.get(6)?,
                    whatsapp: row.get(7)?,
                    email: row.get(8)?,
                    instagram: row.get(9)?,
                    tiktok: row.get(10)?,
                    linktree: row.get(11)?,
                })
            },
        )
        .optional()
        .ok()??;

    struct CatRow {
        id: i64,
        slug: String,
        name: String,
        badge: Option<String>,
        description: Option<String>,
        upgrade_price_idr: Option<i64>,
        upgrade_description: Option<String>,
    }

    let cat_rows: Vec<CatRow> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, slug, name, badge, description, upgrade_price_idr, upgrade_description FROM menu_categories ORDER BY sort_order, id",
            )
            .ok()?;
        let mapped = stmt
            .query_map([], |row| {
                Ok(CatRow {
                    id: row.get(0)?,
                    slug: row.get(1)?,
                    name: row.get(2)?,
                    badge: row.get(3)?,
                    description: row.get(4)?,
                    upgrade_price_idr: row.get(5)?,
                    upgrade_description: row.get(6)?,
                })
            })
            .ok()?;
        mapped.collect::<Result<Vec<_>, _>>().ok()?
    };

    if cat_rows.is_empty() {
        return None;
    }

    let packages: Vec<BusinessPackage> = {
        let mut stmt = conn
            .prepare(
                "SELECT slug, name, starting_price_note, features_json FROM business_packages WHERE business_id = ?1 ORDER BY sort_order, id",
            )
            .ok()?;
        let mapped = stmt
            .query_map([biz_row.id], |row| {
                let starting: Option<String> = row.get(2)?;
                let features_json: Option<String> = row.get(3)?;
                Ok(BusinessPackage {
                    slug: row.get(0)?,
                    name: row.get(1)?,
                    starting_price_note: starting.unwrap_or_default(),
                    features: parse_json_list(features_json),
                })
            })
            .ok()?;
        mapped.collect::<Result<Vec<_>, _>>().ok()?
    };

    let sauces: Vec<String> = {
        let mut stmt = conn
            .prepare(
                "SELECT name FROM business_sauces WHERE business_id = ?1 ORDER BY sort_order, id",
            )
            .ok()?;
        let mapped = stmt.query_map([biz_row.id], |row| row.get(0)).ok()?;
        mapped.collect::<Result<Vec<_>, _>>().ok()?
    };

    let branches: Vec<Branch> = {
        let mut stmt = conn
            .prepare(
                "SELECT branch_number, name, area, address FROM branches WHERE business_id = ?1 ORDER BY sort_order, branch_number",
            )
            .ok()?;
        let mapped = stmt
            .query_map([biz_row.id], |row| {
                Ok(Branch {
                    branch_number: row.get(0)?,
                    name: row.get(1)?,
                    area: row.get(2)?,
                    address: row.get(3)?,
                })
            })
            .ok()?;
        mapped.collect::<Result<Vec<_>, _>>().ok()?
    };

    let business = Business {
        name: biz_row.name,
        title: biz_row.title,
        profile_history: biz_row.profile_history,
        packages,
        sauces_note: String::new(),
        sauces,
        dining_experience: parse_json_list(biz_row.dining_experience),
        branches: branches.clone(),
        contact: BusinessContact {
            whatsapp: Some(biz_row.whatsapp.unwrap_or_default()),
            email: Some(biz_row.email.unwrap_or_default()),
            instagram: Some(biz_row.instagram.unwrap_or_default()),
            tiktok: Some(biz_row.tiktok.unwrap_or_default()),
            linktree: Some(biz_row.linktree.unwrap_or_default()),
        },
        additional_notes: parse_json_list(biz_row.additional_notes),
        summary: biz_row.summary.unwrap_or_default(),
    };

    let mut item_stmt = conn
        .prepare(
            "SELECT id, slug, name, flavor_note, availability_note, group_label FROM menu_items WHERE category_id = ?1 ORDER BY sort_order, id",
        )
        .ok()?;
    let mut var_stmt = conn
        .prepare(
            "SELECT v.menu_code, v.variant_name, v.price_idr, v.is_available, i.file_name \
             FROM menu_variants v \
             LEFT JOIN menu_images i ON i.menu_code = v.menu_code \
             WHERE v.menu_item_id = ?1 \
             ORDER BY v.sort_order, v.id",
        )
        .ok()?;

    let mut menu = Vec::with_capacity(cat_rows.len());
    for cat in cat_rows {
        struct ItemRow {
            id: i64,
            slug: String,
            name: String,
            flavor_note: Option<String>,
            availability_note: Option<String>,
            group_label: Option<String>,
        }

        let item_rows: Vec<ItemRow> = item_stmt
            .query_map([cat.id], |row| {
                Ok(ItemRow {
                    id: row.get(0)?,
                    slug: row.get(1)?,
                    name: row.get(2)?,
                    flavor_note: row.get(3)?,
                    availability_note: row.get(4)?,
                    group_label: row.get(5)?,
                })
            })
            .ok()?
            .collect::<Result<Vec<_>, _>>()
            .ok()?;

        let mut items = Vec::with_capacity(item_rows.len());
        for item in item_rows {
            let variants: Vec<MenuVariant> = var_stmt
                .query_map([item.id], |row| {
                    let menu_code: String = row.get(0)?;
                    let variant_name: String = row.get(1)?;
                    let price_idr: i64 = row.get(2)?;
                    let is_available_int: i64 = row.get(3)?;
                    let file_name: Option<String> = row.get(4)?;
                    let resolved_file_name = file_name
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| format!("{menu_code}.webp"));
                    Ok(MenuVariant {
                        menu_code: menu_code.clone(),
                        variant_name,
                        price_idr,
                        is_available: is_available_int != 0,
                        image: MenuImage {
                            menu_code: menu_code.clone(),
                            file_name: Some(resolved_file_name),
                            url: format!("material/{menu_code}"),
                            available: Some(true),
                        },
                        stock: None,
                    })
                })
                .ok()?
                .collect::<Result<Vec<_>, _>>()
                .ok()?;

            items.push(MenuItem {
                slug: item.slug,
                name: item.name,
                flavor_note: item.flavor_note.unwrap_or_default(),
                availability_note: item.availability_note.unwrap_or_default(),
                group_label: item.group_label.unwrap_or_default(),
                variants,
            });
        }

        let upgrade = cat
            .upgrade_price_idr
            .filter(|&p| p != 0)
            .map(|price_idr| MenuUpgrade {
                price_idr,
                description: cat.upgrade_description.unwrap_or_default(),
            });

        menu.push(MenuCategory {
            slug: cat.slug,
            name: cat.name,
            badge: cat.badge.unwrap_or_default(),
            description: cat.description.unwrap_or_default(),
            upgrade,
            items,
        });
    }

    Some(SiteData {
        source: "sqlite".to_string(),
        mode: None,
        business,
        branches,
        menu,
    })
}
