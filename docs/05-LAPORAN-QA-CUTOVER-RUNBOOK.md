# Laporan Verifikasi QA Phase 3 & Runbook Cutover Produksi

Dokumen ini merangkum hasil eksekusi otomatis **Phase 3 (`P3-01` s/d `P3-04`)** terhadap build kandidat SPA `app/` dan backend `scripts/google-apps-script/Code.gs` v2, serta panduan operasional **Cutover & Rollback (`P3-05` s/d `P3-08`)**.

---

## 1. Ringkasan Hasil Audit Checklist A–G

| Area | Cakupan Uji Otomatis | Bukti & Perintah Verifikasi | Status |
|---|---|---|---|
| **A. Keamanan (`A-01`..`A-25`)** | Token HMAC `lfs_<jti>.<sig>`, PBKDF2-SHA256 + migrasi hash lama, tanpa auto-seed admin, rate-limit login & lookup, checkout server-authoritative + idempotensi `client_order_id`, lock contention `503`, maintenance `503`, sanitasi formula injection `'`, penghapusan endpoint berbahaya (`404`), XSS literal escaping, 0 pelanggaran CSP, pembersihan key legacy saat boot, logout server sebelum hapus sesi, `401` tanpa fallback lokal | `node --test tests/backend/*.test.mjs` (**19/19 PASS**) & `cd app && npm run test:qa` | **PASS** |
| **B. Storefront (`B-01`..`B-14`)** | 46 item menu & 3 cabang dari `data/*.txt`, 0 aset `404`, upgrade `+Rp 4.000` khusus kategori `Chicken Burger`, sinkronisasi voucher di 4 permukaan (Inspector `1280px`, Drawer `1024px`, Bottom Sheet `390px`, `/cart`), pemblokiran WhatsApp saat server error `409`, pelacakan pesanan tamu, registrasi/profil/alamat/riwayat member, isolasi voucher personal, persistensi `ID/EN` & `Light/Dark`, redirect route legacy | `cd app && npm test` & `npm run test:e2e` & `npm run test:qa` | **PASS** |
| **C. Admin 8 Modul (`C-01`..`C-16`)** | `LoginSplit` container query `≤511px`, guard sesi `sessionStorage`, idle timeout 30 menit, skeleton KPI Dashboard, **0 request auto-refresh saat tab `hidden`**, Chart.js v4 lazy (Bloodwine & Sunflare), CRUD Barang + CSV formula-safe, Uang manual `IN/OUT` + pemulihan stok sekali saat `Proses → Batal`, kalender Jam & date picker Astryx (tanpa Flatpickr), blokir User mencabut sesi aktif, Pengumuman chips email & cek duplikasi voucher `409`, Pengaturan ganti password → wajib login ulang & backup JSON Owner tanpa `password_hash`, Audit Log read-only, RBAC `staff` vs `owner` | `cd app && npm run test:e2e` & `npm run test:qa` | **PASS** |
| **D. Responsif (`D-01`..`D-15`)** | **153/153 kombinasi** (`17 route × 9 viewport`: `320`, `360`, `390`, `430`, `768`, `960`, `1024`, `1280`, `1440`): **0px horizontal overflow**, kartu katalog `1024px` `≥300px` (2 kolom + drawer), topbar admin `320px` judul `≥120px`, sel kalender `320px` `≥40×40px`, target sentuh mobile `≥40×40px`, input mobile `≥16px`, toast `≥8px` di bawah topbar, `100dvh` + `env(safe-area-inset-bottom)` | `cd app && npm run test:qa` (`app/qa-evidence/qa-report.json` + tangkapan layar `app/qa-evidence/screenshots/`) | **PASS** |
| **E. Design System & A11y (`E-01`..`E-10`)** | Satu sistem `[data-astryx-colors="Dark"]`, 0 `!important` token warna, 0 `data-admin-theme`, 0 font Antropik, rasio kontras **WCAG 2.2 AA (`≥4,5:1`)** seluruh pasangan warna Light & Dark, paritas leaf-key `id.json` vs `en.json` **100%**, 0 copy terlarang/kredensial default, 1 `<h1>` per halaman, semua tombol ikon ber-`aria-label`, `Esc` & focus trap pada Dialog/Sheet, `prefers-reduced-motion: reduce` | `cd app && npm test` (**13/13 PASS**) & `npm run test:qa` | **PASS** |
| **F. Performa (`F-01`..`F-08`)** | Initial Storefront JS+CSS = **`145.55 KB` gzip** (batas `≤ 220 KB` gzip); `hero-banner.webp` `59 KB` (`<500 KB`); font lokal `.woff2` `27 KB` (`font-display: swap`); 0 WASM; Chart.js `56.65 KB` gzip terisolasi lazy; FIFO rate-limiter `1000ms`, backoff `[1s, 2s, 4s]`, & GET coalescing | `cd app && npm run build` & `npm test` | **PASS** |
| **G. Build & Keamanan Paket (`G-01`..`G-06`)** | `npm audit` = **0 vulnerabilities**; `tsc -b` = 0 error; `eslint` = 0 error/warning; deep-link `404.html` + `404-init.js` + `history.replaceState` teruji; `robots.txt` & `<meta name="robots" content="noindex,nofollow">` pada admin; 0 URL GAS hardcoded di `app/src` | `cd app && npm audit && npm run lint && npm run typecheck && npm run build` | **PASS** |

