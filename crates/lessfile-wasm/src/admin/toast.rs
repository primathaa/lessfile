use std::rc::Rc;

use wasm_bindgen::closure::Closure;
use wasm_bindgen::JsCast;
use web_sys::{Event, KeyboardEvent};

use crate::{dom, i18n::I18nState};

fn ensure_container() -> Option<web_sys::Element> {
    if let Some(el) = dom::by_id("toast-container") {
        return Some(el);
    }
    let body = dom::document().ok()?.body()?;
    let container = dom::create_raw_el("div", "toast-container", None).ok()?;
    container.set_id("toast-container");
    dom::set_attr(&container, "role", "status");
    dom::set_attr(&container, "aria-live", "polite");
    let _ = body.append_child(&container);
    Some(container)
}

pub fn show_toast(message: &str, kind: &str) {
    let Some(container) = ensure_container() else {
        return;
    };
    let cls = match kind {
        "success" => "toast is-success",
        "error" => "toast is-error",
        "warn" => "toast is-warn",
        _ => "toast",
    };
    let Ok(toast) = dom::create_el("div", cls, None) else {
        return;
    };
    if let Ok(span) = dom::create_el("span", "", Some(message)) {
        let _ = toast.append_child(&span);
    }
    if let Ok(close_btn) = dom::create_el("button", "btn btn-ghost btn-sm", Some("×")) {
        dom::set_attr(&close_btn, "type", "button");
        dom::set_attr(&close_btn, "aria-label", "Dismiss");
        let toast_c = toast.clone();
        dom::add_listener(&close_btn, "click", move |_: Event| {
            toast_c.remove();
        });
        let _ = toast.append_child(&close_btn);
    }
    let _ = container.append_child(&toast);

    if let Ok(win) = dom::window() {
        let toast_c = toast;
        let cb = Closure::once(Box::new(move || {
            toast_c.remove();
        }) as Box<dyn FnOnce()>);
        let _ = win.set_timeout_with_callback_and_timeout_and_arguments_0(
            cb.as_ref().unchecked_ref(),
            3600,
        );
        cb.forget();
    }
}

pub fn attach_modal_dismiss(backdrop_id: &str, on_close: impl Fn() + 'static) {
    let on_close = Rc::new(on_close);
    if let Some(backdrop) = dom::by_id(backdrop_id) {
        let bd_clone = backdrop.clone();
        let cb = Rc::clone(&on_close);
        dom::add_listener(&backdrop, "click", move |evt: Event| {
            if let Some(target) = evt.target().and_then(|t| t.dyn_into::<web_sys::Element>().ok()) {
                if target == bd_clone {
                    cb();
                }
            }
        });
    }
    if let Ok(doc) = dom::document() {
        let bd_id = backdrop_id.to_string();
        let cb = Rc::clone(&on_close);
        dom::add_listener(&doc, "keydown", move |evt: Event| {
            if let Ok(ke) = evt.dyn_into::<KeyboardEvent>() {
                if ke.key() == "Escape" {
                    if let Some(bd) = dom::by_id(&bd_id) {
                        if bd.class_list().contains("is-open") {
                            cb();
                        }
                    }
                }
            }
        });
    }
}

pub fn open_confirm_modal(
    i18n: &I18nState,
    message: &str,
    on_confirm: impl FnOnce() + 'static,
) {
    let Ok(body) = dom::document().and_then(|d| d.body().ok_or(wasm_bindgen::JsValue::NULL)) else {
        return;
    };
    if let Some(old) = dom::by_id("confirm-modal-backdrop") {
        old.remove();
    }

    let Ok(backdrop) = dom::create_el("div", "modal-backdrop is-open", None) else {
        return;
    };
    backdrop.set_id("confirm-modal-backdrop");

    let Ok(dialog) = dom::create_el("div", "modal", None) else {
        return;
    };
    dom::set_attr(&dialog, "role", "dialog");
    dom::set_attr(&dialog, "aria-modal", "true");
    dom::set_attr(&dialog, "aria-labelledby", "confirm-modal-title");

    if let Ok(header) = dom::create_el("div", "modal-header", None) {
        if let Ok(h2) = dom::create_el("h2", "card-title", Some(&i18n.t("admin.confirmTitle"))) {
            h2.set_id("confirm-modal-title");
            let _ = header.append_child(&h2);
        }
        let _ = dialog.append_child(&header);
    }

    if let Ok(p) = dom::create_el("p", "text-muted", Some(message)) {
        let _ = dialog.append_child(&p);
    }

    let bd_cancel = backdrop.clone();
    if let Ok(footer) = dom::create_el("div", "modal-footer", None) {
        if let Ok(cancel_btn) = dom::create_el("button", "btn btn-ghost", Some(&i18n.t("admin.cancel"))) {
            dom::set_attr(&cancel_btn, "type", "button");
            dom::set_attr(&cancel_btn, "data-cancel", "true");
            let bd_c = bd_cancel.clone();
            dom::add_listener(&cancel_btn, "click", move |_: Event| bd_c.remove());
            let _ = footer.append_child(&cancel_btn);
        }
        if let Ok(ok_btn) = dom::create_el("button", "btn btn-danger", Some(&i18n.t("admin.confirmBtn"))) {
            dom::set_attr(&ok_btn, "type", "button");
            dom::set_attr(&ok_btn, "data-confirm", "true");
            let cb_cell = std::rc::Rc::new(std::cell::RefCell::new(Some(on_confirm)));
            let bd_c = bd_cancel.clone();
            dom::add_listener(&ok_btn, "click", move |_: Event| {
                bd_c.remove();
                if let Some(f) = cb_cell.borrow_mut().take() {
                    f();
                }
            });
            let _ = footer.append_child(&ok_btn);
        }
        let _ = dialog.append_child(&footer);
    }

    let _ = backdrop.append_child(&dialog);
    let _ = body.append_child(&backdrop);

    let bd_click = backdrop.clone();
    dom::add_listener(&backdrop, "click", move |evt: Event| {
        if let Some(target) = evt.target().and_then(|t| t.dyn_into::<web_sys::Element>().ok()) {
            if target == *bd_click {
                bd_click.remove();
            }
        }
    });
}
