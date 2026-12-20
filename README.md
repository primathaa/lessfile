# Chicken LessFille Solo

Web ordering & operations app for **Chicken LessFille Solo** (boneless fried chicken, Solo Raya).
Customers browse the menu, order via a server-verified WhatsApp checkout, and track orders.
Staff manage products, money, shifts, members, announcements and vouchers in an admin panel.

- **Live:** <https://primathaa.github.io/lessfile/>
- **Admin:** `/lessfile/admin/` (not linked from the storefront, `noindex`)
- **Languages:** Bahasa Indonesia (default) / English
- **Theme:** Astryx design system, Light / Dark

## Architecture

```
Browser (GitHub Pages, static SPA)  ──POST JSON──▶  Google Apps Script Web App  ──▶  Google Sheets (8 tabs)
        app/  React + TS + Vite                      scripts/google-apps-script/Code.gs
```

- `app/` — React 19, TypeScript (strict), Vite, Tailwind CSS v4, React Router (`basename /lessfile/`).
  Two entries: storefront (`index.html`) and admin (`admin/index.html`).
- `scripts/google-apps-script/Code.gs` — backend. All pricing, stock, voucher and permission
  checks run server-side; the browser is never trusted for totals.
- `data/` — official menu and business profile (`lessfilemenu.txt`, `Chicken LessFille Solo.txt`).
  The storefront parses these at runtime, then overlays live price/stock from `/products`.
- `material/` — menu images named by 4-digit menu code (`0047.webp`).
- `brand/` — official logo and the AI-generated hero banner.
- `tests/backend/` — Code.gs test suite (Node `vm` harness with mocked Apps Script services).

Sheets: `AdminAuth`, `Products`, `Transactions`, `Schedules`, `Users`, `Announcements`,
`Settings`, `AuditLog`.

Security model: HMAC-signed session tokens, salted PBKDF2 password hashes, login and lookup rate
limiting, `owner` / `staff` roles, idempotent checkout, formula-safe sheet writes, strict CSP
(`script-src 'self'`, `font-src 'self'`). Admin sessions live in `sessionStorage` only, with a
30-minute idle logout. There is **no** local fallback if the API fails.

## Local development

Requires Node.js 22+.

```bash
cd app
cp .env.example .env.local     # set VITE_API_URL to your Apps Script Web App URL
npm ci
npm run dev                    # http://localhost:5173/lessfile/
```

`npm run dev` and `npm run build` first run `copy-assets`, which copies `data/`, `material/`,
`brand/` and the self-hosted font into `app/public/`.

| Command | Purpose |
|---|---|
| `npm run lint` | ESLint (forbids `dangerouslySetInnerHTML`) |
| `npm run typecheck` | `tsc -b`, strict |
| `npm test` | Vitest: parser, i18n parity, CSV, API/SWR/cart, WCAG contrast |
| `npm run test:e2e` | Playwright smoke against the real `Code.gs` (headless Chrome) |
| `npm run test:qa` | 17 routes × 9 viewports matrix + security/accessibility checks |
| `npm run build` | Production build to `app/dist` |

Backend tests, from the repo root:

```bash
node --test tests/backend/*.test.mjs
```

The E2E suites use a locally installed Chrome at `/usr/bin/google-chrome`.

## Backend setup (Google Apps Script)

Secrets and the first admin are created **manually by the owner** in the Apps Script editor.
They are never stored in this repository.

1. Create a Google Spreadsheet and open **Extensions → Apps Script**.
2. Paste [`scripts/google-apps-script/Code.gs`](scripts/google-apps-script/Code.gs) and save.
3. Run `setupSecrets()` once (generates `TOKEN_SECRET` in Script Properties).
4. Run `migrateSchemas()` to create or upgrade the 8 sheets (idempotent).
5. Create the first owner by running `setupInitialAdmin("<email>", "<password>", "<name>")` from the
   editor with a strong password of your choice (8–128 characters). It refuses to run if an admin
   already exists. To rotate a password later, use `resetAdminPassword("<email>", "<new password>")`.
6. **Deploy → New deployment → Web app** (Execute as: *Me*, Access: *Anyone*). To change code later
   use **Manage deployments → Edit → New version** so the `/exec` URL stays the same.
7. Import the catalog: generate the CSV and upload it in **Admin → Barang → Impor CSV**.

   ```bash
   node scripts/generate-products-csv.mjs > products-46.csv
   ```

Set that Web App URL as `VITE_API_URL` (see below).

## Deploy (GitHub Pages)

Pushing to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):
`npm ci` → audit → lint → typecheck → backend tests → unit tests → build → deploy `app/dist`.
Any failing step blocks the deploy. No Rust toolchain is involved.

- In **Settings → Pages**, set **Source** to **GitHub Actions**.
- The API URL is public (it is baked into the bundle). To point at a different deployment, set the
  repository variable `VITE_API_URL` under **Settings → Secrets and variables → Actions → Variables**.
- Deep links (`/lessfile/admin/barang`, `/lessfile/akun/riwayat`, …) work through
  `404.html` + `404-init.js`, which restore the original path before the router mounts.

## Rollback

Frontend and backend must be rolled back **together**; the old frontend does not speak the v2 API.

- **Backend:** Apps Script → **Manage deployments → Edit** → choose the previous version → **Deploy**.
- **Frontend:** the last pre-v2 state is tagged `pre-v2`. Revert the cleanup and deploy commits, or
  redeploy that tag.

Details and the cutover checklist: [`docs/05-LAPORAN-QA-CUTOVER-RUNBOOK.md`](docs/05-LAPORAN-QA-CUTOVER-RUNBOOK.md).

## Repository layout

```
app/                  React SPA (src/, tests/, scripts/copy-assets.mjs)
brand/                Logo + hero banner source assets
data/                 Official menu + business profile text files
material/             Menu images by menu code
scripts/              Code.gs backend, products CSV generator
tests/backend/        Apps Script backend tests
docs/                 Audit, PRD, QA plan, runbook
.github/workflows/    CI/CD to GitHub Pages
```
