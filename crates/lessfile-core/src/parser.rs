use crate::models::{
    Branch, Business, BusinessContact, BusinessPackage, MenuCategory, MenuImage, MenuItem,
    MenuUpgrade, MenuVariant,
};

pub fn strip_invisible(line: &str) -> String {
    line.chars()
        .filter(|&c| c != '\u{200B}' && c != '\u{FEFF}')
        .collect::<String>()
        .trim()
        .to_string()
}

pub fn slugify(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut prev_dash = true;
    for ch in value.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_lowercase() || lower.is_ascii_digit() {
            out.push(lower);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    out
}

pub fn parse_price_idr(token: &str) -> i64 {
    let cleaned: String = token
        .trim()
        .to_ascii_uppercase()
        .chars()
        .filter(|&c| c != '.' && c != ',')
        .collect();

    if let Some((digits, _start)) = find_digits_before_k(&cleaned) {
        return digits.saturating_mul(1000);
    }
    if let Some(digits) = find_first_digits(&cleaned) {
        return digits;
    }
    0
}

fn find_digits_before_k(s: &str) -> Option<(i64, usize)> {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            let num_end = i;
            let mut j = i;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() && (bytes[j] == b'K' || bytes[j] == b'k') {
                if let Ok(val) = s[start..num_end].parse::<i64>() {
                    return Some((val, start));
                }
            }
        } else {
            i += 1;
        }
    }
    None
}

fn find_first_digits(s: &str) -> Option<i64> {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if let Ok(val) = s[start..i].parse::<i64>() {
                return Some(val);
            }
        } else {
            i += 1;
        }
    }
    None
}

fn is_dash_sep(c: char) -> bool {
    matches!(c, '-' | '–' | '—')
}

/// Splits `s` once on `\s*[–—-]\s*`, returning `(left, Some(right))` or `(s, None)`.
fn split_once_dash(s: &str) -> (&str, Option<&str>) {
    for (idx, ch) in s.char_indices() {
        if is_dash_sep(ch) {
            let left = s[..idx].trim_end();
            let right = s[idx + ch.len_utf8()..].trim_start();
            return (left, Some(right));
        }
    }
    (s, None)
}

