use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process;

const BUSINESS_FILE: &str = "Chicken LessFille Solo.txt";
const MENU_FILE: &str = "lessfilemenu.txt";

#[derive(Debug, PartialEq, Eq)]
pub enum SyncReport {
    Synced {
        source_dir: PathBuf,
        data_files: usize,
        images: usize,
    },
    UsedCommittedFallback {
        data_files: usize,
        images: usize,
    },
}

fn collect_webp_files(dir: &Path) -> Result<Vec<PathBuf>, String> {
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Failed to read directory {}: {e}", dir.display()))?;
    let mut files = Vec::new();
    for entry_res in entries {
        let Ok(entry) = entry_res else {
            continue;
        };
        let path = entry.path();
        let is_file = entry
            .file_type()
            .map(|ft| ft.is_file() || (ft.is_symlink() && path.is_file()))
            .unwrap_or(false);
        if !is_file {
            continue;
        }
        let is_webp = path
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("webp"))
            .unwrap_or(false);
        if is_webp {
            files.push(path);
        }
    }
    files.sort();
    Ok(files)
}

fn copy_if_different(src: &Path, dst: &Path) -> Result<(), String> {
    if let (Ok(cs), Ok(cd)) = (fs::canonicalize(src), fs::canonicalize(dst)) {
        if cs == cd {
            return Ok(());
        }
    }
    fs::copy(src, dst).map_err(|e| {
        format!(
            "Failed to copy {} to {}: {e}",
            src.display(),
            dst.display()
        )
    })?;
    Ok(())
}

fn verify_committed_assets(project_dir: &Path) -> Result<(usize, usize), String> {
    let data_dir = project_dir.join("data");
    let material_dir = project_dir.join("material");

    for file_name in [BUSINESS_FILE, MENU_FILE] {
        let path = data_dir.join(file_name);
        let meta = fs::metadata(&path).map_err(|_| {
            format!(
                "Committed data file missing: {}",
                path.display()
            )
        })?;
        if !meta.is_file() || meta.len() == 0 {
            return Err(format!(
                "Committed data file is empty or not a regular file: {}",
                path.display()
            ));
        }
    }

    let images = collect_webp_files(&material_dir)?;
    if images.is_empty() {
        return Err(format!(
            "No committed .webp images found in {}",
            material_dir.display()
        ));
    }
    for img in &images {
        let meta = fs::metadata(img).map_err(|e| {
            format!(
                "Committed .webp image metadata unreadable for {}: {e}",
                img.display()
            )
        })?;
        if !meta.is_file() || meta.len() == 0 {
            return Err(format!(
                "Committed .webp image is empty or not a regular file: {}",
                img.display()
            ));
        }
    }

    Ok((2, images.len()))
}

pub fn sync_assets(
    project_dir: &Path,
    source_dir: Option<&Path>,
    ci_mode: bool,
) -> Result<SyncReport, String> {
    let ci_env = env::var("CI")
        .map(|v| v.eq_ignore_ascii_case("true") || v == "1")
        .unwrap_or(false);
    sync_assets_inner(project_dir, source_dir, ci_mode, ci_env)
}

fn sync_assets_inner(
    project_dir: &Path,
    source_dir: Option<&Path>,
    ci_mode: bool,
    ci_env: bool,
) -> Result<SyncReport, String> {
    let default_src = project_dir.join("..");
    let effective_src = source_dir.unwrap_or(&default_src);

    let src_biz = effective_src.join(BUSINESS_FILE);
    let src_menu = effective_src.join(MENU_FILE);
    let src_material = effective_src.join("material");
    let src_images = collect_webp_files(&src_material).unwrap_or_default();

    let source_ready = src_biz.is_file() && src_menu.is_file() && !src_images.is_empty();

    if source_ready {
        let dst_data = project_dir.join("data");
        let dst_material = project_dir.join("material");
        fs::create_dir_all(&dst_data)
            .map_err(|e| format!("Failed to create {}: {e}", dst_data.display()))?;
        fs::create_dir_all(&dst_material)
            .map_err(|e| format!("Failed to create {}: {e}", dst_material.display()))?;

        copy_if_different(&src_biz, &dst_data.join(BUSINESS_FILE))?;
        copy_if_different(&src_menu, &dst_data.join(MENU_FILE))?;

        for img_path in &src_images {
            if let Some(file_name) = img_path.file_name() {
                copy_if_different(img_path, &dst_material.join(file_name))?;
            }
        }

        let resolved_src = fs::canonicalize(effective_src).unwrap_or_else(|_| effective_src.to_path_buf());
        return Ok(SyncReport::Synced {
            source_dir: resolved_src,
            data_files: 2,
            images: src_images.len(),
        });
    }

    let fallback_allowed = ci_mode || ci_env || source_dir.is_none();
    if fallback_allowed {
        let (data_files, images) = verify_committed_assets(project_dir).map_err(|reason| {
            format!(
                "Source assets not found in {} and committed fallback is incomplete: {reason}",
                effective_src.display()
            )
        })?;
        return Ok(SyncReport::UsedCommittedFallback { data_files, images });
    }

    Err(format!(
        "Missing source assets in {}: expected '{BUSINESS_FILE}', '{MENU_FILE}', and material/*.webp",
        effective_src.display()
    ))
}

