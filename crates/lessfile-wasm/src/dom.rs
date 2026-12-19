use wasm_bindgen::closure::Closure;
use wasm_bindgen::{JsCast, JsValue};
use web_sys::{
    Document, Element, Event, EventTarget, HtmlElement, HtmlInputElement, HtmlSelectElement,
    HtmlTextAreaElement, IntersectionObserver, IntersectionObserverEntry, IntersectionObserverInit,
    Window,
};

pub fn window() -> Result<Window, JsValue> {
    #[cfg(target_arch = "wasm32")]
    {
        web_sys::window().ok_or_else(|| JsValue::from_str("window is unavailable"))
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        Err(JsValue::NULL)
    }
}

pub fn document() -> Result<Document, JsValue> {
    window()?
        .document()
        .ok_or_else(|| JsValue::from_str("document is unavailable"))
}

pub fn by_id(id: &str) -> Option<Element> {
    document().ok()?.get_element_by_id(id)
}

pub fn html_by_id(id: &str) -> Option<HtmlElement> {
    by_id(id).and_then(|el| el.dyn_into::<HtmlElement>().ok())
}

pub fn input_by_id(id: &str) -> Option<HtmlInputElement> {
    by_id(id).and_then(|el| el.dyn_into::<HtmlInputElement>().ok())
}

pub fn select_by_id(id: &str) -> Option<HtmlSelectElement> {
    by_id(id).and_then(|el| el.dyn_into::<HtmlSelectElement>().ok())
}

pub fn textarea_by_id(id: &str) -> Option<HtmlTextAreaElement> {
    by_id(id).and_then(|el| el.dyn_into::<HtmlTextAreaElement>().ok())
}

pub fn qs(selector: &str) -> Option<Element> {
    document().ok()?.query_selector(selector).ok().flatten()
}

pub fn qsa(selector: &str) -> Vec<Element> {
    let Ok(doc) = document() else {
        return Vec::new();
    };
    let Ok(list) = doc.query_selector_all(selector) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(list.length() as usize);
    for i in 0..list.length() {
        if let Some(node) = list.item(i) {
            if let Ok(el) = node.dyn_into::<Element>() {
                out.push(el);
            }
        }
    }
    out
}

pub fn create_el(tag: &str, class_name: &str, text: Option<&str>) -> Result<HtmlElement, JsValue> {
    let doc = document()?;
    let node = doc.create_element(tag)?;
    if !class_name.is_empty() {
        node.set_class_name(class_name);
    }
    if let Some(t) = text {
        node.set_text_content(Some(t));
    }
    node.dyn_into::<HtmlElement>()
        .map_err(|_| JsValue::from_str("element is not HtmlElement"))
}

pub fn create_raw_el(tag: &str, class_name: &str, text: Option<&str>) -> Result<Element, JsValue> {
    let doc = document()?;
    let node = doc.create_element(tag)?;
    if !class_name.is_empty() {
        node.set_class_name(class_name);
    }
    if let Some(t) = text {
        node.set_text_content(Some(t));
    }
    Ok(node)
}

pub fn set_attr(el: &Element, name: &str, val: &str) {
    let _ = el.set_attribute(name, val);
}

pub fn set_title(title: &str) {
    if let Ok(doc) = document() {
        doc.set_title(title);
    }
}

pub fn add_listener<F>(target: &EventTarget, event_type: &str, handler: F)
where
    F: FnMut(Event) + 'static,
{
    let cb = Closure::wrap(Box::new(handler) as Box<dyn FnMut(Event)>);
    let _ = target.add_event_listener_with_callback(event_type, cb.as_ref().unchecked_ref());
    cb.forget();
}

pub fn open_blank(url: &str) {
    if let Ok(win) = window() {
        let _ = win.open_with_url_and_target_and_features(url, "_blank", "noopener,noreferrer");
    }
}

pub fn scroll_into_view_smooth(el: &Element) {
    let opts = js_sys::Object::new();
    let _ = js_sys::Reflect::set(&opts, &JsValue::from_str("behavior"), &JsValue::from_str("smooth"));
    if let Ok(func) = js_sys::Reflect::get(el, &JsValue::from_str("scrollIntoView")) {
        if let Ok(f) = func.dyn_into::<js_sys::Function>() {
            let _ = f.call1(el, &opts);
            return;
        }
    }
    el.scroll_into_view();
}

pub fn observe_sections<F>(ids: &[&str], mut on_intersect: F)
where
    F: FnMut(String) + 'static,
{
    let init = IntersectionObserverInit::new();
    init.set_root_margin("-25% 0px -60% 0px");
    init.set_threshold(&JsValue::from_f64(0.01));

    let cb = Closure::wrap(Box::new(move |entries: js_sys::Array| {
        for item in entries.iter() {
            if let Ok(entry) = item.dyn_into::<IntersectionObserverEntry>() {
                if entry.is_intersecting() {
                    let id = entry.target().id();
                    if !id.is_empty() {
                        on_intersect(id);
                        break;
                    }
                }
            }
        }
    }) as Box<dyn FnMut(js_sys::Array)>);

    if let Ok(observer) =
        IntersectionObserver::new_with_options(cb.as_ref().unchecked_ref(), &init)
    {
        for id in ids {
            if let Some(el) = by_id(id) {
                observer.observe(&el);
            }
        }
        cb.forget();
        std::mem::forget(observer);
    }
}

pub fn encode_uri_component(raw: &str) -> String {
    js_sys::encode_uri_component(raw)
        .as_string()
        .unwrap_or_default()
}
