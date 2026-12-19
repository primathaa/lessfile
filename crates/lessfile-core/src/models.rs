use crate::normalize_menu_code;
use serde::{de, Deserialize, Deserializer, Serialize};
use std::fmt;

pub fn de_string_or_num<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    struct StringOrNumVisitor;

    impl<'de> de::Visitor<'de> for StringOrNumVisitor {
        type Value = String;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a string, number, boolean, or null")
        }

        fn visit_str<E: de::Error>(self, v: &str) -> Result<Self::Value, E> {
            Ok(v.to_string())
        }

        fn visit_string<E: de::Error>(self, v: String) -> Result<Self::Value, E> {
            Ok(v)
        }

        fn visit_i64<E: de::Error>(self, v: i64) -> Result<Self::Value, E> {
            Ok(v.to_string())
        }

        fn visit_u64<E: de::Error>(self, v: u64) -> Result<Self::Value, E> {
            Ok(v.to_string())
        }

        fn visit_f64<E: de::Error>(self, v: f64) -> Result<Self::Value, E> {
            if v.is_finite() && v.fract() == 0.0 && v >= (i64::MIN as f64) && v <= (i64::MAX as f64) {
                Ok((v as i64).to_string())
            } else {
                Ok(v.to_string())
            }
        }

        fn visit_bool<E: de::Error>(self, v: bool) -> Result<Self::Value, E> {
            Ok(if v { "true" } else { "false" }.to_string())
        }

        fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
            Ok(String::new())
        }

        fn visit_none<E: de::Error>(self) -> Result<Self::Value, E> {
            Ok(String::new())
        }
    }

    deserializer.deserialize_any(StringOrNumVisitor)
}

pub fn de_normalized_code<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = de_string_or_num(deserializer)?;
    Ok(normalize_menu_code(&raw))
}

pub fn de_i64_lenient<'de, D>(deserializer: D) -> Result<i64, D::Error>
where
    D: Deserializer<'de>,
{
    struct I64Visitor;

    impl<'de> de::Visitor<'de> for I64Visitor {
        type Value = i64;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("an integer, float, numeric string, boolean, or null")
        }

        fn visit_i64<E: de::Error>(self, v: i64) -> Result<Self::Value, E> {
            Ok(v)
        }

        fn visit_u64<E: de::Error>(self, v: u64) -> Result<Self::Value, E> {
            Ok(i64::try_from(v).unwrap_or(i64::MAX))
        }

        fn visit_f64<E: de::Error>(self, v: f64) -> Result<Self::Value, E> {
            Ok(if v.is_finite() { v.round() as i64 } else { 0 })
        }

        fn visit_bool<E: de::Error>(self, v: bool) -> Result<Self::Value, E> {
            Ok(if v { 1 } else { 0 })
        }

        fn visit_str<E: de::Error>(self, v: &str) -> Result<Self::Value, E> {
            let trimmed = v.trim();
            if trimmed.is_empty() {
                return Ok(0);
            }
            if let Ok(n) = trimmed.parse::<i64>() {
                return Ok(n);
            }
            if let Ok(f) = trimmed.parse::<f64>() {
                return Ok(if f.is_finite() { f.round() as i64 } else { 0 });
            }
            Err(E::custom(format!("invalid integer string: {trimmed}")))
        }

        fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
            Ok(0)
        }

        fn visit_none<E: de::Error>(self) -> Result<Self::Value, E> {
            Ok(0)
        }
    }

    deserializer.deserialize_any(I64Visitor)
}

pub fn de_f64_lenient<'de, D>(deserializer: D) -> Result<f64, D::Error>
where
    D: Deserializer<'de>,
{
    struct F64Visitor;

    impl<'de> de::Visitor<'de> for F64Visitor {
        type Value = f64;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a float, integer, numeric string, or null")
        }

        fn visit_i64<E: de::Error>(self, v: i64) -> Result<Self::Value, E> {
            Ok(v as f64)
        }

        fn visit_u64<E: de::Error>(self, v: u64) -> Result<Self::Value, E> {
            Ok(v as f64)
        }

        fn visit_f64<E: de::Error>(self, v: f64) -> Result<Self::Value, E> {
            Ok(if v.is_finite() { v } else { 0.0 })
        }

        fn visit_bool<E: de::Error>(self, v: bool) -> Result<Self::Value, E> {
            Ok(if v { 1.0 } else { 0.0 })
        }

        fn visit_str<E: de::Error>(self, v: &str) -> Result<Self::Value, E> {
            let trimmed = v.trim();
            if trimmed.is_empty() {
                return Ok(0.0);
            }
            trimmed
                .parse::<f64>()
                .map(|f| if f.is_finite() { f } else { 0.0 })
                .map_err(|_| E::custom(format!("invalid float string: {trimmed}")))
        }

        fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
            Ok(0.0)
        }

        fn visit_none<E: de::Error>(self) -> Result<Self::Value, E> {
            Ok(0.0)
        }
    }

    deserializer.deserialize_any(F64Visitor)
}

