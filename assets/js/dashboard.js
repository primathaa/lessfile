import "./vendor-bridge.js";
import init, { boot_admin_home } from "../wasm/lessfile_wasm.js";

await init();
boot_admin_home();
