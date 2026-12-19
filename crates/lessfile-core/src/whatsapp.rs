use crate::i18n::{format_idr, I18nDict, Lang};

pub fn normalize_wa_number(raw: &str) -> String {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if let Some(rest) = digits.strip_prefix('0') {
        format!("62{rest}")
    } else {
        digits
    }
}

#[derive(Debug, Clone)]
pub struct WhatsAppOrderItem<'a> {
    pub item_name: &'a str,
    pub variant_name: &'a str,
    pub menu_code: &'a str,
    pub qty: i64,
    pub unit_price: i64,
    pub upgrade_combo: bool,
    pub note: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct WhatsAppOrder<'a> {
    pub branch_name: &'a str,
    pub branch_address: Option<&'a str>,
    pub customer_name: Option<&'a str>,
    pub delivery_address: Option<&'a str>,
    pub order_type_key: &'a str,
    pub payment_method_key: Option<&'a str>,
    pub items: &'a [WhatsAppOrderItem<'a>],
    pub subtotal: i64,
    pub voucher_code: Option<&'a str>,
    pub discount_idr: i64,
    pub general_notes: Option<&'a str>,
}

pub fn format_whatsapp_message(order: &WhatsAppOrder<'_>, dict: &I18nDict, lang: Lang) -> String {
    let branch_line = match order.branch_address.map(str::trim).filter(|s| !s.is_empty()) {
        Some(addr) => format!("{} ({addr})", order.branch_name),
        None => order.branch_name.to_string(),
    };

    let mut lines = vec![
        dict.t(lang, "cart.waGreeting", &[]),
        String::new(),
        format!("{}: {}", dict.t(lang, "cart.waBranch", &[]), branch_line),
    ];

    if let Some(name) = order.customer_name.map(str::trim).filter(|s| !s.is_empty()) {
        lines.push(format!("{}: {}", dict.t(lang, "cart.waCustomer", &[]), name));
    }

    if let Some(addr) = order.delivery_address.map(str::trim).filter(|s| !s.is_empty()) {
        let lbl = match lang {
            Lang::En => "Delivery Address",
            Lang::Id => "Alamat Pengantaran",
        };
        lines.push(format!("{lbl}: {addr}"));
    }

    lines.push(format!(
        "{}: {}",
        dict.t(lang, "cart.waOrderType", &[]),
        dict.t(lang, &format!("cart.{}", order.order_type_key), &[])
    ));

    if let Some(pay_key) = order.payment_method_key.map(str::trim).filter(|s| !s.is_empty()) {
        lines.push(format!(
            "{}: {}",
            dict.t(lang, "cart.waPayment", &[]),
            dict.t(lang, &format!("cart.{pay_key}"), &[])
        ));
    }

    lines.push(String::new());
    lines.push(format!("{}:", dict.t(lang, "cart.waItems", &[])));

    for (idx, item) in order.items.iter().enumerate() {
        let mut extras = Vec::new();
        if !item.variant_name.is_empty() && item.variant_name != "Regular" {
            extras.push(dict.tx(lang, item.variant_name));
        }
        if item.upgrade_combo {
            extras.push(dict.t(lang, "menu.upgradeShort", &[]));
        }
        let extra_text = if extras.is_empty() {
            String::new()
        } else {
            format!(" ({})", extras.join(", "))
        };
        lines.push(format!(
            "{}. {}{} [{}] x{} = {}",
            idx + 1,
            dict.tx(lang, item.item_name),
            extra_text,
            item.menu_code,
            item.qty,
            format_idr(item.qty.saturating_mul(item.unit_price), lang)
        ));
        if let Some(note) = item.note.map(str::trim).filter(|s| !s.is_empty()) {
            lines.push(format!("   {}: {}", dict.t(lang, "cart.waItemNote", &[]), note));
        }
    }

    lines.push(String::new());
    let discount = order.discount_idr.max(0).min(order.subtotal.max(0));
    if discount > 0 {
        if let Some(code) = order.voucher_code.map(str::trim).filter(|s| !s.is_empty()) {
            let (disc_lbl, sub_lbl) = match lang {
                Lang::En => ("Voucher Discount", "Subtotal"),
                Lang::Id => ("Diskon Voucher", "Subtotal"),
            };
            lines.push(format!("{sub_lbl}: {}", format_idr(order.subtotal, lang)));
            lines.push(format!("{disc_lbl} ({code}): -{}", format_idr(discount, lang)));
        }
    }
    let final_total = order.subtotal.saturating_sub(discount);
    lines.push(format!(
        "{}: {}",
        dict.t(lang, "cart.waTotal", &[]),
        format_idr(final_total, lang)
    ));

    if let Some(note) = order.general_notes.map(str::trim).filter(|s| !s.is_empty()) {
        lines.push(format!(
            "{}: {}",
            dict.t(lang, "cart.waGeneralNote", &[]),
            note
        ));
    }

    lines.join("\n")
}

