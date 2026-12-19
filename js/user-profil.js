import "../assets/js/vendor-bridge.js";
import init, { boot_user_profil } from "../assets/wasm/lessfile_wasm.js";

await init();
await boot_user_profil("../");
