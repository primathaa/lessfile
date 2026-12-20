# PRD — Chicken LessFille Solo (Storefront + Admin SPA)

**Versi:** 2.0 (target arsitektur & desain)
**Tanggal:** 20 Desember 2026
**Status:** Final untuk eksekusi bertahap (Phase 1–3)
**Dokumen terkait:** [01-AUDIT-GAP-ANALYSIS.md](./01-AUDIT-GAP-ANALYSIS.md) · [03-RENCANA-EKSEKUSI-QA.md](./03-RENCANA-EKSEKUSI-QA.md) · [04-PROMPT-EKSEKUSI-TEKNIS.md](./04-PROMPT-EKSEKUSI-TEKNIS.md)

---

## 1. Ringkasan Produk & Tujuan Bisnis

### 1.1 Produk

Chicken LessFille Solo adalah aplikasi web dwibahasa (Bahasa Indonesia / English) untuk:

- **Storefront pelanggan:** katalog menu ayam boneless beserta varian rasa, upgrade paket (+Rp 4.000), add-on & saus, keranjang harga live, voucher, checkout via WhatsApp, pelacakan pesanan, dan portal member (profil, alamat tersimpan, riwayat pesanan).
- **Back-office admin:** 8 modul pengelolaan operasional di atas Google Sheets: Dashboard, Barang, Uang & Transaksi, Jam & Shift, Manajemen User, Pengumuman & Voucher, Pengaturan, dan Audit Log.

### 1.2 Masalah yang Diselesaikan

| Masalah | Dampak | Solusi target |
|---------|--------|---------------|
| Backend tidak memverifikasi harga, diskon, stok, dan mengizinkan akses data sensitif | Fraud, kerugian finansial, kebocoran PII | Server-authoritative pricing/stock/voucher, sesi tersigner, endpoint terotorisasi, lock, sanitasi |
| UI terbelah (Astryx vs admin legacy), responsif rusak di banyak breakpoint, voucher tidak sinkron | Konversi turun, kepercayaan turun, pesanan tidak tercatat | Satu design system Astryx, SPA responsif teruji 9 breakpoint, satu store keranjang & voucher, checkout anti-fallback |
| Rust/WASM 2,4 MB + 9 halaman admin multi-page + legacy JS | Pemuatan lambat, maintenance mahal | SPA React + TS + Vite + Tailwind v4, hapus legacy setelah cutover |

### 1.3 Tujuan Bisnis & Metrik Keberhasilan

| Tujuan | Metrik | Target |
|--------|--------|--------|
| Keamanan data pelanggan & keuangan | Temuan Critical/High terbuka | **0** pada gate Phase 3 |
| Akurasi pesanan | Pesanan dengan total/tipe/status tidak sesuai aturan server | **0%** (server menolak input menyimpang) |
| Akurasi stok | Stok negatif / lost update saat checkout bersamaan | **0** |
| Pengalaman mobile | Horizontal overflow halaman & komponen di 9 breakpoint | **0px** |
| Aksesibilitas & kenyamanan sentuh | Target sentuh <40px; input <16px di mobile | **0** |
| Kecepatan storefront | LCP (mobile 4G tersimulasi) / CLS / initial JS+CSS | **≤2,5 dtk / ≤0,1 / ≤220 KB gzip** |
| Kualitas rilis | Lighthouse Performance/Accessibility/Best Practices/SEO storefront | **≥90** (Accessibility ≥95) |
| Efisiensi admin | Auto-refresh saat tab tersembunyi | **0 request** |
| Kebersihan produk | Copy placeholder ("Astryx Ordering", "BUKA NOW", "...", "0") | **0** |
| i18n | Selisih key ID vs EN | **0** (dites di CI) |

### 1.4 Prinsip Produk

1. **Server adalah sumber kebenaran** untuk harga, diskon, stok, status pesanan, dan sesi.
2. **Tidak ada kegagalan senyap**: setiap kegagalan jaringan/auth tampil sebagai error yang dapat dicoba ulang; tidak pernah jatuh ke penyimpanan lokal.
3. **Satu brand, satu sistem desain**: storefront dan admin memakai token, font, ikon, dan tema Light/Dark yang sama.
4. **Mobile-first, terukur**: keputusan layout diverifikasi lewat pengukuran otomatis, bukan perkiraan visual.
5. **Sederhana untuk operasional warung**: tetap Google Sheets + Apps Script (tanpa server tambahan), dengan pengamanan yang tepat untuk skala kecil–menengah.

---

## 2. Pengguna & User Journey

### 2.1 Persona

| Persona | Kebutuhan utama | Perangkat dominan |
|---------|-----------------|-------------------|
| **Pelanggan** (Gen-Z/mahasiswa/keluarga Solo) | Lihat menu cepat, pilih varian & upgrade, tahu total pasti, pesan via WhatsApp tanpa ribet | Ponsel 320–430px, sesekali desktop |
| **Member** | Simpan alamat, lihat riwayat, klaim voucher personal | Ponsel |
| **Admin/Owner warung** | Update stok/harga, catat kas masuk/keluar, atur shift, kelola promo/user, cek audit | Ponsel & tablet di outlet, laptop di rumah |
| **Staf shift** | Lihat jadwal, update status pesanan | Ponsel/tablet |

### 2.2 Journey Utama

**A. Pelanggan memesan (guest)**
`/` → jelajah kategori / cari menu → pilih varian (Original/Spicy) → opsional toggle "Upgrade Paket (+Rp 4.000)" → tambah ke keranjang → buka quick cart/drawer/bottom sheet → (opsional) masukkan kode voucher → isi nama, nomor HP, email opsional, cabang, tipe (Dine-In/Take-Away), catatan → klik "Checkout via WhatsApp" → `POST /transactions` → server hitung ulang & kembalikan ID + total kanonik → tampilkan status sukses → buka WhatsApp dengan pesan berisi ID, item, subtotal, diskon, total → (opsional) lacak pesanan di `/lacak-pesanan` dengan ID + email/HP.

**B. Pelanggan gagal checkout**
Jika jaringan/server gagal: tidak ada pembukaan WhatsApp; tampilkan error inline + tombol "Coba Lagi" yang memakai `client_order_id` sama; keranjang tetap utuh.

**C. Member**
`/akun/daftar` (min 8 karakter) → login → `/akun` profil & alamat tersimpan → voucher personal muncul di panel notifikasi → checkout otomatis memakai email sesi → `/akun/riwayat` menampilkan pesanan dari `GET /transactions/my` → logout.

**D. Admin**
`/admin` → login split Astryx → EmptyState sukses → `/admin/dashboard` (KPI skeleton → data, auto-refresh 60 dtk hanya saat tab aktif) → kelola Barang/Uang/Jam/User/Pengumuman/Pengaturan/Audit → idle 30 menit atau logout → `POST /auth/logout` (audit + revoke) → kembali ke `/admin`.

---

## 3. Ruang Lingkup

### 3.1 In Scope

- Migrasi penuh frontend ke **React + TypeScript + Vite + Tailwind CSS v4** sebagai SPA statis kompatibel GitHub Pages, base path `/lessfile/`.
- Hardening `scripts/google-apps-script/Code.gs` dan tetap memakai **8 tab Google Sheets**: `AdminAuth`, `Products`, `Transactions`, `Schedules`, `Users`, `Announcements`, `Settings`, `AuditLog`.
- Satu URL backend target: `https://script.google.com/macros/s/AKfycbwGMGC7AeHJ4wJCiknENoNW3SmXdMpHrJl2f0MKFARIXccekHgBrfZdAhV7zinK50muGw/exec` (dikonfigurasi via `VITE_API_URL`).
- Design system Astryx terpadu: Bloodwine `#780115`, Sunflare `#F7B638`, Plus Jakarta Sans, Lucide, Light/Dark.
- Storefront lengkap (katalog, varian, upgrade, cart/voucher sinkron, checkout WhatsApp anti-fallback, lacak pesanan, portal member).
- 8 modul admin lengkap + login split + audit log + CSV import/export + kalender shift + chart.
- Dwibahasa ID/EN; tetap memuat `data/lessfilemenu.txt`, `data/Chicken LessFille Solo.txt`, `material/*.webp`.
- SWR cache, in-flight coalescing, optimistic update, exponential backoff retry, FIFO rate limiter 1 req/detik ke `script.google.com`.
- CI/CD baru, unit/integration/E2E test, dokumentasi bersih tanpa kredensial default.

### 3.2 Out of Scope

- Payment gateway / pembayaran online (checkout tetap handoff ke WhatsApp).
- OAuth / SSO / sign-up publik admin (admin dibuat manual oleh pemilik lewat Apps Script).
- Aplikasi native iOS/Android, push notification.
- Database di luar Google Sheets; server tambahan (VPS/Cloudflare Worker) pada rilis ini.
- Pengiriman otomatis ke WhatsApp Business API (tetap `wa.me`).
- Multi-cabang dengan isolasi data per cabang (data `branch` tetap informasional).
- Sistem kasir/printing struk.

### 3.3 Asumsi & Batasan

- Skala operasional kecil–menengah; Spreadsheet tetap menjadi backend (batas kuota & latensi Apps Script diterima, dimitigasi dengan cache, limiter, dan lock).
- Apps Script `ContentService` selalu mengembalikan HTTP 200; kode status aplikasi ada di field `code` pada body JSON.
- CacheService maksimum TTL 21.600 detik (6 jam); sesi admin 2 jam, member 6 jam.
- `CacheService` dapat mengeluarkan entri lebih awal saat memori penuh; sesi yang hilang dianggap tidak valid (fail-closed → login ulang).
- GitHub Pages tidak dapat mengatur header HTTP kustom; kontrol keamanan mengandalkan meta CSP, arsitektur tanpa `dangerouslySetInnerHTML`, `noindex` pada shell admin, dan validasi server.
- Voucher personal (`audience="specific"`) hanya dapat diklaim oleh member yang login dengan email target.

---

## 4. Arsitektur Sistem & Data Flow