fn encode_uri_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        let is_unreserved = byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            );
        if is_unreserved {
            out.push(*byte as char);
        } else {
            out.push('%');
            out.push(HEX_UPPER[(byte >> 4) as usize]);
            out.push(HEX_UPPER[(byte & 0x0f) as usize]);
        }
    }
    out
}

const HEX_UPPER: [char; 16] = [
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C', 'D', 'E', 'F',
];

pub fn build_whatsapp_url(raw_wa_number: &str, message: &str) -> String {
    let num = normalize_wa_number(raw_wa_number);
    format!("https://wa.me/{num}?text={}", encode_uri_component(message))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_wa_number() {
        assert_eq!(normalize_wa_number("0856-4103-7428"), "6285641037428");
        assert_eq!(normalize_wa_number("+62 856 4103 7428"), "6285641037428");
    }

    #[test]
    fn test_whatsapp_message_id_and_en() {
        let dict = I18nDict::new();
        let items = [WhatsAppOrderItem {
            item_name: "Brown Melt Burger",
            variant_name: "Regular",
            menu_code: "0047",
            qty: 2,
            unit_price: 30000,
            upgrade_combo: true,
            note: Some("saus dipisah"),
        }];
        let order = WhatsAppOrder {
            branch_name: "LessFille 1 – Colomadu",
            branch_address: Some("Ruko Harlin"),
            customer_name: Some("Budi"),
            delivery_address: Some("Jl. Adi Sumarmo 18"),
            order_type_key: "takeAway",
            payment_method_key: Some("paymentCash"),
            items: &items,
            subtotal: 60000,
            voucher_code: None,
            discount_idr: 0,
            general_notes: Some("cepat ya"),
        };
        let msg_id = format_whatsapp_message(&order, &dict, Lang::Id);
        assert!(msg_id.contains("Halo Chicken LessFille Solo"));
        assert!(msg_id.contains("1. Brown Melt Burger (Upgrade Paket +4K) [0047] x2 = Rp 60.000"));
        assert!(msg_id.contains("   Catatan: saus dipisah"));
        assert!(msg_id.contains("Total: Rp 60.000"));

        let msg_en = format_whatsapp_message(&order, &dict, Lang::En);
        assert!(msg_en.contains("Hello Chicken LessFille Solo"));
        assert!(msg_en.contains("1. Brown Melt Burger (Combo Upgrade +4K) [0047] x2 = Rp 60,000"));

        let url = build_whatsapp_url("0856-4103-7428", "Halo & Test");
        assert_eq!(url, "https://wa.me/6285641037428?text=Halo%20%26%20Test");
    }

    #[test]
    fn test_whatsapp_message_saturates_large_qty_times_unit_price() {
        let dict = I18nDict::new();
        let items = [WhatsAppOrderItem {
            item_name: "Brown Melt Burger",
            variant_name: "Regular",
            menu_code: "0047",
            qty: i64::MAX,
            unit_price: 2,
            upgrade_combo: false,
            note: None,
        }];
        let order = WhatsAppOrder {
            branch_name: "LessFille 1 – Colomadu",
            branch_address: None,
            customer_name: None,
            delivery_address: None,
            order_type_key: "takeAway",
            payment_method_key: None,
            items: &items,
            subtotal: i64::MAX,
            voucher_code: None,
            discount_idr: 0,
            general_notes: None,
        };
        let msg = format_whatsapp_message(&order, &dict, Lang::Id);
        let expected_max = format_idr(i64::MAX, Lang::Id);
        assert!(msg.contains(&format!("x{} = {}", i64::MAX, expected_max)));
    }
}
