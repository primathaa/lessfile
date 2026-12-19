pub mod crypto;
pub mod csv;
pub mod i18n;
pub mod models;
pub mod parser;
pub mod whatsapp;

/// Normalizes numeric menu codes to at least 4 zero-padded digits.
///
/// Examples:
/// - `"47"` -> `"0047"`
/// - `"5"` -> `"0005"`
/// - `"0046"` -> `"0046"`
/// - `"00046"` -> `"00046"`
pub fn normalize_menu_code(raw: &str) -> String {
    let trimmed = raw.trim();
    if !trimmed.is_empty() && trimmed.bytes().all(|b| b.is_ascii_digit()) && trimmed.len() < 4 {
        format!("{trimmed:0>4}")
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::normalize_menu_code;

    #[test]
    fn test_normalize_menu_code_cases() {
        assert_eq!(normalize_menu_code("47"), "0047");
        assert_eq!(normalize_menu_code("5"), "0005");
        assert_eq!(normalize_menu_code(" 46 "), "0046");
        assert_eq!(normalize_menu_code("0046"), "0046");
        assert_eq!(normalize_menu_code("00046"), "00046");
        assert_eq!(normalize_menu_code(""), "");
        assert_eq!(normalize_menu_code("ABC"), "ABC");
    }
}