fn print_help() {
    println!(
        "lessfile-sync — Sync Chicken LessFille Solo data and menu images\n\n\
         USAGE:\n  lessfile-sync [OPTIONS] [SOURCE_DIR]\n\n\
         ARGS:\n  [SOURCE_DIR]          Optional source directory (defaults to <project_dir>/..)\n\n\
         OPTIONS:\n  --project-dir <DIR>   Target project root directory (defaults to current directory)\n  \
         --ci                  Allow using committed ./data and ./material if source files are absent\n  \
         -h, --help            Show this help message"
    );
}

#[derive(Debug, PartialEq, Eq)]
struct CliArgs {
    project_dir: PathBuf,
    source_dir: Option<PathBuf>,
    ci_mode: bool,
    help: bool,
}

fn parse_args<I>(args: I) -> Result<CliArgs, String>
where
    I: IntoIterator<Item = String>,
{
    let mut project_dir: Option<PathBuf> = None;
    let mut source_dir: Option<PathBuf> = None;
    let mut ci_mode = false;
    let mut help = false;

    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "-h" | "--help" => {
                help = true;
            }
            "--ci" => {
                ci_mode = true;
            }
            "--project-dir" => {
                let val = iter
                    .next()
                    .ok_or_else(|| "--project-dir requires a directory argument".to_string())?;
                project_dir = Some(PathBuf::from(val));
            }
            other if other.starts_with("--project-dir=") => {
                let val = other.trim_start_matches("--project-dir=");
                if val.is_empty() {
                    return Err("--project-dir requires a non-empty directory argument".to_string());
                }
                project_dir = Some(PathBuf::from(val));
            }
            other if other.starts_with('-') => {
                return Err(format!("Unknown option: {other}"));
            }
            positional => {
                if source_dir.is_some() {
                    return Err(format!("Unexpected extra positional argument: {positional}"));
                }
                source_dir = Some(PathBuf::from(positional));
            }
        }
    }

    let resolved_project = match project_dir {
        Some(dir) => dir,
        None => env::current_dir().map_err(|e| format!("Cannot read current directory: {e}"))?,
    };

    Ok(CliArgs {
        project_dir: resolved_project,
        source_dir,
        ci_mode,
        help,
    })
}

