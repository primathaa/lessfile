import "../assets/js/vendor-bridge.js";
import init, { boot_home } from "../assets/wasm/lessfile_wasm.js";

await init();
await boot_home("./");