fn parse_bool_str(s: &str, empty_default: bool) -> Result<bool, String> {
    let lower = s.trim().to_ascii_lowercase();
    match lower.as_str() {
        "" => Ok(empty_default),
        "true" | "1" | "yes" | "ya" | "aktif" => Ok(true),
        "false" | "0" | "no" | "tidak" => Ok(false),
        other => Err(format!("invalid boolean string: {other}")),
    }
}

pub fn de_bool_lenient<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: Deserializer<'de>,
{
    de_bool_with_default(deserializer, false)
}

pub fn de_bool_default_true<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: Deserializer<'de>,
{
    de_bool_with_default(deserializer, true)
}

fn de_bool_with_default<'de, D>(deserializer: D, empty_default: bool) -> Result<bool, D::Error>
where
    D: Deserializer<'de>,
{
    struct BoolVisitor(bool);

    impl<'de> de::Visitor<'de> for BoolVisitor {
        type Value = bool;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a boolean, number, boolean string, or null")
        }

        fn visit_bool<E: de::Error>(self, v: bool) -> Result<Self::Value, E> {
            Ok(v)
        }

        fn visit_i64<E: de::Error>(self, v: i64) -> Result<Self::Value, E> {
            Ok(v != 0)
        }

        fn visit_u64<E: de::Error>(self, v: u64) -> Result<Self::Value, E> {
            Ok(v != 0)
        }

        fn visit_f64<E: de::Error>(self, v: f64) -> Result<Self::Value, E> {
            Ok(v != 0.0)
        }

        fn visit_str<E: de::Error>(self, v: &str) -> Result<Self::Value, E> {
            parse_bool_str(v, self.0).map_err(E::custom)
        }

        fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
            Ok(self.0)
        }

        fn visit_none<E: de::Error>(self) -> Result<Self::Value, E> {
            Ok(self.0)
        }
    }

    deserializer.deserialize_any(BoolVisitor(empty_default))
}

fn default_true() -> bool {
    true
}

fn default_variant() -> String {
    "Regular".to_string()
}

fn default_store_name() -> String {
    "Chicken LessFille Solo".to_string()
}

fn default_false_str() -> String {
    "false".to_string()
}

fn default_true_str() -> String {
    "true".to_string()
}

fn default_maint_msg() -> String {
    "Situs sedang dalam pemeliharaan. Terima kasih atas pengertiannya.".to_string()
}

