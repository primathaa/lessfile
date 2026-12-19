use std::cell::RefCell;
use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll, Waker};

use lessfile_core::crypto::sha256_hex;
use lessfile_core::models::{
    AdminUser, Announcement, AuditEntry, OrderItemPayload, Product, SavedAddress, Schedule,
    Settings, Transaction, User,
};
use lessfile_core::normalize_menu_code;
use lessfile_core::parser::parse_menu_text;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::{spawn_local, JsFuture};
use web_sys::{Headers, Request, RequestInit, RequestMode, Response};

use crate::cache::{self, CacheResource, CachedApiError, Freshness};
use crate::dom;
use crate::storage::{self, ApiTarget};

const MENU_SEED_TXT: &str = include_str!("../../../data/lessfilemenu.txt");
const RATE_LIMIT_MS: f64 = 1000.0;
const RETRY_DELAYS_MS: [f64; 3] = [1000.0, 2000.0, 4000.0];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HttpMethod {
    Get,
    Post,
    Put,
    Delete,
}

impl HttpMethod {
    pub fn as_str(self) -> &'static str {
        match self {
            HttpMethod::Get => "GET",
            HttpMethod::Post => "POST",
            HttpMethod::Put => "PUT",
            HttpMethod::Delete => "DELETE",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    pub code: u16,
    pub network_error: bool,
    pub message: String,
}

impl ApiError {
    pub fn http(code: u16, message: impl Into<String>) -> Self {
        Self {
            code,
            network_error: false,
            message: message.into(),
        }
    }

    pub fn network(code: u16, message: impl Into<String>) -> Self {
        Self {
            code,
            network_error: true,
            message: message.into(),
        }
    }

