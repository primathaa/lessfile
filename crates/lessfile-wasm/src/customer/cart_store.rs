use std::cell::RefCell;
use std::rc::Rc;

use serde::{Deserialize, Serialize};

use crate::storage::{self, CART_STORAGE_KEY};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CartItem {
    pub key: String,
    pub menu_code: String,
    pub item_name: String,
    pub variant_name: String,
    pub category_name: String,
    #[serde(default)]
    pub upgrade_combo: bool,
    #[serde(default)]
    pub unit_price: i64,
    #[serde(default = "default_qty")]
    pub qty: i64,
    #[serde(default)]
    pub note: String,
}

fn default_qty() -> i64 {
    1
}

#[derive(Debug, Clone)]
pub struct NewCartEntry {
    pub menu_code: String,
    pub item_name: String,
    pub variant_name: String,
    pub category_name: String,
    pub upgrade_combo: bool,
    pub unit_price: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CartTotals {
    pub total_items: i64,
    pub subtotal: i64,
}

struct CartInner {
    items: Vec<CartItem>,
    listeners: Vec<Rc<dyn Fn()>>,
}

#[derive(Clone)]
pub struct CartStore {
    inner: Rc<RefCell<CartInner>>,
}

impl CartStore {
    pub fn new() -> Self {
        let items = storage::get_json::<Vec<CartItem>>(CART_STORAGE_KEY).unwrap_or_default();
        Self {
            inner: Rc::new(RefCell::new(CartInner {
                items,
                listeners: Vec::new(),
            })),
        }
    }

    pub fn build_key(menu_code: &str, upgrade_combo: bool) -> String {
        if upgrade_combo {
            format!("{menu_code}::paket")
        } else {
            menu_code.to_string()
        }
    }

    fn save_and_notify(&self) {
        let listeners = {
            let inner = self.inner.borrow();
            let _ = storage::set_json(CART_STORAGE_KEY, &inner.items);
            inner.listeners.clone()
        };
        for cb in listeners {
            cb();
        }
    }

    pub fn subscribe<F>(&self, cb: F)
    where
        F: Fn() + 'static,
    {
        self.inner.borrow_mut().listeners.push(Rc::new(cb));
    }

    pub fn get_items(&self) -> Vec<CartItem> {
        self.inner.borrow().items.clone()
    }

    pub fn get_qty(&self, key: &str) -> i64 {
        self.inner
            .borrow()
            .items
            .iter()
            .find(|it| it.key == key)
            .map(|it| it.qty)
            .unwrap_or(0)
    }

    pub fn add_item(&self, entry: NewCartEntry) {
        let key = Self::build_key(&entry.menu_code, entry.upgrade_combo);
        {
            let mut inner = self.inner.borrow_mut();
            if let Some(existing) = inner.items.iter_mut().find(|it| it.key == key) {
                existing.qty += 1;
            } else {
                inner.items.push(CartItem {
                    key,
                    menu_code: entry.menu_code,
                    item_name: entry.item_name,
                    variant_name: entry.variant_name,
                    category_name: entry.category_name,
                    upgrade_combo: entry.upgrade_combo,
                    unit_price: entry.unit_price,
                    qty: 1,
                    note: String::new(),
                });
            }
        }
        self.save_and_notify();
    }

    pub fn update_qty(&self, key: &str, delta: i64) {
        {
            let mut inner = self.inner.borrow_mut();
            if let Some(pos) = inner.items.iter().position(|it| it.key == key) {
                let next_qty = inner.items[pos].qty + delta;
                if next_qty <= 0 {
                    inner.items.remove(pos);
                } else {
                    inner.items[pos].qty = next_qty;
                }
            } else {
                return;
            }
        }
        self.save_and_notify();
    }

    pub fn set_note(&self, key: &str, note: &str) {
        let clipped: String = note.chars().take(140).collect();
        {
            let mut inner = self.inner.borrow_mut();
            if let Some(existing) = inner.items.iter_mut().find(|it| it.key == key) {
                existing.note = clipped;
            } else {
                return;
            }
        }
        self.save_and_notify();
    }

    pub fn remove_item(&self, key: &str) {
        {
            let mut inner = self.inner.borrow_mut();
            inner.items.retain(|it| it.key != key);
        }
        self.save_and_notify();
    }

    pub fn clear(&self) {
        {
            let mut inner = self.inner.borrow_mut();
            inner.items.clear();
        }
        self.save_and_notify();
    }

    pub fn get_totals(&self) -> CartTotals {
        let inner = self.inner.borrow();
        let mut total_items = 0i64;
        let mut subtotal = 0i64;
        for item in &inner.items {
            total_items += item.qty;
            subtotal += item.qty.saturating_mul(item.unit_price);
        }
        CartTotals {
            total_items,
            subtotal,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cart_key_and_note_truncation_logic() {
        assert_eq!(CartStore::build_key("0047", false), "0047");
        assert_eq!(CartStore::build_key("0047", true), "0047::paket");

        let store = CartStore {
            inner: Rc::new(RefCell::new(CartInner {
                items: Vec::new(),
                listeners: Vec::new(),
            })),
        };
        store.add_item(NewCartEntry {
            menu_code: "0047".to_string(),
            item_name: "Brown Melt Burger".to_string(),
            variant_name: "Regular".to_string(),
            category_name: "CHICKEN BURGER BY LESSFILLE".to_string(),
            upgrade_combo: true,
            unit_price: 30000,
        });
        assert_eq!(store.get_qty("0047::paket"), 1);
        store.add_item(NewCartEntry {
            menu_code: "0047".to_string(),
            item_name: "Brown Melt Burger".to_string(),
            variant_name: "Regular".to_string(),
            category_name: "CHICKEN BURGER BY LESSFILLE".to_string(),
            upgrade_combo: true,
            unit_price: 30000,
        });
        assert_eq!(store.get_qty("0047::paket"), 2);
        let long_note = "a".repeat(200);
        store.set_note("0047::paket", &long_note);
        assert_eq!(store.get_items()[0].note.len(), 140);
        assert_eq!(
            store.get_totals(),
            CartTotals {
                total_items: 2,
                subtotal: 60000
            }
        );
        store.update_qty("0047::paket", -2);
        assert!(store.get_items().is_empty());
    }
}
