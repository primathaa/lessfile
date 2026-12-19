use js_sys::Function;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

#[wasm_bindgen(js_namespace = __lessfileBridge)]
extern "C" {
    #[wasm_bindgen(js_name = copyToClipboard)]
    fn js_copy_to_clipboard(text: &str) -> js_sys::Promise;

    #[wasm_bindgen(js_name = downloadTextFile)]
    fn js_download_text_file(filename: &str, content: &str, mime_type: &str);

    #[wasm_bindgen(js_name = renderBarChart)]
    fn js_render_bar_chart(canvas_id: &str, config_json: &str);

    #[wasm_bindgen(js_name = renderPieChart)]
    fn js_render_pie_chart(canvas_id: &str, config_json: &str);

    #[wasm_bindgen(js_name = destroyChart)]
    fn js_destroy_chart(canvas_id: &str);

    #[wasm_bindgen(js_name = initDatePicker)]
    fn js_init_date_picker(selector: &str, options_json: &str, on_change_cb: &Function);

    #[wasm_bindgen(js_name = setDatePickerValue)]
    fn js_set_date_picker_value(selector: &str, iso_date: &str);

    #[wasm_bindgen(js_name = clearDatePicker)]
    fn js_clear_date_picker(selector: &str);
}

pub async fn copy_to_clipboard(text: &str) -> bool {
    let promise = js_copy_to_clipboard(text);
    match JsFuture::from(promise).await {
        Ok(val) => val.as_bool().unwrap_or(false),
        Err(_) => false,
    }
}

#[allow(dead_code)]
pub fn download_text_file(filename: &str, content: &str, mime_type: &str) {
    js_download_text_file(filename, content, mime_type);
}

#[allow(dead_code)]
pub fn render_bar_chart(canvas_id: &str, config_json: &str) {
    js_render_bar_chart(canvas_id, config_json);
}

#[allow(dead_code)]
pub fn render_pie_chart(canvas_id: &str, config_json: &str) {
    js_render_pie_chart(canvas_id, config_json);
}

#[allow(dead_code)]
pub fn destroy_chart(canvas_id: &str) {
    js_destroy_chart(canvas_id);
}

#[allow(dead_code)]
pub fn init_date_picker(selector: &str, options_json: &str, on_change_cb: &Function) {
    js_init_date_picker(selector, options_json, on_change_cb);
}

#[allow(dead_code)]
pub fn set_date_picker_value(selector: &str, iso_date: &str) {
    js_set_date_picker_value(selector, iso_date);
}

#[allow(dead_code)]
pub fn clear_date_picker(selector: &str) {
    js_clear_date_picker(selector);
}