    pub fn is_retryable(&self) -> bool {
        self.network_error || self.code == 429 || self.code >= 500
    }
}

impl From<ApiError> for CachedApiError {
    fn from(err: ApiError) -> Self {
        Self {
            code: err.code,
            network_error: err.network_error,
            message: err.message,
        }
    }
}

impl From<CachedApiError> for ApiError {
    fn from(err: CachedApiError) -> Self {
        Self {
            code: err.code,
            network_error: err.network_error,
            message: err.message,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
#[derive(Default)]
pub struct LocalAdminAuth {
    pub id: String,
    pub email: String,
    pub name: String,
    pub password_hash: String,
    pub role: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(non_snake_case)]
pub struct LocalSheetDb {
    #[serde(default)]
    pub AdminAuth: Vec<LocalAdminAuth>,
    #[serde(default)]
    pub Products: Vec<Product>,
    #[serde(default)]
    pub Transactions: Vec<Transaction>,
    #[serde(default)]
    pub Schedules: Vec<Schedule>,
    #[serde(default)]
    pub Users: Vec<User>,
    #[serde(default)]
    pub Announcements: Vec<Announcement>,
    #[serde(default)]
    pub Settings: Settings,
    #[serde(default)]
    pub AuditLog: Vec<AuditEntry>,
}

pub trait DbClock {
    fn now_ms(&self) -> f64;
    fn now_iso(&self) -> String;
    fn iso_date_offset(&self, days: i32) -> String;
    fn iso_timestamp_offset(&self, days: i32, hour: i32) -> String;
    fn admin_email(&self) -> String;
}

pub struct BrowserClock;

impl DbClock for BrowserClock {
    fn now_ms(&self) -> f64 {
        storage::now_ms()
    }

    fn now_iso(&self) -> String {
        storage::now_iso()
    }

    fn iso_date_offset(&self, days: i32) -> String {
        storage::iso_date_offset(days)
    }

    fn iso_timestamp_offset(&self, days: i32, hour: i32) -> String {
        storage::iso_timestamp_offset(days, hour)
    }

    fn admin_email(&self) -> String {
        storage::get_session_admin_email()
    }
}

pub trait DbStore {
    fn load(&self) -> Option<LocalSheetDb>;
    fn save(&self, db: &LocalSheetDb);
}

pub struct BrowserDbStore;

impl DbStore for BrowserDbStore {
    fn load(&self) -> Option<LocalSheetDb> {
        let db: LocalSheetDb = storage::get_json(storage::DB_STORAGE_KEY)?;
        if db.AdminAuth.is_empty() {
            return None;
        }
        Some(db)
    }

    fn save(&self, db: &LocalSheetDb) {
        let _ = storage::set_json(storage::DB_STORAGE_KEY, db);
    }
}

pub fn seed_products_from_menu(now_iso: &str) -> Vec<Product> {
    let categories = parse_menu_text(MENU_SEED_TXT);
    let mut rows = Vec::new();
    let mut seq = 1usize;
    for cat in categories {
        for item in cat.items {
            for variant in item.variants {
                rows.push(Product {
                    id: format!("PRD-{seq:03}"),
                    code: normalize_menu_code(&variant.menu_code),
                    name: item.name.clone(),
                    category: cat.name.clone(),
                    variant: if variant.variant_name.trim().is_empty() {
                        "Regular".to_string()
                    } else {
                        variant.variant_name
                    },
                    price: variant.price_idr,
                    stock: 50,
                    status: "Aktif".to_string(),
                    updated_at: now_iso.to_string(),
                });
                seq += 1;
            }
        }
    }
    rows
}

pub fn create_initial_db(clock: &impl DbClock) -> LocalSheetDb {
    let now_iso = clock.now_iso();
    let admin_auth = vec![LocalAdminAuth {
        id: "ADM-001".to_string(),
        email: "admin@lessfille.com".to_string(),
        name: "Admin LessFille Solo".to_string(),
        password_hash: sha256_hex("lessfille2026"),
        role: "owner".to_string(),
        updated_at: now_iso.clone(),
    }];

    let products = seed_products_from_menu(&now_iso);

    let transactions = vec![
        Transaction {
            id: "TX-1001".to_string(),
            timestamp: clock.iso_timestamp_offset(-5, 11),
            user_name: "Budi Santoso".to_string(),
            user_email: "budi.solo@gmail.com".to_string(),
            description: "Brown Melt Burger (Upgrade Paket +4K) x2 — Cabang Colomadu".to_string(),
            category: "Penjualan Menu".to_string(),
            tx_type: "IN".to_string(),
            amount: 60000,
            status: "Selesai".to_string(),
            branch: "LessFille 1 – Colomadu".to_string(),
        },
        Transaction {
            id: "TX-1002".to_string(),
            timestamp: clock.iso_timestamp_offset(-4, 14),
            user_name: "Siti Rahmawati".to_string(),
            user_email: "siti.ums@gmail.com".to_string(),
            description: "LessFille Reguler Mentai Spicy x2 — Cabang Kartasura".to_string(),
            category: "Penjualan Menu".to_string(),
            tx_type: "IN".to_string(),
            amount: 62000,
            status: "Selesai".to_string(),
            branch: "LessFille 2 – Kartasura".to_string(),
        },
        Transaction {
            id: "TX-1003".to_string(),
            timestamp: clock.iso_timestamp_offset(-3, 9),
            user_name: "Admin LessFille Solo".to_string(),
            user_email: "admin@lessfille.com".to_string(),
            description: "Belanja Bahan Ayam Fillet & Minyak Goreng".to_string(),
            category: "Belanja Bahan".to_string(),
            tx_type: "OUT".to_string(),
            amount: 450000,
            status: "Selesai".to_string(),
            branch: "LessFille 1 – Colomadu".to_string(),
        },
        Transaction {
            id: "TX-1004".to_string(),
            timestamp: clock.iso_timestamp_offset(-2, 17),
            user_name: "Rizky Pratama".to_string(),
            user_email: "rizky.solo@gmail.com".to_string(),
            description: "LessFille Ekonomis Hot Magma Spicy x3, Es Teh x3".to_string(),
            category: "Penjualan Menu".to_string(),
            tx_type: "IN".to_string(),
            amount: 90000,
            status: "Selesai".to_string(),
            branch: "LessFille 3 – Baturan".to_string(),
        },
        Transaction {
            id: "TX-1005".to_string(),
            timestamp: clock.iso_timestamp_offset(-1, 13),
            user_name: "Nadia Putri".to_string(),
            user_email: "nadia@gmail.com".to_string(),
            description: "Creamy Mentai Burger x2, Bayam Goreng x2".to_string(),
            category: "Penjualan Menu".to_string(),
            tx_type: "IN".to_string(),
            amount: 56000,
            status: "Selesai".to_string(),
            branch: "LessFille 2 – Kartasura".to_string(),
        },
        Transaction {
            id: "TX-1006".to_string(),
            timestamp: clock.iso_timestamp_offset(0, 11),
            user_name: "Budi Santoso".to_string(),
            user_email: "budi.solo@gmail.com".to_string(),
            description: "LessFille Reguler Nashville Spicy x1, Saus Keju x1".to_string(),
            category: "Penjualan Menu".to_string(),
            tx_type: "IN".to_string(),
            amount: 34000,
            status: "Proses".to_string(),
            branch: "LessFille 1 – Colomadu".to_string(),
        },
    ];

    let schedules = vec![
        Schedule {
            id: "SHF-001".to_string(),
            date: clock.iso_date_offset(0),
            shift: "Pagi".to_string(),
            start_time: "09:00".to_string(),
            end_time: "15:00".to_string(),
            duration_hours: 6.0,
            staff: "Andi & Rina".to_string(),
            branch: "LessFille 1 – Colomadu".to_string(),
            active: true,
        },
        Schedule {
            id: "SHF-002".to_string(),
            date: clock.iso_date_offset(0),
            shift: "Siang".to_string(),
            start_time: "14:00".to_string(),
            end_time: "21:00".to_string(),
            duration_hours: 7.0,
            staff: "Fajar & Dewi".to_string(),
            branch: "LessFille 2 – Kartasura".to_string(),
            active: true,
        },
        Schedule {
            id: "SHF-003".to_string(),
            date: clock.iso_date_offset(1),
            shift: "Malam".to_string(),
            start_time: "15:00".to_string(),
            end_time: "22:00".to_string(),
            duration_hours: 7.0,
            staff: "Bagus & Tika".to_string(),
            branch: "LessFille 3 – Baturan".to_string(),
            active: true,
        },
    ];

    let users = vec![
        User {
            id: "USR-001".to_string(),
            name: "Budi Santoso".to_string(),
            email: "budi.solo@gmail.com".to_string(),
            username: "budisolo".to_string(),
            password_hash: String::new(),
            phone: "081234567890".to_string(),
            address: "Jl. Adi Sumarmo No. 18, Colomadu".to_string(),
            saved_addresses: vec![SavedAddress {
                id: "ADR-001".to_string(),
                label: "Rumah".to_string(),
                recipient: "Budi Santoso".to_string(),
                phone: "081234567890".to_string(),
                address: "Jl. Adi Sumarmo No. 18, Colomadu".to_string(),
                branch: "LessFille 1 – Colomadu".to_string(),
                is_default: true,
            }],
            branch: "LessFille 1 – Colomadu".to_string(),
            status: "Aktif".to_string(),
            last_login: clock.iso_timestamp_offset(0, 11),
        },
        User {
            id: "USR-002".to_string(),
            name: "Siti Rahmawati".to_string(),
            email: "siti.ums@gmail.com".to_string(),
            username: "sitiums".to_string(),
            password_hash: String::new(),
            phone: "085712349876".to_string(),
            address: "Makamhaji, Kartasura, Sukoharjo".to_string(),
            saved_addresses: vec![SavedAddress {
                id: "ADR-002".to_string(),
                label: "Kos".to_string(),
                recipient: "Siti Rahmawati".to_string(),
                phone: "085712349876".to_string(),
                address: "Makamhaji, Kartasura, Sukoharjo".to_string(),
                branch: "LessFille 2 – Kartasura".to_string(),
                is_default: true,
            }],
            branch: "LessFille 2 – Kartasura".to_string(),
            status: "Aktif".to_string(),
            last_login: clock.iso_timestamp_offset(-1, 15),
        },
        User {
            id: "USR-003".to_string(),
            name: "Rizky Pratama".to_string(),
            email: "rizky.solo@gmail.com".to_string(),
            username: "rizkysolo".to_string(),
            password_hash: String::new(),
            phone: "089611223344".to_string(),
            address: "Baturan Raya, Colomadu".to_string(),
            saved_addresses: vec![SavedAddress {
                id: "ADR-003".to_string(),
                label: "Rumah".to_string(),
                recipient: "Rizky Pratama".to_string(),
                phone: "089611223344".to_string(),
                address: "Baturan Raya, Colomadu".to_string(),
                branch: "LessFille 3 – Baturan".to_string(),
                is_default: true,
            }],
            branch: "LessFille 3 – Baturan".to_string(),
            status: "Aktif".to_string(),
            last_login: clock.iso_timestamp_offset(-2, 17),
        },
    ];

    let announcements = vec![
        Announcement {
            id: "ANN-001".to_string(),
            title: "Update Menu & Sistem Member LessFille!".to_string(),
            message: "Sekarang kamu bisa daftar akun opsional untuk menyimpan alamat favorit, menggunakan voucher diskon, dan menerima info promo terbaru langsung di aplikasi.".to_string(),
            category: "update".to_string(),
            audience: "all".to_string(),
            target_emails: String::new(),
            voucher_code: String::new(),
            discount_type: "fixed".to_string(),
            discount_value: 0,
            min_order: 0,
            expires_at: String::new(),
            active: true,
            created_at: clock.iso_timestamp_offset(0, 9),
            created_by: "admin@lessfille.com".to_string(),
        },
        Announcement {
            id: "ANN-002".to_string(),
            title: "Voucher Hemat Pelanggan LESSFILLE5K".to_string(),
            message: "Gunakan kode voucher LESSFILLE5K untuk potongan Rp 5.000 dengan minimal belanja Rp 20.000 di seluruh cabang Solo Raya.".to_string(),
            category: "voucher".to_string(),
            audience: "all".to_string(),
            target_emails: String::new(),
            voucher_code: "LESSFILLE5K".to_string(),
            discount_type: "fixed".to_string(),
            discount_value: 5000,
            min_order: 20000,
            expires_at: clock.iso_date_offset(30),
            active: true,
            created_at: clock.iso_timestamp_offset(-1, 10),
            created_by: "admin@lessfille.com".to_string(),
        },
        Announcement {
            id: "ANN-003".to_string(),
            title: "Selamat! Kamu Pengguna Pertama LessFille".to_string(),
            message: "Terima kasih sudah menjadi bagian dari pelanggan pertama Chicken LessFille Solo! Pakai voucher spesial ini sebelum hangus.".to_string(),
            category: "milestone".to_string(),
            audience: "specific".to_string(),
            target_emails: "budi.solo@gmail.com".to_string(),
            voucher_code: "FIRSTUSER10".to_string(),
            discount_type: "fixed".to_string(),
            discount_value: 10000,
            min_order: 25000,
            expires_at: clock.iso_date_offset(30),
            active: true,
            created_at: clock.iso_timestamp_offset(0, 10),
            created_by: "admin@lessfille.com".to_string(),
        },
        Announcement {
            id: "ANN-004".to_string(),
            title: "Info Cabang & Free Refill Es Teh".to_string(),
            message: "Paket Reguler tersedia di Colomadu, Kartasura, dan Baturan dengan nasi ambil sendiri & free refill es teh sepuasnya.".to_string(),
            category: "info".to_string(),
            audience: "all".to_string(),
            target_emails: String::new(),
            voucher_code: String::new(),
            discount_type: "fixed".to_string(),
            discount_value: 0,
            min_order: 0,
            expires_at: String::new(),
            active: true,
            created_at: clock.iso_timestamp_offset(-2, 11),
            created_by: "admin@lessfille.com".to_string(),
        },
    ];

    let audit_log = vec![AuditEntry {
        id: "AUD-001".to_string(),
        timestamp: now_iso,
        admin: "system".to_string(),
        action: "INIT".to_string(),
        target: "Database".to_string(),
        status: "SUCCESS".to_string(),
        details: "Inisialisasi sheet awal Chicken LessFille Solo".to_string(),
    }];

    LocalSheetDb {
        AdminAuth: admin_auth,
        Products: products,
        Transactions: transactions,
        Schedules: schedules,
        Users: users,
        Announcements: announcements,
        Settings: Settings::default(),
        AuditLog: audit_log,
    }
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn short_ts_suffix(now_ms: f64, digits: usize) -> String {
    let ms_int = now_ms.max(0.0) as u64;
    let s = ms_int.to_string();
    if s.len() > digits {
        s[s.len() - digits..].to_string()
    } else {
        s
    }
}

fn json_str(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(|val| match val {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    })
}

fn json_i64(v: &Value, key: &str) -> Option<i64> {
    v.get(key).and_then(|val| match val {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f.round() as i64)),
        Value::String(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    })
}

fn json_f64(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(|val| match val {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    })
}

fn append_audit(
    db: &mut LocalSheetDb,
    clock: &impl DbClock,
    action: &str,
    target: &str,
    status: &str,
    details: &str,
) {
    let entry = AuditEntry {
        id: format!("AUD-{}", short_ts_suffix(clock.now_ms(), 6)),
        timestamp: clock.now_iso(),
        admin: clock.admin_email(),
        action: action.to_string(),
        target: target.to_string(),
        status: status.to_string(),
        details: details.to_string(),
    };
    db.AuditLog.insert(0, entry);
    if db.AuditLog.len() > 500 {
        db.AuditLog.truncate(500);
    }
}

pub struct LocalSheetAdapter<S: DbStore, C: DbClock> {
    pub store: S,
    pub clock: C,
}

impl<S: DbStore, C: DbClock> LocalSheetAdapter<S, C> {
    pub fn ensure_db(&self) -> LocalSheetDb {
        if let Some(existing) = self.store.load() {
            return existing;
        }
        let fresh = create_initial_db(&self.clock);
        self.store.save(&fresh);
        fresh
    }

    pub fn handle(
        &self,
        endpoint: &str,
        method: HttpMethod,
        body: Option<Value>,
    ) -> Result<Value, ApiError> {
        let mut db = self.ensure_db();
        let body_val = body.unwrap_or(Value::Null);
        let now_ms = self.clock.now_ms();
        let now_iso = self.clock.now_iso();

        // Auth
        if endpoint == "/auth/login" && method == HttpMethod::Post {
            let email = json_str(&body_val, "email")
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase();
            let password = json_str(&body_val, "password").unwrap_or_default();
            let pwd_hash = sha256_hex(&password);
            let matched = db
                .AdminAuth
                .iter()
                .find(|a| a.email.to_ascii_lowercase() == email && a.password_hash == pwd_hash)
                .cloned();
            let Some(admin) = matched else {
                return Err(ApiError::http(401, "Email atau password salah"));
            };
            let token_raw = format!("{}:{}", admin.email, now_ms as u64);
            let token = format!("lf_{}", storage::base64_encode_nopad(&token_raw));
            append_audit(
                &mut db,
                &self.clock,
                "LOGIN",
                "AdminAuth",
                "SUCCESS",
                &format!("Login {}", admin.email),
            );
            self.store.save(&db);
            let admin_pub = AdminUser {
                id: admin.id,
                email: admin.email,
                name: admin.name,
                role: admin.role,
            };
            return Ok(json!({ "token": token, "admin": admin_pub }));
        }

        if endpoint == "/auth/profile" && method == HttpMethod::Put {
            if db.AdminAuth.is_empty() {
                return Err(ApiError::http(404, "Admin tidak ditemukan"));
            }
            if let Some(name) = json_str(&body_val, "name") {
                let t = name.trim();
                if !t.is_empty() {
                    db.AdminAuth[0].name = t.to_string();
                }
            }
            if let Some(email) = json_str(&body_val, "email") {
                let t = email.trim().to_ascii_lowercase();
                if !t.is_empty() {
                    db.AdminAuth[0].email = t;
                }
            }
            db.AdminAuth[0].updated_at = now_iso;
            let admin_pub = AdminUser {
                id: db.AdminAuth[0].id.clone(),
                email: db.AdminAuth[0].email.clone(),
                name: db.AdminAuth[0].name.clone(),
                role: db.AdminAuth[0].role.clone(),
            };
            append_audit(
                &mut db,
                &self.clock,
                "UPDATE",
                "AdminAuth",
                "SUCCESS",
                &format!("Update profil {}", admin_pub.email),
            );
            self.store.save(&db);
            return Ok(json!({ "admin": admin_pub }));
        }

        if endpoint == "/auth/password" && method == HttpMethod::Put {
            let old_pwd = json_str(&body_val, "oldPassword").unwrap_or_default();
            let old_hash = sha256_hex(&old_pwd);
            if db.AdminAuth.is_empty() || db.AdminAuth[0].password_hash != old_hash {
                return Err(ApiError::http(400, "Password lama tidak sesuai"));
            }
            let new_pwd = json_str(&body_val, "newPassword").unwrap_or_default();
            db.AdminAuth[0].password_hash = sha256_hex(&new_pwd);
            db.AdminAuth[0].updated_at = now_iso;
            append_audit(
                &mut db,
                &self.clock,
                "UPDATE",
                "AdminAuth",
                "SUCCESS",
                "Ubah password admin",
            );
            self.store.save(&db);
            return Ok(json!({ "ok": true }));
        }

        // Init Sheet
        if endpoint == "/sheets/init" && method == HttpMethod::Post {
            let sheet_name = json_str(&body_val, "sheet").unwrap_or_default();
            if sheet_name == "Products" && db.Products.is_empty() {
                db.Products = seed_products_from_menu(&now_iso);
            }
            let target = if sheet_name.is_empty() {
                "All".to_string()
            } else {
                sheet_name.clone()
            };
            append_audit(
                &mut db,
                &self.clock,
                "INIT",
                &target,
                "SUCCESS",
                &format!("Inisialisasi sheet {sheet_name}"),
            );
            self.store.save(&db);
            return Ok(json!({ "ok": true }));
        }

        // Products
        if endpoint == "/products" && method == HttpMethod::Get {
            return Ok(json!({ "items": db.Products }));
        }
        if endpoint == "/products" && method == HttpMethod::Post {
            let code = normalize_menu_code(&json_str(&body_val, "code").unwrap_or_default());
            let name = json_str(&body_val, "name")
                .unwrap_or_default()
                .trim()
                .to_string();
            let category = json_str(&body_val, "category")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "LESSFILLE ALACARTE".to_string());
            let variant = json_str(&body_val, "variant")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Regular".to_string());
            let price = json_i64(&body_val, "price").unwrap_or(0);
            let stock = json_i64(&body_val, "stock").unwrap_or(0);
            let status = json_str(&body_val, "status")
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Aktif".to_string());
            let item = Product {
                id: format!("PRD-{}", short_ts_suffix(now_ms, 5)),
                code: code.clone(),
                name: name.clone(),
                category,
                variant,
                price,
                stock,
                status,
                updated_at: now_iso,
            };
            db.Products.insert(0, item.clone());
            let target_label = if code.is_empty() { &name } else { &code };
            append_audit(
                &mut db,
                &self.clock,
                "CREATE",
                &format!("Products:{target_label}"),
                "SUCCESS",
                &name,
            );
            self.store.save(&db);
            return Ok(json!({ "item": item }));
        }
        if endpoint == "/products/bulk" && method == HttpMethod::Post {
            let incoming = body_val
                .get("items")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let count = incoming.len();
            for (idx_seq, row) in incoming.into_iter().enumerate() {
                let norm_code = normalize_menu_code(&json_str(&row, "code").unwrap_or_default());
                let existing_idx = if norm_code.is_empty() {
                    None
                } else {
                    db.Products
                        .iter()
                        .position(|p| normalize_menu_code(&p.code) == norm_code)
                };
                if let Some(pos) = existing_idx {
                    let existing = &mut db.Products[pos];
                    if let Some(n) = json_str(&row, "name") {
                        existing.name = n.trim().to_string();
                    }
                    if let Some(c) = json_str(&row, "category") {
                        existing.category = c.trim().to_string();
                    }
                    if let Some(v) = json_str(&row, "variant") {
                        existing.variant = v.trim().to_string();
                    }
                    if let Some(p) = json_i64(&row, "price") {
                        existing.price = p;
                    }
                    if let Some(s) = json_i64(&row, "stock") {
                        existing.stock = s;
                    }
                    if let Some(st) = json_str(&row, "status") {
                        existing.status = st.trim().to_string();
                    }
                    existing.code = norm_code;
                    existing.updated_at = now_iso.clone();
                } else {
                    let item = Product {
                        id: format!("PRD-{}{idx_seq:02}", short_ts_suffix(now_ms, 3)),
                        code: norm_code,
                        name: json_str(&row, "name")
                            .unwrap_or_default()
                            .trim()
                            .to_string(),
                        category: json_str(&row, "category")
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| "LESSFILLE ALACARTE".to_string()),
                        variant: json_str(&row, "variant")
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| "Regular".to_string()),
                        price: json_i64(&row, "price").unwrap_or(0),
                        stock: json_i64(&row, "stock").unwrap_or(50),
                        status: json_str(&row, "status")
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| "Aktif".to_string()),
                        updated_at: now_iso.clone(),
                    };
                    db.Products.insert(0, item);
                }
            }
            append_audit(
                &mut db,
                &self.clock,
                "CREATE",
                "Products:CSV",
                "SUCCESS",
                &format!("Import {count} barang"),
            );
            self.store.save(&db);
            return Ok(json!({ "count": count }));
        }
        if let Some(raw_id) = endpoint.strip_prefix("/products/") {
            let id = percent_decode(raw_id);
            if method == HttpMethod::Put {
                let Some(pos) = db.Products.iter().position(|p| p.id == id) else {
                    return Err(ApiError::http(404, "Barang tidak ditemukan"));
                };
                if let Some(c) = json_str(&body_val, "code") {
                    db.Products[pos].code = normalize_menu_code(&c);
                }
                if let Some(n) = json_str(&body_val, "name") {
                    db.Products[pos].name = n.trim().to_string();
                }
                if let Some(c) = json_str(&body_val, "category") {
                    db.Products[pos].category = c.trim().to_string();
                }
                if let Some(v) = json_str(&body_val, "variant") {
                    db.Products[pos].variant = v.trim().to_string();
                }
                if let Some(p) = json_i64(&body_val, "price") {
                    db.Products[pos].price = p;
                }
                if let Some(s) = json_i64(&body_val, "stock") {
                    db.Products[pos].stock = s;
                }
                if let Some(st) = json_str(&body_val, "status") {
                    db.Products[pos].status = st.trim().to_string();
                }
                db.Products[pos].updated_at = now_iso;
                let updated = db.Products[pos].clone();
                append_audit(
                    &mut db,
                    &self.clock,
                    "UPDATE",
                    &format!("Products:{id}"),
                    "SUCCESS",
                    &updated.name,
                );
                self.store.save(&db);
                return Ok(json!({ "item": updated }));
            }
            if method == HttpMethod::Delete {
                let target_name = db
                    .Products
                    .iter()
                    .find(|p| p.id == id)
                    .map(|p| p.name.clone())
                    .unwrap_or_else(|| id.clone());
                db.Products.retain(|p| p.id != id);
                append_audit(
                    &mut db,
                    &self.clock,
                    "DELETE",
                    &format!("Products:{id}"),
                    "SUCCESS",
                    &target_name,
                );
                self.store.save(&db);
                return Ok(json!({ "ok": true }));
            }
        }