---

## 2. Runbook Cutover Produksi (`P3-05` & `P3-06`)

> **Penting:** Sesuai kebijakan keamanan, password admin dan `TOKEN_SECRET` tidak pernah disimpan di repositori dan hanya dijalankan langsung oleh Pemilik di Google Apps Script Editor.

### Langkah A — Persiapan & Cutover Backend oleh Pemilik (Google Sheets + Apps Script)
1. **Backup Spreadsheet Produksi:**
   - Buka Google Spreadsheet produksi → klik **File → Make a copy** (simpan salinan bertanggal sebagai cadangan pra-v2).
2. **Tempel Kode Backend v2:**
   - Buka **Extensions → Apps Script** pada spreadsheet produksi.
   - Salin isi kode lama `Code.gs` ke catatan cadangan lokal Anda, lalu ganti seluruh isi editor dengan isi terbaru dari `scripts/google-apps-script/Code.gs` dan tekan **Save**.
3. **Inisialisasi Secret, Migrasi Skema & Akun Owner (Jalankan Sekali dari Toolbar Editor Apps Script):**
   - Pilih fungsi `setupSecrets` pada dropdown toolbar → klik **Run** (membuat `TOKEN_SECRET` acak di `ScriptProperties`).
   - Pilih fungsi `migrateSchemas` → klik **Run** (menambahkan kolom aditif `Transactions` secara idempoten tanpa merusak data lama dan memastikan ke-8 tab sheet siap).
   - Buat fungsi pembungkus sementara di bawah editor (hapus kembali segera setelah dijalankan), atau jalankan dari konsol Apps Script:
     - Jika tab `AdminAuth` masih kosong: panggil `setupInitialAdmin("email-owner-anda@domain.com", "PasswordKuatMinimal8Karakter", "Nama Owner")`.
     - Jika tab `AdminAuth` sudah memiliki baris email admin lama: panggil `resetAdminPassword("email-owner-anda@domain.com", "PasswordKuatMinimal8Karakter")` untuk menghash ulang dengan PBKDF2-SHA256.
4. **Update Deployment Web App (Pertahankan URL Produksi):**
   - Klik **Deploy → Manage deployments → Edit (ikon pensil)** pada deployment aktif.
   - Pada dropdown **Version**, pilih **New version** → klik **Deploy**.
   - Pastikan URL Web App tetap:
     `https://script.google.com/macros/s/AKfycbwGMGC7AeHJ4wJCiknENoNW3SmXdMpHrJl2f0MKFARIXccekHgBrfZdAhV7zinK50muGw/exec`

### Langkah B — Cutover Frontend & Pembersihan Legacy (`P3-06` & `P3-07`, Menunggu Persetujuan Pemilik)
Setelah Langkah A selesai dikonfirmasi Pemilik:
1. Buat git tag `pre-v2` pada commit terakhir sebelum cutover (`b38b937`).
2. Perbarui `.github/workflows/deploy.yml` agar menjalankan pipeline Node/Vite (`npm ci` → `lint` → `typecheck` → `test` → `build` dengan `VITE_API_URL` → unggah artefak `app/dist` ke GitHub Pages, tanpa Rust toolchain).
3. Hapus seluruh berkas legacy pra-v2 (`crates/`, `Cargo.toml`, `Cargo.lock`, `assets/`, `admin/*.html`, `cart/`, `user/`, `css/`, `js/`, `vendor/`, `i18n/` root lama, `index.html` root lama), perbarui `scripts/sync-assets.sh` & `README.md` (tanpa kredensial contoh).
4. Commit & push ke `origin main`, pantau GitHub Actions hingga live di `https://primathaa.github.io/lessfile/`.
5. Masuk ke `https://primathaa.github.io/lessfile/admin/` → buka modul **Barang → Impor CSV** untuk mengunggah 46 item menu hasil `node scripts/generate-products-csv.mjs > products-46.csv`, lalu jalankan smoke test live (1 pesanan uji → batalkan → pastikan stok pulih dan tercatat di **Audit Log**).

---

## 3. Prosedur Rollback Darurat (`P3-08`)

Apabila ditemukan kendala kritis dalam 24 jam pasca-cutover (gagal login admin massal, checkout gagal >5 menit, atau ketidakkonsistenan stok):
1. **Rollback Backend Apps Script (< 2 menit):**
   - Buka **Apps Script → Deploy → Manage deployments → Edit (ikon pensil)**.
   - Pilih **Version** tepat sebelum v2 → klik **Deploy** (URL `/exec` tidak berubah).
   - Catatan kompatibilitas skema: `migrateSchemas()` pada v2 hanya menambahkan kolom baru di sebelah kanan tabel `Transactions`, sehingga struktur kolom awal tetap utuh. Jika diperlukan pemulihan data penuh, gunakan salinan spreadsheet pra-v2 dari Langkah A.1.
2. **Rollback Frontend GitHub Pages (< 3 menit):**
   - Reset/revert branch `main` kembali ke tag `pre-v2` (`git revert` atau `git push --force-with-lease origin pre-v2:main`) sehingga GitHub Actions men-deploy ulang frontend pra-v2 secara serentak dengan backend v1.