fn parse_branch_heading(line: &str) -> Option<(i64, String)> {
    let mut digit_end = 0;
    for (idx, ch) in line.char_indices() {
        if ch.is_ascii_digit() {
            digit_end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    if digit_end == 0 {
        return None;
    }
    let rest = &line[digit_end..];
    let after_dot = rest.strip_prefix('.')?;
    let trimmed = after_dot.trim();
    if trimmed.is_empty() {
        return None;
    }
    let num = line[..digit_end].parse::<i64>().ok()?;
    Some((num, trimmed.to_string()))
}

pub fn parse_business_text(text: &str) -> Business {
    let lines: Vec<String> = text
        .lines()
        .map(strip_invisible)
        .filter(|l| !l.is_empty())
        .collect();

    let mut business = Business {
        name: "Chicken LessFille Solo".to_string(),
        title: lines.first().cloned().unwrap_or_default(),
        profile_history: String::new(),
        packages: Vec::new(),
        sauces_note: String::new(),
        sauces: Vec::new(),
        dining_experience: Vec::new(),
        branches: Vec::new(),
        contact: BusinessContact::default(),
        additional_notes: Vec::new(),
        summary: String::new(),
    };

    if let Some(first) = lines.first() {
        let (head, _) = split_once_dash(first);
        business.name = head.trim().to_string();
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Section {
        None,
        Profile,
        Packages,
        Sauces,
        Experience,
        Branches,
        Contact,
        Notes,
        Summary,
    }

    let mut section = Section::None;
    let mut current_package: Option<usize> = None;
    let mut current_branch: Option<usize> = None;

    for line in lines.iter().skip(1) {
        if line.starts_with("Profil Singkat") {
            section = Section::Profile;
            continue;
        }
        if line.starts_with("Varian & Harga Menu") {
            section = Section::Packages;
            current_package = None;
            continue;
        }
        if line.starts_with("Varian Saus") {
            section = Section::Sauces;
            business.sauces_note = line.trim_end_matches(':').to_string();
            continue;
        }
        if line.starts_with("Pengalaman Makan") {
            section = Section::Experience;
            continue;
        }
        if line.starts_with("Daftar Cabang Resmi") {
            section = Section::Branches;
            current_branch = None;
            continue;
        }
        if line.starts_with("Kontak & Media Sosial") {
            section = Section::Contact;
            continue;
        }
        if line.starts_with("Catatan Tambahan") {
            section = Section::Notes;
            continue;
        }
        if line == "Rangkuman" {
            section = Section::Summary;
            continue;
        }

        match section {
            Section::None => {}
            Section::Profile => {
                if business.profile_history.is_empty() {
                    business.profile_history = line.clone();
                } else {
                    business.profile_history = format!("{} {}", business.profile_history, line)
                        .trim()
                        .to_string();
                }
            }
            Section::Packages => {
                if !line.starts_with('-') {
                    business.packages.push(BusinessPackage {
                        slug: slugify(line),
                        name: line.clone(),
                        starting_price_note: String::new(),
                        features: Vec::new(),
                    });
                    current_package = Some(business.packages.len() - 1);
                } else if let Some(idx) = current_package {
                    let item = line.trim_start_matches('-').trim();
                    if item.to_ascii_lowercase().starts_with("harga:") {
                        if let Some((_, price_note)) = item.split_once(':') {
                            business.packages[idx].starting_price_note =
                                price_note.trim().to_string();
                        }
                    } else {
                        business.packages[idx].features.push(item.to_string());
                    }
                }
            }
            Section::Sauces => {
                if line.starts_with('-') {
                    business
                        .sauces
                        .push(line.trim_start_matches('-').trim().to_string());
                }
            }
            Section::Experience => {
                if line.starts_with('-') {
                    business
                        .dining_experience
                        .push(line.trim_start_matches('-').trim().to_string());
                }
            }
            Section::Branches => {
                if let Some((num, full_name)) = parse_branch_heading(line) {
                    let area = match split_once_dash(&full_name) {
                        (_, Some(second)) => second.trim().to_string(),
                        (_, None) => full_name.clone(),
                    };
                    business.branches.push(Branch {
                        branch_number: num,
                        name: full_name,
                        area,
                        address: String::new(),
                    });
                    current_branch = Some(business.branches.len() - 1);
                } else if line.starts_with('-') {
                    if let Some(idx) = current_branch {
                        business.branches[idx].address =
                            line.trim_start_matches('-').trim().to_string();
                    }
                }
            }
            Section::Contact => {
                if line.starts_with('-') {
                    let stripped = line.trim_start_matches('-');
                    if let Some((key_raw, val_raw)) = stripped.split_once(':') {
                        let key_l = key_raw.trim().to_ascii_lowercase();
                        let val = val_raw.trim().to_string();
                        if key_l.contains("whatsapp") {
                            business.contact.whatsapp = Some(val);
                        } else if key_l.contains("email") {
                            business.contact.email = Some(val);
                        } else if key_l.contains("instagram") {
                            business.contact.instagram = Some(val);
                        } else if key_l.contains("tiktok") {
                            business.contact.tiktok = Some(val);
                        } else if key_l.contains("link") {
                            business.contact.linktree = Some(val);
                        }
                    }
                }
            }
            Section::Notes => {
                if line.starts_with('-') {
                    business
                        .additional_notes
                        .push(line.trim_start_matches('-').trim().to_string());
                }
            }
            Section::Summary => {
                if business.summary.is_empty() {
                    business.summary = line.clone();
                } else {
                    business.summary = format!("{} {}", business.summary, line).trim().to_string();
                }
            }
        }
    }

    business
}

/// Extracts trailing `(content)` from `s`, returning `(prefix_trimmed, Some(inner_trimmed))`.
fn extract_trailing_parens(s: &str) -> Option<(&str, &str)> {
    let trimmed = s.trim_end();
    if !trimmed.ends_with(')') {
        return None;
    }
    let open = trimmed.rfind('(')?;
    let inner = &trimmed[open + 1..trimmed.len() - 1];
    if inner.contains(')') {
        return None;
    }
    Some((trimmed[..open].trim(), inner.trim()))
}

fn is_menu_heading(line: &str) -> bool {
    if line.contains('—')
        || line.starts_with('-')
        || line.starts_with("Upgrade ke Paket")
        || line.starts_with("Sudah termasuk")
    {
        return false;
    }
    let prefix = if let Some((pfx, inner)) = extract_trailing_parens(line) {
        if inner.is_empty() {
            return false;
        }
        pfx
    } else {
        line
    };
    !prefix.is_empty()
        && prefix
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c.is_ascii_whitespace() || c == '-')
}

fn extract_upgrade_price(line: &str) -> Option<i64> {
    let bytes = line.as_bytes();
    let mut i = 0;
    while i + 3 < bytes.len() {
        if bytes[i] == b'(' && bytes[i + 1] == b'+' {
            let mut j = i + 2;
            let digit_start = j;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > digit_start
                && j + 1 < bytes.len()
                && (bytes[j] == b'K' || bytes[j] == b'k')
                && bytes[j + 1] == b')'
            {
                return Some(parse_price_idr(&line[digit_start..=j]));
            }
        }
        i += 1;
    }
    None
}

fn parse_sub_item(line: &str) -> Option<(String, String)> {
    let rest = line.strip_prefix('-')?.trim();
    let (name_part, code_part) = extract_trailing_parens(rest)?;
    if name_part.is_empty() || code_part.is_empty() || !code_part.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some((name_part.to_string(), code_part.to_string()))
}

fn has_digit_parens(s: &str) -> bool {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'(' {
            let mut j = i + 1;
            let start = j;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > start && j < bytes.len() && bytes[j] == b')' {
                return true;
            }
        }
        i += 1;
    }
    false
}

fn extract_first_parens(s: &str) -> Option<(String, String)> {
    let open = s.find('(')?;
    let rel_close = s[open + 1..].find(')')?;
    let close = open + 1 + rel_close;
    let inner = s[open + 1..close].trim().to_string();
    let remaining = format!("{}{}", &s[..open], &s[close + 1..]).trim().to_string();
    Some((inner, remaining))
}

pub fn parse_menu_text(text: &str) -> Vec<MenuCategory> {
    parse_menu_text_with_images(text, |code| MenuImage {
        menu_code: code.to_string(),
        file_name: None,
        url: format!("material/{code}.webp"),
        available: None,
    })
}

pub fn parse_menu_text_with_images<F>(text: &str, mut image_fn: F) -> Vec<MenuCategory>
where
    F: FnMut(&str) -> MenuImage,
{
    let raw_lines: Vec<String> = text.lines().map(strip_invisible).collect();
    let mut categories: Vec<MenuCategory> = Vec::new();
    let mut current_cat: Option<usize> = None;
    let mut pending_group: Option<(String, i64)> = None;

    for line in raw_lines {
        if line.is_empty() || line.eq_ignore_ascii_case("menu :") {
            continue;
        }

        if is_menu_heading(&line) {
            let (name, badge) = if let Some((pfx, inner)) = extract_trailing_parens(&line) {
                (pfx.to_string(), inner.to_string())
            } else {
                (line.clone(), String::new())
            };
            categories.push(MenuCategory {
                slug: slugify(&name),
                name,
                badge,
                description: String::new(),
                upgrade: None,
                items: Vec::new(),
            });
            current_cat = Some(categories.len() - 1);
            pending_group = None;
            continue;
        }

        let Some(cat_idx) = current_cat else {
            continue;
        };

        if line.starts_with("Upgrade ke Paket") {
            let price_idr = extract_upgrade_price(&line).unwrap_or(0);
            categories[cat_idx].upgrade = Some(MenuUpgrade {
                price_idr,
                description: line,
            });
            continue;
        }

        if line.starts_with("Sudah termasuk") {
            categories[cat_idx].description = line;
            continue;
        }

        if line.starts_with('-') {
            if let Some((ref label, group_price)) = pending_group {
                if let Some((sub_name, code)) = parse_sub_item(&line) {
                    categories[cat_idx].items.push(MenuItem {
                        slug: slugify(&sub_name),
                        name: sub_name,
                        flavor_note: String::new(),
                        availability_note: String::new(),
                        group_label: label.clone(),
                        variants: vec![MenuVariant {
                            menu_code: code.clone(),
                            variant_name: "Regular".to_string(),
                            price_idr: group_price,
                            is_available: true,
                            image: image_fn(&code),
                            stock: None,
                        }],
                    });
                }
            }
            continue;
        }

        if let Some((left_raw, right_raw)) = line.split_once('—') {
            let left = left_raw.trim();
            let right = right_raw.trim();
            pending_group = None;

            let (item_name, flavor_note) = if let Some((pfx, inner)) = extract_trailing_parens(left)
            {
                (pfx.to_string(), inner.to_string())
            } else {
                (left.to_string(), String::new())
            };

            if !has_digit_parens(right) {
                pending_group = Some((item_name, parse_price_idr(right)));
                continue;
            }

            let mut availability_note = String::new();
            let mut variants = Vec::new();

            for part in right.split('|').map(str::trim) {
                let Some((before_code_raw, code_str)) = extract_trailing_parens(part) else {
                    continue;
                };
                if code_str.is_empty() || !code_str.bytes().all(|b| b.is_ascii_digit()) {
                    continue;
                }
                let code = code_str.to_string();
                let mut before_code = before_code_raw.to_string();

                if let Some((note, remaining)) = extract_first_parens(&before_code) {
                    availability_note = note;
                    before_code = remaining;
                }

                let (price_idr, variant_label) =
                    if let Some((price, price_start)) = find_digits_before_k(&before_code) {
                        let label = before_code[..price_start].trim().to_string();
                        (
                            price.saturating_mul(1000),
                            if label.is_empty() { "Regular".to_string() } else { label },
                        )
                    } else {
                        (0, "Regular".to_string())
                    };

                variants.push(MenuVariant {
                    menu_code: code.clone(),
                    variant_name: variant_label,
                    price_idr,
                    is_available: true,
                    image: image_fn(&code),
                    stock: None,
                });
            }

            categories[cat_idx].items.push(MenuItem {
                slug: slugify(&item_name),
                name: item_name,
                flavor_note,
                availability_note,
                group_label: String::new(),
                variants,
            });
        }
    }

    categories
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUSINESS_TXT: &str = include_str!("../../../data/Chicken LessFille Solo.txt");
    const MENU_TXT: &str = include_str!("../../../data/lessfilemenu.txt");

    #[test]
    fn test_slugify_and_parse_price() {
        assert_eq!(slugify("CHICKEN BURGER BY LESSFILLE"), "chicken-burger-by-lessfille");
        assert_eq!(slugify("Original / Spicy"), "original-spicy");
        assert_eq!(parse_price_idr("26K"), 26000);
        assert_eq!(parse_price_idr(" 4k "), 4000);
        assert_eq!(parse_price_idr("Rp 19.000,-"), 19000);
        assert_eq!(parse_price_idr("no digits"), 0);
    }

    #[test]
    fn test_parse_business_fixture() {
        let biz = parse_business_text(BUSINESS_TXT);
        assert_eq!(biz.name, "Chicken LessFille Solo");
        assert_eq!(biz.title, "Chicken LessFille Solo – Informasi Lengkap 2026");
        assert_eq!(biz.packages.len(), 2);
        assert_eq!(biz.packages[0].slug, "paket-ekonomis");
        assert_eq!(biz.packages[0].starting_price_note, "mulai Rp19.000,-");
        assert_eq!(biz.packages[0].features.len(), 5);
        assert_eq!(biz.sauces_note, "Varian Saus (tidak lengkap di web)");
        assert_eq!(biz.sauces.len(), 4);
        assert_eq!(biz.dining_experience.len(), 3);
        assert_eq!(biz.branches.len(), 3);
        assert_eq!(biz.branches[0].branch_number, 1);
        assert_eq!(biz.branches[0].area, "Colomadu");
        assert_eq!(biz.contact.whatsapp.as_deref(), Some("0856-4103-7428"));
        assert_eq!(biz.contact.email.as_deref(), Some("hrdlfl.resto@gmail.com"));
        assert_eq!(biz.contact.instagram.as_deref(), Some("@lessfille"));
        assert_eq!(biz.contact.tiktok.as_deref(), Some("@lessfille"));
        assert_eq!(biz.contact.linktree.as_deref(), Some("linktr.ee/lessfilleofficial"));
        assert_eq!(biz.additional_notes.len(), 3);
        assert!(biz.summary.starts_with("LessFille = ayam boneless kekinian"));
    }

    #[test]
    fn test_parse_menu_fixture_counts_and_special_cases() {
        let cats = parse_menu_text(MENU_TXT);
        assert_eq!(cats.len(), 5);

        let total_items: usize = cats.iter().map(|c| c.items.len()).sum();
        let total_variants: usize = cats
            .iter()
            .flat_map(|c| c.items.iter())
            .map(|i| i.variants.len())
            .sum();
        assert_eq!(total_items, 33);
        assert_eq!(total_variants, 46);

        assert_eq!(cats[0].name, "CHICKEN BURGER BY LESSFILLE");
        assert_eq!(cats[0].badge, "Best Seller");
        assert_eq!(cats[0].upgrade.as_ref().unwrap().price_idr, 4000);

        assert_eq!(cats[1].name, "LESSFILLE EKONOMIS");
        let econ_nash = cats[1].items.iter().find(|i| i.name == "Nashville").unwrap();
        assert_eq!(econ_nash.availability_note, "Original tidak tersedia");
        assert_eq!(econ_nash.variants[0].menu_code, "0003");
        assert_eq!(econ_nash.variants[0].variant_name, "Spicy");

        assert_eq!(cats[2].name, "LESSFILLE REGULER");
        assert_eq!(cats[2].badge, "Jaminan Puas");
        assert!(cats[2].description.starts_with("Sudah termasuk Nasi"));
        let reg_magma = cats[2].items.iter().find(|i| i.name == "Hot Magma").unwrap();
        assert_eq!(reg_magma.flavor_note, "pedas manis");

        let addon = &cats[4];
        assert_eq!(addon.name, "LESSFILLE ADD-ON");
        let sauces: Vec<_> = addon.items.iter().filter(|i| i.group_label == "All Sauce").collect();
        assert_eq!(sauces.len(), 5);
        assert_eq!(sauces[0].variants[0].menu_code, "0040");
        assert_eq!(sauces[0].variants[0].price_idr, 6000);
        assert_eq!(sauces[4].variants[0].menu_code, "0044");
    }

    #[test]
    fn test_strip_bom_and_zwsp() {
        let with_bom = format!("\u{FEFF}{MENU_TXT}");
        let cats = parse_menu_text(&with_bom);
        assert_eq!(cats.len(), 5);
    }

    #[test]
    fn test_oversized_price_tokens_saturate_without_panic() {
        assert_eq!(parse_price_idr("999999999999999999K"), i64::MAX);
        assert_eq!(parse_price_idr("99999999999999999999999K"), 0);

        let menu = "BURGER\nUpgrade ke Paket (+999999999999999999K)\nBig — 999999999999999999K (0001)\nAll Sauce — 999999999999999999K\n- Mayo (0099)\n";
        let cats = parse_menu_text(menu);
        assert_eq!(cats.len(), 1);
        assert_eq!(cats[0].upgrade.as_ref().unwrap().price_idr, i64::MAX);
        assert_eq!(cats[0].items[0].variants[0].price_idr, i64::MAX);
        assert_eq!(cats[0].items[1].variants[0].price_idr, i64::MAX);
    }
}