        // Transactions
        if endpoint == "/transactions" && method == HttpMethod::Get {
            return Ok(json!({ "items": db.Transactions }));
        }
        if endpoint == "/transactions" && method == HttpMethod::Post {
            let tx_type = match json_str(&body_val, "type").as_deref() {
                Some("OUT") => "OUT".to_string(),
                _ => "IN".to_string(),
            };
            let tx = Transaction {
                id: format!("TX-{}", short_ts_suffix(now_ms, 6)),
                timestamp: json_str(&body_val, "timestamp")
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| now_iso.clone()),
                user_name: json_str(&body_val, "user_name")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "Pelanggan".to_string()),
                user_email: json_str(&body_val, "user_email")
                    .unwrap_or_default()
                    .trim()
                    .to_ascii_lowercase(),
                description: json_str(&body_val, "description")
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
                category: json_str(&body_val, "category")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "Penjualan Menu".to_string()),
                tx_type,
                amount: json_i64(&body_val, "amount").unwrap_or(0),
                status: json_str(&body_val, "status")
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "Proses".to_string()),
                branch: json_str(&body_val, "branch").unwrap_or_default(),
            };

            if let Some(items_arr) = body_val.get("items").and_then(Value::as_array) {
                for order_item in items_arr {
                    let raw_code = json_str(order_item, "menuCode").unwrap_or_default();
                    let target_code = normalize_menu_code(&raw_code);
                    let qty = json_i64(order_item, "qty").unwrap_or(1).max(1);
                    if !target_code.is_empty() {
                        if let Some(prod) = db
                            .Products
                            .iter_mut()
                            .find(|p| normalize_menu_code(&p.code) == target_code)
                        {
                            prod.stock = (prod.stock - qty).max(0);
                            prod.updated_at = now_iso.clone();
                        }
                    }
                }
            }

            db.Transactions.insert(0, tx.clone());
            append_audit(
                &mut db,
                &self.clock,
                "CREATE",
                &format!("Transactions:{}", tx.id),
                "SUCCESS",
                &format!("{} Rp {}", tx.tx_type, tx.amount),
            );
            self.store.save(&db);
            return Ok(json!({ "item": tx }));
        }
        if let Some(raw_id) = endpoint.strip_prefix("/transactions/") {
            let id = percent_decode(raw_id);
            if method == HttpMethod::Put {
                let Some(pos) = db.Transactions.iter().position(|t| t.id == id) else {
                    return Err(ApiError::http(404, "Transaksi tidak ditemukan"));
                };
                if let Some(s) = json_str(&body_val, "status") {
                    db.Transactions[pos].status = s;
                }
                if let Some(d) = json_str(&body_val, "description") {
                    db.Transactions[pos].description = d;
                }
                if let Some(a) = json_i64(&body_val, "amount") {
                    db.Transactions[pos].amount = a;
                }
                if let Some(b) = json_str(&body_val, "branch") {
                    db.Transactions[pos].branch = b;
                }
                if let Some(c) = json_str(&body_val, "category") {
                    db.Transactions[pos].category = c;
                }
                let updated = db.Transactions[pos].clone();
                append_audit(
                    &mut db,
                    &self.clock,
                    "UPDATE",
                    &format!("Transactions:{id}"),
                    "SUCCESS",
                    &updated.status,
                );
                self.store.save(&db);
                return Ok(json!({ "item": updated }));
            }
            if method == HttpMethod::Delete {
                db.Transactions.retain(|t| t.id != id);
                append_audit(
                    &mut db,
                    &self.clock,
                    "DELETE",
                    &format!("Transactions:{id}"),
                    "SUCCESS",
                    &id,
                );
                self.store.save(&db);
                return Ok(json!({ "ok": true }));
            }
        }

        // Schedules
        if endpoint == "/schedules" && method == HttpMethod::Get {
            return Ok(json!({ "items": db.Schedules }));
        }
        if endpoint == "/schedules" && method == HttpMethod::Post {
            let active = body_val
                .get("active")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let item = Schedule {
                id: format!("SHF-{}", short_ts_suffix(now_ms, 5)),
                date: json_str(&body_val, "date")
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| self.clock.iso_date_offset(0)),
                shift: json_str(&body_val, "shift")
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "Pagi".to_string()),
                start_time: json_str(&body_val, "start_time")
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "09:00".to_string()),
                end_time: json_str(&body_val, "end_time")
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "15:00".to_string()),
                duration_hours: json_f64(&body_val, "duration_hours").unwrap_or(6.0),
                staff: json_str(&body_val, "staff")
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
                branch: json_str(&body_val, "branch")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "LessFille 1 – Colomadu".to_string()),
                active,
            };
            db.Schedules.insert(0, item.clone());
            append_audit(
                &mut db,
                &self.clock,
                "CREATE",
                &format!("Schedules:{}", item.date),
                "SUCCESS",
                &format!("{} - {}", item.shift, item.staff),
            );
            self.store.save(&db);
            return Ok(json!({ "item": item }));
        }
        if let Some(raw_id) = endpoint.strip_prefix("/schedules/") {
            let id = percent_decode(raw_id);
            if method == HttpMethod::Put {
                let Some(pos) = db.Schedules.iter().position(|s| s.id == id) else {
                    return Err(ApiError::http(404, "Shift tidak ditemukan"));
                };
                if let Some(d) = json_str(&body_val, "date") {
                    db.Schedules[pos].date = d;
                }
                if let Some(sh) = json_str(&body_val, "shift") {
                    db.Schedules[pos].shift = sh;
                }
                if let Some(st) = json_str(&body_val, "start_time") {
                    db.Schedules[pos].start_time = st;
                }
                if let Some(et) = json_str(&body_val, "end_time") {
                    db.Schedules[pos].end_time = et;
                }
                if let Some(dh) = json_f64(&body_val, "duration_hours") {
                    db.Schedules[pos].duration_hours = dh;
                }
                if let Some(sf) = json_str(&body_val, "staff") {
                    db.Schedules[pos].staff = sf.trim().to_string();
                }
                if let Some(br) = json_str(&body_val, "branch") {
                    db.Schedules[pos].branch = br;
                }
                if let Some(act) = body_val.get("active").and_then(Value::as_bool) {
                    db.Schedules[pos].active = act;
                }
                let updated = db.Schedules[pos].clone();
                append_audit(
                    &mut db,
                    &self.clock,
                    "UPDATE",
                    &format!("Schedules:{id}"),
                    "SUCCESS",
                    &updated.staff,
                );
                self.store.save(&db);
                return Ok(json!({ "item": updated }));
            }
            if method == HttpMethod::Delete {
                db.Schedules.retain(|s| s.id != id);
                append_audit(
                    &mut db,
                    &self.clock,
                    "DELETE",
                    &format!("Schedules:{id}"),
                    "SUCCESS",
                    &id,
                );
                self.store.save(&db);
                return Ok(json!({ "ok": true }));
            }
        }

        // Users
        if endpoint == "/users" && method == HttpMethod::Get {
            let public_users: Vec<User> = db.Users.iter().map(User::public_clone).collect();
            return Ok(json!({ "items": public_users }));
        }
        if endpoint == "/users" && method == HttpMethod::Post {
            let email = json_str(&body_val, "email")
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase();
            let name = json_str(&body_val, "name")
                .unwrap_or_default()
                .trim()
                .to_string();

            let pos = db.Users.iter().position(|u| {
                (!email.is_empty() && u.email.to_ascii_lowercase() == email)
                    || (email.is_empty() && u.name.eq_ignore_ascii_case(&name))
            });

            if let Some(idx) = pos {
                if db.Users[idx].status == "Blocked" {
                    return Err(ApiError::http(
                        403,
                        "Akun user sedang dinonaktifkan (Blocked)",
                    ));
                }
                if !name.is_empty() {
                    db.Users[idx].name = name;
                }
                if let Some(phone) = json_str(&body_val, "phone") {
                    db.Users[idx].phone = phone.trim().to_string();
                }
                if let Some(addr) = json_str(&body_val, "address") {
                    db.Users[idx].address = addr.trim().to_string();
                }
                if let Some(branch) = json_str(&body_val, "branch") {
                    db.Users[idx].branch = branch.trim().to_string();
                }
                db.Users[idx].last_login = now_iso;
                let updated = db.Users[idx].public_clone();
                self.store.save(&db);
                return Ok(json!({ "item": updated }));
            }

            let eff_email = if email.is_empty() {
                format!("guest-{}@lessfille.local", short_ts_suffix(now_ms, 4))
            } else {
                email
            };
            let user = User {
                id: format!("USR-{}", short_ts_suffix(now_ms, 5)),
                name: if name.is_empty() {
                    "Pelanggan".to_string()
                } else {
                    name
                },
                email: eff_email,
                username: json_str(&body_val, "username")
                    .unwrap_or_default()
                    .trim()
                    .trim_start_matches('@')
                    .to_ascii_lowercase(),
                password_hash: String::new(),
                phone: json_str(&body_val, "phone")
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
                address: json_str(&body_val, "address")
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
                saved_addresses: Vec::new(),
                branch: json_str(&body_val, "branch")
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
                status: "Aktif".to_string(),
                last_login: now_iso,
            };
            db.Users.insert(0, user.clone());
            append_audit(
                &mut db,
                &self.clock,
                "CREATE",
                &format!("Users:{}", user.email),
                "SUCCESS",
                &user.name,
            );
            self.store.save(&db);
            return Ok(json!({ "item": user.public_clone() }));
        }
        if let Some(raw_id) = endpoint.strip_prefix("/users/") {
            let id = percent_decode(raw_id);
            if method == HttpMethod::Put {
                let Some(pos) = db.Users.iter().position(|u| u.id == id) else {
                    return Err(ApiError::http(404, "User tidak ditemukan"));
                };
                if let Some(n) = json_str(&body_val, "name") {
                    db.Users[pos].name = n.trim().to_string();
                }
                if let Some(e) = json_str(&body_val, "email") {
                    db.Users[pos].email = e.trim().to_ascii_lowercase();
                }
                if let Some(p) = json_str(&body_val, "phone") {
                    db.Users[pos].phone = p.trim().to_string();
                }
                if let Some(a) = json_str(&body_val, "address") {
                    db.Users[pos].address = a.trim().to_string();
                }
                if let Some(b) = json_str(&body_val, "branch") {
                    db.Users[pos].branch = b.trim().to_string();
                }
                if let Some(st) = json_str(&body_val, "status") {
                    db.Users[pos].status = st;
                }
                let updated = db.Users[pos].public_clone();
                append_audit(
                    &mut db,
                    &self.clock,
                    "UPDATE",
                    &format!("Users:{id}"),
                    "SUCCESS",
                    &format!("Status: {}", updated.status),
                );
                self.store.save(&db);
                return Ok(json!({ "item": updated }));
            }
        }

        // Settings
        if endpoint == "/settings" && method == HttpMethod::Get {
            return Ok(json!({ "settings": db.Settings }));
        }
        if endpoint == "/settings" && method == HttpMethod::Put {
            if let Some(s) = json_str(&body_val, "store_name") {
                db.Settings.store_name = s;
            }
            if let Some(s) = json_str(&body_val, "maintenance_mode") {
                db.Settings.maintenance_mode = s;
            }
            if let Some(s) = json_str(&body_val, "maintenance_message") {
                db.Settings.maintenance_message = s;
            }
            if let Some(s) = json_str(&body_val, "notif_new_tx") {
                db.Settings.notif_new_tx = s;
            }
            if let Some(s) = json_str(&body_val, "notif_low_stock") {
                db.Settings.notif_low_stock = s;
            }
            if let Some(s) = json_str(&body_val, "low_stock_threshold") {
                db.Settings.low_stock_threshold = s;
            }
            if let Some(s) = json_str(&body_val, "notif_shift") {
                db.Settings.notif_shift = s;
            }
            let updated = db.Settings.clone();
            append_audit(
                &mut db,
                &self.clock,
                "SETTINGS",
                "Settings",
                "SUCCESS",
                "Pengaturan sistem diperbarui",
            );
            self.store.save(&db);
            return Ok(json!({ "settings": updated }));
        }

        // Customer Auth (optional member login/register/profile)
        if endpoint == "/auth/user/register" && method == HttpMethod::Post {
            let name = json_str(&body_val, "name").unwrap_or_default().trim().to_string();
            let username = json_str(&body_val, "username")
                .unwrap_or_default()
                .trim()
                .trim_start_matches('@')
                .to_ascii_lowercase();
            let email = json_str(&body_val, "email")
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase();
            let password = json_str(&body_val, "password").unwrap_or_default();
            let phone = json_str(&body_val, "phone").unwrap_or_default().trim().to_string();
            let address = json_str(&body_val, "address").unwrap_or_default().trim().to_string();
            let branch = json_str(&body_val, "branch").unwrap_or_default().trim().to_string();

            if name.is_empty() || username.is_empty() || email.is_empty() || !email.contains('@') {
                return Err(ApiError::http(400, "Nama, username, dan email valid wajib diisi"));
            }
            if password.len() < 6 {
                return Err(ApiError::http(400, "Password minimal 6 karakter"));
            }
            if db.Users.iter().any(|u| !u.username.is_empty() && u.username.eq_ignore_ascii_case(&username)) {
                return Err(ApiError::http(409, "Username sudah digunakan"));
            }
            let pwd_hash = sha256_hex(&password);
            let existing_idx = db.Users.iter().position(|u| u.email.eq_ignore_ascii_case(&email));
            let mut saved_addrs = Vec::new();
            if !address.is_empty() {
                saved_addrs.push(SavedAddress {
                    id: format!("ADR-{}", short_ts_suffix(now_ms, 5)),
                    label: "Utama".to_string(),
                    recipient: name.clone(),
                    phone: phone.clone(),
                    address: address.clone(),
                    branch: branch.clone(),
                    is_default: true,
                });
            }

            let user = if let Some(idx) = existing_idx {
                if !db.Users[idx].password_hash.is_empty() {
                    return Err(ApiError::http(409, "Email sudah terdaftar"));
                }
                if db.Users[idx].status == "Blocked" {
                    return Err(ApiError::http(403, "Akun user sedang dinonaktifkan (Blocked)"));
                }
                db.Users[idx].name = name.clone();
                db.Users[idx].username = username.clone();
                db.Users[idx].password_hash = pwd_hash;
                if !phone.is_empty() {
                    db.Users[idx].phone = phone;
                }
                if !address.is_empty() {
                    db.Users[idx].address = address;
                }
                if !branch.is_empty() {
                    db.Users[idx].branch = branch;
                }
                if db.Users[idx].saved_addresses.is_empty() && !saved_addrs.is_empty() {
                    db.Users[idx].saved_addresses = saved_addrs;
                }
                db.Users[idx].last_login = now_iso.clone();
                db.Users[idx].clone()
            } else {
                let u = User {
                    id: format!("USR-{}", short_ts_suffix(now_ms, 5)),
                    name: name.clone(),
                    email: email.clone(),
                    username: username.clone(),
                    password_hash: pwd_hash,
                    phone,
                    address,
                    saved_addresses: saved_addrs,
                    branch,
                    status: "Aktif".to_string(),
                    last_login: now_iso.clone(),
                };
                db.Users.insert(0, u.clone());
                u
            };

            let member_no = db.Users.len();
            let welcome_title = if member_no <= 10 {
                format!("Selamat @{username}! Member Awal LessFille")
            } else {
                format!("Selamat Datang @{username}!")
            };
            db.Announcements.insert(
                0,
                Announcement {
                    id: format!("ANN-{}", short_ts_suffix(now_ms, 6)),
                    title: welcome_title,
                    message: "Terima kasih sudah bergabung di Chicken LessFille Solo. Pakai voucher WELCOME5K sebelum hangus untuk potongan Rp 5.000!".to_string(),
                    category: "milestone".to_string(),
                    audience: "specific".to_string(),
                    target_emails: email.clone(),
                    voucher_code: "WELCOME5K".to_string(),
                    discount_type: "fixed".to_string(),
                    discount_value: 5000,
                    min_order: 15000,
                    expires_at: self.clock.iso_date_offset(30),
                    active: true,
                    created_at: now_iso,
                    created_by: "system".to_string(),
                },
            );
            self.store.save(&db);
            let token = format!("lfu_{}", storage::base64_encode_nopad(&format!("{email}:{now_ms}")));
            return Ok(json!({ "token": token, "user": user.public_clone() }));
        }

        if endpoint == "/auth/user/login" && method == HttpMethod::Post {
            let identifier = json_str(&body_val, "identifier")
                .or_else(|| json_str(&body_val, "email"))
                .unwrap_or_default()
                .trim()
                .trim_start_matches('@')
                .to_ascii_lowercase();
            let password = json_str(&body_val, "password").unwrap_or_default();
            if identifier.is_empty() || password.is_empty() {
                return Err(ApiError::http(400, "Email/username dan password wajib diisi"));
            }
            let pwd_hash = sha256_hex(&password);
            let Some(pos) = db.Users.iter().position(|u| {
                u.email.eq_ignore_ascii_case(&identifier)
                    || (!u.username.is_empty() && u.username.eq_ignore_ascii_case(&identifier))
            }) else {
                return Err(ApiError::http(401, "Akun atau password salah"));
            };
            if db.Users[pos].password_hash.is_empty() || db.Users[pos].password_hash != pwd_hash {
                return Err(ApiError::http(401, "Akun atau password salah"));
            }
            if db.Users[pos].status == "Blocked" {
                return Err(ApiError::http(403, "Akun user sedang dinonaktifkan (Blocked)"));
            }
            db.Users[pos].last_login = now_iso;
            let public_user = db.Users[pos].public_clone();
            self.store.save(&db);
            let token = format!(
                "lfu_{}",
                storage::base64_encode_nopad(&format!("{}:{now_ms}", public_user.email))
            );
            return Ok(json!({ "token": token, "user": public_user }));
        }

        if endpoint == "/auth/user/profile" && method == HttpMethod::Put {
            let email = json_str(&body_val, "email")
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase();
            let Some(pos) = db.Users.iter().position(|u| u.email.eq_ignore_ascii_case(&email)) else {
                return Err(ApiError::http(404, "Akun user tidak ditemukan"));
            };
            if db.Users[pos].status == "Blocked" {
                return Err(ApiError::http(403, "Akun user sedang dinonaktifkan (Blocked)"));
            }
            if let Some(u) = json_str(&body_val, "username") {
                let clean_u = u.trim().trim_start_matches('@').to_ascii_lowercase();
                if !clean_u.is_empty()
                    && db.Users.iter().enumerate().any(|(i, other)| {
                        i != pos && !other.username.is_empty() && other.username.eq_ignore_ascii_case(&clean_u)
                    })
                {
                    return Err(ApiError::http(409, "Username sudah digunakan"));
                }
                db.Users[pos].username = clean_u;
            }
            if let Some(n) = json_str(&body_val, "name") {
                if !n.trim().is_empty() {
                    db.Users[pos].name = n.trim().to_string();
                }
            }
            if let Some(p) = json_str(&body_val, "phone") {
                db.Users[pos].phone = p.trim().to_string();
            }
            if let Some(a) = json_str(&body_val, "address") {
                db.Users[pos].address = a.trim().to_string();
            }
            if let Some(b) = json_str(&body_val, "branch") {
                db.Users[pos].branch = b.trim().to_string();
            }
            if let Some(addrs_val) = body_val.get("saved_addresses") {
                if let Ok(addrs) = serde_json::from_value::<Vec<SavedAddress>>(addrs_val.clone()) {
                    db.Users[pos].saved_addresses = addrs;
                }
            }
            db.Users[pos].last_login = now_iso;
            let updated = db.Users[pos].public_clone();
            self.store.save(&db);
            return Ok(json!({ "user": updated }));
        }

        // Announcements & Vouchers
        if endpoint == "/announcements" && method == HttpMethod::Get {
            return Ok(json!({ "items": db.Announcements }));
        }
        if endpoint == "/announcements" && method == HttpMethod::Post {
            let title = json_str(&body_val, "title").unwrap_or_default().trim().to_string();
            if title.is_empty() {
                return Err(ApiError::http(400, "Judul pengumuman wajib diisi"));
            }
            let ann = Announcement {
                id: format!("ANN-{}", short_ts_suffix(now_ms, 6)),
                title: title.clone(),
                message: json_str(&body_val, "message").unwrap_or_default().trim().to_string(),
                category: json_str(&body_val, "category").unwrap_or_else(|| "info".to_string()),
                audience: json_str(&body_val, "audience").unwrap_or_else(|| "all".to_string()),
                target_emails: json_str(&body_val, "target_emails")
                    .unwrap_or_default()
                    .trim()
                    .to_ascii_lowercase(),
                voucher_code: json_str(&body_val, "voucher_code")
                    .unwrap_or_default()
                    .trim()
                    .to_ascii_uppercase(),
                discount_type: json_str(&body_val, "discount_type").unwrap_or_else(|| "fixed".to_string()),
                discount_value: json_i64(&body_val, "discount_value").unwrap_or(0).max(0),
                min_order: json_i64(&body_val, "min_order").unwrap_or(0).max(0),
                expires_at: json_str(&body_val, "expires_at").unwrap_or_default().trim().to_string(),
                active: body_val.get("active").and_then(Value::as_bool).unwrap_or(true),
                created_at: now_iso,
                created_by: self.clock.admin_email(),
            };
            db.Announcements.insert(0, ann.clone());
            append_audit(&mut db, &self.clock, "CREATE", &format!("Announcements:{}", ann.id), "SUCCESS", &title);
            self.store.save(&db);
            return Ok(json!({ "item": ann }));
        }
        if let Some(raw_id) = endpoint.strip_prefix("/announcements/") {
            let id = percent_decode(raw_id);
            if method == HttpMethod::Put {
                let Some(pos) = db.Announcements.iter().position(|a| a.id == id) else {
                    return Err(ApiError::http(404, "Pengumuman tidak ditemukan"));
                };
                if let Some(v) = json_str(&body_val, "title") { db.Announcements[pos].title = v.trim().to_string(); }
                if let Some(v) = json_str(&body_val, "message") { db.Announcements[pos].message = v.trim().to_string(); }
                if let Some(v) = json_str(&body_val, "category") { db.Announcements[pos].category = v; }
                if let Some(v) = json_str(&body_val, "audience") { db.Announcements[pos].audience = v; }
                if let Some(v) = json_str(&body_val, "target_emails") {
                    db.Announcements[pos].target_emails = v.trim().to_ascii_lowercase();
                }
                if let Some(v) = json_str(&body_val, "voucher_code") {
                    db.Announcements[pos].voucher_code = v.trim().to_ascii_uppercase();
                }
                if let Some(v) = json_str(&body_val, "discount_type") { db.Announcements[pos].discount_type = v; }
                if let Some(v) = json_i64(&body_val, "discount_value") { db.Announcements[pos].discount_value = v.max(0); }
                if let Some(v) = json_i64(&body_val, "min_order") { db.Announcements[pos].min_order = v.max(0); }
                if let Some(v) = json_str(&body_val, "expires_at") { db.Announcements[pos].expires_at = v.trim().to_string(); }
                if let Some(v) = body_val.get("active").and_then(Value::as_bool) { db.Announcements[pos].active = v; }
                let updated = db.Announcements[pos].clone();
                append_audit(&mut db, &self.clock, "UPDATE", &format!("Announcements:{id}"), "SUCCESS", &updated.title);
                self.store.save(&db);
                return Ok(json!({ "item": updated }));
            }
            if method == HttpMethod::Delete {
                db.Announcements.retain(|a| a.id != id);
                append_audit(&mut db, &self.clock, "DELETE", &format!("Announcements:{id}"), "SUCCESS", &id);
                self.store.save(&db);
                return Ok(json!({ "ok": true }));
            }
        }

        // Reset Data
        if endpoint == "/reset" && method == HttpMethod::Post {
            if json_str(&body_val, "confirm").as_deref() != Some("RESET") {
                return Err(ApiError::http(400, "Konfirmasi RESET tidak valid"));
            }
            let cleared = LocalSheetDb {
                AdminAuth: db.AdminAuth,
                Products: Vec::new(),
                Transactions: Vec::new(),
                Schedules: Vec::new(),
                Users: Vec::new(),
                Announcements: Vec::new(),
                Settings: Settings::default(),
                AuditLog: vec![AuditEntry {
                    id: format!("AUD-{}", short_ts_suffix(now_ms, 6)),
                    timestamp: now_iso,
                    admin: self.clock.admin_email(),
                    action: "RESET".to_string(),
                    target: "AllSheets".to_string(),
                    status: "SUCCESS".to_string(),
                    details: "Hard reset seluruh data operasional".to_string(),
                }],
            };
            self.store.save(&cleared);
            return Ok(json!({ "ok": true }));
        }

        // Audit Log
        if endpoint == "/audit" && method == HttpMethod::Get {
            return Ok(json!({ "items": db.AuditLog }));
        }
        if endpoint == "/audit" && method == HttpMethod::Post {
            let action = json_str(&body_val, "action").unwrap_or_else(|| "INFO".to_string());
            let target = json_str(&body_val, "target").unwrap_or_else(|| "-".to_string());
            let status = json_str(&body_val, "status").unwrap_or_else(|| "SUCCESS".to_string());
            let details = json_str(&body_val, "details").unwrap_or_default();
            append_audit(&mut db, &self.clock, &action, &target, &status, &details);
            self.store.save(&db);
            return Ok(json!({ "ok": true }));
        }

        // Backup Export
        if endpoint == "/backup" && method == HttpMethod::Get {
            return Ok(json!({ "dump": db }));
        }

        Err(ApiError::http(
            404,
            format!("Endpoint tidak dikenali: {endpoint}"),
        ))
    }
}