fn main() {
    let args = match parse_args(env::args().skip(1)) {
        Ok(parsed) => parsed,
        Err(err) => {
            eprintln!("Error: {err}");
            process::exit(2);
        }
    };

    if args.help {
        print_help();
        return;
    }

    match sync_assets(&args.project_dir, args.source_dir.as_deref(), args.ci_mode) {
        Ok(SyncReport::Synced {
            source_dir,
            data_files,
            images,
        }) => {
            println!(
                "Synced {data_files} source files and {images} menu images from {} to {}",
                source_dir.display(),
                args.project_dir.display()
            );
        }
        Ok(SyncReport::UsedCommittedFallback { data_files, images }) => {
            println!(
                "Source directory absent; using committed assets ({data_files} data files, {images} menu images) in {}",
                args.project_dir.display()
            );
        }
        Err(err) => {
            eprintln!("Error: {err}");
            process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!("lessfile-sync-test-{label}-{}-{nanos}", process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_normal_sync_copies_webp_only_and_skips_subdirs() {
        let root = make_temp_dir("normal");
        let src = root.join("src");
        let project = root.join("projek");
        fs::create_dir_all(src.join("material/0031_files")).unwrap();
        fs::create_dir_all(&project).unwrap();

        fs::write(src.join(BUSINESS_FILE), "biz").unwrap();
        fs::write(src.join(MENU_FILE), "menu").unwrap();
        fs::write(src.join("material/0001.webp"), b"webp1").unwrap();
        fs::write(src.join("material/00046.webp"), b"webp46").unwrap();
        fs::write(src.join("material/ignore.png"), b"png").unwrap();
        fs::write(src.join("material/0031_files/nested.webp"), b"nested").unwrap();

        let report = sync_assets_inner(&project, Some(&src), false, false).unwrap();
        assert!(matches!(
            report,
            SyncReport::Synced {
                data_files: 2,
                images: 2,
                ..
            }
        ));
        assert!(project.join("data").join(BUSINESS_FILE).is_file());
        assert!(project.join("data").join(MENU_FILE).is_file());
        assert!(project.join("material/0001.webp").is_file());
        assert!(project.join("material/00046.webp").is_file());
        assert!(!project.join("material/ignore.png").exists());
        assert!(!project.join("material/0031_files").exists());
        assert!(!project.join("material/nested.webp").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_ci_fallback_uses_committed_assets() {
        let root = make_temp_dir("ci-ok");
        let project = root.join("projek");
        fs::create_dir_all(project.join("data")).unwrap();
        fs::create_dir_all(project.join("material")).unwrap();
        fs::write(project.join("data").join(BUSINESS_FILE), "biz").unwrap();
        fs::write(project.join("data").join(MENU_FILE), "menu").unwrap();
        fs::write(project.join("material/0001.webp"), b"webp1").unwrap();

        let missing = root.join("missing");
        let report = sync_assets_inner(&project, Some(&missing), true, false).unwrap();
        assert_eq!(
            report,
            SyncReport::UsedCommittedFallback {
                data_files: 2,
                images: 1
            }
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_explicit_missing_source_without_ci_fails() {
        let root = make_temp_dir("missing-err");
        let project = root.join("projek");
        fs::create_dir_all(project.join("data")).unwrap();
        fs::create_dir_all(project.join("material")).unwrap();
        fs::write(project.join("data").join(BUSINESS_FILE), "biz").unwrap();
        fs::write(project.join("data").join(MENU_FILE), "menu").unwrap();
        fs::write(project.join("material/0001.webp"), b"webp1").unwrap();

        let missing = root.join("missing");
        let err = sync_assets_inner(&project, Some(&missing), false, false).unwrap_err();
        assert!(err.contains("Missing source assets"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_ci_fails_if_committed_assets_empty_or_missing() {
        let root = make_temp_dir("ci-empty");
        let project = root.join("projek");
        fs::create_dir_all(project.join("data")).unwrap();
        fs::create_dir_all(project.join("material")).unwrap();
        fs::write(project.join("data").join(BUSINESS_FILE), "").unwrap();
        fs::write(project.join("data").join(MENU_FILE), "menu").unwrap();

        let err = sync_assets_inner(&project, None, true, false).unwrap_err();
        assert!(err.contains("committed fallback is incomplete"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_ci_fails_if_committed_webp_is_zero_bytes() {
        let root = make_temp_dir("ci-zero-webp");
        let project = root.join("projek");
        fs::create_dir_all(project.join("data")).unwrap();
        fs::create_dir_all(project.join("material")).unwrap();
        fs::write(project.join("data").join(BUSINESS_FILE), "biz").unwrap();
        fs::write(project.join("data").join(MENU_FILE), "menu").unwrap();
        fs::write(project.join("material/0001.webp"), b"").unwrap();
        fs::write(project.join("material/0002.webp"), b"webp2").unwrap();

        let direct_err = verify_committed_assets(&project).unwrap_err();
        assert!(direct_err.contains("empty or not a regular file"));

        let missing = root.join("missing");
        let err = sync_assets_inner(&project, Some(&missing), true, false).unwrap_err();
        assert!(err.contains("committed fallback is incomplete"));
        assert!(err.contains("0001.webp"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_parse_args_flags_and_positional() {
        let parsed = parse_args(vec![
            "--project-dir".into(),
            "/tmp/p".into(),
            "--ci".into(),
            "/tmp/s".into(),
        ])
        .unwrap();
        assert_eq!(parsed.project_dir, PathBuf::from("/tmp/p"));
        assert_eq!(parsed.source_dir, Some(PathBuf::from("/tmp/s")));
        assert!(parsed.ci_mode);
        assert!(!parsed.help);
    }
}
