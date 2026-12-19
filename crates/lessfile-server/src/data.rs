use std::env;
use std::fs;
use std::path::PathBuf;

use lessfile_core::models::{MenuImage, SiteData};
use lessfile_core::parser::{parse_business_text, parse_menu_text_with_images};

use crate::material::{build_image_index, resolve_material_dir};
use crate::sqlite::load_from_sqlite;

#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub base_dir: PathBuf,
    pub asset_root: PathBuf,
    pub db_path: PathBuf,
    pub material_dir_override: Option<PathBuf>,
}

impl ServerConfig {
    pub fn from_root_and_env(root: PathBuf) -> Self {
        let base_dir = fs::canonicalize(&root).unwrap_or(root);
        let default_parent = base_dir
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| base_dir.clone());

        let asset_root = env::var("LESSFILE_DATA_DIR")
            .ok()
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or(default_parent);

        let db_path = env::var("LESSFILE_DB_PATH")
            .ok()
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| base_dir.join("db").join("lessfille.db"));

        let material_dir_override = env::var("LESSFILE_MATERIAL_DIR")
            .ok()
            .filter(|s| !s.is_empty())
            .map(PathBuf::from);

        Self {
            base_dir,
            asset_root,
            db_path,
            material_dir_override,
        }
    }
}

pub fn resolve_source_file(cfg: &ServerConfig, filename: &str) -> PathBuf {
    let candidates = [
        cfg.asset_root.join(filename),
        cfg.base_dir.join("data").join(filename),
        cfg.base_dir.join(filename),
    ];
    for path in &candidates {
        if path.is_file() {
            return path.clone();
        }
    }
    candidates[0].clone()
}

pub fn load_site_data(cfg: &ServerConfig) -> Result<SiteData, String> {
    if let Some(db_payload) = load_from_sqlite(&cfg.db_path) {
        return Ok(db_payload);
    }

    let business_path = resolve_source_file(cfg, "Chicken LessFille Solo.txt");
    let menu_path = resolve_source_file(cfg, "lessfilemenu.txt");
    let material_dir = resolve_material_dir(cfg);

    let business_text = fs::read_to_string(&business_path).map_err(|e| {
        format!(
            "Failed to read business source file {}: {e}",
            business_path.display()
        )
    })?;
    let menu_text = fs::read_to_string(&menu_path).map_err(|e| {
        format!(
            "Failed to read menu source file {}: {e}",
            menu_path.display()
        )
    })?;

    let business = parse_business_text(&business_text);
    let image_index = build_image_index(&material_dir);

    let menu = parse_menu_text_with_images(&menu_text, |code| {
        let mut found = image_index.by_code.get(code);
        if found.is_none() && !code.is_empty() && code.bytes().all(|b| b.is_ascii_digit()) {
            if let Ok(num) = code.parse::<u64>() {
                found = image_index.by_number.get(&num);
            }
        }
        let file_name = found
            .and_then(|p| p.file_name())
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| format!("{code}.webp"));
        MenuImage {
            menu_code: code.to_string(),
            file_name: Some(file_name),
            url: format!("material/{code}"),
            available: Some(found.is_some()),
        }
    });

    let branches = business.branches.clone();
    Ok(SiteData {
        source: "files".to_string(),
        mode: None,
        business,
        branches,
        menu,
    })
}