fn default_threshold() -> String {
    "10".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BusinessPackage {
    pub slug: String,
    pub name: String,
    pub starting_price_note: String,
    pub features: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Branch {
    pub branch_number: i64,
    pub name: String,
    pub area: String,
    pub address: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BusinessContact {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub whatsapp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instagram: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tiktok: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linktree: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Business {
    pub name: String,
    pub title: String,
    pub profile_history: String,
    pub packages: Vec<BusinessPackage>,
    pub sauces_note: String,
    pub sauces: Vec<String>,
    pub dining_experience: Vec<String>,
    pub branches: Vec<Branch>,
    pub contact: BusinessContact,
    pub additional_notes: Vec<String>,
    pub summary: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MenuUpgrade {
    pub price_idr: i64,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MenuImage {
    pub menu_code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub available: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MenuVariant {
    pub menu_code: String,
    pub variant_name: String,
    pub price_idr: i64,
    pub is_available: bool,
    pub image: MenuImage,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stock: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MenuItem {
    pub slug: String,
    pub name: String,
    pub flavor_note: String,
    pub availability_note: String,
    pub group_label: String,
    pub variants: Vec<MenuVariant>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MenuCategory {
    pub slug: String,
    pub name: String,
    pub badge: String,
    pub description: String,
    pub upgrade: Option<MenuUpgrade>,
    pub items: Vec<MenuItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SiteData {
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    pub business: Business,
    pub branches: Vec<Branch>,
    pub menu: Vec<MenuCategory>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Product {
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub id: String,
    #[serde(default, deserialize_with = "de_normalized_code")]
    pub code: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub name: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub category: String,
    #[serde(default = "default_variant", deserialize_with = "de_string_or_num")]
    pub variant: String,
    #[serde(default, deserialize_with = "de_i64_lenient")]
    pub price: i64,
    #[serde(default, deserialize_with = "de_i64_lenient")]
    pub stock: i64,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub status: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Transaction {
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub timestamp: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub user_name: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub user_email: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub description: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub category: String,
    #[serde(rename = "type", default, deserialize_with = "de_string_or_num")]
    pub tx_type: String,
    #[serde(default, deserialize_with = "de_i64_lenient")]
    pub amount: i64,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub status: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub branch: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Schedule {
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub date: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub shift: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub start_time: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub end_time: String,
    #[serde(default, deserialize_with = "de_f64_lenient")]
    pub duration_hours: f64,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub staff: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub branch: String,
    #[serde(default = "default_true", deserialize_with = "de_bool_default_true")]
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct User {
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub name: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub email: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub phone: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub address: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub branch: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub status: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub last_login: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    #[serde(default = "default_store_name", deserialize_with = "de_string_or_num")]
    pub store_name: String,
    #[serde(default = "default_false_str", deserialize_with = "de_string_or_num")]
    pub maintenance_mode: String,
    #[serde(default = "default_maint_msg", deserialize_with = "de_string_or_num")]
    pub maintenance_message: String,
    #[serde(default = "default_true_str", deserialize_with = "de_string_or_num")]
    pub notif_new_tx: String,
    #[serde(default = "default_true_str", deserialize_with = "de_string_or_num")]
    pub notif_low_stock: String,
    #[serde(default = "default_threshold", deserialize_with = "de_string_or_num")]
    pub low_stock_threshold: String,
    #[serde(default = "default_true_str", deserialize_with = "de_string_or_num")]
    pub notif_shift: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            store_name: default_store_name(),
            maintenance_mode: default_false_str(),
            maintenance_message: default_maint_msg(),
            notif_new_tx: default_true_str(),
            notif_low_stock: default_true_str(),
            low_stock_threshold: default_threshold(),
            notif_shift: default_true_str(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditEntry {
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub timestamp: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub admin: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub action: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub target: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub status: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub details: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdminUser {
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub id: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub email: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub name: String,
    #[serde(default, deserialize_with = "de_string_or_num")]
    pub role: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdminSession {
    pub token: String,
    pub admin: AdminUser,
    #[serde(rename = "lastActivity", default, deserialize_with = "de_i64_lenient")]
    pub last_activity: i64,
    #[serde(rename = "expiresAt", default, deserialize_with = "de_i64_lenient")]
    pub expires_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderItemPayload {
    #[serde(rename = "menuCode", deserialize_with = "de_normalized_code")]
    pub menu_code: String,
    #[serde(deserialize_with = "de_i64_lenient")]
    pub qty: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChangePasswordPayload {
    #[serde(rename = "oldPassword")]
    pub old_password: String,
    #[serde(rename = "newPassword")]
    pub new_password: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_product_coerces_sheets_integer_code_and_strings() {
        let json = r#"{
            "id": "PRD-001",
            "code": 47,
            "name": "Brown Melt Burger",
            "category": "CHICKEN BURGER BY LESSFILLE",
            "variant": "Regular",
            "price": "26000",
            "stock": "",
            "status": "Aktif"
        }"#;
        let product: Product = serde_json::from_str(json).expect("deserialize product");
        assert_eq!(product.code, "0047");
        assert_eq!(product.price, 26000);
        assert_eq!(product.stock, 0);
        assert_eq!(product.updated_at, "");
    }

    #[test]
    fn test_settings_coerces_booleans_and_numbers() {
        let json = r#"{
            "store_name": "Chicken LessFille Solo",
            "maintenance_mode": true,
            "notif_new_tx": false,
            "low_stock_threshold": 15
        }"#;
        let settings: Settings = serde_json::from_str(json).expect("deserialize settings");
        assert_eq!(settings.maintenance_mode, "true");
        assert_eq!(settings.notif_new_tx, "false");
        assert_eq!(settings.low_stock_threshold, "15");
        assert_eq!(settings.notif_shift, "true");
    }

    #[test]
    fn test_schedule_lenient_fields() {
        let json = r#"{
            "id": "SHF-001",
            "date": "2026-12-18",
            "shift": "Pagi",
            "start_time": "09:00",
            "end_time": "15:00",
            "duration_hours": "6.5",
            "staff": "Andi",
            "branch": "LessFille 1",
            "active": "false"
        }"#;
        let s: Schedule = serde_json::from_str(json).expect("deserialize schedule");
        assert!((s.duration_hours - 6.5).abs() < 1e-6);
        assert!(!s.active);

        let blank_active = r#"{"id":"S2","active":""}"#;
        let s2: Schedule = serde_json::from_str(blank_active).expect("deserialize blank active");
        assert!(s2.active);
    }

    #[test]
    fn test_admin_session_camelcase_roundtrip() {
        let session = AdminSession {
            token: "lf_abc".into(),
            admin: AdminUser {
                id: "ADM-001".into(),
                email: "admin@lessfille.com".into(),
                name: "Admin".into(),
                role: "owner".into(),
            },
            last_activity: 1_700_000_000_000,
            expires_at: 1_700_001_800_000,
        };
        let v = serde_json::to_value(&session).unwrap();
        assert_eq!(v["lastActivity"], 1_700_000_000_000i64);
        assert_eq!(v["expiresAt"], 1_700_001_800_000i64);
        let parsed: AdminSession = serde_json::from_value(v).unwrap();
        assert_eq!(parsed, session);
    }

    #[test]
    fn test_dto_camelcase_fields() {
        let order: OrderItemPayload =
            serde_json::from_str(r#"{"menuCode": 5, "qty": "3"}"#).unwrap();
        assert_eq!(order.menu_code, "0005");
        assert_eq!(order.qty, 3);

        let pwd = ChangePasswordPayload {
            old_password: "old".into(),
            new_password: "new".into(),
        };
        let v = serde_json::to_value(&pwd).unwrap();
        assert_eq!(v["oldPassword"], "old");
        assert_eq!(v["newPassword"], "new");
    }
}