pub fn local_adapter() -> LocalSheetAdapter<BrowserDbStore, BrowserClock> {
    LocalSheetAdapter {
        store: BrowserDbStore,
        clock: BrowserClock,
    }
}

// Async sleep using window.setTimeout
pub async fn sleep_ms(ms: f64) {
    if ms <= 0.0 {
        return;
    }
    let delay = ms.ceil() as i32;
    let promise = js_sys::Promise::new(&mut |resolve, _reject| {
        if let Ok(win) = dom::window() {
            let _ = win.set_timeout_with_callback_and_timeout_and_arguments_0(&resolve, delay);
        } else {
            let _ = resolve.call0(&JsValue::NULL);
        }
    });
    let _ = JsFuture::from(promise).await;
}

// FIFO Rate Limiter ONLY for script.google.com HTTP calls
struct GasRateLimiterState {
    busy: bool,
    last_request_ms: f64,
    waiters: VecDeque<Waker>,
}

thread_local! {
    static GAS_LIMITER: RefCell<GasRateLimiterState> = const { RefCell::new(GasRateLimiterState {
        busy: false,
        last_request_ms: 0.0,
        waiters: VecDeque::new(),
    }) };
}

struct AcquireLimiterFuture;

impl Future for AcquireLimiterFuture {
    type Output = ();

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        GAS_LIMITER.with(|cell| {
            let mut state = cell.borrow_mut();
            if !state.busy {
                state.busy = true;
                Poll::Ready(())
            } else {
                state.waiters.push_back(cx.waker().clone());
                Poll::Pending
            }
        })
    }
}

