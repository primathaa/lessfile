import "./vendor-bridge.js";
import init, { boot_admin_pengaturan } from "../wasm/lessfile_wasm.js";

await init();
boot_admin_pengaturan();
