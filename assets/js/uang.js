import "./vendor-bridge.js";
import init, { boot_admin_uang } from "../wasm/lessfile_wasm.js";

await init();
boot_admin_uang();