struct GasLimiterGuard;

impl Drop for GasLimiterGuard {
    fn drop(&mut self) {
        GAS_LIMITER.with(|cell| {
            let mut state = cell.borrow_mut();
            state.busy = false;
            if let Some(w) = state.waiters.pop_front() {
                w.wake();
            }
        });
    }
}

async fn wait_for_apps_script_slot() {
    AcquireLimiterFuture.await;
    let _guard = GasLimiterGuard;
    let last = GAS_LIMITER.with(|cell| cell.borrow().last_request_ms);
    let now = storage::now_ms();
    let wait = (RATE_LIMIT_MS - (now - last)).max(0.0);
    if wait > 0.0 {
        sleep_ms(wait).await;
    }
    GAS_LIMITER.with(|cell| {
        cell.borrow_mut().last_request_ms = storage::now_ms();
    });
}

pub fn parse_api_response(ok: bool, status: u16, raw_text: &str) -> Result<Value, ApiError> {
    let data: Value = if raw_text.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str(raw_text).unwrap_or(Value::Null)
    };

    let err_str = data
        .get("error")
        .and_then(|v| match v {
            Value::String(s) if !s.trim().is_empty() => Some(s.clone()),
            Value::Bool(true) => Some("Permintaan gagal".to_string()),
            _ => None,
        });

    if !ok || err_str.is_some() {
        let parsed_code = data
            .get("code")
            .and_then(|c| c.as_u64())
            .and_then(|c| u16::try_from(c).ok())
            .unwrap_or(if status >= 400 { status } else { 400 });
        let msg = data
            .get("message")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or(err_str)
            .unwrap_or_else(|| "Permintaan gagal".to_string());
        return Err(ApiError::http(parsed_code, msg));
    }

    Ok(data)
}

