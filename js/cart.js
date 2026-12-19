import "../assets/js/vendor-bridge.js";
import init, { boot_cart } from "../assets/wasm/lessfile_wasm.js";

await init();
await boot_cart("../");
