# Chicken LessFille Solo — Web Application

Website for **Chicken LessFille Solo** built with a Rust workspace (`lessfile-core`, `lessfile-server`, `lessfile-sync`, `lessfile-wasm`), custom bilingual i18n (`Bahasa Indonesia` default / `English`), dynamic file/database loading, and GitHub Pages compatibility.

## Structure

- `Cargo.toml` — Rust workspace manifest covering all 4 crates
- `crates/lessfile-core` — Shared domain models, `.txt` parsers, RFC-4180 CSV parser/serializer, SHA-256 helper, WhatsApp formatter, code normalization, and bilingual dictionaries (`wasm32-unknown-unknown` compatible)
- `crates/lessfile-server` — Native Rust HTTP server (`axum` + `tokio` + `rusqlite`) serving static pages, `application/wasm`, `/material/*` code-paired images, and `/api/{site-data,business,branches,menu}`
- `crates/lessfile-sync` — Rust CLI syncing `data/*.txt` and `material/*.webp` from the parent/source directory with `--ci` fallback support
- `crates/lessfile-wasm` — `wasm32-unknown-unknown` WebAssembly crate (`wasm-bindgen --target web`)
- `index.html` — Storefront homepage (Astryx Design System: AI-generated hero banner, stock-synced menu with code-paired images, business profile, official branches, cart inspector, floating cart bar)
- `cart/index.html` — Cart & WhatsApp + transaction-recorded checkout page (`/cart`)
- `user/` — Customer portal pages (`riwayat.html` order history, `profil.html` customer profile, plus `index.html`, `katalog.html`, `keranjang.html`)
- `admin/` — Full Admin Panel (`#F5EEDD`, `#84B3CE`, `#16587B`, `Antropik` font): login (`index.html`), dashboard (`home.html`), products (`barang.html`), transactions/money (`uang.html`), shifts (`jam.html`), customers (`user.html`), settings (`pengaturan.html`), and audit log (`audit.html`)
- `assets/` — Admin CSS (`base.css`, `layout.css`, `components.css`), Admin/API JS modules, and local `Antropik` fonts
- `vendor/` — Bundled `chart.umd.min.js`, `flatpickr.min.js`, and `flatpickr.min.css`
- `scripts/google-apps-script/Code.gs` — Google Apps Script Web App backend bridging all 7 Google Sheets tabs (`AdminAuth`, `Products`, `Transactions`, `Schedules`, `Users`, `Settings`, `AuditLog`)
- `css/input.css` — Tailwind CSS v4 source + Astryx Design System (`@astryxdesign/core`) semantic tokens, Light/Dark modes (`[data-astryx-colors="Dark"]`), concentric radii, 4dp spacing, geometric typography, and motion tokens
- `css/style.css` — Precompiled production Tailwind CSS stylesheet (zero runtime JS)
- `js/` — Frontend ES modules
- `i18n/` — Custom translation dictionaries (`id.json`, `en.json`)
- `db/` — SQLite/SQL schema and migration (`schema.sql`, `migrations/001_initial_schema.sql`, DDL only)
- `scripts/sync-assets.sh` — Thin wrapper invoking `lessfile-sync`
- `.github/workflows/deploy.yml` — Automated GitHub Actions deployment to GitHub Pages on push to `main`

## Database Migration

Schema only (no seed/test data):

```bash
sqlite3 db/lessfille.db < db/migrations/001_initial_schema.sql
```

## Run Locally

By default, `lessfile-server` reads directly from `../Chicken LessFille Solo.txt`, `../lessfilemenu.txt`, and `../material/` (falling back to `./data` and `./material`), or from `db/lessfille.db` when populated.

```bash
cargo run -p lessfile-server
```

Open `http://localhost:8000` (homepage), `http://localhost:8000/cart` (cart), `http://localhost:8000/user/riwayat.html` (order history), and `http://localhost:8000/admin/` (admin panel).

Environment variables / CLI flags (optional):
- `LESSFILE_DATA_DIR` — Directory containing `Chicken LessFille Solo.txt` and `lessfilemenu.txt`
- `LESSFILE_MATERIAL_DIR` — Directory containing menu images named by menu code
- `LESSFILE_DB_PATH` — Path to SQLite database
- `LESSFILE_ROOT` / `--root` — Project root directory (defaults to current working directory)
- `HOST` / `--host` — Bind host (default `0.0.0.0`)
- `PORT` / `--port` — Server port (default `8000`)

## Testing & WASM Toolchain Setup

Run the full Rust workspace test suite:

```bash
cargo test --workspace
```

Check and build the WebAssembly crate:

```bash
rustup target add wasm32-unknown-unknown
cargo check -p lessfile-core --target wasm32-unknown-unknown
cargo build -p lessfile-wasm --target wasm32-unknown-unknown --release
```

Install `wasm-bindgen-cli` matching the exact `wasm-bindgen` version in `Cargo.lock` if generating `--target web` bindings:

```bash
WB_VER=$(python3 -c 'import tomllib; print(next(p["version"] for p in tomllib.load(open("Cargo.lock","rb"))["package"] if p["name"]=="wasm-bindgen"))')
cargo install --locked wasm-bindgen-cli --version "$WB_VER"
```

## Admin Panel & Google Sheets Setup

1. Open `/admin/` and sign in with default credentials:
   - **Email:** `admin@lessfille.com`
   - **Password:** `lessfille2026`
   *(Works out of the box using built-in `LocalSheetAdapter` seeded from `data/lessfilemenu.txt`.)*
2. To connect a live Google Spreadsheet:
   - Create a Google Sheet and open **Extensions → Apps Script**.
   - Paste the contents of [`scripts/google-apps-script/Code.gs`](scripts/google-apps-script/Code.gs).
   - Deploy as a **Web App** (Execute as: *Me*, Who has access: *Anyone*) and copy the Web App URL (`https://script.google.com/macros/s/.../exec`).
   - Open `/admin/pengaturan.html` → paste the Web App URL under **Koneksi API Google Sheets**, test connection, or set `API_BASE` permanently in `assets/js/config.js`.
   - Call `/init` (or click **Inisialisasi Sheet**) to auto-create the 7 sheets (`AdminAuth`, `Products`, `Transactions`, `Schedules`, `Users`, `Settings`, `AuditLog`).

## Deploy to GitHub Pages

1. Sync latest source files and menu images if updated:
   ```bash
   bash scripts/sync-assets.sh
   ```
   In CI environments without parent source files, pass `--ci` (or set `CI=true`) to validate committed `./data` and `./material` assets.
2. Push this directory to a GitHub repository.
3. In **Settings → Pages**, set Source to **GitHub Actions** (or **Deploy from a branch** `main`, `/ (root)`).
4. Both `https://<user>.github.io/<repo>/` and `https://<user>.github.io/<repo>/cart/` work out of the box on desktop and mobile devices.
