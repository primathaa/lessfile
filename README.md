# Chicken LessFille Solo — Web Application

Website for **Chicken LessFille Solo** built with minimal dependencies, custom bilingual i18n (`Bahasa Indonesia` default / `English`), dynamic file/database loading, and GitHub Pages compatibility.

## Structure

- `index.html` — Storefront homepage (Astryx Design System: AI-generated hero banner, stock-synced menu with code-paired images, business profile, official branches, cart inspector, floating cart bar)
- `cart/index.html` — Cart & WhatsApp + transaction-recorded checkout page (`/cart`)
- `user/` — Customer portal pages (`riwayat.html` order history, `profil.html` customer profile, plus `index.html`, `katalog.html`, `keranjang.html`)
- `admin/` — Full Admin Panel (`#F5EEDD`, `#84B3CE`, `#16587B`, `Antropik` font): login (`index.html`), dashboard (`home.html`), products (`barang.html`), transactions/money (`uang.html`), shifts (`jam.html`), customers (`user.html`), settings (`pengaturan.html`), and audit log (`audit.html`)
- `assets/` — Admin CSS (`base.css`, `layout.css`, `components.css`), Admin/API JS modules (`api.js`, `auth.js`, `admin-shell.js`, `dashboard.js`, `barang.js`, `uang.js`, `jam.js`, `user.js`, `pengaturan.js`, `audit.js`, `toast.js`, `config.js`), and local `Antropik` fonts
- `vendor/` — Bundled `chart.umd.min.js`, `flatpickr.min.js`, and `flatpickr.min.css`
- `scripts/google-apps-script/Code.gs` — Google Apps Script Web App backend bridging all 7 Google Sheets tabs (`AdminAuth`, `Products`, `Transactions`, `Schedules`, `Users`, `Settings`, `AuditLog`)
- `css/input.css` — Tailwind CSS v4 source + Astryx Design System (`@astryxdesign/core`) semantic tokens, Light/Dark modes (`[data-astryx-colors="Dark"]`), concentric radii, 4dp spacing, geometric typography, and motion tokens
- `css/style.css` — Precompiled production Tailwind CSS stylesheet (zero runtime JS)
- `js/` — Native ES modules (`i18n.js`, `parser.js`, `data-loader.js`, `cart-store.js`, `customer-bridge.js`, `home.js`, `cart.js`, `user-riwayat.js`, `user-profil.js`)
- `i18n/` — Custom translation dictionaries (`id.json`, `en.json`)
- `db/` — SQLite/SQL schema and migration (`schema.sql`, `migrations/001_initial_schema.sql`, DDL only)
- `server.py` — Minimal Python backend (uses Flask if installed, otherwise Python stdlib)
- `assets/hero-banner.jpg` — AI-generated hero banner image
- `scripts/sync-assets.sh` — Copies source `.txt` files and `material/*.webp` images for static GitHub Pages builds
- `.github/workflows/deploy.yml` — Automated GitHub Actions deployment to GitHub Pages on push to `main`

## Database Migration

Schema only (no seed/test data):

```bash
sqlite3 db/lessfille.db < db/migrations/001_initial_schema.sql
```

## Run Locally

By default, `server.py` reads directly from `../Chicken LessFille Solo.txt`, `../lessfilemenu.txt`, and `../material/` (falling back to `./data` and `./material`), or from `db/lessfille.db` when populated.

```bash
python3 server.py
```

Optional Flask install:

```bash
pip install -r requirements.txt
python3 server.py
```

Open `http://localhost:8000` (homepage), `http://localhost:8000/cart` (cart), `http://localhost:8000/user/riwayat.html` (order history), and `http://localhost:8000/admin/` (admin panel).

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

Environment variables (optional):
- `LESSFILE_DATA_DIR` — Directory containing `Chicken LessFille Solo.txt` and `lessfilemenu.txt`
- `LESSFILE_MATERIAL_DIR` — Directory containing menu images named by menu code
- `LESSFILE_DB_PATH` — Path to SQLite database
- `PORT` — Server port (default `8000`)

## Deploy to GitHub Pages

1. Sync latest source files and menu images if updated:
   ```bash
   bash scripts/sync-assets.sh
   ```
2. Push this directory to a GitHub repository.
3. In **Settings → Pages**, set Source to **Deploy from a branch** (`main`, `/ (root)`).
4. Both `https://<user>.github.io/<repo>/` and `https://<user>.github.io/<repo>/cart/` work out of the box on desktop and mobile devices.