async fn send_fetch_once(
    url: &str,
    method: HttpMethod,
    headers_list: &[(&str, &str)],
    body_str: Option<&str>,
) -> Result<Value, ApiError> {
    let opts = RequestInit::new();
    opts.set_method(method.as_str());
    opts.set_mode(RequestMode::Cors);

    let headers = Headers::new()
        .map_err(|e| ApiError::network(0, format!("Headers init failed: {e:?}")))?;
    for (k, v) in headers_list {
        headers
            .set(k, v)
            .map_err(|e| ApiError::network(0, format!("Header set failed: {e:?}")))?;
    }
    opts.set_headers(&headers);

    if let Some(b) = body_str {
        opts.set_body(&JsValue::from_str(b));
    }

    let request = Request::new_with_str_and_init(url, &opts)
        .map_err(|e| ApiError::network(0, format!("Request build failed: {e:?}")))?;
    let win = dom::window().map_err(|_| ApiError::network(0, "window unavailable"))?;
    let resp_val = JsFuture::from(win.fetch_with_request(&request))
        .await
        .map_err(|e| ApiError::network(0, format!("Network error: {e:?}")))?;
    let resp: Response = resp_val
        .dyn_into()
        .map_err(|_| ApiError::network(0, "Invalid fetch response"))?;
    let ok = resp.ok();
    let status = resp.status();
    let text_promise = resp
        .text()
        .map_err(|e| ApiError::network(status, format!("Response text failed: {e:?}")))?;
    let text_val = JsFuture::from(text_promise)
        .await
        .map_err(|e| ApiError::network(status, format!("Response body read failed: {e:?}")))?;
    let text = text_val.as_string().unwrap_or_default();

    parse_api_response(ok, status, &text)
}

async fn fetch_with_retry(
    target: &ApiTarget,
    endpoint: &str,
    method: HttpMethod,
    token: &str,
    body: Option<Value>,
) -> Result<Value, ApiError> {
    let max_attempts = RETRY_DELAYS_MS.len() + 1;
    let mut last_err: Option<ApiError> = None;

    for attempt in 0..max_attempts {
        let is_loopback = matches!(
            target,
            ApiTarget::AppsScript(u) if u.contains("127.0.0.1") || u.contains("localhost")
        );
        if target.is_apps_script() && !is_loopback {
            wait_for_apps_script_slot().await;
        }

        let res = match target {
            ApiTarget::Local => local_adapter().handle(endpoint, method, body.clone()),
            ApiTarget::AppsScript(base_url) => {
                let envelope = json!({
                    "endpoint": endpoint,
                    "method": method.as_str(),
                    "token": token,
                    "body": body.clone().unwrap_or_else(|| json!({})),
                });
                let body_str = envelope.to_string();
                send_fetch_once(
                    base_url,
                    HttpMethod::Post,
                    &[("Content-Type", "text/plain;charset=utf-8")],
                    Some(&body_str),
                )
                .await
            }
            ApiTarget::Rest(base_url) => {
                let clean_base = base_url.trim_end_matches('/');
                let url = format!("{clean_base}{endpoint}");
                let auth_header = if token.is_empty() {
                    None
                } else {
                    Some(format!("Bearer {token}"))
                };
                let mut hdrs = vec![("Content-Type", "application/json")];
                if let Some(ref auth) = auth_header {
                    hdrs.push(("Authorization", auth.as_str()));
                }
                let body_str = body.as_ref().map(Value::to_string);
                send_fetch_once(&url, method, &hdrs, body_str.as_deref()).await
            }
        };

        match res {
            Ok(val) => return Ok(val),
            Err(err) => {
                let retry_delay = RETRY_DELAYS_MS.get(attempt).copied();
                let retryable = err.is_retryable();
                last_err = Some(err);
                if retryable {
                    if let Some(delay_ms) = retry_delay {
                        sleep_ms(delay_ms).await;
                        continue;
                    }
                }
                break;
            }
        }
    }

    Err(last_err.unwrap_or_else(|| {
        ApiError::network(0, "Gagal koneksi ke database, coba lagi")
    }))
}

pub async fn request(
    endpoint: &str,
    method: HttpMethod,
    body: Option<Value>,
) -> Result<Value, ApiError> {
    let target = storage::resolve_api_target();
    if target.is_local() {
        return local_adapter().handle(endpoint, method, body);
    }
    let token = storage::get_session_token();
    fetch_with_retry(&target, endpoint, method, &token, body).await
}

async fn fetch_and_cache_resource<T: Serialize + serde::de::DeserializeOwned>(
    target: ApiTarget,
    base_hash: String,
    resource: CacheResource,
    endpoint: &'static str,
    extract: impl Fn(Value) -> Result<T, ApiError> + 'static,
) -> Result<T, ApiError> {
    let coalesce_key = cache::cache_key(&base_hash, resource);
    let outcome = cache::coalesce_fetch(coalesce_key, || async move {
        let token = storage::get_session_token();
        let res = fetch_with_retry(&target, endpoint, HttpMethod::Get, &token, None)
            .await
            .map_err(CachedApiError::from)?;
        let typed = extract(res).map_err(CachedApiError::from)?;
        let now = storage::now_ms();
        cache::write_cached(&base_hash, resource, &typed, now);
        serde_json::to_value(typed).map_err(|e| CachedApiError {
            code: 500,
            network_error: false,
            message: e.to_string(),
        })
    })
    .await;

    match outcome {
        Ok(val) => serde_json::from_value(val)
            .map_err(|e| ApiError::http(500, format!("Cache decode error: {e}"))),
        Err(e) => Err(e.into()),
    }
}

async fn get_cached_resource<T: Serialize + serde::de::DeserializeOwned + 'static>(
    resource: CacheResource,
    endpoint: &'static str,
    force_refresh: bool,
    extract: impl Fn(Value) -> Result<T, ApiError> + Copy + 'static,
) -> Result<T, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);

    if !force_refresh {
        let now = storage::now_ms();
        if let Some((data, freshness)) = cache::read_cached::<T>(&b_hash, resource, now) {
            match freshness {
                Freshness::Fresh => return Ok(data),
                Freshness::StaleSwr => {
                    let t_clone = target.clone();
                    let h_clone = b_hash.clone();
                    spawn_local(async move {
                        let _ = fetch_and_cache_resource(
                            t_clone,
                            h_clone,
                            resource,
                            endpoint,
                            extract,
                        )
                        .await;
                    });
                    return Ok(data);
                }
                Freshness::Expired => {}
            }
        }
    }

    fetch_and_cache_resource(target, b_hash, resource, endpoint, extract).await
}

