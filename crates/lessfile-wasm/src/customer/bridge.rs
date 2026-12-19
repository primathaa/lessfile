use lessfile_core::i18n::Lang;
use lessfile_core::models::{OrderItemPayload, Transaction};
use serde_json::json;

use crate::api::{self, ApiError};
use crate::customer::cart_store::CartItem;
use crate::dom;
use crate::i18n::I18nState;
use crate::storage::{self, UserProfilePatch};

pub fn is_maintenance_active(val: &str) -> bool {
    let t = val.trim();
    t.eq_ignore_ascii_case("true") || t == "1"
}

pub async fn mount_maintenance_banner(i18n: &I18nState) -> bool {
    let Ok(settings) = api::get_settings(false).await else {
        return false;
    };
    let active = is_maintenance_active(&settings.maintenance_mode);
    let existing = dom::by_id("maintenance-banner");

    if !active {
        if let Some(el) = existing {
            el.remove();
        }
        return false;
    }

    let fallback_text = i18n.t("maintenance.banner");
    let custom_msg = settings.maintenance_message.trim();
    let message = if i18n.lang() == Lang::En
        && (custom_msg.is_empty() || custom_msg.to_ascii_lowercase().contains("pemeliharaan"))
    {
        fallback_text
    } else if !custom_msg.is_empty() {
        custom_msg.to_string()
    } else {
        fallback_text
    };

    let banner = match existing {
        Some(el) => el,
        None => {
            let Ok(created) = dom::create_raw_el("div", "", None) else {
                return false;
            };
            created.set_id("maintenance-banner");
            if let Ok(doc) = dom::document() {
                if let Some(body) = doc.body() {
                    let first = body.first_child();
                    let _ = body.insert_before(&created, first.as_ref());
                }
            }
            created
        }
    };

    dom::set_attr(&banner, "role", "status");
    dom::set_attr(&banner, "aria-live", "polite");
    banner.set_class_name(
        "w-full border-b border-black/15 bg-[#FF2C2C] px-4 py-2 text-center text-xs sm:text-sm font-bold text-white shadow-xs",
    );
    banner.set_text_content(Some(&message));
    true
}

pub struct RecordOrderInput {
    pub customer_name: String,
    pub customer_email: String,
    pub phone: String,
    pub address: String,
    pub branch: String,
    pub order_type: String,
    pub payment_method: String,
    pub general_notes: String,
    pub items: Vec<CartItem>,
    pub subtotal: i64,
}

pub enum RecordOrderOutcome {
    Success { transaction: Box<Transaction> },
    Blocked,
}

pub async fn record_customer_order(
    input: RecordOrderInput,
) -> Result<RecordOrderOutcome, ApiError> {
    let saved = storage::get_saved_user_profile();
    let effective_name = {
        let candidate = input.customer_name.trim();
        if !candidate.is_empty() {
            candidate.to_string()
        } else if !saved.name.is_empty() {
            saved.name
        } else {
            "Pelanggan".to_string()
        }
    };
    let effective_email = {
        let candidate = input.customer_email.trim().to_ascii_lowercase();
        if !candidate.is_empty() {
            candidate
        } else {
            saved.email
        }
    };
    let effective_branch = {
        let candidate = input.branch.trim();
        if !candidate.is_empty() {
            candidate.to_string()
        } else {
            saved.branch
        }
    };
    let effective_phone = {
        let candidate = input.phone.trim();
        if !candidate.is_empty() {
            candidate.to_string()
        } else {
            saved.phone
        }
    };
    let effective_address = {
        let candidate = input.address.trim();
        if !candidate.is_empty() {
            candidate.to_string()
        } else {
            saved.address
        }
    };

    storage::save_user_profile(UserProfilePatch {
        name: Some(effective_name.clone()),
        email: Some(effective_email.clone()),
        phone: Some(effective_phone.clone()),
        address: Some(effective_address.clone()),
        branch: Some(effective_branch.clone()),
    });

    if !effective_email.is_empty() {
        let user_payload = json!({
            "name": effective_name,
            "email": effective_email,
            "phone": effective_phone,
            "address": effective_address,
            "branch": effective_branch,
        });
        match api::upsert_user(user_payload).await {
            Ok(_) => {}
            Err(err) if err.code == 403 => return Ok(RecordOrderOutcome::Blocked),
            Err(err) => return Err(err),
        }
    }

    let item_summary: String = input
        .items
        .iter()
        .map(|item| {
            let variant_part = if !item.variant_name.is_empty() && item.variant_name != "Regular" {
                format!(" ({})", item.variant_name)
            } else {
                String::new()
            };
            let upgrade_part = if item.upgrade_combo { " +Combo" } else { "" };
            format!("{}{variant_part}{upgrade_part} x{}", item.item_name, item.qty)
        })
        .collect::<Vec<_>>()
        .join(", ");

    let branch_suffix = if effective_branch.is_empty() {
        String::new()
    } else {
        format!(" — {effective_branch}")
    };
    let raw_desc = format!("{item_summary}{branch_suffix}");
    let description: String = if raw_desc.is_empty() {
        "Pesanan Menu LessFille".to_string()
    } else {
        raw_desc.chars().take(260).collect()
    };

    let ordered_items: Vec<OrderItemPayload> = input
        .items
        .iter()
        .map(|it| OrderItemPayload {
            menu_code: it.menu_code.clone(),
            qty: it.qty.max(1),
        })
        .collect();

    let tx_payload = json!({
        "user_name": effective_name,
        "user_email": effective_email,
        "description": description,
        "category": "Penjualan Menu",
        "type": "IN",
        "amount": input.subtotal,
        "status": "Proses",
        "branch": effective_branch,
        "order_type": input.order_type,
        "payment_method": input.payment_method,
        "notes": input.general_notes,
        "items": ordered_items,
    });

    let tx = api::create_transaction(tx_payload, Some(&ordered_items)).await?;
    Ok(RecordOrderOutcome::Success {
        transaction: Box::new(tx),
    })
}
