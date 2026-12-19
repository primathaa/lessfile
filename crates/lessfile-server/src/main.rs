mod data;
mod material;
mod server;
mod sqlite;

use std::env;
use std::path::PathBuf;
use std::sync::Arc;

use clap::Parser;
use data::ServerConfig;
use server::build_router;

#[derive(Debug, Parser)]
#[command(name = "lessfile-server", about = "Chicken LessFille Solo HTTP server")]
struct Cli {
    #[arg(long, env = "HOST", default_value = "0.0.0.0")]
    host: String,

    #[arg(long, env = "PORT", default_value_t = 8000)]
    port: u16,

    #[arg(long, env = "LESSFILE_ROOT")]
    root: Option<PathBuf>,
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    let root = match cli.root {
        Some(r) => r,
        None => env::current_dir().expect("failed to resolve current working directory"),
    };
    let cfg = Arc::new(ServerConfig::from_root_and_env(root));
    let app = build_router(cfg);

    let bind_addr = format!("{}:{}", cli.host, cli.port);
    let listener = tokio::net::TcpListener::bind(&bind_addr)
        .await
        .unwrap_or_else(|e| panic!("Failed to bind {bind_addr}: {e}"));

    println!(
        "Serving Chicken LessFille Solo (Rust/axum) at http://{}:{}",
        cli.host, cli.port
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server error");
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{header, Request, StatusCode};
    use http_body_util::BodyExt;
    use rusqlite::Connection;
    use serde_json::Value;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tower::ServiceExt;

    fn project_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .canonicalize()
            .unwrap()
    }

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!(
            "lessfile-server-test-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    async fn body_bytes(resp: axum::response::Response) -> Vec<u8> {
        resp.into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec()
    }

    #[tokio::test]
    async fn test_routes_mime_cache_and_errors() {
        let root = project_root();
        let cfg = Arc::new(ServerConfig {
            base_dir: root.clone(),
            asset_root: root.parent().unwrap().to_path_buf(),
            db_path: root.join("db").join("nonexistent-test.db"),
            material_dir_override: None,
        });
        let app = build_router(cfg);

        for route in [
            "/",
            "/cart",
            "/cart/",
            "/cart/index.html",
            "/admin",
            "/admin/",
            "/user",
            "/user/",
        ] {
            let resp = app
                .clone()
                .oneshot(Request::builder().uri(route).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::OK, "route {route}");
            assert_eq!(resp.headers().get(header::CONTENT_TYPE).unwrap(), "text/html");
            assert_eq!(resp.headers().get(header::CACHE_CONTROL).unwrap(), "no-cache");
        }

        // Font & static assets
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/assets/fonts/Antropik-Regular.otf")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.headers().get(header::CONTENT_TYPE).unwrap(), "font/otf");
        assert_eq!(resp.headers().get(header::CACHE_CONTROL).unwrap(), "no-cache");

        // Material numeric-stem lookup 0046 -> 00046.webp
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/material/0046")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.headers().get(header::CONTENT_TYPE).unwrap(), "image/webp");
        let bytes = body_bytes(resp).await;
        assert_eq!(bytes.len(), 13722);

        // Missing material -> 404 JSON
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/material/9999")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            resp.headers().get(header::CONTENT_TYPE).unwrap(),
            "application/json; charset=utf-8"
        );
        let body: Value = serde_json::from_slice(&body_bytes(resp).await).unwrap();
        assert_eq!(body, serde_json::json!({"error": "Image not found"}));

        // Missing file -> 404 JSON
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/does-not-exist")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
        let body: Value = serde_json::from_slice(&body_bytes(resp).await).unwrap();
        assert_eq!(body, serde_json::json!({"error": "Not found"}));

        // Traversal blocked
        for evil in ["/%2e%2e/etc/passwd", "/../etc/passwd", "/material/../Cargo.toml"] {
            let resp = app
                .clone()
                .oneshot(Request::builder().uri(evil).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::NOT_FOUND, "traversal {evil}");
        }