fn extract_items<T: serde::de::DeserializeOwned>(val: Value) -> Result<Vec<T>, ApiError> {
    let items_val = val.get("items").cloned().unwrap_or(Value::Array(Vec::new()));
    serde_json::from_value(items_val)
        .map_err(|e| ApiError::http(500, format!("Invalid items payload: {e}")))
}

pub async fn get_products(force_refresh: bool) -> Result<Vec<Product>, ApiError> {
    get_cached_resource(CacheResource::Products, "/products", force_refresh, extract_items).await
}

pub async fn get_transactions(force_refresh: bool) -> Result<Vec<Transaction>, ApiError> {
    get_cached_resource(
        CacheResource::Transactions,
        "/transactions",
        force_refresh,
        extract_items,
    )
    .await
}

#[allow(dead_code)]
pub async fn get_schedules(force_refresh: bool) -> Result<Vec<Schedule>, ApiError> {
    get_cached_resource(
        CacheResource::Schedules,
        "/schedules",
        force_refresh,
        extract_items,
    )
    .await
}

pub async fn get_users(force_refresh: bool) -> Result<Vec<User>, ApiError> {
    get_cached_resource(CacheResource::Users, "/users", force_refresh, extract_items).await
}

pub async fn get_settings(force_refresh: bool) -> Result<Settings, ApiError> {
    get_cached_resource(
        CacheResource::Settings,
        "/settings",
        force_refresh,
        |val| {
            let s_val = val.get("settings").cloned().unwrap_or_else(|| json!({}));
            serde_json::from_value(s_val)
                .map_err(|e| ApiError::http(500, format!("Invalid settings payload: {e}")))
        },
    )
    .await
}

#[allow(dead_code)]
pub async fn get_audit_logs(force_refresh: bool) -> Result<Vec<AuditEntry>, ApiError> {
    get_cached_resource(CacheResource::Audit, "/audit", force_refresh, extract_items).await
}

pub async fn upsert_user(payload: Value) -> Result<User, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let res = request("/users", HttpMethod::Post, Some(payload)).await?;
    let user: User = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid user response: {e}")))?;
    cache::apply_user_upserted(&b_hash, &user, storage::now_ms());
    Ok(user)
}

pub async fn create_transaction(
    payload: Value,
    ordered_items: Option<&[OrderItemPayload]>,
) -> Result<Transaction, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let res = request("/transactions", HttpMethod::Post, Some(payload)).await?;
    let tx: Transaction = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid transaction response: {e}")))?;
    cache::apply_tx_created(
        &b_hash,
        &tx,
        ordered_items,
        storage::now_ms(),
        &storage::now_iso(),
    );
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(tx)
}

pub async fn update_transaction(id: &str, patch: Value) -> Result<Transaction, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/transactions/{id}");
    let res = request(&ep, HttpMethod::Put, Some(patch)).await?;
    let tx: Transaction = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid transaction response: {e}")))?;
    cache::apply_tx_updated(&b_hash, &tx, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(tx)
}

pub async fn delete_transaction(id: &str) -> Result<(), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/transactions/{id}");
    let _ = request(&ep, HttpMethod::Delete, None).await?;
    cache::apply_tx_deleted(&b_hash, id, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(())
}

pub async fn login(email: &str, password: &str) -> Result<(String, AdminUser), ApiError> {
    let payload = json!({ "email": email, "password": password });
    let res = request("/auth/login", HttpMethod::Post, Some(payload)).await?;
    let token = res
        .get("token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if token.is_empty() {
        return Err(ApiError::http(401, "Email atau password salah"));
    }
    let admin: AdminUser = serde_json::from_value(res.get("admin").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid admin response: {e}")))?;
    Ok((token, admin))
}

pub async fn update_admin_profile(name: &str, email: &str) -> Result<AdminUser, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let payload = json!({ "name": name, "email": email });
    let res = request("/auth/profile", HttpMethod::Put, Some(payload)).await?;
    let admin: AdminUser = serde_json::from_value(res.get("admin").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid admin profile response: {e}")))?;
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(admin)
}

pub async fn change_password(old_password: &str, new_password: &str) -> Result<(), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let payload = json!({ "oldPassword": old_password, "newPassword": new_password });
    let _ = request("/auth/password", HttpMethod::Put, Some(payload)).await?;
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(())
}

pub async fn init_sheets(sheet: &str) -> Result<(), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let _ = request("/sheets/init", HttpMethod::Post, Some(json!({ "sheet": sheet }))).await?;
    cache::invalidate_all(&b_hash);
    Ok(())
}

pub async fn create_product(payload: Value) -> Result<Product, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let res = request("/products", HttpMethod::Post, Some(payload)).await?;
    let prod: Product = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid product response: {e}")))?;
    cache::apply_product_created(&b_hash, &prod, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(prod)
}

pub async fn update_product(id: &str, payload: Value) -> Result<Product, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/products/{id}");
    let res = request(&ep, HttpMethod::Put, Some(payload)).await?;
    let prod: Product = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid product response: {e}")))?;
    cache::apply_product_updated(&b_hash, &prod, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(prod)
}

pub async fn delete_product(id: &str) -> Result<(), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/products/{id}");
    let _ = request(&ep, HttpMethod::Delete, None).await?;
    cache::apply_product_deleted(&b_hash, id, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(())
}

pub async fn bulk_upsert_products(items: Vec<Value>) -> Result<usize, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let count = items.len();
    let res = request(
        "/products/bulk",
        HttpMethod::Post,
        Some(json!({ "items": items })),
    )
    .await?;
    cache::invalidate(&b_hash, CacheResource::Products);
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(res
        .get("count")
        .and_then(Value::as_u64)
        .map(|n| n as usize)
        .unwrap_or(count))
}

pub async fn create_schedule(payload: Value) -> Result<Schedule, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let res = request("/schedules", HttpMethod::Post, Some(payload)).await?;
    let sched: Schedule = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid schedule response: {e}")))?;
    cache::apply_schedule_created(&b_hash, &sched, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(sched)
}

pub async fn update_schedule(id: &str, patch: Value) -> Result<Schedule, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/schedules/{id}");
    let res = request(&ep, HttpMethod::Put, Some(patch)).await?;
    let sched: Schedule = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid schedule response: {e}")))?;
    cache::apply_schedule_updated(&b_hash, &sched, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(sched)
}

pub async fn delete_schedule(id: &str) -> Result<(), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/schedules/{id}");
    let _ = request(&ep, HttpMethod::Delete, None).await?;
    cache::apply_schedule_deleted(&b_hash, id, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(())
}

pub async fn update_user_status(id: &str, status: &str) -> Result<User, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/users/{id}");
    let res = request(&ep, HttpMethod::Put, Some(json!({ "status": status }))).await?;
    let user: User = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid user response: {e}")))?;
    cache::apply_user_updated(&b_hash, &user, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(user)
}

pub async fn update_settings(patch: Value) -> Result<Settings, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let res = request("/settings", HttpMethod::Put, Some(patch)).await?;
    let settings: Settings =
        serde_json::from_value(res.get("settings").cloned().unwrap_or_else(|| json!({})))
            .map_err(|e| ApiError::http(500, format!("Invalid settings response: {e}")))?;
    cache::apply_settings_updated(&b_hash, &settings, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(settings)
}

pub async fn reset_db(confirm: &str) -> Result<(), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let _ = request("/reset", HttpMethod::Post, Some(json!({ "confirm": confirm }))).await?;
    cache::invalidate_all(&b_hash);
    Ok(())
}

pub async fn log_audit(
    action: &str,
    target_name: &str,
    status: &str,
    details: &str,
) -> Result<(), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let _ = request(
        "/audit",
        HttpMethod::Post,
        Some(json!({
            "action": action,
            "target": target_name,
            "status": status,
            "details": details,
        })),
    )
    .await?;
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(())
}

pub async fn get_backup() -> Result<Value, ApiError> {
    let res = request("/backup", HttpMethod::Get, None).await?;
    Ok(res.get("dump").cloned().unwrap_or(res))
}

async fn request_with_local_404_fallback(
    endpoint: &str,
    method: HttpMethod,
    body: Option<Value>,
) -> Result<Value, ApiError> {
    let is_public_new_endpoint =
        (endpoint == "/announcements" && method == HttpMethod::Get)
            || endpoint.starts_with("/auth/user/");
    match request(endpoint, method, body.clone()).await {
        Ok(v) => Ok(v),
        Err(err) if err.code == 404 || (is_public_new_endpoint && err.code == 401) => {
            local_adapter().handle(endpoint, method, body)
        }
        Err(err) => Err(err),
    }
}

pub async fn get_announcements(force_refresh: bool) -> Result<Vec<Announcement>, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let now = storage::now_ms();
    if !force_refresh {
        if let Some((items, freshness)) =
            cache::read_cached::<Vec<Announcement>>(&b_hash, CacheResource::Announcements, now)
        {
            if freshness == Freshness::Fresh {
                return Ok(items);
            }
            if freshness == Freshness::StaleSwr {
                let bh = b_hash.clone();
                spawn_local(async move {
                    if let Ok(res) = request_with_local_404_fallback("/announcements", HttpMethod::Get, None).await {
                        if let Ok(fresh) = extract_items::<Announcement>(res) {
                            cache::write_cached(&bh, CacheResource::Announcements, &fresh, storage::now_ms());
                        }
                    }
                });
                return Ok(items);
            }
        }
    }
    let res = request_with_local_404_fallback("/announcements", HttpMethod::Get, None).await?;
    let items: Vec<Announcement> = extract_items(res)?;
    cache::write_cached(&b_hash, CacheResource::Announcements, &items, storage::now_ms());
    Ok(items)
}

pub async fn create_announcement(payload: Value) -> Result<Announcement, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let res = request_with_local_404_fallback("/announcements", HttpMethod::Post, Some(payload)).await?;
    let item: Announcement = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid announcement response: {e}")))?;
    cache::apply_announcement_created(&b_hash, &item, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(item)
}

