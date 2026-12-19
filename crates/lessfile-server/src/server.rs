use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path as AxumPath, Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::Serialize;
use serde_json::json;

use crate::data::{load_site_data, ServerConfig};
use crate::material::{resolve_material_dir, resolve_menu_image};

pub fn build_router(cfg: Arc<ServerConfig>) -> Router {
    Router::new()
        .route("/", get(serve_index))
        .route("/cart", get(serve_cart))
        .route("/cart/", get(serve_cart))
        .route("/cart/index.html", get(serve_cart))
        .route("/admin", get(serve_admin))
        .route("/admin/", get(serve_admin))
        .route("/admin/index.html", get(serve_admin))
        .route("/user", get(serve_user))
        .route("/user/", get(serve_user))
        .route("/user/index.html", get(serve_user))
        .route("/api/site-data", get(api_site_data))
        .route("/api/business", get(api_business))
        .route("/api/branches", get(api_branches))
        .route("/api/menu", get(api_menu))
        .route("/material/", get(material_not_found))
        .route("/material/*code", get(serve_material))
        .fallback(handle_static)
        .with_state(cfg)
        .layer(middleware::from_fn(reject_non_get))
}

async fn reject_non_get(req: Request, next: Next) -> Response {
    if req.method() != Method::GET {
        return (
            StatusCode::NOT_IMPLEMENTED,
            [
                (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
                (header::CACHE_CONTROL, "no-cache"),
            ],
            "Unsupported method",
        )
            .into_response();
    }
    next.run(req).await
}

fn json_response<T: Serialize>(status: StatusCode, payload: &T) -> Response {
    match serde_json::to_vec(payload) {
        Ok(bytes) => Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
            .header(header::CONTENT_LENGTH, bytes.len().to_string())
            .header(header::CACHE_CONTROL, "no-cache")
            .body(Body::from(bytes))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

fn not_found_json() -> Response {
    json_response(StatusCode::NOT_FOUND, &json!({ "error": "Not found" }))
}

fn image_not_found_json() -> Response {
    json_response(StatusCode::NOT_FOUND, &json!({ "error": "Image not found" }))
}

pub fn content_type_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html" | "htm") => "text/html",
        Some("css") => "text/css",
        Some("js" | "mjs") => "text/javascript",
        Some("json") => "application/json",
        Some("wasm") => "application/wasm",
        Some("webp") => "image/webp",
        Some("otf") => "font/otf",
        Some("woff2") => "font/woff2",
        Some("svg") => "image/svg+xml",
        Some("txt") => "text/plain",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("ico") => "image/vnd.microsoft.icon",
        Some("yml" | "yaml") => "application/yaml",
        Some("sql") => "application/sql",
        Some("md") => "text/markdown",
        _ => "application/octet-stream",
    }
}

async fn send_file(path: &Path) -> Response {
    if !path.is_file() {
        return not_found_json();
    }
    match tokio::fs::read(path).await {
        Ok(bytes) => {
            let mime = content_type_for(path);
            let mut resp = Response::new(Body::from(bytes));
            *resp.status_mut() = StatusCode::OK;
            let headers = resp.headers_mut();
            headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
            headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            resp
        }
        Err(_) => not_found_json(),
    }
}

async fn serve_index(State(cfg): State<Arc<ServerConfig>>) -> Response {
    send_file(&cfg.base_dir.join("index.html")).await
}

async fn serve_cart(State(cfg): State<Arc<ServerConfig>>) -> Response {
    send_file(&cfg.base_dir.join("cart").join("index.html")).await
}

async fn serve_admin(State(cfg): State<Arc<ServerConfig>>) -> Response {
    send_file(&cfg.base_dir.join("admin").join("index.html")).await
}

async fn serve_user(State(cfg): State<Arc<ServerConfig>>) -> Response {
    send_file(&cfg.base_dir.join("user").join("index.html")).await
}

async fn api_site_data(State(cfg): State<Arc<ServerConfig>>) -> Response {
    match load_site_data(&cfg) {
        Ok(data) => json_response(StatusCode::OK, &data),
        Err(err) => json_response(StatusCode::INTERNAL_SERVER_ERROR, &json!({ "error": err })),
    }
}

async fn api_business(State(cfg): State<Arc<ServerConfig>>) -> Response {
    #[derive(serde::Serialize)]
    struct BusinessResp<'a> {
        business: &'a lessfile_core::models::Business,
    }
    match load_site_data(&cfg) {
        Ok(data) => json_response(StatusCode::OK, &BusinessResp { business: &data.business }),
        Err(err) => json_response(StatusCode::INTERNAL_SERVER_ERROR, &json!({ "error": err })),
    }
}

async fn api_branches(State(cfg): State<Arc<ServerConfig>>) -> Response {
    #[derive(serde::Serialize)]
    struct BranchesResp<'a> {
        branches: &'a [lessfile_core::models::Branch],
    }
    match load_site_data(&cfg) {
        Ok(data) => json_response(StatusCode::OK, &BranchesResp { branches: &data.branches }),
        Err(err) => json_response(StatusCode::INTERNAL_SERVER_ERROR, &json!({ "error": err })),
    }
}

async fn api_menu(State(cfg): State<Arc<ServerConfig>>) -> Response {
    #[derive(serde::Serialize)]
    struct MenuResp<'a> {
        menu: &'a [lessfile_core::models::MenuCategory],
    }
    match load_site_data(&cfg) {
        Ok(data) => json_response(StatusCode::OK, &MenuResp { menu: &data.menu }),
        Err(err) => json_response(StatusCode::INTERNAL_SERVER_ERROR, &json!({ "error": err })),
    }
}

async fn material_not_found() -> Response {
    image_not_found_json()
}

async fn serve_material(
    State(cfg): State<Arc<ServerConfig>>,
    AxumPath(code): AxumPath<String>,
) -> Response {
    let decoded = percent_decode(&code).unwrap_or(code);
    let trimmed = decoded.trim_matches('/');
    if trimmed.is_empty() {
        return image_not_found_json();
    }
    let material_dir = resolve_material_dir(&cfg);
    match resolve_menu_image(trimmed, &material_dir) {
        Some(image_path) => send_file(&image_path).await,
        None => image_not_found_json(),
    }
}

async fn handle_static(State(cfg): State<Arc<ServerConfig>>, req: Request) -> Response {
    let raw_path = req.uri().path();
    let Some(decoded) = percent_decode(raw_path) else {
        return not_found_json();
    };
    if decoded.contains('\0') {
        return not_found_json();
    }

    let rel = decoded.trim_start_matches('/');
    let joined: PathBuf = cfg.base_dir.join(rel);
    let Ok(canonical) = std::fs::canonicalize(&joined) else {
        return not_found_json();
    };

    if !canonical.starts_with(&cfg.base_dir) {
        return not_found_json();
    }

    if canonical.is_dir() {
        let index = canonical.join("index.html");
        if let Ok(canon_index) = std::fs::canonicalize(&index) {
            if canon_index.starts_with(&cfg.base_dir) && canon_index.is_file() {
                return send_file(&canon_index).await;
            }
        }
        return not_found_json();
    }

    if canonical.is_file() {
        return send_file(&canonical).await;
    }

    not_found_json()
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = hex_val(bytes[i + 1])?;
            let lo = hex_val(bytes[i + 2])?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}
