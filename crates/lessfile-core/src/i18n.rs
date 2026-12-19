use serde_json::Value;
use std::collections::HashMap;

pub const CUSTOMER_LANG_KEY: &str = "lessfille_lang";
pub const CUSTOMER_THEME_KEY: &str = "lessfille_astryx_theme";
pub const ADMIN_LANG_KEY: &str = "lessfille_admin_lang";
pub const ADMIN_THEME_KEY: &str = "lessfille_admin_theme";

const ID_JSON: &str = include_str!("../../../i18n/id.json");
const EN_JSON: &str = include_str!("../../../i18n/en.json");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
    Id,
    En,
}

impl Lang {
    pub fn as_str(self) -> &'static str {
        match self {
            Lang::Id => "id",
            Lang::En => "en",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "en" | "eng" => Lang::En,
            _ => Lang::Id,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Theme {
    Light,
    Dark,
}

impl Theme {
    pub fn as_customer_str(self) -> &'static str {
        match self {
            Theme::Light => "Light",
            Theme::Dark => "Dark",
        }
    }

    pub fn as_admin_str(self) -> &'static str {
        match self {
            Theme::Light => "light",
            Theme::Dark => "dark",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        if raw.trim().eq_ignore_ascii_case("dark") {
            Theme::Dark
        } else {
            Theme::Light
        }
    }
}

pub fn format_idr(amount: i64, lang: Lang) -> String {
    let sep = match lang {
        Lang::Id => '.',
        Lang::En => ',',
    };
    let abs = amount.unsigned_abs().to_string();
    let mut grouped = String::with_capacity(abs.len() + abs.len() / 3);
    for (idx, ch) in abs.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            grouped.push(sep);
        }
        grouped.push(ch);
    }
    let formatted: String = grouped.chars().rev().collect();
    if amount < 0 {
        format!("Rp -{formatted}")
    } else {
        format!("Rp {formatted}")
    }
}

#[derive(Debug, Clone)]
pub struct I18nDict {
    id_root: Value,
    en_root: Value,
    en_content: HashMap<String, String>,
}

impl Default for I18nDict {
    fn default() -> Self {
        Self::new()
    }
}

impl I18nDict {
    pub fn new() -> Self {
        let id_root: Value = serde_json::from_str(ID_JSON).expect("valid embedded id.json");
        let en_root: Value = serde_json::from_str(EN_JSON).expect("valid embedded en.json");
        let mut en_content = HashMap::new();
        if let Some(obj) = en_root.get("content").and_then(Value::as_object) {
            for (k, v) in obj {
                if let Some(s) = v.as_str() {
                    en_content.insert(k.clone(), s.to_string());
                }
            }
        }
        Self {
            id_root,
            en_root,
            en_content,
        }
    }

    pub fn t(&self, lang: Lang, key: &str, vars: &[(&str, &str)]) -> String {
        let root = match lang {
            Lang::Id => &self.id_root,
            Lang::En => &self.en_root,
        };
        let mut cur = Some(root);
        for part in key.split('.') {
            cur = cur.and_then(|v| v.get(part));
        }
        let val = cur
            .and_then(Value::as_str)
            .or_else(|| {
                let mut fallback = Some(&self.id_root);
                for part in key.split('.') {
                    fallback = fallback.and_then(|v| v.get(part));
                }
                fallback.and_then(Value::as_str)
            });

        let Some(template) = val else {
            return key.to_string();
        };

        let mut out = template.to_string();
        for (k, v) in vars {
            let needle = format!("{{{k}}}");
            out = out.replace(&needle, v);
        }
        out
    }

    pub fn tx(&self, lang: Lang, raw_text: &str) -> String {
        let trimmed = raw_text.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        match lang {
            Lang::Id => trimmed.to_string(),
            Lang::En => self
                .en_content
                .get(trimmed)
                .cloned()
                .unwrap_or_else(|| trimmed.to_string()),
        }
    }

    pub fn en_content_map(&self) -> &HashMap<String, String> {
        &self.en_content
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_format_idr() {
        assert_eq!(format_idr(0, Lang::Id), "Rp 0");
        assert_eq!(format_idr(26000, Lang::Id), "Rp 26.000");
        assert_eq!(format_idr(26000, Lang::En), "Rp 26,000");
        assert_eq!(format_idr(1250000, Lang::Id), "Rp 1.250.000");
        assert_eq!(format_idr(-4000, Lang::En), "Rp -4,000");
    }

    #[test]
    fn test_i18n_lookup_vars_and_57_content_phrases() {
        let dict = I18nDict::new();
        assert_eq!(dict.en_content_map().len(), 57);
        assert_eq!(
            dict.t(Lang::Id, "menu.itemCount", &[("count", "5")]),
            "5 menu"
        );
        assert_eq!(
            dict.t(Lang::En, "menu.itemCount", &[("count", "5")]),
            "5 items"
        );
        assert_eq!(dict.t(Lang::En, "missing.key", &[]), "missing.key");
        assert_eq!(dict.tx(Lang::Id, "  Bayam Goreng "), "Bayam Goreng");
        assert_eq!(dict.tx(Lang::En, "Bayam Goreng"), "Crispy Fried Spinach");
        assert_eq!(dict.tx(Lang::En, "Unknown Phrase"), "Unknown Phrase");
    }

    #[test]
    fn test_preference_key_isolation() {
        assert_ne!(CUSTOMER_LANG_KEY, ADMIN_LANG_KEY);
        assert_ne!(CUSTOMER_THEME_KEY, ADMIN_THEME_KEY);
        assert_eq!(CUSTOMER_LANG_KEY, "lessfille_lang");
        assert_eq!(CUSTOMER_THEME_KEY, "lessfille_astryx_theme");
        assert_eq!(ADMIN_LANG_KEY, "lessfille_admin_lang");
        assert_eq!(ADMIN_THEME_KEY, "lessfille_admin_theme");
    }
}