pub async fn update_announcement(id: &str, patch: Value) -> Result<Announcement, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/announcements/{id}");
    let res = request_with_local_404_fallback(&ep, HttpMethod::Put, Some(patch)).await?;
    let item: Announcement = serde_json::from_value(res.get("item").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid announcement response: {e}")))?;
    cache::apply_announcement_updated(&b_hash, &item, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(item)
}

pub async fn delete_announcement(id: &str) -> Result<(), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let ep = format!("/announcements/{id}");
    let _ = request_with_local_404_fallback(&ep, HttpMethod::Delete, None).await?;
    cache::apply_announcement_deleted(&b_hash, id, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Audit);
    Ok(())
}

pub async fn register_customer(payload: Value) -> Result<(String, User), ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let res = request_with_local_404_fallback("/auth/user/register", HttpMethod::Post, Some(payload)).await?;
    let token = res.get("token").and_then(Value::as_str).unwrap_or("").to_string();
    let user: User = serde_json::from_value(res.get("user").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid user response: {e}")))?;
    cache::apply_user_upserted(&b_hash, &user, storage::now_ms());
    cache::invalidate(&b_hash, CacheResource::Announcements);
    Ok((token, user))
}

pub async fn login_customer(identifier: &str, password: &str) -> Result<(String, User), ApiError> {
    let payload = json!({ "identifier": identifier, "password": password });
    let res = request_with_local_404_fallback("/auth/user/login", HttpMethod::Post, Some(payload)).await?;
    let token = res.get("token").and_then(Value::as_str).unwrap_or("").to_string();
    let user: User = serde_json::from_value(res.get("user").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid user response: {e}")))?;
    Ok((token, user))
}

pub async fn update_customer_profile(payload: Value) -> Result<User, ApiError> {
    let target = storage::resolve_api_target();
    let b_hash = storage::base_hash(&target);
    let res = request_with_local_404_fallback("/auth/user/profile", HttpMethod::Put, Some(payload)).await?;
    let user: User = serde_json::from_value(res.get("user").cloned().unwrap_or(Value::Null))
        .map_err(|e| ApiError::http(500, format!("Invalid user response: {e}")))?;
    cache::apply_user_upserted(&b_hash, &user, storage::now_ms());
    storage::update_customer_session_user(user.clone());
    Ok(user)
}

pub async fn test_connection(url: &str) -> Result<Settings, ApiError> {
    let clean = url.trim();
    let target = storage::resolve_api_target_for(Some(clean), &storage::hostname());
    let token = storage::get_session_token();
    let res = fetch_with_retry(&target, "/settings", HttpMethod::Get, &token, None).await?;
    let s_val = res.get("settings").cloned().unwrap_or_else(|| json!({}));
    let settings: Settings = serde_json::from_value(s_val)
        .map_err(|e| ApiError::http(500, format!("Invalid settings payload: {e}")))?;
    Ok(settings)
}

#[derive(Debug, Clone)]
pub struct PlainTextResponse {
    pub ok: bool,
    pub content_type: String,
    pub text: String,
}

pub async fn fetch_text_url(url: &str, accept_json: bool) -> Result<PlainTextResponse, String> {
    let opts = RequestInit::new();
    opts.set_method("GET");
    if accept_json {
        if let Ok(headers) = Headers::new() {
            let _ = headers.set("Accept", "application/json");
            opts.set_headers(&headers);
        }
    }
    let req = Request::new_with_str_and_init(url, &opts).map_err(|e| format!("{e:?}"))?;
    let win = dom::window().map_err(|e| format!("{e:?}"))?;
    let resp_val = JsFuture::from(win.fetch_with_request(&req))
        .await
        .map_err(|e| format!("{e:?}"))?;
    let resp: Response = resp_val.dyn_into().map_err(|e| format!("{e:?}"))?;
    let ok = resp.ok();
    let content_type = resp
        .headers()
        .get("content-type")
        .ok()
        .flatten()
        .unwrap_or_default();
    let text_p = resp.text().map_err(|e| format!("{e:?}"))?;
    let text_val = JsFuture::from(text_p).await.map_err(|e| format!("{e:?}"))?;
    let text = text_val.as_string().unwrap_or_default();
    Ok(PlainTextResponse {
        ok,
        content_type,
        text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    struct TestClock {
        ms: Cell<f64>,
    }

    impl TestClock {
        fn new(ms: f64) -> Self {
            Self { ms: Cell::new(ms) }
        }
    }

    impl DbClock for TestClock {
        fn now_ms(&self) -> f64 {
            let v = self.ms.get();
            self.ms.set(v + 1.0);
            v
        }

        fn now_iso(&self) -> String {
            "2026-12-18T00:00:00.000Z".to_string()
        }

        fn iso_date_offset(&self, days: i32) -> String {
            format!("2026-12-{:02}", (18 + days).max(1))
        }

        fn iso_timestamp_offset(&self, days: i32, hour: i32) -> String {
            format!("2026-12-{:02}T{hour:02}:15:00.000Z", (18 + days).max(1))
        }

        fn admin_email(&self) -> String {
            "admin@lessfille.com".to_string()
        }
    }

    struct MemoryDbStore {
        db: RefCell<Option<LocalSheetDb>>,
    }

    impl MemoryDbStore {
        fn new() -> Self {
            Self {
                db: RefCell::new(None),
            }
        }
    }

    impl DbStore for MemoryDbStore {
        fn load(&self) -> Option<LocalSheetDb> {
            self.db.borrow().clone()
        }

        fn save(&self, db: &LocalSheetDb) {
            *self.db.borrow_mut() = Some(db.clone());
        }
    }

    fn make_adapter() -> LocalSheetAdapter<MemoryDbStore, TestClock> {
        LocalSheetAdapter {
            store: MemoryDbStore::new(),
            clock: TestClock::new(1_734_470_000_000.0),
        }
    }

    #[test]
    fn test_local_sheet_adapter_seeding_parity() {
        let adapter = make_adapter();
        let db = adapter.ensure_db();
        assert_eq!(db.AdminAuth.len(), 1);
        assert_eq!(db.AdminAuth[0].email, "admin@lessfille.com");
        assert_eq!(
            db.AdminAuth[0].password_hash,
            "78fb8dda5558c5bfba1d81dc8fa1396bbb8b1bc7d7a1dc37d78374a44e572db2"
        );
        assert_eq!(db.Products.len(), 46);
        assert_eq!(db.Transactions.len(), 6);
        assert_eq!(db.Schedules.len(), 3);
        assert_eq!(db.Users.len(), 3);
        assert_eq!(db.Settings.store_name, "Chicken LessFille Solo");
        assert_eq!(db.AuditLog.len(), 1);
    }

    #[test]
    fn test_local_sheet_adapter_auth_and_crud_and_normalized_stock_decrement() {
        let adapter = make_adapter();

        let bad_login = adapter.handle(
            "/auth/login",
            HttpMethod::Post,
            Some(json!({ "email": "admin@lessfille.com", "password": "wrong" })),
        );
        assert_eq!(bad_login.unwrap_err().code, 401);

        let ok_login = adapter
            .handle(
                "/auth/login",
                HttpMethod::Post,
                Some(json!({ "email": "ADMIN@LESSFILLE.COM", "password": "lessfille2026" })),
            )
            .expect("login succeeds");
        let token = ok_login["token"].as_str().unwrap();
        assert!(token.starts_with("lf_"));

        // Create tx with unpadded menuCode "47" -> should decrement "0047" from 50 to 47
        let tx_res = adapter
            .handle(
                "/transactions",
                HttpMethod::Post,
                Some(json!({
                    "user_name": "Tester",
                    "user_email": "tester@example.com",
                    "amount": 90000,
                    "items": [{ "menuCode": "47", "qty": 3 }]
                })),
            )
            .expect("tx created");
        assert_eq!(tx_res["item"]["type"], "IN");

        let prods = adapter
            .handle("/products", HttpMethod::Get, None)
            .expect("products list");
        let p47 = prods["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["code"] == "0047")
            .unwrap();
        assert_eq!(p47["stock"], 47);

        // Bulk upsert with unpadded "5" updates "0005"
        let bulk_res = adapter
            .handle(
                "/products/bulk",
                HttpMethod::Post,
                Some(json!({ "items": [{ "code": "5", "price": 25000, "stock": 12 }] })),
            )
            .expect("bulk upsert");
        assert_eq!(bulk_res["count"], 1);
        let prods2 = adapter
            .handle("/products", HttpMethod::Get, None)
            .expect("products list 2");
        let p05 = prods2["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["code"] == "0005")
            .unwrap();
        assert_eq!(p05["price"], 25000);
        assert_eq!(p05["stock"], 12);

        // Upsert blocked user -> 403
        let created_user = adapter
            .handle(
                "/users",
                HttpMethod::Post,
                Some(json!({ "name": "Blocked Guy", "email": "blocked@example.com" })),
            )
            .unwrap();
        let uid = created_user["item"]["id"].as_str().unwrap();
        adapter
            .handle(
                &format!("/users/{uid}"),
                HttpMethod::Put,
                Some(json!({ "status": "Blocked" })),
            )
            .unwrap();
        let blocked_err = adapter
            .handle(
                "/users",
                HttpMethod::Post,
                Some(json!({ "name": "Blocked Guy", "email": "blocked@example.com" })),
            )
            .unwrap_err();
        assert_eq!(blocked_err.code, 403);

        // Reset
        assert_eq!(
            adapter
                .handle("/reset", HttpMethod::Post, Some(json!({ "confirm": "NO" })))
                .unwrap_err()
                .code,
            400
        );
        adapter
            .handle("/reset", HttpMethod::Post, Some(json!({ "confirm": "RESET" })))
            .unwrap();
        let prods_after_reset = adapter.handle("/products", HttpMethod::Get, None).unwrap();
        assert_eq!(prods_after_reset["items"].as_array().unwrap().len(), 0);
        let audit_after_reset = adapter.handle("/audit", HttpMethod::Get, None).unwrap();
        assert_eq!(audit_after_reset["items"][0]["action"], "RESET");
    }

    #[test]
    fn test_parse_apps_script_http_200_error_envelope() {
        let err = parse_api_response(true, 200, r#"{"error":"Unauthorized","code":401}"#)
            .unwrap_err();
        assert_eq!(err.code, 401);
        assert_eq!(err.message, "Unauthorized");
        assert!(!err.is_retryable());

        let err500 = parse_api_response(true, 200, r#"{"error":"Sheet quota","code":500}"#)
            .unwrap_err();
        assert_eq!(err500.code, 500);
        assert!(err500.is_retryable());

        let ok = parse_api_response(true, 200, r#"{"settings":{"store_name":"X"}}"#).unwrap();
        assert_eq!(ok["settings"]["store_name"], "X");
    }
}