        // Non-GET -> 501
        for method in ["POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"] {
            let resp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(method)
                        .uri("/api/site-data")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::NOT_IMPLEMENTED, "method {method}");
        }
    }

    #[tokio::test]
    async fn test_api_txt_fallback_and_mime_wasm() {
        let tmp = make_temp_dir("wasm-mime");
        fs::write(tmp.join("index.html"), "<html></html>").unwrap();
        fs::write(tmp.join("test.wasm"), b"\0asm\x01\0\0\0").unwrap();
        fs::write(tmp.join("icon.svg"), "<svg></svg>").unwrap();
        fs::write(tmp.join("font.woff2"), b"wOF2").unwrap();

        let root = project_root();
        let cfg = Arc::new(ServerConfig {
            base_dir: tmp.clone(),
            asset_root: root.join("data"),
            db_path: tmp.join("missing.db"),
            material_dir_override: Some(root.join("material")),
        });
        let app = build_router(cfg);

        for (path, expected_mime) in [
            ("/test.wasm", "application/wasm"),
            ("/icon.svg", "image/svg+xml"),
            ("/font.woff2", "font/woff2"),
        ] {
            let resp = app
                .clone()
                .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::OK);
            assert_eq!(resp.headers().get(header::CONTENT_TYPE).unwrap(), expected_mime);
            assert_eq!(resp.headers().get(header::CACHE_CONTROL).unwrap(), "no-cache");
        }

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/site-data")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let site: Value = serde_json::from_slice(&body_bytes(resp).await).unwrap();
        assert_eq!(site["source"], "files");
        assert_eq!(site["menu"].as_array().unwrap().len(), 5);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn test_sqlite_populated_db_and_empty_db_fallback() {
        let tmp = make_temp_dir("sqlite");
        let db_path = tmp.join("lessfille.db");
        let schema = fs::read_to_string(project_root().join("db/schema.sql")).unwrap();

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(&schema).unwrap();
        }

        let root = project_root();
        let cfg = Arc::new(ServerConfig {
            base_dir: root.clone(),
            asset_root: root.join("data"),
            db_path: db_path.clone(),
            material_dir_override: Some(root.join("material")),
        });
        let app = build_router(cfg.clone());

        // Empty tables -> falls back to files
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/site-data")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let site: Value = serde_json::from_slice(&body_bytes(resp).await).unwrap();
        assert_eq!(site["source"], "files");

        // Populate tables -> returns source = "sqlite"
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute(
                "INSERT INTO business (id, name, title, profile_history, dining_experience, additional_notes, summary, whatsapp) VALUES (1, 'SQLite Biz', 'Title', 'Hist', '[\"Exp 1\"]', '[\"Note 1\"]', 'Sum', '0856')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO branches (business_id, branch_number, name, area, address, sort_order) VALUES (1, 1, 'Branch 1', 'Solo', 'Jl. Solo', 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO menu_categories (id, slug, name, badge, description, upgrade_price_idr, upgrade_description, sort_order) VALUES (1, 'cat-1', 'CAT 1', 'Hot', 'Desc', 4000, 'Upgrade (+4K)', 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO menu_items (id, category_id, slug, name, sort_order) VALUES (1, 1, 'item-1', 'Item 1', 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO menu_variants (menu_item_id, menu_code, variant_name, price_idr, is_available, sort_order) VALUES (1, '0046', 'Regular', 25000, 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO menu_images (menu_code, file_name, relative_path) VALUES ('0046', '00046.webp', 'material/00046.webp')",
                [],
            )
            .unwrap();
        }

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/site-data")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let site: Value = serde_json::from_slice(&body_bytes(resp).await).unwrap();
        assert_eq!(site["source"], "sqlite");
        assert_eq!(site["business"]["name"], "SQLite Biz");
        assert_eq!(site["branches"][0]["name"], "Branch 1");
        assert_eq!(
            site["menu"][0]["items"][0]["variants"][0]["image"]["file_name"],
            "00046.webp"
        );
        assert_eq!(site["menu"][0]["upgrade"]["price_idr"], 4000);

        let _ = fs::remove_dir_all(&tmp);
    }
}