### 4.1 Diagram Arsitektur Target

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Browser (GitHub Pages, base /lessfile/)                             │
│                                                                      │
│  Storefront shell (/lessfile/)          Admin shell (/lessfile/admin/)│
│  └─ React + TS + Vite + Tailwind v4     └─ React + TS (noindex)      │
│     ├─ Astryx tokens Light/Dark            ├─ Login Split (Astryx)   │
│     ├─ Catalog / Cart / Checkout / Akun    ├─ 8 modul (lazy chunks)  │
│     └─ i18n ID/EN + Lucide                 └─ Chart.js v4            │
│                                                                      │
│  Shared: src/lib/api (FIFO limiter, SWR, coalescing, retry, timeout) │
│          src/features/cart (satu store), src/components/ui            │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ POST JSON (text/plain; no preflight)
                                │ { endpoint, method, token?, body }
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Google Apps Script Web App — Code.gs (URL target)                   │
│  ├─ Router endpoint + envelope { ok, code, ... }                     │
│  ├─ Auth: HMAC token + CacheService session + TTL + revoke           │
│  ├─ Rate limit login (CacheService) · LockService untuk semua write  │
│  ├─ Password salted SHA-256 · sanitizeCell · validasi input          │
│  ├─ Pricing/stock/voucher engine (server-authoritative)              │
│  └─ ScriptProperties: TOKEN_SECRET (tidak pernah dikirim ke client)  │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ SpreadsheetApp (LockService)
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Google Sheets — 8 tab                                                │
│  AdminAuth · Products · Transactions · Schedules · Users ·            │
│  Announcements · Settings · AuditLog                                  │
└──────────────────────────────────────────────────────────────────────┘
Static assets (GitHub Pages): data/*.txt, material/*.webp, i18n/*.json,
font Plus Jakarta Sans (self-hosted woff2)
```

### 4.2 Struktur Repositori Target (usulan)

```text
projek/
├─ app/                              # SPA React + TS + Vite
│  ├─ index.html                     # storefront entry (indexable)
│  ├─ admin/index.html               # admin entry (meta noindex)
│  ├─ public/
│  │  ├─ 404.html                    # SPA fallback GitHub Pages (script eksternal)
│  │  ├─ robots.txt
│  │  ├─ data/lessfilemenu.txt       # disinkronkan dari ../data
│  │  ├─ data/Chicken LessFille Solo.txt
│  │  ├─ material/*.webp             # disinkronkan dari ../material
│  │  └─ fonts/plus-jakarta-sans/*
│  ├─ src/
│  │  ├─ main.tsx / admin.tsx
│  │  ├─ app/ (router, providers, guards)
│  │  ├─ styles/ (tokens.css, base.css, utilities)
│  │  ├─ components/ui/ (Button, Input, Sheet, Toast, Skeleton, ...)
│  │  ├─ features/storefront/ (catalog, cart, checkout, account, lookup)
│  │  ├─ features/admin/ (dashboard, products, transactions, shifts,
│  │  │                     users, announcements, settings, audit)
│  │  ├─ lib/ (api client, swr cache, limiter, i18n, format, csv, menu-parser, wa)
│  │  └─ i18n/ (id.json, en.json)
│  ├─ tests/ (vitest, playwright)
│  ├─ vite.config.ts
│  └─ package.json
├─ scripts/google-apps-script/Code.gs
├─ docs/ (dokumen ini)
├─ data/ + material/                 # sumber aset (disalin ke app/public via script)
└─ .github/workflows/deploy.yml      # npm ci, test, build, deploy app/dist
```

> Selama masa transisi, folder legacy (`crates/`, `assets/wasm/`, `admin/*.html`, `css/`, `assets/`, `user/`, `cart/`, `index.html`, `vendor/`) tetap ada sampai cutover Phase 2/3, lalu dihapus dalam satu commit terpisah setelah parity & rollback window terverifikasi.

### 4.3 Alur Data Kunci

1. **Boot storefront:** muat shell + token/font → tampilkan katalog dari bundel `data/lessfilemenu.txt` (cepat, LCP baik) → panggil `GET /products` dan `GET /settings` (SWR) → overlay harga/stok/status dari server per kode 4 digit; jika gagal, tampilkan banner offline dan nonaktifkan checkout (harga bundel hanya untuk tampilan).
2. **Boot admin:** cek token sesi di `sessionStorage` → `GET /auth/session` → jika 401 tampilkan login (tanpa fallback) → setelah login, muat data modul secara lazy dan SWR.
3. **Checkout:** client menyusun payload item (`code`, `qty`, `upgrade`), `voucher_code`, data pelanggan, `client_order_id` UUID → `POST /transactions` → server memvalidasi & menulis dalam lock → respons kanonik → UI menampilkan sukses dan membangun pesan WhatsApp dari respons kanonik.
4. **Mutasi admin:** optimistic update cache → panggil endpoint → sukses: commit + invalidasi resource terkait; gagal: rollback + toast error di bawah topbar.
5. **Logout/idle:** panggil `POST /auth/logout` (audit + revoke) → hapus `sessionStorage`/cache memori → redirect `/admin`.

### 4.4 Strategi Rilis & Kompatibilitas

- Produksi lama (frontend WASM + `Code.gs` lama) tetap berjalan selama Phase 1–2.
- Phase 1 mengerjakan `Code.gs` v2 di repo + **deployment Apps Script staging** (URL deployment terpisah) dengan salinan spreadsheet uji. URL produksi tidak diubah sampai gate cutover.
- Phase 2 membangun SPA terhadap URL staging via `.env` (`VITE_API_URL`), di-preview di branch/Pages preview atau server lokal.
- **Cutover serentak** di akhir Phase 3: perbarui deployment Apps Script produksi ke versi v2 (URL target tetap) → deploy SPA ke GitHub Pages dengan `VITE_API_URL` URL target → smoke test → monitor. Rollback: kembalikan deployment Apps Script ke versi sebelumnya dan GitHub Pages ke commit/tag sebelumnya (tag `pre-v2` dibuat sebelum cutover).

---

## 5. Model Data & Aturan Bisnis

### 5.1 Google Sheets — 8 Tab

#### 1) `AdminAuth`
Kolom: `id | email | name | password_hash | role | updated_at`
- `password_hash` format baru: `sha256$<saltHex>$<hashHex>` (salt acak ≥16 byte per akun). Hash lama 64-hex tanpa salt diverifikasi sekali lalu di-rehash saat login berhasil.
- `role`: `owner` (default admin pertama) atau `staff`. `owner` diperlukan untuk `/backup`.
- **Tidak ada auto-seed.** Admin pertama dibuat lewat fungsi manual `setupInitialAdmin(email, password, name)` di editor Apps Script.
- Respons API tidak pernah memuat `password_hash`.

#### 2) `Products`
Kolom tetap: `id | code | name | category | variant | price | stock | status | updated_at`
- `code`: string 4 digit unik (`0001`–`0046` dst); input 1–5 digit dinormalisasi numerik (`String(parseInt(clean, 10)).padStart(4, "0")`, mis. `00046` → `0046`, `47` → `0047`).
- `price`: integer Rupiah ≥0; `stock`: integer ≥0; `status`: `Aktif` | `Nonaktif`.
- `variant`: label varian (mis. `Original`, `Spicy`, kosong untuk item tunggal).
- Katalog awal: 46 item dari `data/lessfilemenu.txt` (kode, nama, kategori, varian, harga) diimpor sekali ke sheet melalui CSV/seed; `stock` diisi pemilik.
- Upgrade paket tidak menjadi baris produk terpisah: eligibilitas = `category` cocok `/^chicken burger/i` (kategori dengan catatan "Upgrade ke Paket (+4K)" di `data/lessfilemenu.txt`); biaya tetap server `UPGRADE_PRICE_IDR = 4000`.

#### 3) `Transactions`
Kolom lama dipertahankan urutannya, lalu **tambah kolom baru di belakang** (migrasi aditif otomatis `migrateSchemas()`):
`id | timestamp | user_name | user_email | description | category | type | amount | status | branch | user_phone | subtotal | discount_idr | voucher_code | items_json | stock_restored`
- `type`: `IN` (penjualan/pemasukan) | `OUT` (pengeluaran). Checkout pelanggan **selalu** `IN`.
- `status`: `Proses` | `Selesai` | `Batal`. Checkout pelanggan **selalu** `Proses`.
- `amount` = total final setelah diskon (integer Rupiah). `subtotal` = sebelum diskon. Untuk transaksi manual non-pesanan: `subtotal = amount`, `discount_idr = 0`, `items_json = ""`.
- `items_json` = snapshot kanonik:
  `[{"code":"0047","name":"Brown Melt Burger","variant":"","qty":2,"unit_price":26000,"upgrade":true,"upgrade_price":4000,"line_total":60000}]`
- `user_phone` disimpan ternormalisasi (digit, awalan `0`) untuk lookup.
- `stock_restored`: `"true"`/`""` — mencegah pengembalian stok ganda saat pembatalan.
- `id`: `TX-<yymmddHHmmss>-<4 acak>` (unik, tidak hanya 6 digit timestamp).
- Status order pelanggan hanya boleh berpindah: `Proses → Selesai` atau `Proses → Batal`; `Batal` mengembalikan stok item sekali (jika `type=IN` dan `items_json` tidak kosong); `Selesai`/`Batal` final.

#### 4) `Schedules`
Kolom tetap: `id | date | shift | start_time | end_time | duration_hours | staff | branch | active`
- `id`: `SHF-<timestamp>-<acak>`; `date` `YYYY-MM-DD`; `start_time`/`end_time` `HH:mm` (end > start pada hari yang sama); `duration_hours` dihitung server (1 desimal); `active` boolean; timezone acuan `Asia/Jakarta`.

#### 5) `Users`
Kolom tetap: `id | name | email | username | password_hash | phone | address | saved_addresses | branch | status | last_login`
- `email` & `username` unik (case-insensitive); `password_hash` salted seperti admin.
- `saved_addresses`: JSON string array `[{id,label,recipient,phone,address,branch,is_default}]` (maks 10 alamat).
- `status`: `Aktif` | `Blocked`. User `Blocked` ditolak saat login dan saat verifikasi sesi member.
- Registrasi tidak pernah menimpa baris yang sudah ada; `POST /users` publik dihapus.
- Registrasi membuat pengumuman+ voucher `WELCOME5K` (audience `specific`, target email user) satu kali, di dalam lock.

#### 6) `Announcements`
Kolom tetap: `id | title | message | category | audience | target_emails | voucher_code | discount_type | discount_value | min_order | expires_at | active | created_at | created_by`
- `audience`: `all` | `specific`; `target_emails` = daftar email dipisahkan koma (lowercase, maks 500, tervalidasi).
- `voucher_code`: uppercase alfanumerik 3–24 karakter (kosong = tanpa voucher). Keunikan: untuk `audience="all"`, kode harus unik di antara pengumuman aktif; untuk `audience="specific"`, kode yang sama boleh dipakai untuk target email berbeda (mis. `WELCOME5K` hasil registrasi), tetapi satu email target tidak boleh memiliki lebih dari satu pengumuman aktif dengan kode yang sama.
- `discount_type`: `fixed` (Rupiah) | `percent` (1–100); `discount_value` integer > 0; `min_order` integer ≥0; `expires_at` `YYYY-MM-DD` atau kosong.
- `active`: boolean.
- Endpoint publik hanya mengembalikan field aman & baris yang eligible untuk pemanggil.

#### 7) `Settings`
Kolom `key | value`. Key yang diizinkan:

| Key | Publik? | Default | Validasi |
|-----|---------|---------|----------|
| `store_name` | ✅ | `Chicken LessFille Solo` | 1–80 karakter |
| `maintenance_mode` | ✅ | `false` | `"true"`/`"false"` |
| `maintenance_message` | ✅ | `Situs sedang dalam pemeliharaan...` | 1–300 karakter |
| `whatsapp_admin` | ✅ | `6285641037428` (dari `0856-4103-7428`) | digit/`+`, 9–15 digit |
| `open_hours` | ✅ | `10:00–22:00` | 1–100 karakter |
| `notif_new_tx` | ❌ | `true` | boolean string |
| `notif_low_stock` | ❌ | `true` | boolean string |
| `low_stock_threshold` | ❌ | `10` | integer 0–1000 |
| `notif_shift` | ❌ | `true` | boolean string |

#### 8) `AuditLog`
Kolom tetap: `id | timestamp | admin | action | target | status | details`
- Ditulis **hanya oleh server**; maksimal 500 entri terbaru.
- Aksi minimal: `LOGIN`, `LOGOUT`, `CREATE`, `UPDATE`, `DELETE`, `IMPORT`, `STATUS`, `SETTINGS`, `BACKUP`, `PASSWORD_CHANGE`, `ORDER_CREATE`.
- `details` dibersihkan dari data sensitif (tidak pernah password/token/hash).

### 5.2 ScriptProperties (Apps Script)

| Key | Isi | Dibuat oleh |
|-----|-----|-------------|
| `TOKEN_SECRET` | 64 hex char acak (32 byte) untuk HMAC token sesi | `setupInitialAdmin()` / `setupSecrets()` |
| `SCHEMA_VERSION` | Versi skema saat ini (mis. `2`) | `migrateSchemas()` |

Tidak ada rahasia di source code, `README.md`, atau respons API. Jika `TOKEN_SECRET` belum ada, semua verifikasi sesi gagal tertutup (401) dan fungsi setup memberi pesan jelas.

### 5.3 Aturan Bisnis Kanonik

1. **Kode menu:** normalisasi `trim` → hapus spasi → validasi `/^\d{1,5}$/` → normalisasi numerik `String(parseInt(clean, 10)).padStart(4, "0")` (mis. `47` → `0047`, `00046` → `0046`) untuk pencocokan ke `Products`. Kode tidak valid/tidak ditemukan → tolak seluruh pesanan (400/404 spesifik item).
2. **Harga:** `unit_price` selalu dari `Products.price`; `upgrade_price = 4000` hanya bila `upgrade === true` dan kategori eligible; `line_total = (unit_price + upgrade_price) * qty`.
3. **Voucher:** dipilih berdasarkan `voucher_code` (uppercase trim) dari `Announcements` aktif, belum kedaluwarsa (tanggal hari ini `Asia/Jakarta`), `min_order <= subtotal`, dan eligible:
   - `audience="all"` → siapa pun;
   - `audience="specific"` → wajib token member valid dengan email ada di `target_emails`.
   - Jika terdapat lebih dari satu baris eligible dengan kode sama (hanya mungkin pada baris `specific` untuk target berbeda), server memilih diskon terbesar.
   - `fixed` → `discount = min(discount_value, subtotal)`; `percent` → `discount = floor(subtotal * discount_value / 100)`; `discount_idr` dihitung server; client tidak boleh mengirim `discount_idr`/`amount` yang dipercaya.
4. **Stok:** agregasi qty per `code`; tolak jika produk nonaktif, tidak ada, atau `stock < qty` (kode error `OUT_OF_STOCK`, HTTP-like code 409); decrement hanya setelah semua validasi lolos, di dalam lock.
5. **Idempotensi:** `client_order_id` (UUID dari client, dipertahankan saat retry) di-hash dan disimpan di CacheService 600 detik bersama respons pesanan; permintaan ulang mengembalikan pesanan yang sama tanpa mengurangi stok lagi.
6. **Maintenance:** bila `maintenance_mode = "true"`, `POST /transactions` ditolak (kode 503, pesan `maintenance_message`); storefront menampilkan banner dan menonaktifkan tombol checkout.
7. **Pembatalan:** `PUT /transactions/:id` dengan `status: "Batal"` pada order `IN` yang belum `stock_restored` mengembalikan stok item (menambah `Products.stock`) sekali dan menandai `stock_restored = "true"`.
8. **Pengumuman & voucher:** perubahan `Announcements` langsung memengaruhi eligibility voucher di checkout.

---

## 6. Design System (Astryx Terpadu)

### 6.1 Prinsip

- **Satu sistem untuk storefront + admin.** Hanya satu set token, satu font, satu atribut tema (`[data-astryx-colors="Dark"]` pada `<html>`), satu pustaka ikon (`lucide-react`). Tidak ada `!important` override, tidak ada `data-admin-theme`, tidak ada font Antropik di UI.
- **Kanvas netral, aksen hemat.** Permukaan & latar memakai netral Astryx (`#F1F4F7` / `#FFFFFF` di Light; `#111112` / `#1F1F22` di Dark). **Bloodwine `#780115`** adalah warna utama untuk CTA, state aktif, tautan penting, dan seri chart pertama. **Sunflare `#F7B638`** hanya micro-accent terkontrol: bingkai logo, badge promo/voucher, highlight hero storefront, seri chart kedua — tidak untuk teks di atas putih atau tombol utama.
- **Admin tetap kalem & netral.** Di admin, Bloodwine hanya untuk primary button, nav aktif, dan fokus; Sunflare dibatasi untuk chart & badge kecil; tidak ada hero kuning-merah.
- **Grid 4dp & radius konsentris.** Spacing `4, 6, 8, 12, 16, 20, 24, 32, 40, 48px`; radius `--radius-inner: 4px`, `--radius-element: 8px`, `--radius-container: 12px`, `--radius-page: 28px`, `--radius-full: 9999px`. Radius anak = radius induk − padding agar konsentris.
- **Gerak terukur.** `--duration-fast: 175ms` (hover/stepper/tab), `--duration-medium: 410ms` (sheet/modal/drawer), `--ease-standard: cubic-bezier(0.24, 1, 0.4, 1)`; hormati `prefers-reduced-motion: reduce` (durasi 0).

### 6.2 Token Warna

| Token | Light | Dark | Catatan kontras (WCAG) |
|-------|-------|------|------------------------|
| `--color-accent` (fill/CTA) | `#780115` | `#A8122A` | Putih di atas fill: 11,58:1 (Light), 7,54:1 (Dark) |
| `--color-accent-hover` | `#5C010F` | `#C21A34` | Putih di atas hover: ≥6:1 |
| `--color-accent-muted` | `#FBE9EC` | `#3B1518` | Latar badge/pill aktif |
| `--color-accent-text` | `#780115` | `#FF8FA0` | Teks/ikon aksen: 10,49:1 di body Light; 8,71:1 di body Dark; 7,58:1 di card Dark |
| `--color-on-accent` | `#FFFFFF` | `#FFFFFF` | Teks di atas CTA |
| `--color-sunflare` | `#F7B638` | `#F7B638` | Hanya fill/border/ikon dekoratif; teks di atasnya `#0A1317` (10,46:1) |
| `--color-on-sunflare` | `#0A1317` | `#0A1317` | Teks di badge Sunflare |
| `--color-bg-body` | `#F1F4F7` | `#111112` | Kanvas |
| `--color-bg-surface` | `#FFFFFF` | `#1F1F22` | Header/sidebar/sheet |
| `--color-bg-card` | `#FFFFFF` | `#1F1F22` | Kartu |
| `--color-bg-popover` | `#FFFFFF` | `#28292C` | Dropdown/dialog/toast |
| `--color-bg-muted` | `#E6ECF1` | `#2A2B30` | Input/segmented track |
| `--color-text-primary` | `#0A1317` | `#DFE2E5` | 12,64:1 di card Dark; ~17:1 di putih |
| `--color-text-secondary` | `#4E606F` | `#AAAFB5` | 6,51:1 di putih; 7,44:1 di card Dark |
| `--color-text-disabled` | `#A4B0BC` | `#6F747C` | Hanya elemen non-esensial |
| `--color-border-default` | `#D2DBD8` | `#32343A` | — |
| `--color-border-subtle` | `#E3EAE8` | `#26272C` | — |
| `--color-success` / text | `#0D8626` | `#22C55E` | Status positif |
| `--color-warning` / text | `#8A5A00` (teks) / `#E2A400` (fill) | `#FACC15` | Jangan pakai kuning terang sebagai teks di putih |
| `--color-error` / text | `#AA071E` | `#FF8A8A` (teks) / `#E3193B` (fill) | Error inline |
| Focus ring | `#780115` 2px + offset 2px | `#F7B638` 2px + offset 2px | Terlihat di semua permukaan |
| Chart series | `#780115`, `#F7B638`, `#4E606F`, `#0D8626` | `#E0475E`, `#F7B638`, `#AAAFB5`, `#22C55E` | Seri 1 Bloodwine, seri 2 Sunflare |

> Rasio kontras dihitung dengan rumus luminance relatif WCAG 2.x; verifikasi ulang otomatis di test axe/Lighthouse. Untuk teks sekunder di atas `--color-bg-muted` gunakan `--color-text-primary` atau `--color-text-secondary` yang lolos.

### 6.3 Tipografi

- **Font:** Plus Jakarta Sans (self-hosted `.woff2`, variable/weights 400, 500, 600, 700, 800; `font-display: swap`; subset latin + latin-ext). Fallback: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` (tanpa serif).
- **Skala geometris** (rasio ±1.2): `12 / 14 / 17 / 20 / 24 / 29 / 35 / 42px`; 10–11px hanya untuk overline/label mikro dengan uppercase tracking, bukan teks isi.
- **Body:** 14px desktop / 16px input di mobile; line-height 1.45 body, 1.2 heading; heading weight 700–800, body 400–500.
- **Angka:** `font-variant-numeric: tabular-nums` wajib untuk KPI, tabel, harga, total keranjang, dan kalender.
- **Peran:** Display/Hero (storefront) 29–42px; Halaman admin 24–29px; judul kartu 17px; body 14px; caption 12px.

### 6.4 Komponen Inti (wajib ada & dipakai konsisten)

| Komponen | Ketentuan |
|----------|-----------|
| `Button` | Varian `primary` (Bloodwine), `secondary` (surface+border), `ghost`, `destructive`, `sunflare` (hanya promo hero storefront); ukuran `md` min-height 44px (mobile) / 40px desktop, `sm` min-height 40px (bukan 34px); loading spinner + `aria-busy`; tidak ada `ax-btn-ghost` yang tidak terdefinisi |
| `IconButton` | 44×44 mobile / 40×40 desktop; `aria-label` wajib; ikon Lucide 20px |
| `Input/Select/Textarea` | Tinggi ≥44px mobile; `font-size: 16px` di ≤768px (mencegah auto-zoom iOS), 14px desktop; label eksplisit, pesan error inline terhubung `aria-describedby` |
| `Stepper` | Tombol `−`/`+` 44×44 mobile (40×40 desktop); nilai `tabular-nums`; `aria-label` per tombol |
| `SegmentedControl` | Track `--color-bg-muted`, item aktif memakai `--color-accent-muted`/`--color-accent-text` atau fill Bloodwine; tinggi ≥40px |
| `Badge` | Netral, success, warning, error, Sunflare (teks `--color-on-sunflare`); radius-full; tidak untuk kalimat panjang |
| `Card` | Radius 12px; padding 16px (12px di 320px); border subtle; elevasi rendah |
| `Sheet/Drawer/Dialog` | Mobile: bottom sheet `max-height: calc(100dvh - env(safe-area-inset-top))`, drag handle, focus trap, `Esc`/overlay menutup, scroll internal; desktop: dialog/drawer kanan |
| `Toast` | `aria-live="polite"`; admin: di bawah topbar (`top: calc(var(--topbar-h) + 12px + env(safe-area-inset-top))`); storefront mobile: di atas bottom nav; tidak pernah menimpa topbar/bottom nav |
| `Tabs/Pill` | Pill kategori storefront horizontal scroll internal (tanpa overflow halaman); tinggi ≥40px |
| `Skeleton/EmptyState/ErrorState` | Skeleton shimmer halus (tanpa `...` mentah); EmptyState ikon + pesan + CTA; ErrorState pesan + tombol Coba Lagi |
| `Table` | `tabular-nums`; header sticky; wrapper `overflow-x:auto` internal; `<768px` berubah menjadi daftar kartu/baris prioritas + detail sheet |
| `Calendar` | Kalender mini 7 kolom `repeat(7, minmax(0,1fr))`, sel ≥40×40px di 320px (grid full-bleed 4px di dalam kartu), tanggal terpilih Bloodwine, hari ini outline Sunflare; date picker popover Astryx (tanpa Flatpickr) |
| `LoginSplit` | Lihat 6.6 |

### 6.5 Ikonografi

- `lucide-react` ukuran 16/20/24px, stroke 1,75–2, warna mengikuti `currentColor`.
- Tidak memakai emoji sebagai ikon UI. Logo resmi (`LessFille Solo`) dibingkai ring/soft-glow Sunflare tipis di storefront; di admin logo monokrom/netral.

### 6.6 Login Admin — Astryx Login Split (`/admin`)

- Kartu terpusat `max-width: 1000px`, `container-type: inline-size`, dua kolom: panel form (logo, judul "Masuk Admin", field email + password dengan show/hide, tombol primary "Masuk", error inline di atas/tombol) dan panel visual brand (foto/ilustrasi menu + kutipan merek, latar netral dengan aksen Bloodwine/Sunflare halus).
- `@container (max-width: 511px)`: panel visual pindah ke **atas** dengan `max-height: 180px` (dekorasi berlebih disembunyikan), form di bawah; padding 16px.
- State: default; loading (spinner tombol, field disabled); error inline `role="alert"` (pesan generik dari server, tidak membedakan email/password); sukses berupa **EmptyState/State sukses** (ikon centang, "Berhasil masuk", nama admin) selama ±800ms sebelum redirect ke `/admin/dashboard` (tombol "Lanjut sekarang" tersedia).
- Tanpa OAuth, tanpa tombol daftar/lupa password publik, tanpa hint/placeholder kredensial default. Bahasa mengikuti preferensi (ID default) dengan toggle ID/EN di kartu.

### 6.7 Copy & i18n

- `i18n/id.json` dan `i18n/en.json` dengan struktur key identik; **key parity 100%** diuji di CI.
- Bersihkan copy berikut:

| Lokasi | Sebelum | Sesudah |
|--------|---------|---------|
| `shell.subtitle` | `Astryx Ordering` | `Chicken LessFille Solo` (atau hapus jika duplikat) |
| `shell.openNow` | `BUKA NOW` | ID: `Buka Sekarang` · EN: `Open Now` |
| Admin dashboard | `Semua Pesanan` (ambigu) | `Lihat Semua Pesanan` / `Semua Transaksi` sesuai konteks (glossary: Pesanan = order pelanggan; Transaksi = buku kas) |
| Login admin | `Akses Default:` + kredensial | Dihapus total |
| KPI admin | `...` / `0` statis | Skeleton saat loading; `0` hanya setelah data valid |
| `ax-btn-ghost` | class tanpa definisi | Gunakan `Button variant="ghost"` |

- Glossary: **Pesanan** = order pelanggan (`POST /transactions`), **Transaksi** = catatan kas masuk/keluar, **Barang** = produk menu, **Pengumuman** = info/promo + voucher.

---

## 7. Responsive Matrix

### 7.1 Storefront

| Breakpoint | Header & Navigasi | Katalog | Keranjang & Checkout | Catatan |
|------------|-------------------|---------|----------------------|---------|
| **320–359px** | Header 1 baris: logo+brand utuh (≥96px) + notif + menu overflow (bahasa & tema di sheet); search bar baris kedua `font-size:16px` | Grid **2 kolom** compact (`gap:8px`, padding halaman 12px, `minmax(0,1fr)`); kartu ≥140px; tombol `+ Tambah` & upgrade full-width ≥40px | Bottom sheet dari floating bar; floating bar `bottom: calc(nav + safe-area + 8px)`; bottom nav 5 item 56px, label 1 baris; stepper 44px | 0 overflow; toast di atas bottom nav |
| **360–430px** | Sama seperti 320 dengan ruang lega; brand ≥120px | 2 kolom, gap 12px | Sama; saat sheet terbuka floating bar disembunyikan | Target utama ponsel |
| **431–767px** | Header dengan search penuh, bahasa + tema di topbar (bila ruang cukup) atau overflow | 2 kolom | Sama | — |
| **768–1023px** | Header topbar + search; bottom nav tetap; container konten max 720px | 2 kolom; kartu lebih besar | Cart drawer overlay dari kanan; floating bar di atas bottom nav | Tablet |
| **1024–1279px** | **Sidebar kiri 240px** (logo, kategori, status cabang) + topbar main (search, ID/EN, tema, tombol keranjang dengan badge) | **2 kolom** di main (bukan 3), konten main ≥700px; kartu ≥300px | **Cart drawer overlay** (tanpa inspector 340px); tombol keranjang di topbar + summary bar bawah main | Menghilangkan kartu 118px |
| **≥1280px** | AppShell **3 kolom: 240px / minmax(0,1fr) / 340px**; sidebar & inspector sticky `100dvh`-aware | **3 kolom** di main; pada 1280 kartu ±200px dengan layout kartu ringkas tanpa clipping; 1440 kartu ±256px | **Inspector kanan 340px** permanen: item, stepper, input voucher, subtotal, diskon, total, checkout | ≥1440 konten main lebih lega; tidak ada bottom nav |

Ketentuan global storefront:
- `min-height: 100dvh`, `padding-bottom: calc(nav + env(safe-area-inset-bottom))`, semua sheet/drawer memakai `dvh`.
- Voucher & ringkasan total memakai komponen/hook yang sama di floating bar, cart drawer, inspector, bottom sheet, dan `/cart`.
- Mobile bottom nav 5 item: Menu, Paket, Keranjang (badge jumlah), Cabang, Profil/Akun; semua target ≥44×44px.
- Header mobile tidak boleh memuat 5 kontrol yang memakan >240px; bahasa & tema dipindah ke menu overflow.
- Floating cart bar dan toast wajib diuji tidak beririsan dengan bottom nav (gap ≥8px).

### 7.2 Admin

| Breakpoint | Sidebar | Topbar | KPI | Kalender Mini | Tabel | Lain-lain |
|------------|---------|--------|-----|---------------|-------|-----------|
| **320–479px** | Off-canvas drawer (overlay + focus trap) | Hamburger 44 + judul `truncate` ≥120px + notif 44 + overflow 44 (bahasa & tema di dalamnya) | **1 kolom** | Full-bleed dalam kartu (padding 4px), sel `minmax(0,1fr)` ≥40×40px | Daftar kartu/baris prioritas + detail sheet | Modal → bottom sheet full-width; login split stacked (visual di atas max-height 180px); toast di bawah topbar |
| **480–767px** | Off-canvas | Hamburger + judul + notif + overflow/tema | **2×2** | Proporsional, sel ≥40px | Kartu (<768) | Login container ≤511px stack |
| **768–959px** | Off-canvas | Hamburger + judul + tema + notif + avatar | **2×2** | Sel ≥40px | Tabel + scroll internal | — |
| **960–1279px** | Persisten 240px | Judul + koneksi + tema + notif + avatar (bahasa di drawer/sidebar) | **2×2** (kartu ≥300px) | Kartu membentang penuh / `auto-fit minmax(300px,1fr)` — tidak boleh terjepit 208px | Tabel + scroll internal | Padding konten 24px; grid kartu `auto-fit minmax(280px, 1fr)` |
| **1280–1439px** | Persisten 240px | Penuh | **4 kolom** | `auto-fit minmax(300px, 1fr)` | Tabel penuh | Padding 24–32px |
| **≥1440px** | Persisten 240px | Penuh | **4 kolom** (kartu ±260×124px) | Proporsional | Tabel penuh | Konten max-width 1440px terpusat |

Ketentuan global admin:
- Topbar `position: sticky; top: 0; height: 64px`; konten `min-height: 100dvh`; sidebar `height: 100dvh; overflow-y: auto`.
- Semua input/select/textarea: `font-size: 16px` pada ≤768px, minimal 44px tinggi di mobile; tombol kecil minimal 40px.
- Toast `top: calc(var(--topbar-h) + 12px + env(safe-area-inset-top))`; tidak menimpa topbar.
- Semua halaman diuji pada 320 dan 390 tanpa overflow halaman; tabel boleh scroll internal.

---

## 8. Spesifikasi Fungsional — Storefront

### 8.1 Sumber Data & Katalog

- **Bundel statis:** `data/lessfilemenu.txt` (kategori, item, kode, harga, varian, upgrade) + `data/Chicken LessFille Solo.txt` (profil/cabang) + `material/<code>.webp`. Parser TypeScript di-port dari `crates/lessfile-core/src/parser.rs` dengan unit test: jumlah item, varian, kode, harga, upgrade 4000.
- **Live overlay:** `GET /products` (harga, stok, status) digabung berdasarkan kode; `GET /settings` (nama toko, maintenance, WhatsApp, jam buka); `GET /announcements` (notifikasi/voucher eligible). Harga & ketersediaan dari server menang saat tersedia; bila produk tidak ada di server, tampilkan sebagai tidak tersedia (tidak bisa checkout).
- **Kategori & pencarian:** pil kategori (`Semua`, `Chicken Burger`, `LessFille Ekonomis`, `LessFille Reguler`, `Alacarte`, `Add-On & Saus`), search mencocokkan nama/kode/kategori (case-insensitive, debounce 150ms), empty state bila tidak ada hasil.
- **Kartu menu:** gambar `material/<code>.webp` (rasio tetap, `loading="lazy"`, `decoding="async"`, fallback placeholder), nama, deskripsi singkat, harga `Intl.NumberFormat('id-ID')`, badge stok habis/nonaktif, pemilih varian (jika item punya varian Original/Spicy — masing-masing kode sendiri), toggle **Upgrade Paket +Rp 4.000** hanya untuk item eligible, tombol tambah ≥40px.
- **Add-on & saus:** ditampilkan sebagai baris edge-to-edge ber-divider (bukan kartu bertumpuk), tetap bisa ditambah ke keranjang sebagai item berkode.
- **Hero & info:** hero banner dengan aksen Sunflare terkontrol, info cabang/jam buka, banner maintenance dari settings.

### 8.2 Keranjang & Voucher

- **Satu store** (`useCartStore` berbasis Zustand/Context + reducer) untuk seluruh permukaan; persistensi `localStorage` key berversi `lessfile.cart.v2` berisi item `{code, name, variant, unitPrice, upgrade, qty}` — harga final tetap dihitung ulang server saat checkout.
- **Kunci baris:** `code + upgrade`; qty integer ≥1; stepper −/+ 44px; hapus item; subtotal & jumlah item live.
- **Voucher:**
  - Input kode voucher tersedia di **quick cart (inspector)** ≥1280px, **cart drawer** 1024–1279px, **bottom sheet** mobile, dan halaman **`/cart`** — memakai komponen `VoucherField` yang sama.
  - Validasi preview di client terhadap daftar pengumuman eligible (`code`, `discount_type`, `discount_value`, `min_order`, `expires_at`, `audience`), menampilkan diskon & total sementara; kode aktif disimpan di store (bukan terpisah dari cart).
  - Voucher `specific` hanya muncul/berlaku untuk member yang login dengan email target.
  - Saat keranjang berubah, voucher divalidasi ulang (min order, kedaluwarsa).
  - Total final yang mengikat adalah `amount` dari respons `POST /transactions`; bila berbeda dari preview, UI menampilkan total kanonik dan tidak membuka WhatsApp sebelum sukses.
- **Tampilan keranjang:** mobile bottom sheet (dari floating bar), tablet/drawer 1024–1279, inspector sticky ≥1280, dan halaman `/cart` sebagai fallback langsung/berbagi tautan (state sama).

### 8.3 Checkout WhatsApp

- **Form:** nama (wajib, 2–80), nomor HP (wajib, 9–15 digit dinormalisasi `0…`), email (opsional; wajib untuk voucher personal/member; validasi format), cabang (pilih dari daftar/data atau teks), tipe pesanan `Dine-In` / `Take-Away`, alamat (opsional/dine-in), catatan (≤300), pilih alamat tersimpan untuk member.
- **Submit:** nonaktifkan tombol saat proses; buat `client_order_id` UUID sekali per percobaan checkout (dipakai ulang saat retry); panggil `POST /transactions` `{items:[{code,qty,upgrade}], voucher_code, customer:{name,phone,email,address,branch,order_type,notes}, client_order_id}`.
- **Sukses:** tampilkan State sukses (ID pesanan, ringkasan, total final) lalu buka `https://wa.me/<whatsapp_admin>?text=<pesan>` dengan pesan dwibahasa berisi ID, item (nama, varian, upgrade, qty, subtotal baris), subtotal, diskon, total, data pelanggan, cabang, tipe, catatan. Pemilik nomor diambil dari `settings.whatsapp_admin`.
- **Gagal:** tampilkan error inline (stok habis, voucher tidak valid, maintenance, jaringan) + tombol Coba Lagi; **tidak membuka WhatsApp**; keranjang & form tetap.
- **Anti double-submit:** `disabled` saat loading + idempotensi server `client_order_id`.
- Setelah sukses, keranjang dikosongkan (item & voucher) hanya setelah respons sukses.

### 8.4 Lacak Pesanan (Guest Lookup) — `/lacak-pesanan`

- Form ID pesanan + email **atau** nomor HP yang dipakai saat memesan.
- `POST /transactions/lookup` → tampilkan status (`Proses`/`Selesai`/`Batal`), item, subtotal, diskon, total, waktu, cabang. Error generik "Pesanan tidak ditemukan" tanpa membedakan penyebab.

### 8.5 Portal Member

| Route | Fitur |
|-------|-------|
| `/akun/masuk` | Login email/username + password (min 8), error inline, loading state, redirect ke halaman asal |
| `/akun/daftar` | Nama, username, email, HP, password ≥8 + konfirmasi; pesan error 409 jelas; sukses langsung login |
| `/akun` | Ringkasan profil (nama, username, email, HP), edit profil (nama, HP, username) via `PUT /auth/user/profile` |
| `/akun/alamat` | CRUD alamat tersimpan (maks 10; label, penerima, HP, alamat, cabang, default) disimpan ke `saved_addresses` |
| `/akun/riwayat` | Daftar pesanan sendiri dari `GET /transactions/my` (SWR), filter status, detail item; tombol "Pesan Lagi" opsional |
| Header akun | Tombol keluar memanggil `POST /auth/logout` lalu hapus sesi member; nama/avatar inisial |

- Sesi member: token opaque + expiry di `localStorage` key `lessfile.member.session` (hanya token & metadata minimal, tanpa PII); 401 → hapus sesi, redirect `/akun/masuk`, tanpa fallback lokal.
- Notifikasi/pengumuman: tombol lonceng membuka panel; item personal (voucher) hanya muncul untuk member yang berhak.

### 8.6 Maintenance & Error Handling

- Banner maintenance global dari `settings.maintenance_mode`; tombol checkout & tambah dinonaktifkan dengan pesan; halaman admin tetap dapat diakses.
- Error boundary per route; banner offline saat `navigator.onLine === false` atau fetch gagal; tombol retry.

---

## 9. Spesifikasi Fungsional — Admin (8 Modul)

**Shell admin:** sidebar (240px) + topbar sticky 64px; navigasi 8 modul dengan Lucide; item aktif memakai Bloodwine; route lazy-loaded; guard autentikasi memeriksa `sessionStorage` + `GET /auth/session` (validasi server saat boot); idle timeout 30 menit; semua halaman `noindex`; `ErrorBoundary` per modul; toast di bawah topbar; konfirmasi untuk aksi destruktif; bahasa ID/EN.

### 9.1 Dashboard (`/admin/dashboard`)

- 4 KPI: Total Barang (count Products), Total Transaksi (Masuk) (sum `amount` `type=IN`), Jam Aktif Hari Ini (sum `duration_hours` Schedules aktif hari ini), User Terdaftar (count Users). Format Rupiah/angka `tabular-nums`; **skeleton** saat memuat awal (bukan `...`).
- Auto-refresh **60 detik** hanya saat tab visible: `setInterval` + `visibilitychange`; saat `document.hidden` tidak ada request; saat kembali visible dan data >60 detik, refresh sekali; interval dibersihkan saat unmount. Tombol "Muat Ulang" manual.
- Chart.js v4 (lazy chunk, `maintainAspectRatio:false` dalam container dengan tinggi tetap/responsif, `resize` observer): grafik pendapatan/transaksi 7 hari terakhir; seri 1 Bloodwine, seri 2 Sunflare; tooltip & axis `tabular-nums`; legend dapat diakses.
- Kartu ringkasan stok menipis (dari `low_stock_threshold`), jadwal hari ini, pesanan `Proses` terbaru dengan tautan ke modul terkait. EmptyState bila belum ada data.

### 9.2 Barang (`/admin/barang`)

- Tabel (≥768px) / kartu (<768px): kode, nama, kategori, varian, harga, stok (badge warna), status, aksi; search nama/kode, filter kategori/status; sort harga/stok; pagination atau virtualisasi bila >100.
- CRUD modal/sheet: kode (input 1–5 digit, auto-normalisasi numerik ke 4 digit, unik), nama, kategori, varian, harga (integer ≥0), stok (integer ≥0), status (`Aktif`/`Nonaktif`); validasi inline; optimistic update + rollback; konfirmasi hapus.
- **CSV Import:** unggah file `.csv` (maks 500 baris, 1 MB), preview + validasi per baris (header wajib `code,name,category,price,stock,status`; opsional `variant`), tampilkan ringkasan sukses/gagal per baris, konfirmasi sebelum impor; server upsert berdasarkan kode dalam lock; audit `IMPORT`.
- **CSV Export:** unduh `products-YYYYMMDD.csv`; escaping RFC 4180 + formula-safe (`=+-@` diawali `'`).
- Audit otomatis server untuk CREATE/UPDATE/DELETE/IMPORT.

### 9.3 Uang & Transaksi (`/admin/uang`)

- Ringkasan: Masuk, Keluar, Saldo (Masuk − Keluar), Jumlah Pesanan; filter rentang tanggal, tipe (`IN`/`OUT`), status (`Proses`/`Selesai`/`Batal`), pencarian nama/email/ID.
- Tabel 8–10 kolom (ID, waktu, pelanggan, deskripsi, tipe, jumlah, status, cabang, aksi) `tabular-nums`, wrapper scroll internal; <768px kartu + detail sheet menampilkan item pesanan (`items_json`), subtotal, diskon, voucher.
- **Tambah transaksi manual** (pemasukan/pengeluaran): tipe, kategori, deskripsi, jumlah >0, status, cabang, tanggal; `POST /admin/transactions`.
- **Ubah status pesanan:** `Proses → Selesai` atau `Proses → Batal` (konfirmasi; Batal mengembalikan stok sekali); status final tidak dapat diubah kembali; `PUT /transactions/:id`.
- Hapus transaksi hanya owner (konfirmasi); export CSV opsional dengan formula-safe.

### 9.4 Jam & Shift (`/admin/jam`)

- Kalender mini bulanan 7 kolom responsif (sel ≥40×40 di 320px via full-bleed; tidak overflow di semua breakpoint), navigasi bulan/tahun, indikator ada shift, klik tanggal memfilter daftar shift; pemilih tanggal Astryx (popover) untuk form.
- Daftar shift tanggal terpilih + tombol tambah; form: tanggal, nama shift (Pagi/Siang/Malam/kustom), jam mulai & selesai (`HH:mm`, end > start), staff, cabang, aktif; durasi dihitung otomatis; konflik shift staf sama pada tanggal sama ditampilkan sebagai peringatan; CRUD via `/schedules`.
- EmptyState bila belum ada shift; loading skeleton; optimistic update.

### 9.5 Manajemen User (`/admin/user`)

- Tabel/kartu: nama, email, username, HP, cabang, status, last login; search/filter status/cabang.
- Detail sheet: profil + alamat tersimpan + ringkasan jumlah pesanan; **tidak pernah menampilkan `password_hash`**.
- Aksi: blokir/buka blokir (`Blocked`/`Aktif`) via `PUT /users/:id` dengan konfirmasi; perubahan status langsung membatalkan akses member (verifikasi sesi memeriksa status).
- Tidak ada aksi reset/lihat password; tidak ada pembuatan user dengan hash dari client.

### 9.6 Pengumuman & Voucher (`/admin/pengumuman`)

- Daftar pengumuman: judul, kategori, audience, jumlah target, kode voucher, nilai diskon, min order, kedaluwarsa, status aktif, aksi.
- Form CRUD: judul (≤120), pesan (≤1000), kategori (`info`/`promo`/`milestone`/`maintenance`), audience (`all`/`specific`), target email (chips input multi-email tervalidasi, maks 500), voucher opsional: kode uppercase (keunikan persis 5.1: `all` unik di antara pengumuman aktif; `specific` boleh sama untuk target email berbeda, tetapi tidak boleh duplikat untuk target email yang sama), tipe `fixed`/`percent`, nilai, min order, kedaluwarsa, aktif.
- Preview tampilan kartu pengumuman seperti di storefront; toggle aktif nonaktif cepat; validasi konflik kode voucher (409) bila menimpa kode aktif `all` atau target email yang sama; audit otomatis.

### 9.7 Pengaturan (`/admin/pengaturan`)

- **Profil toko:** `store_name`, `whatsapp_admin`, `open_hours`.
- **Operasional:** toggle `maintenance_mode` + `maintenance_message` (preview banner).
- **Notifikasi:** `notif_new_tx`, `notif_low_stock`, `notif_shift`, `low_stock_threshold`.
- **Akun admin:** ubah nama (`PUT /auth/profile`), ubah password (lama, baru ≥8, konfirmasi; setelah sukses sesi di-revoke dan diarahkan login ulang).
- **Backup (owner):** tombol unduh JSON hasil `GET /backup` (tanpa `password_hash`, hanya role owner).
- **Koneksi:** status "Terhubung ke Google Sheets" berdasarkan hasil panggilan API (read-only; URL API tidak dapat diedit dari UI, berasal dari build env).
- Audit otomatis `SETTINGS` / `PASSWORD_CHANGE`.

### 9.8 Audit Log (`/admin/audit`)

- Tabel read-only 500 entri terbaru: waktu, admin/aktor, aksi, target, status, detail; filter aksi/status, pencarian, filter tanggal; `tabular-nums`; detail panjang di-expand/sheet.
- Tidak ada endpoint tulis audit dari client; refresh manual + SWR; empty state.
- Aksi logout admin tercatat sebelum sesi di-revoke.

---

## 10. Kontrak API & Keamanan `Code.gs`

### 10.1 Protokol

- Semua request: `POST` ke `VITE_API_URL` dengan body JSON:
  `{ "endpoint": "/products", "method": "GET", "token": "<opsional>", "body": { ... } }`
  `Content-Type: text/plain;charset=utf-8` (menghindari preflight CORS; `doPost` tetap mem-parse JSON).
- Semua respons JSON (HTTP 200 dari Apps Script; **field `code` adalah status aplikasi**):
  - Sukses: `{ "ok": true, "code": 200, ...payload }`
  - Gagal: `{ "ok": false, "code": 400|401|403|404|409|429|500|503, "error": "<pesan aman>", "meta"?: {...} }`
- `doGet` hanya mengembalikan info layanan `{ ok: true, service: "..." }` tanpa data.
- Error tak terduga: client menerima `{ ok:false, code:500, error:"Terjadi kesalahan pada server" }`; detail hanya `console.error` di Apps Script (tidak memuat token/password).

### 10.2 Autentikasi, Sesi & Password

| Mekanisme | Implementasi |
|-----------|--------------|
| Rahasia token | `ScriptProperties.getProperty("TOKEN_SECRET")` (64 hex). Dibuat fungsi setup; tidak pernah dikirim. |
| Format token | `lfs_<jti>.<sig>`; `jti` = 16 byte acak base64url; `sig` = base64url(HMAC-SHA256(`jti`, `TOKEN_SECRET`)). Token opaque (tidak memuat email/role). |
| Penyimpanan sesi | `CacheService.getScriptCache().put("sess_"+jti, JSON.stringify({typ, email, role, iat, exp}), ttl)` |
| TTL | Admin **7200 dtk (2 jam)**; member **21600 dtk (6 jam)** |
| Verifikasi | Cek prefix & format → verifikasi HMAC constant-time → ambil sesi cache → cek `exp` → cek tipe (`admin`/`member`) → cek akun ada di `AdminAuth`/`Users`; member harus `status !== "Blocked"`. Gagal → `401 { error: "Sesi berakhir atau tidak terautentikasi" }`. |
| Revoke | `POST /auth/logout` wajib token: verifikasi → tulis audit admin (bila admin) → hapus `sess_<jti>` → respons sukses. Token yang sama langsung 401. |
| Password hashing | `hashPassword(pw)`: salt acak 16 byte hex + `sha256Hex(salt + ":" + pw)` → simpan `sha256$<salt>$<hash>`. `verifyPassword(pw, stored)` mendukung format lama 64-hex (lalu rehash saat login sukses). Perbandingan constant-time. |
| Kebijakan password | Minimal **8 karakter** untuk registrasi, ubah password admin/member. |
| Rate-limit login | `CacheService`: kunci `rl_login_<sha256(identifier)>`; maks **5 percobaan gagal / 15 menit**; percobaan berikutnya (termasuk password benar) → `429` "Terlalu banyak percobaan. Coba lagi nanti."; reset saat sukses. Berlaku untuk admin (`/auth/login`) & member (`/auth/user/login`). |
| Setup admin | Fungsi manual editor Apps Script: `setupInitialAdmin(email, password, name)` — menolak jika `AdminAuth` sudah berisi admin; `resetAdminPassword(email, newPassword)` untuk pemulihan; keduanya membuat `TOKEN_SECRET` bila belum ada. Tidak ada endpoint HTTP setup. |
| Logout frontend | Panggil `POST /auth/logout` dan tunggu (timeout maks 5 dtk) **sebelum** menghapus token/sesi lokal. |

### 10.3 Aturan Keamanan Server (Wajib)

1. **Tanpa auto-seed admin**; `getOrCreateSheet` hanya membuat header & default Settings non-sensitif.
2. **Sanitasi output:** `sanitizeUser` (hapus `password_hash`, parse `saved_addresses`), `sanitizeAdmin` (hapus `password_hash`), `sanitizeAnnouncementPublic` (hapus `target_emails`, `created_by`). Dilarang mengembalikan objek baris mentah dari `Users`/`AdminAuth`.
3. **Whitelist input per endpoint:** hanya field yang diizinkan; `email` profil member diambil dari sesi; `password_hash`, `role`, `stock_restored`, `type`, `status` (untuk customer), `amount`/`discount_idr` dari client diabaikan/ditolak.
4. **Sanitasi formula:** `sanitizeCell(v)` untuk semua string yang ditulis ke Sheets: bila diawali `=`, `+`, `-`, `@`, tab, atau CR → prefix `'`. Angka & boolean disimpan sebagai tipe aslinya. Diterapkan pada semua endpoint tulis (termasuk import/announcement/settings/audit).
5. **LockService:** setiap operasi tulis/read-modify-write dibungkus `const lock = LockService.getScriptLock(); if (!lock.tryLock(15000)) return 409/503; try { ... } finally { lock.releaseLock(); }`. Baca ulang data di dalam lock. Berlaku untuk checkout, register, CRUD, import, status order, audit.
6. **Validasi input:** batas panjang string, integer non-negatif, enum status/tipe/role, format email/HP/tanggal/jam, maksimum item (50), qty per item (1–100), alamat (10), target email (500), import (500 baris). Tolak dengan `400` + pesan yang dapat ditindaklanjuti.
7. **Error aman:** pesan validasi boleh spesifik; error internal tidak pernah `String(err)` ke client. Log internal ke `console.error` dengan konteks tanpa password/token.
8. **Endpoint destruktif dihapus:** `POST /sync/import`, `POST /reset`, `POST /sheets/init`, `POST /audit` tidak ada lagi di router. `/backup` hanya `role === "owner"` dan tersanitasi.
9. **Role:** `verifySession(token, "admin")` mengembalikan `{email, role, ...}`; `requireOwner` untuk `/backup`; staff tidak dapat menghapus transaksi.
10. **Rate limit & idempotensi:** login (5 gagal/15 mnt), lookup transaksi (10/15 mnt per kontak), checkout idempotensi `client_order_id` 10 mnt. Respons lookup selalu generik.
11. **Maintenance:** cek `settings.maintenance_mode` pada checkout sebelum memproses pesanan.
12. **Audit:** tulis otomatis di server untuk aksi admin & order; urutan logout: verifikasi → audit → revoke → respons.
13. **Migrasi skema:** `migrateSchemas()` menambahkan kolom baru `Transactions` bila belum ada (`user_phone`, `subtotal`, `discount_idr`, `voucher_code`, `items_json`, `stock_restored`), idempoten, dipanggil saat setup/pertama kali.
14. **Migrasi hash:** hash lama diverifikasi sekali lalu di-rehash saat login berhasil; admin yang belum pernah login setelah rilis harus reset via `resetAdminPassword` bila hash lama tidak valid (catatan rilis).

### 10.4 Matriks Endpoint

> **Publik** = tanpa token (atau token opsional jika disebutkan). **Member** = token member valid. **Admin** = token admin valid. **Owner** = admin dengan `role="owner"`. Semua endpoint dipanggil via `POST` envelope.

#### Auth & Akun

| Endpoint | Method | Akses | Body | Respons sukses | Catatan keamanan |
|----------|--------|-------|------|----------------|------------------|
| `/auth/login` | POST | Publik | `{email, password}` | `{token, admin:{id,email,name,role}, expires_at}` | Rate-limit 5/15 mnt; pesan error generik; audit LOGIN |
| `/auth/logout` | POST | Admin/Member | `{}` | `{ok:true}` | Audit (admin) → revoke sesi → sukses |
| `/auth/session` | GET | Admin | `{}` | `{admin:{id,email,name,role}, expires_at}` | Validasi sesi saat boot admin; tanpa hash |
| `/auth/profile` | PUT | Admin | `{name}` | `{admin:{...}}` | Hanya nama; email tidak diubah dari sini |
| `/auth/password` | PUT | Admin | `{oldPassword, newPassword}` | `{ok:true, require_relogin:true}` | Min 8; revoke sesi saat ini; audit |
| `/auth/user/register` | POST | Publik | `{name, username, email, phone?, password, address?, branch?}` | `{token, user, expires_at}` | Min 8; email/username unik; tolak jika sudah ada; buat pengumuman welcome sekali; audit |
| `/auth/user/login` | POST | Publik | `{identifier, password}` | `{token, user, expires_at}` | identifier = email atau username; rate-limit; blokir jika Blocked; audit |
| `/auth/user/profile` | GET | Member | `{}` | `{user}` | Dari sesi; tanpa hash |
| `/auth/user/profile` | PUT | Member | `{name?, username?, phone?, address?, branch?, saved_addresses?}` | `{user}` | Email dari sesi; whitelist field; tanpa hash |

#### Storefront (Publik/Member)

| Endpoint | Method | Akses | Body | Respons sukses | Catatan |
|----------|--------|-------|------|----------------|---------|
| `/products` | GET | Publik | `{}` | `{items:[{id,code,name,category,variant,price,stock,status,upgrade_eligible}], updated_at}` | Hanya produk `Aktif`; publik; cache SWR 45/300 dtk |
| `/settings` | GET | Publik | `{}` | `{settings:{store_name, maintenance_mode, maintenance_message, whatsapp_admin, open_hours}}` | Allowlist publik saja |
| `/announcements` | GET | Publik / Member (token opsional) | `{}` | `{items:[{id,title,message,category,audience,created_at,voucher: {code,discount_type,discount_value,min_order,expires_at} atau null}]}` | Server memfilter aktif, belum kedaluwarsa, audience `all` + (bila member) `specific` yang memuat email sesi; tanpa `target_emails`/`created_by` |
| `/transactions` | POST | Publik (token member opsional) | `{items:[{code,qty,upgrade?}], voucher_code?, customer:{name,phone,email?,address?,branch?,order_type?,notes?}, client_order_id?}` | `{item:{id,timestamp,type:"IN",status:"Proses",amount,subtotal,discount_idr,voucher_code,items:[...],...}}` | Lihat 10.5; idempotensi; lock; maintenance check; bila token member valid, `user_email` wajib diambil dari sesi (abaikan `body.customer.email`) |
| `/transactions/lookup` | POST | Publik | `{id, contact}` | `{item:{id,timestamp,status,type,amount,subtotal,discount_idr,items,user_name,branch,category}}` | contact = email atau HP ternormalisasi; salah → 404 generik; rate-limit |
| `/transactions/my` | GET | Member | `{}` | `{items:[...]}` | Hanya transaksi dengan `user_email` = email sesi; urut terbaru; tanpa data pelanggan lain |

#### Admin

| Endpoint | Method | Akses | Body | Respons sukses | Catatan |
|----------|--------|-------|------|----------------|---------|
| `/admin/products` | GET | Admin | `{}` | `{items:[...all fields...]}` | Termasuk nonaktif |
| `/admin/products` | POST | Admin | `{code,name,category,variant?,price,stock,status}` | `{item}` | Kode unik 4 digit; audit CREATE |
| `/admin/products/:id` | PUT | Admin | field yang boleh diubah | `{item}` | Audit UPDATE; lock |
| `/admin/products/:id` | DELETE | Admin | `{}` | `{ok:true}` | Konfirmasi di UI; audit DELETE |
| `/admin/products/import` | POST | Admin | `{items:[{code,name,category,variant?,price,stock,status}]}` | `{imported, updated, errors?}` | Maks 500 baris; validasi semua dulu; upsert by code; audit IMPORT |
| `/transactions` | GET | Admin | `{}` | `{items:[...]}` | Semua transaksi (termasuk OUT); admin only |
| `/admin/transactions` | POST | Admin | `{type, category, description, amount, status?, branch?, timestamp?}` | `{item}` | Transaksi manual IN/OUT; amount >0 integer; audit CREATE |
| `/transactions/:id` | PUT | Admin | `{status?, branch?, description?}` | `{item}` | Transisi status valid; Batal restore stok sekali; audit STATUS |
| `/transactions/:id` | DELETE | Owner | `{}` | `{ok:true}` | Hanya owner; audit DELETE |
| `/schedules` | GET | Admin | `{}` | `{items:[...]}` | — |
| `/schedules` | POST | Admin | `{date,shift,start_time,end_time,staff,branch,active?}` | `{item}` | Validasi tanggal/jam; durasi dihitung server; audit |
| `/schedules/:id` | PUT | Admin | field yang boleh diubah | `{item}` | Audit UPDATE |
| `/schedules/:id` | DELETE | Admin | `{}` | `{ok:true}` | Audit DELETE |
| `/users` | GET | Admin | `{}` | `{items:[{id,name,email,username,phone,address,saved_addresses,branch,status,last_login}]}` | Tanpa `password_hash` |
| `/users/:id` | PUT | Admin | `{name?, username?, phone?, address?, branch?, status?}` | `{item}` | Tanpa `password_hash`/`email`; `status` `Aktif`/`Blocked`; audit |
| `/admin/announcements` | GET | Admin | `{}` | `{items:[...all fields...]}` | Termasuk `target_emails` (khusus admin) |
| `/announcements` | POST | Admin | field pengumuman lengkap | `{item}` | Validasi; konflik kode voucher aktif (`all` / target sama) → 409; audit |
| `/announcements/:id` | PUT | Admin | field pengumuman | `{item}` | Audit UPDATE |
| `/announcements/:id` | DELETE | Admin | `{}` | `{ok:true}` | Audit DELETE |
| `/admin/settings` | GET | Admin | `{}` | `{settings:{...semua key}}` | Semua key settings |
| `/settings` | PUT | Admin | `{key: value, ...}` | `{settings}` | Hanya key whitelist + validasi; audit SETTINGS |
| `/audit` | GET | Admin | `{}` | `{items:[...]}` | 500 terbaru; read-only |
| `/backup` | GET | Owner | `{}` | `{dump:{...8 sheet...}, generated_at}` | `password_hash` dihapus dari `AdminAuth` & `Users`; audit BACKUP |
| `/admin/users` | POST | Admin | `{name,email,username?,phone?,branch?}` | `{item}` | Opsional; tanpa password; tolak email duplikat; audit CREATE |

**Dihapus dari API:** `GET /transactions` publik, `POST /users` publik, `POST /audit`, `POST /sync/import`, `POST /reset`, `POST /sheets/init`. Permintaan ke endpoint tersebut mengembalikan `404 Endpoint not found`.

### 10.5 Spesifikasi `POST /transactions` (Checkout)

**Request**
```json
{
  "endpoint": "/transactions",
  "method": "POST",
  "body": {
    "items": [{ "code": "47", "qty": 2, "upgrade": true }],
    "voucher_code": "WELCOME5K",
    "customer": {
      "name": "Budi",
      "phone": "085641037428",
      "email": "budi@example.com",
      "address": "",
      "branch": "Colomadu",
      "order_type": "Take-Away",
      "notes": ""
    },
    "client_order_id": "5f0c2e9a-..."
  }
}
```

**Urutan proses server**
1. Cek maintenance (`503` bila aktif).
2. Validasi struktur body & batas panjang; normalisasi kode menu (validasi `/^\d{1,5}$/` lalu `String(parseInt(clean, 10)).padStart(4, "0")`: `"47"` → `"0047"`, `"00046"` → `"0046"`); qty integer 1–100; maks 50 baris.
3. Ambil lock (`tryLock(15000)`; gagal → `503` "Server sedang sibuk, coba lagi").
4. Cek idempotensi: hash `client_order_id` ada di cache → kembalikan respons tersimpan (tanpa efek samping).
5. Baca `Products`, agregasi qty per kode; validasi produk ada & `Aktif`; hitung harga dari `Products` + upgrade 4000 bila eligible; tolak jika stok < total qty (`409 { error:"Stok tidak cukup untuk <nama>", meta:{code:"OUT_OF_STOCK", product_code} }`).
6. Voucher: jika diisi, cari kandidat eligible di `Announcements` (aktif, belum kedaluwarsa, min order, audience; `specific` wajib token member dengan email target); bila lebih dari satu, pilih diskon terbesar. Gagal → `400` pesan spesifik. Hitung diskon; `amount = subtotal - discount`.
7. Susun `tx` final (`type:"IN"`, `status:"Proses"`, `category:"Penjualan Menu"`, `timestamp` server, `description` server, `user_phone` ternormalisasi, `user_email` = email sesi bila token member valid (abaikan `body.customer.email`) atau email body tervalidasi bila guest, `items_json`, `subtotal`, `discount_idr`, `voucher_code`).
8. Kurangi stok tiap produk; tulis `Products` & `Transactions` (sanitasi sel); simpan respons idempotensi di cache TTL 600 dtk; tulis audit `ORDER_CREATE` (aktor email/nama pelanggan, target `Transactions:<id>`, nominal); lepas lock.
9. Kembalikan `{ item: { id, timestamp, type, status, amount, subtotal, discount_idr, voucher_code, items, user_name, branch, ... } }`.

**Token member opsional:** bila envelope membawa `token` member yang valid, server wajib memaksa `user_email` dari sesi token dan mengabaikan `body.customer.email`; transaksi tersimpan atas email sesi sehingga pasti muncul di `GET /transactions/my` (mencegah spoof riwayat belanja member). Tanpa token, checkout tetap publik dan `customer.email` opsional seperti biasa.

**Validasi tambahan:** `user_email` lowercase & valid bila diisi (dari sesi member bila token valid; `body.customer.email` diabaikan); `user_phone` 9–15 digit; `name` 2–80; `notes` ≤300; `order_type` `Dine-In|Take-Away`; field `amount`, `discount_idr`, `type`, `status`, `timestamp` dari client **diabaikan**.

### 10.6 Error Code & Pesan Standar

| `code` | Makna | Contoh `error` |
|--------|-------|----------------|
| 200 | Sukses | — (`ok:true`) |
| 400 | Validasi gagal | `"Kode menu tidak valid"`, `"Voucher tidak berlaku"`, `"Password minimal 8 karakter"` |
| 401 | Sesi tidak valid/berakhir | `"Sesi berakhir atau tidak terautentikasi"` |
| 403 | Akses ditolak / akun diblokir | `"Akses ditolak"`, `"Akun diblokir"` |
| 404 | Tidak ditemukan / endpoint dihapus | `"Pesanan tidak ditemukan"`, `"Endpoint not found"` |
| 409 | Konflik | `"Email sudah terdaftar"`, `"Kode barang sudah dipakai"`, `"Stok tidak cukup"` |
| 429 | Rate limit | `"Terlalu banyak percobaan. Coba lagi nanti."` |
| 500 | Error internal (pesan generik) | `"Terjadi kesalahan pada server"` |
| 503 | Maintenance / lock sibuk | pesan maintenance / `"Server sedang sibuk, coba lagi"` |

---

## 11. Client Data Layer & Keamanan Frontend

### 11.1 API Client (TypeScript, `src/lib/api`)

- **Konfigurasi:** `VITE_API_URL` wajib ada saat build; tidak ada URL hardcoded; tidak ada adapter lokal pada build produksi. Jika kosong saat dev, request gagal dengan pesan konfigurasi (bukan fallback lokal).
- **Rate limiter FIFO:** antrean global; jarak antar-awal request ke host `script.google.com` minimal **1000 ms** (termasuk retry). Permintaan ke host lain tidak dibatasi.
- **Retry exponential backoff:** `[1000, 2000, 4000]` ms untuk error jaringan/timeout/`code >= 500`; **tidak** retry untuk `400/401/403/404/409/429`. Maks 3 retry.
- **Timeout:** `AbortController` 25 dtk default (login 15 dtk).
- **Envelope:** parse JSON; `ok === true` → data; selain itu lempar `ApiError { code, message, meta }`.
- **SWR cache & TTL** (fresh / stale max):

| Resource | Fresh | Stale max | Akses |
|----------|-------|-----------|-------|
| Products | 45 dtk | 300 dtk | publik |
| Settings | 60 dtk | 300 dtk | publik |
| Announcements | 30 dtk | 180 dtk | publik/member |
| Transactions (admin) | 30 dtk | 180 dtk | admin (memori) |
| Users | 45 dtk | 300 dtk | admin (memori) |
| Schedules | 45 dtk | 300 dtk | admin (memori) |
| Audit | 20 dtk | 120 dtk | admin (memori) |
| Session/profile | 60 dtk | 60 dtk | memori |

- **In-flight coalescing:** GET identik yang bersamaan berbagi satu promise.
- **SWR:** sajikan data cache (stale) lalu revalidasi sekali di latar; `mutate`/invalidasi setelah mutasi.
- **Optimistic update:** untuk CRUD produk, jadwal, pengumuman, status transaksi, blokir user, settings; simpan snapshot sebelumnya, rollback + toast error bila gagal.
- **Cache storage:** publik boleh di memori + `sessionStorage` (`lessfile.cache.v2.<resource>`, berisi data publik saja); admin/private **hanya memori**; semua cache dibersihkan saat logout/401. Saat boot, hapus key lama `lessfile_sheets_db_v1`, `lessfile_admin_session`, `lessfile_user_session`, `lessfile_api_base`, cache WASM lama.
- **401 handling:** jangan fallback lokal; bersihkan sesi & cache; arahkan ke login (`/admin` atau `/akun/masuk`) dengan pesan "Sesi berakhir".

### 11.2 Sesi & Idle Timeout

- **Admin:** token + `expires_at` di `sessionStorage` key `lessfile.admin.session`. Idle timeout **30 menit** dihitung dari aktivitas pengguna (pointer/keyboard/touch/scroll, throttle 1 dtk); saat habis → panggil `POST /auth/logout` → hapus sesi & cache → redirect `/admin?reason=idle`. Menutup tab menghapus `sessionStorage`.
- **Member:** token opaque di `localStorage` key `lessfile.member.session`; server TTL 6 jam; 401 → hapus sesi & redirect login.
- **Logout manual:** selalu panggil endpoint server dan tunggu (timeout 5 dtk) sebelum menghapus token; bila jaringan gagal, tampilkan toast peringatan namun tetap hapus sesi lokal.

### 11.3 Keamanan Frontend

- **XSS:** dilarang `dangerouslySetInnerHTML` untuk data dinamis (ESLint rule); React escaping; validasi URL gambar/WhatsApp; tidak mengeksekusi HTML dari pengumuman/deskripsi.
- **CSP (meta di kedua shell):**
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://script.google.com https://script.googleusercontent.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
  - Skrip boot tema diletakkan di file eksternal `theme-init.js` (bukan inline) agar `script-src 'self'` terpenuhi.
  - Font Plus Jakarta Sans wajib dibundel lokal (`@fontsource-variable/plus-jakarta-sans` atau file `.woff2` di `public/fonts/`) karena `font-src 'self'` memblokir CDN Google Fonts.
  - `style-src 'unsafe-inline'` dipertahankan untuk style dinamis React/Chart; semua CSS aplikasi tetap bundled.
  - Catatan: `frame-ancestors` diabaikan browser bila lewat meta; dokumentasikan sebagai batasan GitHub Pages.
- **Admin `noindex`:** entry `admin/index.html` memiliki `<meta name="robots" content="noindex,nofollow">`; `404.html` mengarahkan path `/lessfile/admin/*` ke shell admin; `robots.txt` memuat `Disallow: /lessfile/admin/`.
- **Deep link GitHub Pages:** `404.html` + `404-init.js` (eksternal) menyimpan path asli ke `sessionStorage`; `main.tsx`/`admin.tsx` wajib memanggil `history.replaceState` sebelum React Router mount agar refresh `/lessfile/admin/barang` atau `/lessfile/akun/riwayat` tidak terlempar ke `/lessfile/admin/`.
- **Tanpa rahasia di bundle:** hanya `VITE_API_URL` (URL publik); tidak ada password/hash/secret.
- **Dependencies:** minimalkan; `npm audit` di CI; kunci versi (`package-lock.json`).

---

## 12. Non-Functional Requirements

| Kategori | Ketentuan |
|----------|-----------|
| **Performas** | Initial JS+CSS storefront ≤220 KB gzip; chunk admin & Chart.js lazy; LCP ≤2,5 dtk (4G mobile tersimulasi), CLS ≤0,1, INP ≤200 ms; gambar WebP dengan dimensi eksplisit + lazy; font `woff2` subset & preload; SWR + caching; tidak ada request saat tab admin tersembunyi |
| **Aksesibilitas** | WCAG 2.2 AA: kontras teks ≥4,5:1 (large ≥3:1), kontrol ≥3:1; fokus terlihat di Light/Dark; navigasi keyboard penuh; focus trap di dialog/sheet; `aria-label` pada ikon; error form terhubung; `aria-live` toast; `prefers-reduced-motion`; target sentuh ≥40px (desain 44px); skip-link |
| **Responsif** | Lolos 9 breakpoint (320, 360, 390, 430, 768, 960, 1024, 1280, 1440) untuk seluruh route storefront & admin: 0px overflow halaman/komponen; `dvh` + `env(safe-area-inset-bottom)`; tidak ada teks terpotong tanpa alternatif |
| **Kompatibilitas** | Chrome/Edge/Firefox/Safari 2 versi terakhir; iOS Safari 16+; Android Chrome; `Intl`, `dvh`, container queries (dengan fallback yang wajar) |
| **SEO storefront** | `<title>`, meta description, OG/Twitter card, canonical, JSON-LD `Restaurant`/`Menu` (data statis), sitemap opsional; bahasa `lang` mengikuti locale; admin `noindex` |
| **Keandalan** | Error boundary per route; retry manual; tidak ada fallback lokal; toast error jelas; optimistic rollback; checkout idempoten |
| **Privasi** | Cache admin di memori; tidak ada PII di localStorage; token admin di `sessionStorage`; pembersihan saat logout/401; `referrer` aman |
| **Kualitas kode** | TypeScript strict; ESLint + Prettier; test unit (parser menu, kalkulasi, API client, CSV, validasi), test backend (mock Apps Script), E2E Playwright; CI wajib hijau |
| **Dokumentasi** | `README.md` baru: arsitektur React/Vite, 8 sheet, env `VITE_API_URL`, prosedur `setupInitialAdmin` manual (tanpa password contoh), deploy; dokumen ini & runbook cutover |

---

## 13. Acceptance Criteria

### 13.1 Backend & Keamanan

- [ ] Token `lf_`/`lfu_` palsu (Base64 `email:timestamp`) ditolak `401` di semua endpoint admin/member.
- [ ] Token sesi valid tersimpan di `CacheService`, kedaluwarsa sesuai TTL, dan langsung `401` setelah `POST /auth/logout`.
- [ ] Login gagal 5× dalam 15 menit → `429` (bahkan dengan password benar); sukses menghapus hitungan.
- [ ] `GET /transactions` tanpa token → `404`/`401` (endpoint publik dihapus); `GET /transactions/my` hanya mengembalikan pesanan email sesi; `POST /transactions/lookup` butuh ID + kontak cocok dan membalas `404` generik bila salah.
- [ ] `GET /announcements` tanpa token tidak memuat `target_emails`, `created_by`, atau voucher `specific`; member hanya menerima voucher yang emailnya ada di target.
- [ ] Tidak ada respons API mana pun (termasuk `/users`, `/auth/profile`, `/backup`, error 500) yang memuat `password_hash` atau `TOKEN_SECRET`.
- [ ] `POST /users` publik tidak ada; registrasi dengan email yang sudah terdaftar → `409` tanpa mengubah baris lama.
- [ ] Password baru <8 karakter ditolak; hash tersimpan berformat `sha256$<salt>$<hash>`; login dengan hash lama berhasil dan otomatis di-rehash.
- [ ] `setupInitialAdmin` manual berfungsi di spreadsheet kosong; `AdminAuth` tidak pernah ter-seed otomatis.
- [ ] Checkout dengan `amount:1`, `discount_idr:999999`, `type:"OUT"`, `status:"Selesai"`, upgrade pada item tidak eligible, kode `"47"` / `"00046"` (→ `"0047"` / `"0046"`), qty melebihi stok, atau qty negatif: server menghitung ulang / menolak; transaksi valid selalu `type:"IN"`, `status:"Proses"`, `amount` sesuai harga server − diskon server; stok berkurang tepat; stok tidak pernah negatif.
- [ ] `POST /transactions` dengan token member valid selalu menyimpan `user_email` dari sesi (nilai `body.customer.email` yang berbeda diabaikan) sehingga pesanan muncul di `GET /transactions/my`; tanpa token tetap berjalan sebagai guest.
- [ ] Dua checkout bersamaan untuk stok terakhir: satu sukses, satu `409`; tidak ada lost update; audit & transaksi lengkap.
- [ ] Submit ulang `client_order_id` yang sama mengembalikan pesanan sama tanpa mengurangi stok lagi.
- [ ] Payload formula (`=IMPORTDATA(...)`, `+1`, `-1`, `@SUM`) di semua field teks tersimpan sebagai teks dan aman di CSV export.
- [ ] `POST /sync/import`, `/reset`, `/sheets/init`, `POST /audit` tidak tersedia; `/backup` hanya owner & tanpa hash.
- [ ] Pembatalan pesanan `Proses → Batal` mengembalikan stok tepat sekali; transisi status ilegal ditolak.

### 13.2 Frontend & Fungsional

- [ ] Semua route storefront & 8 modul admin berfungsi tanpa error konsol; tidak ada `dangerouslySetInnerHTML` untuk data dinamis.
- [ ] Katalog menampilkan seluruh item dari `data/lessfilemenu.txt` + gambar `material/*.webp` yang benar; harga/stok overlay server; varian & upgrade +Rp4.000 bekerja sesuai aturan.
- [ ] Voucher dapat dimasukkan di quick cart/inspector/drawer/bottom sheet dan `/cart`, menghasilkan diskon & total yang sama di semua permukaan; nilai final sama dengan respons server.
- [ ] Checkout sukses membuka WhatsApp dengan ID & total kanonik; kegagalan jaringan/server menampilkan error inline dan **tidak** membuka WhatsApp; double-click tidak membuat pesanan ganda.
- [ ] Member dapat daftar (min 8), login, edit profil, CRUD alamat (maks 10), melihat riwayat sendiri, logout; user diblokir tidak dapat login/memakai token lama.
- [ ] Lacak pesanan guest bekerja dengan ID + email/HP; kontak salah → pesan generik.
- [ ] Dashboard: skeleton → data; auto-refresh 60 dtk berhenti saat tab tersembunyi dan aktif kembali saat visible; chart responsif tanpa overflow; tidak ada teks `...`.
- [ ] Barang: CRUD, import CSV tervalidasi (baris error dilaporkan), export CSV formula-safe; audit tercatat.
- [ ] Uang & Transaksi: transaksi manual IN/OUT, ubah status `Proses → Selesai/Batal`, Batal restore stok, tabel responsif `tabular-nums`.
- [ ] Jam & Shift: kalender mini tidak overflow di 9 breakpoint, date picker Astryx, CRUD shift + durasi otomatis.
- [ ] User: daftar tanpa `password_hash`, blokir/buka blokir berfungsi.
- [ ] Pengumuman & Voucher: CRUD, target email multi, konflik kode voucher aktif (`all`/target sama) ditolak, audience specific hanya untuk member target.
- [ ] Pengaturan: update setting publik tercermin di storefront; maintenance memblokir checkout; ubah password admin memaksa login ulang; backup owner tanpa hash.
- [ ] Audit Log read-only dengan 500 entri terbaru & filter; logout tercatat sebelum revoke.
- [ ] i18n ID/EN parity 100%; tidak ada string placeholder ("Astryx Ordering", "BUKA NOW", "Akses Default", `...`, `0` statis); bahasa & tema bertahan setelah reload (satu atribut `[data-astryx-colors]`).

### 13.3 Desain, Responsif & Aksesibilitas

- [ ] Hanya satu sistem token Astryx; tidak ada `brand.css` override, `!important` token, `data-admin-theme`, atau font Antropik di UI; Bloodwine & Sunflare digunakan sesuai peran; kontras tervalidasi (Lighthouse/axe).
- [ ] Login admin `/admin` berpola Login Split: kartu max-width 1000px; container ≤511px menumpuk visual di atas dengan `max-height`; error inline, loading, EmptyState sukses sebelum redirect; tanpa hint kredensial/OAuth/signup.
- [ ] 0px horizontal overflow halaman & komponen internal di 320, 360, 390, 430, 768, 960, 1024, 1280, 1440 untuk seluruh route.
- [ ] Storefront: katalog 2 kolom + cart drawer di 1024–1279 (kartu ≥300px); 3 kolom penuh 240/1fr/340 di ≥1280; bottom nav + bottom sheet + floating cart tanpa tumpang tindih; header mobile menampilkan brand utuh.
- [ ] Admin: sidebar off-canvas <960; topbar ringkas <480 (judul ≥120px); KPI 1 kolom <480, 2×2 480–1279, 4 kolom ≥1280; kalender mini sel ≥40×40 dan tanpa overflow di 320–1440; tabel 7–10 kolom responsif.
- [ ] Semua target sentuh ≥40px (44px di alur utama mobile); input `font-size:16px` di ≤768px; toast tidak menimpa topbar/bottom nav; floating bar tidak menimpa bottom nav (gap ≥8px); `dvh` + `env(safe-area-inset-bottom)` dipakai.
- [ ] Lighthouse storefront (mobile): Performance ≥90, Accessibility ≥95, Best Practices ≥90, SEO ≥90; admin Accessibility ≥95.

### 13.4 Rilis & Dokumentasi

- [ ] `npm run build` base `/lessfile/` sukses; deep link `/lessfile/admin/barang` & `/lessfile/akun/riwayat` bekerja saat refresh langsung via `404.html` + `404-init.js` (path asli disimpan, `history.replaceState` sebelum React Router mount); aset `data/`, `material/`, font lokal termuat dari `/lessfile/` tanpa request ke CDN Google Fonts (`font-src 'self'`).
- [ ] `VITE_API_URL` menunjuk URL deployment target; tidak ada URL GAS hardcoded di `src/`.
- [ ] CSP & meta `noindex` terpasang; tidak ada pelanggaran CSP di konsol saat boot/runtime.
- [ ] CI: lint, typecheck, unit test, E2E smoke, build, deploy `app/dist` ke GitHub Pages; tidak ada langkah Rust.
- [ ] `README.md` & dokumentasi bersih dari kredensial default, menjelaskan arsitektur baru, 8 tab, setup admin manual, dan deploy.

---

## 14. Asumsi, Batasan & Risiko Produk

| Risiko | Mitigasi di PRD |
|--------|-----------------|
| Apps Script lambat/timeout saat sheet membesar | Lock + batas import + audit 500 baris + SWR + tampilkan loading/retry; pertimbangkan arsip berkala |
| `CacheService` evict sesi lebih awal | Fail-closed → login ulang; TTL pendek; tidak menyimpan data penting hanya di cache |
| `CacheService` tidak mendukung increment atomik untuk rate limit | Kunci per email + lock bila perlu; batas longgar masih efektif menahan brute-force |
| GitHub Pages tidak mendukung header keamanan | Meta CSP, tanpa inline script, tanpa `dangerouslySetInnerHTML`, `noindex` shell admin, validasi server ketat |
| Migrasi hash password lama | Rehash transparan saat login; `resetAdminPassword` manual untuk akun yang tidak bisa login |
| Kehilangan data saat cutover | Tag `pre-v2`, backup spreadsheet sebelum cutover, deployment Apps Script berversi, rollback plan (dokumen 03) |
| Perbedaan zona waktu | Semua tanggal/hari memakai `Asia/Jakarta` di server & format `Intl` di client |
