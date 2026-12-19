use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::data::ServerConfig;

pub const IMAGE_EXTENSIONS: &[&str] = &["webp", "png", "jpg", "jpeg"];

#[derive(Debug, Default)]
pub struct ImageIndex {
    pub by_code: BTreeMap<String, PathBuf>,
    pub by_number: BTreeMap<u64, PathBuf>,
}

pub fn resolve_material_dir(cfg: &ServerConfig) -> PathBuf {
    if let Some(ref override_dir) = cfg.material_dir_override {
        if override_dir.is_dir() {
            return override_dir.clone();
        }
    }
    let asset_material = cfg.asset_root.join("material");
    if asset_material.is_dir() {
        return asset_material;
    }
    let base_material = cfg.base_dir.join("material");
    if base_material.is_dir() {
        return base_material;
    }
    asset_material
}

pub fn build_image_index(material_dir: &Path) -> ImageIndex {
    let mut index = ImageIndex::default();
    if !material_dir.is_dir() {
        return index;
    }

    let Ok(read_dir) = fs::read_dir(material_dir) else {
        return index;
    };

    let mut entries: Vec<PathBuf> = read_dir
        .filter_map(|res| res.ok().map(|e| e.path()))
        .collect();
    entries.sort();

    for entry in entries {
        if !entry.is_file() {
            continue;
        }
        let Some(ext) = entry.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        let ext_lower = ext.to_ascii_lowercase();
        if !IMAGE_EXTENSIONS.contains(&ext_lower.as_str()) {
            continue;
        }
        let Some(stem) = entry.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let stem = stem.trim().to_string();
        index.by_code.insert(stem.clone(), entry.clone());
        if !stem.is_empty() && stem.bytes().all(|b| b.is_ascii_digit()) {
            if let Ok(num) = stem.parse::<u64>() {
                index.by_number.insert(num, entry);
            }
        }
    }

    index
}

pub fn resolve_menu_image(code: &str, material_dir: &Path) -> Option<PathBuf> {
    let raw = Path::new(code)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .unwrap_or("");
    if raw.is_empty() {
        return None;
    }
    let index = build_image_index(material_dir);
    if let Some(found) = index.by_code.get(raw) {
        return Some(found.clone());
    }
    if raw.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(num) = raw.parse::<u64>() {
            if let Some(found) = index.by_number.get(&num) {
                return Some(found.clone());
            }
        }
    }
    None
}
