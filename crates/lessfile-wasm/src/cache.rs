use std::cell::RefCell;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll, Waker};

use lessfile_core::models::{
    Announcement, OrderItemPayload, Product, Schedule, Settings, Transaction, User,
};
use lessfile_core::normalize_menu_code;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::storage;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CacheResource {
    Products,
    Transactions,
    Schedules,
    Users,
    Settings,
    Audit,
    SiteData,
    Announcements,
}

impl CacheResource {
    pub const ALL: [CacheResource; 8] = [
        CacheResource::Products,
        CacheResource::Transactions,
        CacheResource::Schedules,
        CacheResource::Users,
        CacheResource::Settings,
        CacheResource::Audit,
        CacheResource::SiteData,
        CacheResource::Announcements,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            CacheResource::Products => "products",
            CacheResource::Transactions => "transactions",
            CacheResource::Schedules => "schedules",
            CacheResource::Users => "users",
            CacheResource::Settings => "settings",
            CacheResource::Audit => "audit",
            CacheResource::SiteData => "site_data",
            CacheResource::Announcements => "announcements",
        }
    }

    pub fn ttl_policy(self) -> (f64, f64) {
        match self {
            CacheResource::SiteData => (300_000.0, 1_800_000.0),
            CacheResource::Settings => (60_000.0, 300_000.0),
            CacheResource::Products => (45_000.0, 300_000.0),
            CacheResource::Transactions => (30_000.0, 180_000.0),
            CacheResource::Schedules => (45_000.0, 300_000.0),
            CacheResource::Users => (45_000.0, 300_000.0),
            CacheResource::Audit => (20_000.0, 120_000.0),
            CacheResource::Announcements => (30_000.0, 180_000.0),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Freshness {
    Fresh,
    StaleSwr,
    Expired,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CacheEntry<T> {
    pub ts: f64,
    pub data: T,
}

pub fn cache_key(base_hash: &str, resource: CacheResource) -> String {
    format!("lessfile_cache_v2::{base_hash}::{}", resource.as_str())
}

pub fn eval_freshness(entry_ts: f64, now_ms: f64, fresh_ms: f64, swr_ms: f64) -> Freshness {
    let age = now_ms - entry_ts;
    if age < 0.0 || age <= fresh_ms {
        Freshness::Fresh
    } else if age <= swr_ms {
        Freshness::StaleSwr
    } else {
        Freshness::Expired
    }
}

pub fn read_cached<T: DeserializeOwned>(
    base_hash: &str,
    resource: CacheResource,
    now_ms: f64,
) -> Option<(T, Freshness)> {
    let key = cache_key(base_hash, resource);
    let entry: CacheEntry<T> = storage::get_json(&key)?;
    let (fresh_ms, swr_ms) = resource.ttl_policy();
    let freshness = eval_freshness(entry.ts, now_ms, fresh_ms, swr_ms);
    Some((entry.data, freshness))
}

pub fn write_cached<T: Serialize>(
    base_hash: &str,
    resource: CacheResource,
    data: &T,
    now_ms: f64,
) {
    let key = cache_key(base_hash, resource);
    let entry = CacheEntry { ts: now_ms, data };
    let _ = storage::set_json(&key, &entry);
}

pub fn invalidate(base_hash: &str, resource: CacheResource) {
    storage::remove_raw(&cache_key(base_hash, resource));
}

#[allow(dead_code)]
pub fn invalidate_all(base_hash: &str) {
    for res in CacheResource::ALL {
        invalidate(base_hash, res);
    }
}

#[allow(dead_code)]
pub fn invalidate_protected(base_hash: &str) {
    invalidate(base_hash, CacheResource::Users);
    invalidate(base_hash, CacheResource::Schedules);
    invalidate(base_hash, CacheResource::Audit);
}

pub fn transform_prepend_unique<T: Clone>(
    mut items: Vec<T>,
    new_item: T,
    matches_id: impl Fn(&T) -> bool,
) -> Vec<T> {
    items.retain(|existing| !matches_id(existing));
    items.insert(0, new_item);
    items
}

pub fn transform_replace_or_prepend<T: Clone>(
    mut items: Vec<T>,
    updated: T,
    matches_id: impl Fn(&T) -> bool,
) -> Vec<T> {
    if let Some(slot) = items.iter_mut().find(|existing| matches_id(existing)) {
        *slot = updated;
    } else {
        items.insert(0, updated);
    }
    items
}

pub fn transform_remove_by_id<T>(
    mut items: Vec<T>,
    matches_id: impl Fn(&T) -> bool,
) -> Vec<T> {
    items.retain(|existing| !matches_id(existing));
    items
}

pub fn transform_products_on_tx_created(
    mut products: Vec<Product>,
    ordered_items: &[OrderItemPayload],
    now_iso: &str,
) -> Vec<Product> {
    if ordered_items.is_empty() {
        return products;
    }
    for order_item in ordered_items {
        let target_code = normalize_menu_code(&order_item.menu_code);
        if target_code.is_empty() {
            continue;
        }
        if let Some(prod) = products
            .iter_mut()
            .find(|p| normalize_menu_code(&p.code) == target_code)
        {
            let qty = order_item.qty.max(1);
            prod.stock = (prod.stock - qty).max(0);
            prod.updated_at = now_iso.to_string();
        }
    }
    products
}

pub fn transform_user_upserted(mut users: Vec<User>, upserted: User) -> Vec<User> {
    let target_email = upserted.email.trim().to_ascii_lowercase();
    if let Some(slot) = users.iter_mut().find(|u| {
        (!upserted.id.is_empty() && u.id == upserted.id)
            || (!target_email.is_empty() && u.email.trim().to_ascii_lowercase() == target_email)
    }) {
        *slot = upserted;
    } else {
        users.insert(0, upserted);
    }
    users
}

fn update_if_cached<T: DeserializeOwned + Serialize>(
    base_hash: &str,
    resource: CacheResource,
    now_ms: f64,
    f: impl FnOnce(T) -> T,
) {
    let key = cache_key(base_hash, resource);
    if let Some(entry) = storage::get_json::<CacheEntry<T>>(&key) {
        let next = f(entry.data);
        let _ = storage::set_json(&key, &CacheEntry { ts: now_ms, data: next });
    }
}

pub fn apply_tx_created(
    base_hash: &str,
    tx: &Transaction,
    ordered_items: Option<&[OrderItemPayload]>,
    now_ms: f64,
    now_iso: &str,
) {
    update_if_cached::<Vec<Transaction>>(base_hash, CacheResource::Transactions, now_ms, |items| {
        transform_prepend_unique(items, tx.clone(), |t| !tx.id.is_empty() && t.id == tx.id)
    });
    if let Some(ordered) = ordered_items {
        if !ordered.is_empty() {
            update_if_cached::<Vec<Product>>(base_hash, CacheResource::Products, now_ms, |prods| {
                transform_products_on_tx_created(prods, ordered, now_iso)
            });
        }
    }
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_tx_updated(base_hash: &str, tx: &Transaction, now_ms: f64) {
    update_if_cached::<Vec<Transaction>>(base_hash, CacheResource::Transactions, now_ms, |items| {
        transform_replace_or_prepend(items, tx.clone(), |t| t.id == tx.id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_tx_deleted(base_hash: &str, id: &str, now_ms: f64) {
    update_if_cached::<Vec<Transaction>>(base_hash, CacheResource::Transactions, now_ms, |items| {
        transform_remove_by_id(items, |t| t.id == id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_product_created(base_hash: &str, prod: &Product, now_ms: f64) {
    update_if_cached::<Vec<Product>>(base_hash, CacheResource::Products, now_ms, |items| {
        transform_prepend_unique(items, prod.clone(), |p| !prod.id.is_empty() && p.id == prod.id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_product_updated(base_hash: &str, prod: &Product, now_ms: f64) {
    update_if_cached::<Vec<Product>>(base_hash, CacheResource::Products, now_ms, |items| {
        transform_replace_or_prepend(items, prod.clone(), |p| p.id == prod.id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_product_deleted(base_hash: &str, id: &str, now_ms: f64) {
    update_if_cached::<Vec<Product>>(base_hash, CacheResource::Products, now_ms, |items| {
        transform_remove_by_id(items, |p| p.id == id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_schedule_created(base_hash: &str, sched: &Schedule, now_ms: f64) {
    update_if_cached::<Vec<Schedule>>(base_hash, CacheResource::Schedules, now_ms, |items| {
        transform_prepend_unique(items, sched.clone(), |s| !sched.id.is_empty() && s.id == sched.id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_schedule_updated(base_hash: &str, sched: &Schedule, now_ms: f64) {
    update_if_cached::<Vec<Schedule>>(base_hash, CacheResource::Schedules, now_ms, |items| {
        transform_replace_or_prepend(items, sched.clone(), |s| s.id == sched.id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_schedule_deleted(base_hash: &str, id: &str, now_ms: f64) {
    update_if_cached::<Vec<Schedule>>(base_hash, CacheResource::Schedules, now_ms, |items| {
        transform_remove_by_id(items, |s| s.id == id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

pub fn apply_user_upserted(base_hash: &str, user: &User, now_ms: f64) {
    update_if_cached::<Vec<User>>(base_hash, CacheResource::Users, now_ms, |items| {
        transform_user_upserted(items, user.clone())
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_user_updated(base_hash: &str, user: &User, now_ms: f64) {
    update_if_cached::<Vec<User>>(base_hash, CacheResource::Users, now_ms, |items| {
        transform_replace_or_prepend(items, user.clone(), |u| u.id == user.id)
    });
    invalidate(base_hash, CacheResource::Audit);
}

#[allow(dead_code)]
pub fn apply_settings_updated(base_hash: &str, settings: &Settings, now_ms: f64) {
    write_cached(base_hash, CacheResource::Settings, settings, now_ms);
    invalidate(base_hash, CacheResource::Audit);
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedApiError {
    pub code: u16,
    pub network_error: bool,
    pub message: String,
}

type SharedOutcome = Result<Value, CachedApiError>;

struct InFlightSlot {
    result: Option<SharedOutcome>,
    waiters: Vec<Waker>,
}

thread_local! {
    static IN_FLIGHT: RefCell<HashMap<String, Rc<RefCell<InFlightSlot>>>> =
        RefCell::new(HashMap::new());
}

struct LeaderGuard {
    key: String,
    slot: Rc<RefCell<InFlightSlot>>,
    finished: bool,
}

impl Drop for LeaderGuard {
    fn drop(&mut self) {
        if !self.finished {
            IN_FLIGHT.with(|map| {
                map.borrow_mut().remove(&self.key);
            });
            let mut slot = self.slot.borrow_mut();
            if slot.result.is_none() {
                slot.result = Some(Err(CachedApiError {
                    code: 0,
                    network_error: true,
                    message: "In-flight request cancelled".to_string(),
                }));
            }
            let waiters: Vec<Waker> = std::mem::take(&mut slot.waiters);
            drop(slot);
            for w in waiters {
                w.wake();
            }
        }
    }
}

struct WaiterFuture {
    slot: Rc<RefCell<InFlightSlot>>,
}

impl Future for WaiterFuture {
    type Output = SharedOutcome;

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let mut slot = self.slot.borrow_mut();
        if let Some(res) = slot.result.as_ref() {
            return Poll::Ready(res.clone());
        }
        slot.waiters.push(cx.waker().clone());
        Poll::Pending
    }
}

pub async fn coalesce_fetch<F>(key: String, make_fut: impl FnOnce() -> F) -> SharedOutcome
where
    F: Future<Output = SharedOutcome>,
{
    let existing = IN_FLIGHT.with(|map| map.borrow().get(&key).cloned());
    if let Some(slot) = existing {
        return WaiterFuture { slot }.await;
    }

    let slot = Rc::new(RefCell::new(InFlightSlot {
        result: None,
        waiters: Vec::new(),
    }));
    IN_FLIGHT.with(|map| {
        map.borrow_mut().insert(key.clone(), Rc::clone(&slot));
    });

    let mut guard = LeaderGuard {
        key: key.clone(),
        slot: Rc::clone(&slot),
        finished: false,
    };

    let outcome = make_fut().await;

    IN_FLIGHT.with(|map| {
        map.borrow_mut().remove(&key);
    });
    let waiters: Vec<Waker> = {
        let mut s = slot.borrow_mut();
        s.result = Some(outcome.clone());
        std::mem::take(&mut s.waiters)
    };
    guard.finished = true;
    for w in waiters {
        w.wake();
    }

    outcome
}

pub fn apply_announcement_created(base_hash: &str, ann: &Announcement, now_ms: f64) {
    let mut list = read_cached::<Vec<Announcement>>(base_hash, CacheResource::Announcements, now_ms)
        .map(|(v, _)| v)
        .unwrap_or_default();
    list.retain(|a| a.id != ann.id);
    list.insert(0, ann.clone());
    write_cached(base_hash, CacheResource::Announcements, &list, now_ms);
}

pub fn apply_announcement_updated(base_hash: &str, ann: &Announcement, now_ms: f64) {
    if let Some((mut list, _)) =
        read_cached::<Vec<Announcement>>(base_hash, CacheResource::Announcements, now_ms)
    {
        if let Some(slot) = list.iter_mut().find(|a| a.id == ann.id) {
            *slot = ann.clone();
        } else {
            list.insert(0, ann.clone());
        }
        write_cached(base_hash, CacheResource::Announcements, &list, now_ms);
    }
}

pub fn apply_announcement_deleted(base_hash: &str, id: &str, now_ms: f64) {
    if let Some((mut list, _)) =
        read_cached::<Vec<Announcement>>(base_hash, CacheResource::Announcements, now_ms)
    {
        list.retain(|a| a.id != id);
        write_cached(base_hash, CacheResource::Announcements, &list, now_ms);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_product(code: &str, stock: i64) -> Product {
        Product {
            id: format!("PRD-{code}"),
            code: code.to_string(),
            name: format!("Item {code}"),
            category: "CAT".to_string(),
            variant: "Regular".to_string(),
            price: 15000,
            stock,
            status: "Aktif".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn test_cache_key_format_and_freshness() {
        assert_eq!(
            cache_key("abc123def456", CacheResource::Products),
            "lessfile_cache_v2::abc123def456::products"
        );
        assert_eq!(
            cache_key("abc123def456", CacheResource::SiteData),
            "lessfile_cache_v2::abc123def456::site_data"
        );

        let (fresh_ms, swr_ms) = CacheResource::Products.ttl_policy();
        assert_eq!(
            eval_freshness(1_000_000.0, 1_010_000.0, fresh_ms, swr_ms),
            Freshness::Fresh
        );
        assert_eq!(
            eval_freshness(1_000_000.0, 1_060_000.0, fresh_ms, swr_ms),
            Freshness::StaleSwr
        );
        assert_eq!(
            eval_freshness(1_000_000.0, 1_400_000.0, fresh_ms, swr_ms),
            Freshness::Expired
        );
    }

    #[test]
    fn test_write_through_product_stock_decrement_normalizes_codes() {
        let prods = vec![sample_product("0047", 50), sample_product("0005", 10)];
        let ordered = vec![
            OrderItemPayload {
                menu_code: "47".to_string(),
                qty: 3,
            },
            OrderItemPayload {
                menu_code: "5".to_string(),
                qty: 15,
            },
        ];
        let updated = transform_products_on_tx_created(prods, &ordered, "2026-12-18T00:00:00Z");
        assert_eq!(updated[0].stock, 47);
        assert_eq!(updated[1].stock, 0);
        assert_eq!(updated[0].updated_at, "2026-12-18T00:00:00Z");
    }

    #[test]
    fn test_write_through_tx_and_user_mutators() {
        let tx1 = Transaction {
            id: "TX-1".to_string(),
            timestamp: "2026-12-18T00:00:00Z".to_string(),
            user_name: "Budi".to_string(),
            user_email: "budi@example.com".to_string(),
            description: "Order".to_string(),
            category: "Penjualan Menu".to_string(),
            tx_type: "IN".to_string(),
            amount: 30000,
            status: "Proses".to_string(),
            branch: "Colomadu".to_string(),
        };
        let tx2 = Transaction {
            id: "TX-2".to_string(),
            ..tx1.clone()
        };
        let list = transform_prepend_unique(vec![tx1.clone()], tx2.clone(), |t| t.id == tx2.id);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "TX-2");

        let mut tx2_done = tx2.clone();
        tx2_done.status = "Selesai".to_string();
        let list = transform_replace_or_prepend(list, tx2_done, |t| t.id == "TX-2");
        assert_eq!(list[0].status, "Selesai");

        let list = transform_remove_by_id(list, |t| t.id == "TX-1");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "TX-2");

        let u1 = User {
            id: "USR-1".to_string(),
            name: "Budi".to_string(),
            email: "budi@example.com".to_string(),
            username: "budi".to_string(),
            password_hash: String::new(),
            phone: "081".to_string(),
            address: "Solo".to_string(),
            saved_addresses: Vec::new(),
            branch: "Colomadu".to_string(),
            status: "Aktif".to_string(),
            last_login: "now".to_string(),
        };
        let u1_upd = User {
            id: "USR-1".to_string(),
            name: "Budi Santoso".to_string(),
            email: "BUDI@EXAMPLE.COM".to_string(),
            ..u1.clone()
        };
        let users = transform_user_upserted(vec![u1], u1_upd);
        assert_eq!(users.len(), 1);
        assert_eq!(users[0].name, "Budi Santoso");
    }
}
