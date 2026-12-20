# Rencana Eksekusi Bertahap & QA Audit Checklist

**Tanggal:** 20 Desember 2026
**Mengacu pada:** [PRD](./02-PRD-LESSFILE.md) · [Audit & Gap Analysis](./01-AUDIT-GAP-ANALYSIS.md)
**Prinsip eksekusi:** setiap fase punya **gate keluar** yang terukur; produksi lama tetap hidup sampai gate Phase 3 lolos; tidak ada rahasia/kredensial yang ditulis ke repo atau ditampilkan di UI.

---

## 1. Ringkasan Roadmap

| Fase | Fokus | Estimasi indikatif* | Gate keluar utama |
|------|-------|---------------------|-------------------|
| **Phase 1** | Audit & Hardening Backend `Code.gs` | 4–6 hari kerja | Semua test keamanan backend lolos di **staging**; produksi belum diubah; skema & seed produk siap |
| **Phase 2** | Migrasi Frontend React + Vite + Astryx (storefront + 8 modul admin) | 10–15 hari kerja | Parity fungsional + build produksi lolos lokal/staging; 0 overflow 9 breakpoint pada build kandidat; copy & i18n bersih |
| **Phase 3** | Verifikasi Keamanan, QA Multi-Device, Cutover & Deployment | 4–6 hari kerja | Checklist QA hijau, cutover serentak sukses, rollback teruji, dokumentasi bersih |

\*Estimasi indikatif untuk 1 developer + 1 QA paruh waktu; bukan komitmen kontrak. Dapat diparalelkan: desain/komponen Phase 2 boleh dimulai setelah kontrak API Phase 1 terkunci.

```
Phase 1  ──────────► Gate 1 (backend staging aman)
                          │
Phase 2  ─────────────────┴──────────► Gate 2 (parity + UI lolos build kandidat)
                                             │
Phase 3  ────────────────────────────────────┴──► Gate 3 (cutover + verifikasi live)
```

---

## 2. Phase 1 — Audit & Hardening Backend `Code.gs`

**Tujuan:** menutup seluruh celah Critical/High di backend dan menyediakan kontrak API v2 yang siap dikonsumsi SPA. **Produksi tidak disentuh**; pekerjaan diverifikasi di deployment Apps Script staging dengan spreadsheet uji.

### 2.1 Daftar Task

| ID | Task | Deliverable | Dependensi |
|----|------|-------------|------------|
| P1-01 | Baseline & backup | Tag git `pre-v2`; salinan spreadsheet produksi (read-only backup); catat Deployment ID produksi & staging; catat URL target | — |
| P1-02 | Kerangka `Code.gs` v2 | Router endpoint + envelope `{ok, code, error?}`; helper `ok()`, `fail()`; logger internal aman; `sanitizeCell`, `normalizeMenuCode`, `normalizePhone`, `validateEmail`, validasi panjang/enum; wrapper `withLock(fn)` | P1-01 |
| P1-03 | Skema & setup manual | `migrateSchemas()` (tambah kolom `Transactions`: `user_phone, subtotal, discount_idr, voucher_code, items_json, stock_restored`); `getOrCreateSheet` tanpa seed `AdminAuth`; default Settings non-sensitif; `setupSecrets()`, `setupInitialAdmin(email,password,name)`, `resetAdminPassword(email,newPassword)` — hanya fungsi editor, bukan endpoint | P1-02 |
| P1-04 | Auth, sesi, password | `hashPassword`/`verifyPassword` salted SHA-256 + migrasi hash lama; token `lfs_<jti>.<sig>` HMAC `TOKEN_SECRET`; sesi `CacheService` TTL admin 2 jam / member 6 jam; rate-limit login 5 gagal/15 mnt; endpoint `/auth/login`, `/auth/logout`, `/auth/session`, `/auth/profile`, `/auth/password`, `/auth/user/register`, `/auth/user/login`, `/auth/user/profile` GET/PUT; audit LOGIN/LOGOUT/PASSWORD_CHANGE | P1-03 |
| P1-05 | Endpoint storefront aman | `/products` (publik aktif), `/settings` (allowlist publik), `/announcements` (filter server + sanitasi), `POST /transactions` (harga/upgrade/voucher/stok server, normalisasi kode 1–5 digit ke kanonik 4 digit, `IN`/`Proses`, token member opsional -> `user_email` dari sesi, lock, idempotensi, maintenance, formula-safe), `POST /transactions/lookup`, `GET /transactions/my` | P1-04 |
| P1-06 | Endpoint admin aman | `/admin/products` list/create/update/delete/import; `GET /transactions`, `POST /admin/transactions`, `PUT /transactions/:id` (transisi status + restore stok sekali), `DELETE /transactions/:id` (owner); `/schedules` CRUD; `/users` GET/PUT tersanitasi; `/admin/announcements` GET + `/announcements` POST/PUT/DELETE; `/admin/settings` GET + `PUT /settings` whitelist; `/audit` GET; `/backup` owner tersanitasi | P1-04 |
| P1-07 | Penutupan endpoint berisiko | Hapus `GET /transactions` publik, `POST /users` publik, `POST /audit`, `POST /sync/import`, `POST /reset`, `POST /sheets/init`; semua respons lewat `sanitizeUser`/`sanitizeAdmin`; error 500 generik | P1-05, P1-06 |
| P1-08 | Seed & migrasi data produk | Skrip `scripts/generate-products-csv.mjs` (port parser atau parsing `data/lessfilemenu.txt`) menghasilkan CSV 46 item dengan kode/nama/kategori/varian/harga; impor ke staging; prosedur impor ke produksi saat cutover (stok diisi pemilik); panduan impor CSV admin | P1-03 |
| P1-09 | Test harness backend | `tests/backend/` Node + `vm` memuat `Code.gs` dengan mock `SpreadsheetApp`, `CacheService`, `LockService`, `PropertiesService`, `Utilities`, `ContentService`, `LockService` (simulasi lock gagal/bersamaan); test untuk SEC-01 s.d. SEC-18, kalkulasi checkout, idempotensi, restore stok, filter announcements, sanitasi formula, migrasi hash, backup | P1-02..P1-08 |
| P1-10 | Deploy staging & laporan gate | Deploy `Code.gs` v2 ke deployment **staging** (spreadsheet uji); jalankan test harness + smoke curl staging; perbarui dokumentasi cara setup; review gate 1 | P1-09 |

### 2.2 Rincian Wajib `Code.gs` v2 (checklist implementasi)

- [ ] Semua tulis memakai `withLock` (`tryLock(15000)` → `finally releaseLock()`), termasuk register, checkout, CRUD, import, audit, ubah status, backup? (backup read-only tak perlu lock, cukup konsistensi).
- [ ] `setupInitialAdmin` menolak jika `AdminAuth` sudah punya baris; tidak ada jalur HTTP untuk memanggilnya.
- [ ] `TOKEN_SECRET` wajib ada; jika tidak ada → 401 untuk semua sesi.
- [ ] `sanitizeUser` menghapus `password_hash`; `sanitizeAdmin` menghapus `password_hash`; `sanitizeAnnouncementPublic` menghapus `target_emails` & `created_by`; `sanitizeBackup` menghapus hash di `AdminAuth` & `Users`.
- [ ] `POST /transactions` mengabaikan `amount`, `discount_idr`, `type`, `status`, `timestamp` dari body; selalu `IN` + `Proses`.
- [ ] Restore stok hanya saat transisi `Proses → Batal` dan `stock_restored !== "true"`.
- [ ] Semua string yang ditulis ke sheet melewati `sanitizeCell`; angka disimpan sebagai number.
- [ ] Error tak terduga → `{ok:false, code:500, error:"Terjadi kesalahan pada server"}`; detail hanya `console.error`.
- [ ] Update `migrateSchemas()` idempoten dan dipanggil aman pada sheet yang sudah berisi data lama.

### 2.3 Langkah Manual Pemilik/Operator (Phase 1–3)

> Dilakukan manusia di UI Google/Apps Script; AI/agent tidak memegang password produksi.

1. Buat salinan spreadsheet produksi sebagai **staging**; buat deployment Apps Script terpisah (Test deployment) untuk staging.
2. Di editor Apps Script staging: tempel `Code.gs` v2 → jalankan `setupSecrets()` → jalankan `setupInitialAdmin("<email pemilik>", "<password ≥8 karakter>", "<nama>")` → jalankan `migrateSchemas()`.
3. Deploy staging sebagai Web App (Execute as: Me, Who has access: Anyone) → catat URL staging untuk `VITE_API_URL` build kandidat.
4. Impor 46 produk via CSV di admin staging (atau fungsi seed) dan isi stok uji.
5. Saat cutover produksi: backup spreadsheet produksi → di editor Apps Script produksi tempel `Code.gs` v2 → jalankan `setupSecrets()`, `migrateSchemas()`, `setupInitialAdmin(...)` (atau `resetAdminPassword` untuk admin lama) → perbarui **deployment produksi yang sama** ke versi kode terbaru (URL target tidak berubah) → verifikasi smoke curl.
6. Rotasi/ubah password admin lama sebelum cutover; pastikan tidak ada kredensial default yang tersisa di `README.md`, UI, atau commit.

### 2.4 Gate Keluar Phase 1

- [ ] Seluruh test harness backend hijau (termasuk semua kasus Checklist A di Section 5).
- [ ] Smoke test staging: endpoint publik bekerja; endpoint admin butuh token; token palsu ditolak; tidak ada `password_hash` di respons mana pun.
- [ ] `git diff` tidak mengubah file produksi/URL frontend; produksi lama masih berjalan tanpa gangguan.
- [ ] Dokumen kontrak API final (boleh berupa komentar/README backend) disetujui tech lead.

---

## 3. Phase 2 — Migrasi Frontend React + TypeScript + Vite + Tailwind CSS v4 + Astryx

**Tujuan:** mengganti seluruh storefront & 9 halaman admin dengan satu SPA Astryx yang responsif, aman terhadap aturan frontend, dan terhubung ke backend staging.

### 3.1 Daftar Task

| ID | Task | Deliverable | Dependensi |
|----|------|-------------|------------|
| P2-01 | Scaffold SPA | `app/` Vite + React + TS strict + Tailwind v4 (`@tailwindcss/vite`) + React Router (`basename="/lessfile/"`); multi-entry `index.html` + `admin/index.html` (noindex); `public/404.html` + `404-init.js` (simpan path asli ke sessionStorage, `main.tsx`/`admin.tsx` panggil `history.replaceState` sebelum router mount); alias `@/`; ESLint/Prettier/Vitest/Playwright; `VITE_API_URL`; skrip `copy-assets` (data, material, i18n, font) | Gate 1 |
| P2-02 | Design system Astryx | `styles/tokens.css` (Light/Dark `[data-astryx-colors="Dark"]`, Bloodwine/Sunflare, spacing/radius/type/motion), font Plus Jakarta Sans self-hosted via `@fontsource-variable/plus-jakarta-sans`/woff2 lokal (tanpa CDN Google Fonts, CSP `font-src 'self'`), `theme-init.js` eksternal (tanpa inline script), `ThemeProvider`; primitives: Button, IconButton, Input, Select, Textarea, Field, Badge, Card, Tabs/Segmented, Pill, Skeleton, EmptyState, ErrorState, Toast, Dialog, Sheet/Drawer, Stepper, Table, Calendar, VoucherField, LoginSplit; `lucide-react` | P2-01 |
| P2-03 | Core library | API client (FIFO limiter 1000ms, retry `[1000,2000,4000]`, timeout, envelope, `ApiError`), SWR cache + TTL + in-flight coalescing + mutate/optimistic rollback, auth storage (`sessionStorage` admin, `localStorage` member), 401 handler tanpa fallback lokal, pembersih key lama; i18n ID/EN + parity test; formatter IDR/tanggal `Asia/Jakarta`; CSV RFC 4180 formula-safe; parser menu TS + unit test 46 item; WA message builder; normalisasi kode/HP; test unit | P2-01 |
| P2-04 | Storefront shell & katalog | AppShell responsif (sidebar ≥1024, inspector ≥1280, topbar, bottom nav <1024); hero; pil kategori; search; kartu menu + varian + toggle upgrade +Rp4.000; add-on list; overlay stok/harga server + fallback bundel; maintenance banner; notifikasi | P2-02, P2-03 |
| P2-05 | Cart & voucher sinkron | `useCartStore` persisten berversi; `VoucherField` + logika eligibility dipakai di quick cart/inspector, drawer, bottom sheet, `/cart`; stepper 44px; ringkasan subtotal/diskon/total; penanganan voucher invalid/kedaluwarsa/min order; empty cart state | P2-04 |
| P2-06 | Checkout & lacak pesanan | Form checkout + validasi; `client_order_id` idempoten; submit `POST /transactions`; State sukses + tombol/buka WhatsApp otomatis dari respons kanonik; error inline tanpa WhatsApp; pengosongan cart hanya setelah sukses; halaman `/lacak-pesanan`; SWR cache; rate limiter terlihat pada antrean request | P2-05 |
| P2-07 | Portal member | `/akun/masuk`, `/akun/daftar`, `/akun`, `/akun/alamat`, `/akun/riwayat`; sesi member + 401 handling; voucher personal; tombol keluar panggil logout server; route guard member | P2-03, P2-05 |
| P2-08 | Admin shell & login | `/admin` LoginSplit (container query ≤511px, error inline, loading, EmptyState sukses); guard sesi + `GET /auth/session`; sidebar off-canvas <960; topbar ringkas <480; idle timeout 30 mnt + panggil logout server; error boundary; menu 8 modul; route lazy + noindex | P2-02, P2-03 |
| P2-09 | Dashboard | 4 KPI + skeleton; auto-refresh 60 dtk visibility-aware + cleanup; tombol muat ulang; Chart.js v4 lazy `maintainAspectRatio:false` + resize; seri Bloodwine/Sunflare; kartu stok menipis, shift hari ini, pesanan proses; empty state | P2-08 |
| P2-10 | Modul Barang | Tabel/kartu, search/filter/sort, CRUD modal/sheet + validasi, optimistic update/rollback, konfirmasi hapus, CSV import preview + error per baris, CSV export formula-safe | P2-08 |
| P2-11 | Modul Uang & Transaksi | Ringkasan masuk/keluar/saldo/jumlah; filter tanggal/tipe/status/search; tabel 8–10 kolom responsif `tabular-nums`; detail sheet item; tambah transaksi manual; ubah status `Proses→Selesai/Batal`; hapus owner; export opsional | P2-08 |
| P2-12 | Modul Jam & Shift | Kalender mini responsif (sel ≥40px, full-bleed 320px), navigasi bulan, indikator shift, date picker Astryx (hapus Flatpickr), daftar & CRUD shift, durasi otomatis, peringatan konflik | P2-08 |
| P2-13 | Modul User & Pengumuman | User: tabel/kartu, detail, blokir/buka blokir, tanpa hash. Pengumuman: CRUD, target email chips, voucher config + validasi keunikan persis PRD 5.1 (`all` unik global; `specific` boleh sama untuk target email berbeda, tidak boleh duplikat untuk email target sama), preview kartu, toggle aktif | P2-08 |
| P2-14 | Modul Pengaturan & Audit | Pengaturan: profil toko, WhatsApp, jam buka, maintenance + preview, notifikasi + threshold, ubah nama admin, ubah password (revoke → login ulang), backup owner, status koneksi read-only. Audit: tabel read-only 500, filter, detail sheet | P2-08 |
| P2-15 | Copy, i18n, route legacy | Bersihkan placeholder ("Astryx Ordering", "BUKA NOW", "Semua Pesanan" sesuai glossary, "Akses Default", `...`, `0`); parity key ID/EN; redirect route lama (`/admin/home.html` → `/admin/dashboard`, `/admin/index.html` → `/admin`, `/cart/index.html` → `/cart`, `/user/*.html` → `/akun/*`); meta SEO storefront | P2-04..P2-14 |
| P2-16 | Test & build kandidat | Unit/component test (Vitest + Testing Library); E2E Playwright smoke terhadap mock/staging; `npm run build` + preview; cek bundle budget; parity checklist fungsional vs PRD; siapkan `app/` untuk QA Phase 3 | P2-09..P2-15 |

### 3.2 Gate Keluar Phase 2

- [ ] Semua modul storefront & admin berfungsi terhadap backend staging (bukan adapter lokal).
- [ ] Tidak ada fallback lokal / `localStorage` untuk sesi admin atau cache admin; `grep` memastikan tidak ada URL GAS hardcoded di `app/src`.
- [ ] Unit/component test hijau; build produksi sukses dengan `base: "/lessfile/"` dan deep link di `vite preview`/server statis.
- [ ] Audit copy & i18n: parity 100%, 0 string placeholder; tidak ada `dangerouslySetInnerHTML`.
- [ ] Build kandidat siap diuji QA Phase 3; kode legacy belum dihapus (menunggu cutover).

---

## 4. Phase 3 — Verifikasi Keamanan, Multi-Device QA & Deployment

**Tujuan:** membuktikan seluruh acceptance criteria, melakukan cutover serentak yang aman, membersihkan kode/dokumentasi legacy, dan menyiapkan rollback.

### 4.1 Daftar Task

| ID | Task | Deliverable | Dependensi |
|----|------|-------------|------------|
| P3-01 | Verifikasi keamanan backend & frontend | Jalankan Checklist A terhadap staging (otomatis + manual); uji konkurensi lock (paralel checkout stok terakhir), idempotensi, formula injection, XSS payload di semua field, CSP violation check, `grep` `password_hash` di semua respons, token palsu/kedaluwarsa/revoked, rate limit, akses lintas user (IDOR), backup owner-only | Gate 2 |
| P3-02 | QA responsif 9 breakpoint | Playwright matrix semua route storefront + admin pada 320/360/390/430/768/960/1024/1280/1440; assert 0 overflow halaman & komponen, KPI grid, katalog kolom, kalender sel ≥40px, touch target ≥40px, input ≥16px mobile, toast/topbar/nav tidak overlap, floating bar gap ≥8px; simpan screenshot bukti | Gate 2 |
| P3-03 | QA fungsional E2E | Checklist B & C: alur katalog→varian→upgrade→cart→voucher→checkout sukses/gagal→WhatsApp; lookup; member; seluruh 8 modul admin + CSV + kalender + status order + audit; auto-refresh pause saat tab hidden; permission owner/staff | P3-02 |
| P3-04 | Aksesibilitas & performa | axe/Lighthouse storefront & admin; keyboard & focus trap; kontras token; reduced motion; bundle analyzer; LCP/CLS/INP; perbaiki temuan sampai target PRD | P3-02 |
| P3-05 | Cutover backend produksi | Backup spreadsheet produksi; tag git `pre-v2`; update deployment Apps Script produksi ke `Code.gs` v2 (URL target tetap); jalankan setup manual pemilik (`setupSecrets`, `migrateSchemas`, `setupInitialAdmin`/`resetAdminPassword`); impor 46 produk + stok; smoke test endpoint produksi dari curl | P3-01 |
| P3-06 | Cutover frontend & verifikasi live | Build `app` dengan `VITE_API_URL` URL target; deploy GitHub Pages (dist); cek deep link, aset `/lessfile/`, CSP, noindex admin, redirect legacy; smoke test live (read-only + 1 transaksi uji dengan nominal/flag internal yang dihapus/dibatalkan sesuai prosedur); monitor 24 jam | P3-05 |
| P3-07 | Pembersihan legacy & dokumentasi | Setelah verifikasi live: hapus `crates/`, `assets/wasm/`, halaman `admin/*.html`, `assets/css/`, `assets/js/`, `js/`, `css/`, `vendor/`, `user/`, `cart/`, `index.html` legacy, `Cargo.toml`/`Cargo.lock`, `db/` bila tak terpakai (commit terpisah); ganti `scripts/sync-assets.sh` dengan skrip Node copy aset; perbarui `.github/workflows/deploy.yml` (npm ci/test/build/deploy `app/dist`); tulis ulang `README.md` tanpa kredensial; perbarui `.gitignore` | P3-06 |
| P3-08 | Rollback drill & serah terima | Dokumentasikan & uji langkah rollback (deployment Apps Script versi sebelumnya + GitHub Pages commit `pre-v2`); serahkan runbook, akun/secret hanya di tangan pemilik; laporan akhir QA ditandatangani | P3-06 |

### 4.2 Rencana Cutover & Rollback

**Pra-cutover**
- Tag `pre-v2` pada commit terakhir sebelum perubahan besar; backup spreadsheet (File → Make a copy) dan ekspor `Code.gs` lama.
- Pastikan tidak ada transaksi berjalan saat cutover (jendela sepi, mis. tutup toko).
- Jalankan Checklist A–G pada staging dengan build SPA yang akan dirilis.

**Urutan cutover**
1. Bekukan sementara pemesanan (opsional: aktifkan maintenance di backend lama atau umumkan jeda singkat).
2. Deploy `Code.gs` v2 ke deployment produksi (update deployment yang ada agar URL target tetap).
3. Jalankan setup manual pemilik + migrasi skema + impor produk; verifikasi `/products` & login admin.
4. Deploy build SPA ke GitHub Pages.
5. Smoke test live: storefront render, katalog & harga, login admin, dashboard, buat 1 pesanan uji (atau gunakan mode manual) lalu batalkan dan verifikasi stok kembali; cek audit log.
6. Pantau error konsol, respons API, dan kuota Apps Script; buka kembali pemesanan.

**Rollback (bila gate live gagal)**
- **Backend:** buka Apps Script → Deploy → kelola deployment → pilih versi sebelumnya → deploy (URL target tetap). Spreadsheet: pulihkan dari salinan backup bila migrasi skema/data bermasalah (kolom tambahan aditif tidak merusak data lama, tetapi restore penuh tersedia).
- **Frontend:** GitHub Pages → deploy ulang commit `pre-v2` (atau revert commit deploy). Catatan: frontend lama tidak kompatibel dengan backend v2; rollback harus **keduanya** (frontend + backend) ke versi pra-cutover.
- **Kriteria rollback:** login admin gagal massal, checkout gagal >5 menit, data stok/transaksi tidak konsisten, atau kebocoran data terdeteksi.

### 4.3 Gate Keluar Phase 3 (Go-Live Sign-off)

- [ ] Seluruh bagian Checklist A–G berstatus PASS dengan bukti (log test, screenshot, laporan Lighthouse).
- [ ] 0 temuan Critical/High terbuka.
- [ ] Cutover sukses; smoke test live lolos; rollback plan teruji/diketahui operator.
- [ ] Legacy code & kredensial default sudah dihapus; README baru terverifikasi.
- [ ] Pemilik menandatangani serah terima.

---

## 5. QA Audit Checklist Terukur

> **Cara pakai:** setiap baris punya kriteria lulus objektif. Tandai PASS/FAIL + tautan bukti (log/screenshot). Checklist A dijalankan di staging (dan sebagian di produksi pasca-cutover read-only).

### A. Keamanan (Backend & Frontend)

| ID | Test | Metode | Kriteria LULUS |
|----|------|--------|----------------|
| A-01 | Token admin palsu | Kirim `lf_` + base64(`admin@example.invalid`:`Date.now()`) ke `/admin/products`, `/users`, `/backup`, `/settings` PUT | Semua `401`; tidak ada data bocor |
| A-02 | Token member palsu | Kirim `lfu_` + base64(email:ts) ke `/auth/user/profile`, `/transactions/my` | `401`; tidak ada data |
| A-03 | Update profil tanpa token / lintas user | `PUT /auth/user/profile` tanpa token → 401; token member A dengan body `email: B` | 401; saat token A mengirim `email:B`, hanya profil A yang berubah |
| A-04 | Transaksi publik | `GET /transactions` tanpa token; `GET /transactions/my` token A | `/transactions` 404/401; `/my` hanya email A |
| A-05 | Lookup pesanan | `POST /transactions/lookup` dengan ID benar + kontak salah; kontak benar | Salah → `404` generik; benar → hanya pesanan itu; rate-limit >10/15 mnt → `429` |
| A-06 | Kebocoran announcements | `GET /announcements` tanpa token; token member target; token member lain; inspeksi key | Tanpa token & non-target tanpa voucher `specific`; tidak ada `target_emails`/`created_by` |
| A-07 | Kebocoran hash | Panggil `/users`, `/users/:id` PUT, `/auth/profile` PUT, `/backup`, `/auth/login`, error 500; `grep -i "password_hash\|sha256\$"` di semua respons | 0 kemunculan `password_hash`/hash; `/backup` owner-only (staff → 403) |
| A-08 | Registrasi & `POST /users` | `POST /users`; register email baru; register email sama; password 7 char | `POST /users` 404; register baru 200; duplikat 409 tanpa mengubah hash lama; <8 → 400 |
| A-09 | Hash & migrasi | Cek `AdminAuth`/`Users` di sheet: format hash; login dengan akun hash lama | Format `sha256$<salt>$<hash>`; login sukses → hash otomatis berubah ke format baru |
| A-10 | Tanpa auto-seed | Spreadsheet baru tanpa `AdminAuth` → panggil endpoint publik/admin | Tidak ada akun default tercipta; `setupInitialAdmin` manual membuat admin; panggilan kedua ditolak |
| A-11 | Rate-limit login | 5× password salah untuk email yang sama, lalu coba password benar dalam 15 mnt | Percobaan ke-6 → `429` walau password benar; setelah jendela/reset → sukses |
| A-12 | Sesi, TTL, revoke | Login → panggil endpoint → logout → pakai token lama; cek TTL | Token revoked → `401`; TTL admin 7200 dtk, member 21600 dtk di CacheService; audit LOGOUT tercatat sebelum revoke |
| A-13 | Manipulasi checkout | Kirim pesanan dengan `amount:1`, `discount_idr:999999`, `type:"OUT"`, `status:"Selesai"`, `timestamp` lampau; item `code:"47"`, qty 2, upgrade true pada item eligible; upgrade true pada item non-eligible; kode `9999`; item `code:"00046"` | Total = harga server × qty + 4000 (bila eligible) − diskon server; `type="IN"`, `status="Proses"`; upgrade pada item non-eligible ditolak `400`; kode `"47"` cocok `"0047"` dan `"00046"` cocok `"0046"`; kode tak dikenal `400` |
| A-14 | Voucher server & email sesi | Checkout dengan voucher fixed/percent valid, kedaluwarsa, min_order belum terpenuhi, voucher specific milik orang lain, voucher specific via token member yang benar; checkout dengan token member A + `body.customer.email` = email B | Valid → diskon benar; lainnya → 400/403 dengan pesan jelas; diskon tidak pernah melebihi subtotal; transaksi token A tersimpan atas email A dan muncul di `GET /transactions/my` walau body email B |
| A-15 | Stok & idempotensi | Checkout qty > stok → 409; checkout sukses kurangi stok tepat; ulang payload `client_order_id` sama | Stok tidak negatif; repeat idempotensi tidak menambah transaksi/stok berkurang lagi |
| A-16 | Konkurensi lock | Dua checkout paralel untuk sisa stok 1 (gunakan skrip paralel) | Tepat 1 sukses, 1 gagal 409; stok akhir 0; 1 baris transaksi; audit & data lain tidak hilang |
| A-17 | Maintenance | Set `maintenance_mode=true` → checkout | Ditolak `503` dengan pesan maintenance; storefront menonaktifkan checkout |
| A-18 | Formula injection | Isi nama/email/phone/address/notes/description/title/pengumuman/settings dengan `=1+1`, `=IMPORTDATA("http://x")`, `+SUM(1,2)`, `-2+3`, `@cmd`; periksa sheet & CSV export | Sel tersimpan sebagai teks (tidak ada formula dieksekusi); CSV export diawali `'` untuk sel berbahaya |
| A-19 | Endpoint destruktif | Panggil `POST /sync/import`, `/reset`, `/sheets/init`, `POST /audit` | Semua `404`; tidak ada perubahan data |
| A-20 | Transaksi & status | Admin `POST /admin/transactions` OUT; ubah order `Proses→Selesai`; `Proses→Batal`; coba `Selesai→Batal`; coba `PUT /transactions/:id` sebagai staff delete | OUT tercatat; Batal restore stok sekali (`stock_restored="true"`); transisi ilegal 409/400; delete non-owner 403 |
| A-21 | Fallback lokal & storage | Blokir API / kembalikan 401 → jalankan akses storefront/admin; cek `localStorage`/`sessionStorage` | Tidak ada fallback lokal; 401 → login ulang; sesi admin di `sessionStorage`; cache admin tidak di localStorage; key lama (`lessfile_sheets_db_v1`, dsb.) tidak ada |
| A-22 | Logout & idle | Klik logout; tunggu idle 30 mnt (atau percepat timer di test); periksa network & storage | `POST /auth/logout` terkirim **sebelum** token dihapus; storage & cache bersih; redirect login dengan pesan |
| A-23 | XSS & CSP | Isi field teks dengan `<img src=x onerror=alert(1)>`, `<script>`, `javascript:` URL; buka semua tampilan; cek konsol CSP | Teks dirender literal; tidak ada alert/eksekusi; 0 pelanggaran CSP; `dangerouslySetInnerHTML` tidak dipakai untuk data dinamis |
| A-24 | Admin noindex & header | Lihat source `admin/index.html` & DOM; cek `robots.txt`, meta CSP, `X-Content-Type-Options` tidak tersedia via Pages | Meta `noindex,nofollow` ada di shell admin; meta CSP ada di kedua shell; tidak ada inline script |
| A-25 | Error aman | Paksa error internal (mis. spreadsheet diubah/di-mock throw) | Respons `{ok:false, code:500, error:"Terjadi kesalahan pada server"}` tanpa stack trace/detail sheet |

### B. Fungsional Storefront

| ID | Test | Kriteria LULUS |
|----|------|----------------|
| B-01 | Muat katalog | Semua 46 item dari `data/lessfilemenu.txt` tampil; harga overlay dari `/products`; gambar `material/<code>.webp` sesuai; tidak ada 404 aset |
| B-02 | Varian & upgrade | Item dengan varian (mis. Honey Original 0007 / Spicy 0004) dapat dipilih sesuai kode; toggle upgrade hanya muncul untuk kategori Chicken Burger; harga +Rp4.000; item non-eligible tidak menampilkan upgrade |
| B-03 | Search & kategori | Cari nama/kode menampilkan hasil benar; pil kategori memfilter; hasil kosong menampilkan EmptyState |
| B-04 | Tambah & stepper | Tambah item, ubah qty via stepper (44px di mobile), hapus item; badge keranjang & total live akurat; stok habis menonaktifkan tombol |
| B-05 | Voucher sinkron | Masukkan kode di inspector ≥1280, drawer 1024–1279, bottom sheet mobile, dan `/cart`: kode, diskon, total identik; voucher invalid/kedaluwarsa/min order menampilkan pesan; voucher specific hanya untuk member target |
| B-06 | Checkout sukses | Isi form valid → submit → server mengembalikan ID & total kanonik → State sukses tampil → WhatsApp terbuka dengan pesan berisi ID, item, subtotal, diskon, total; keranjang kosong setelah sukses |
| B-07 | Checkout gagal | Simulasikan offline/500/401/409 stok habis → error inline + tombol Coba Lagi; **tidak ada** tab/URL WhatsApp terbuka; keranjang & form utuh; retry memakai `client_order_id` sama dan tidak menggandakan pesanan |
| B-08 | Double submit | Klik checkout 2× cepat → hanya 1 transaksi/stok berkurang 1× |
| B-09 | Maintenance | `maintenance_mode=true` → banner tampil; tombol checkout nonaktif dengan pesan; server juga menolak |
| B-10 | Lacak pesanan | `/lacak-pesanan` dengan ID + email/HP benar → detail & status; kontak salah → pesan generik |
| B-11 | Member auth | Daftar (password 7 ditolak, 8 diterima; email duplikat 409), login email/username, edit profil, CRUD alamat hingga 10, logout; 401 mengarahkan ke login |
| B-12 | Riwayat & voucher personal | `/akun/riwayat` hanya pesanan sendiri; voucher welcome muncul di notifikasi member & bisa dipakai checkout; member lain tidak melihatnya |
| B-13 | Bahasa & tema | Toggle ID/EN mengubah seluruh teks (tanpa key mentah); tema Light/Dark tersimpan setelah reload; satu atribut `[data-astryx-colors]` dipakai storefront & admin |
| B-14 | Route legacy | Akses `/lessfile/cart/index.html`, `/lessfile/user/riwayat.html` → diarahkan ke route baru yang sesuai; tidak 404 |

### C. Fungsional Admin (8 Modul)

| ID | Test | Kriteria LULUS |
|----|------|----------------|
| C-01 | Login Split | `/admin` tanpa sesi menampilkan LoginSplit; email/password salah → error inline `role=alert`; loading state; login benar → EmptyState sukses → redirect dashboard; ≤511px container menumpuk visual di atas (max-height ≤180px); tidak ada hint kredensial/OAuth/daftar |
| C-02 | Guard & sesi | Akses `/admin/barang` tanpa sesi → redirect login; token kadaluarsa/401 → login dengan pesan; tutup tab → `sessionStorage` hilang; 8 item menu sesuai |
| C-03 | Dashboard KPI & skeleton | Saat load awal tampil skeleton (bukan `...`); 4 KPI menampilkan angka benar & `tabular-nums`; tanpa `0` statis sebelum data |
| C-04 | Auto-refresh visibility | Biarkan dashboard terbuka; sembunyikan tab (CDP `Page.setWebLifecycleState`/ganti tab) > 65 dtk → **0 request**; kembali visible → 1 refresh bila data basi; unmount/route pindah → interval berhenti (tidak ada request berulang) |
| C-05 | Chart | Chart.js termuat lazy; tampil 7 hari; responsif saat resize 320→1440 tanpa overflow; warna seri Bloodwine & Sunflare; tooltip terbaca |
| C-06 | Barang CRUD | Tambah/edit/hapus barang dengan validasi kode input 1–5 digit dinormalisasi numerik ke 4 digit unik, harga/stok integer; optimistic update & rollback saat server error; konfirmasi hapus; audit tercatat |
| C-07 | Barang CSV | Import CSV valid (upsert by code) dan CSV dengan baris error (dilaporkan per baris, baris valid tetap masuk atau ditolak konsisten sesuai kontrak); export CSV dapat dibuka spreadsheet & formula-safe |
| C-08 | Uang & Transaksi | Ringkasan masuk/keluar/saldo benar; filter & search; tambah transaksi OUT manual; detail pesanan menampilkan item, subtotal, diskon, voucher; tabel/kartu responsif |
| C-09 | Status order | Ubah `Proses→Selesai`; ubah `Proses→Batal` → stok produk terkait bertambah sekali; perubahan kedua ditolak; audit STATUS tercatat |
| C-10 | Jam & Shift | Kalender mini menampilkan bulan, indikator shift, klik tanggal memfilter; date picker Astryx (Flatpickr tidak ada); CRUD shift, durasi otomatis; simpan shift → muncul di kalender & dashboard |
| C-11 | User | Daftar user tanpa kolom hash; detail alamat; blokir → login/token user langsung ditolak; buka blokir → bisa login lagi; audit tercatat |
| C-12 | Pengumuman & Voucher | CRUD pengumuman; target email chips tervalidasi; kode voucher duplikat untuk audience `all` atau target email sama ditolak 409; voucher percent/fixed/min order/expiry tersimpan benar; preview sesuai storefront; toggle aktif memengaruhi `/announcements` publik |
| C-13 | Pengaturan | Ubah `store_name`, `whatsapp_admin`, `open_hours`, `maintenance_mode` → tercermin di storefront; notifikasi & threshold tersimpan; ubah nama admin; ubah password → logout paksa & login dengan password baru; backup owner terunduh tanpa hash; URL API tidak dapat diedit |
| C-14 | Audit Log | Menampilkan 500 entri terbaru, read-only, filter/search; aksi admin sebelumnya (login, CRUD, settings, logout) tercatat; tidak ada tombol tambah/edit/hapus |
| C-15 | Toast & error | Paksa error server di setiap modul → toast muncul di bawah topbar (tidak menimpanya), pesan jelas, data rollback |
| C-16 | Role staff vs owner | Login staff: tidak melihat/mendapat 403 untuk backup & hapus transaksi; modul lain sesuai hak |

### D. Responsif & Tata Letak (9 Breakpoint)

> Jalankan otomatis untuk **setiap** route: storefront `/`, `/cart`, `/lacak-pesanan`, `/akun/masuk`, `/akun/daftar`, `/akun`, `/akun/alamat`, `/akun/riwayat`; admin `/admin` (login), `/admin/dashboard`, `/admin/barang`, `/admin/uang`, `/admin/jam`, `/admin/user`, `/admin/pengumuman`, `/admin/pengaturan`, `/admin/audit`.
> Viewport uji: **320×740, 360×740, 390×844, 430×932, 768×1024, 960×900, 1024×768, 1280×800, 1440×900**.

| ID | Test | Kriteria LULUS |
|----|------|----------------|
| D-01 | Overflow halaman | `document.documentElement.scrollWidth <= window.innerWidth` dan `document.body.scrollWidth <= window.innerWidth` di semua route × 9 viewport (toleransi 0px) |
| D-02 | Overflow komponen internal | Untuk kartu menu, tombol, tab, kalender, KPI, tabel wrapper, header items: `scrollWidth <= clientWidth + 1`; tidak ada teks terpotong tanpa ellipsis/tooltip |
| D-03 | Header storefront mobile | Pada 320px: brand/logo terlihat dengan lebar ≥96px; kontrol kanan maks 2 tombol (notif + overflow) + search baris kedua; 0 tumpang tindih |
| D-04 | Grid katalog | 320–1023: 2 kolom; **1024–1279: 2 kolom** di main + cart drawer (tanpa inspector); **≥1280: 3 kolom** dengan AppShell 240 / 1fr / 340; lebar kartu ≥300px di 1024 dan tidak ada elemen terpotong di 1280 (kartu ±200px) |
| D-05 | Bottom nav & floating cart | Mobile/tablet: bottom nav 5 item tinggi ≥56px, label 1 baris; floating cart bar berada ≥8px di atas bottom nav; saat bottom sheet terbuka floating bar tersembunyi; tidak ada overlap dengan `safe-area-inset-bottom` |
| D-06 | Admin KPI grid | Kolom KPI: 1 kolom <480px; **2×2 di 480–1279px** (termasuk 960 & 1024); 4 kolom ≥1280px; tinggi kartu stabil (±112–140px, tidak membengkak 218px); tidak ada teks meluber |
| D-07 | Admin topbar | 320px: judul halaman ≥120px (truncate rapi), kontrol ≤4 (hamburger, notif, overflow, dsb.); tidak ada tombol bahasa ganda di topbar sempit; ≥960 judul penuh |
| D-08 | Kalender mini | Tidak overflow di **320, 360, 960, 1280** (dan semua breakpoint); sel tanggal ≥40×40px di 320px; grid 7 kolom `minmax(0,1fr)`; kartu kalender di 960px membentang cukup (bukan 208px) |
| D-09 | Touch target | Semua tombol/ikon/tab/stepper/pill/input/select/item nav yang dapat disentuh di viewport ≤430px berukuran ≥40×40px (utama: stepper, tambah, upgrade, kategori, notif, segmented, tombol aksi admin, kalender, bottom nav); `min-width/min-height` terukur via bounding box |
| D-10 | Input mobile & iOS | Semua `input`, `select`, `textarea` pada viewport ≤768px memiliki computed `font-size >= 16px`; tinggi ≥40px (target 44px) |
| D-11 | Toast & overlap | Di 320–430px dan desktop: toast admin berada di bawah topbar (gap ≥8px) tanpa irisan (`rect.bottom(topbar) <= rect.top(toast)`); toast storefront tidak menimpa header/bottom nav/floating bar |
| D-12 | `dvh` & safe-area | Tidak ada `100vh` mentah tanpa fallback `100dvh` di CSS hasil build; `min-height` shell/sheet memakai `dvh`; padding bottom elemen sticky memakai `env(safe-area-inset-bottom)` (cek CSS + computed) |
| D-13 | Tabel admin | Semua tabel 7–10 kolom (Uang, Barang, User, Audit) di ≥768px: wrapper `overflow-x:auto` internal, header sticky, `tabular-nums` pada angka; <768px berubah jadi daftar kartu/baris prioritas tanpa overflow halaman |
| D-14 | Login Split container query | Container ≤511px: visual pindah ke atas `max-height ≤180px`, form di bawah, tanpa overflow; >511px: 2 kolom, kartu max-width 1000px; diuji di 320, 430, 768, 1280 |
| D-15 | Zoom & teks | Tidak ada `user-scalable=no`; layout tetap tanpa overflow pada 200% text zoom untuk halaman utama (smoke) |

### E. Design System, Copy & Aksesibilitas

| ID | Test | Kriteria LULUS |
|----|------|----------------|
| E-01 | Satu sistem token | Tidak ada `!important` untuk token warna di CSS aplikasi; tidak ada `data-admin-theme`; tidak ada font Antropik; Light/Dark memakai `[data-astryx-colors="Dark"]` untuk storefront & admin |
| E-02 | Peran warna | CTA utama & state aktif memakai Bloodwine; Sunflare hanya badge promo/voucher, bingkai logo, hero, seri chart 2; admin tidak memakai hero kuning-merah; tidak ada teks kuning di atas putih |
| E-03 | Kontras | Lighthouse/axe: 0 pelanggaran kontras serius; rasio token sesuai tabel PRD (≥4,5:1 teks normal); fokus terlihat di Light & Dark |
| E-04 | Tipografi & ikon | Plus Jakarta Sans termuat lokal; skala 12/14/17/20/24/29/35/42; ikon Lucide konsisten; tidak ada emoji sebagai ikon UI; KPI/tabel/harga `tabular-nums` |
| E-05 | Copy bersih | `grep` di build/i18n: tidak ada "Astryx Ordering", "BUKA NOW", "Akses Default", kredensial default, `...` placeholder KPI, `ax-btn-ghost`; tombol "Semua Pesanan" konsisten dengan glossary |
| E-06 | i18n parity | Test CI membandingkan leaf key `id.json` vs `en.json`: 0 selisih; tidak ada teks hardcoded di komponen (kecuali nama merek/angka) |
| E-07 | State UI | Skeleton pada loading KPI/tabel; EmptyState pada data kosong; ErrorState + retry pada gagal; tidak ada flash `...`/`0` palsu |
| E-08 | Keyboard & fokus | Semua alur utama dapat dioperasikan keyboard; dialog/sheet focus trap & mengembalikan fokus; `Esc` menutup; skip-link tersedia |
| E-09 | Screen reader & label | Semua input berlabel; tombol ikon ber-`aria-label`; error form `aria-describedby`; toast/pesan `aria-live`; heading hierarkis (1 H1 per halaman) |
| E-10 | Reduced motion | `prefers-reduced-motion: reduce` → durasi animasi/transisi ~0; tidak ada autoplay berat |

### F. Performa

| ID | Test | Metode | Kriteria LULUS |
|----|------|--------|----------------|
| F-01 | Bundle budget | `vite build` + analyzer | Initial JS+CSS storefront ≤220 KB gzip; chunk Chart.js/admin tidak masuk bundle awal; tidak ada WASM |
| F-02 | Lighthouse storefront | Mobile preset (4G tersimulasi) | Performance ≥90, Accessibility ≥95, Best Practices ≥90, SEO ≥90 |
| F-03 | Lighthouse admin | Mobile preset | Accessibility ≥95, Best Practices ≥90, Performance ≥80 (dashboard dengan chart lazy) |
| F-04 | Core Web Vitals | Lab/field | LCP ≤2,5 dtk, CLS ≤0,1, INP ≤200 ms (lab) |
| F-05 | Gambar & font | Network tab | `material/*.webp` lazy di bawah fold, dimensi eksplisit (tanpa CLS), font `woff2` subset & `font-display: swap`, tidak ada aset >500 KB di awal |
| F-06 | Request idle admin | Jaringan saat dashboard hidden 2 menit | 0 request refresh terjadwal; saat visible kembali maksimal 1 refresh |
| F-07 | API coalescing & limiter | Dua GET identik bersamaan; pantau timing request | 1 request jaringan (coalesced); jarak antar-request ke `script.google.com` ≥1000 ms |
| F-08 | Retry backoff | Simulasikan 500 3× lalu sukses | Retry berjarak ~1s, 2s, 4s; berhenti setelah sukses; tidak retry untuk 400/401/404 |

### G. Deployment, CI & Dokumentasi

| ID | Test | Kriteria LULUS |
|----|------|----------------|
| G-01 | Build & base path | `npm run build` sukses; semua aset dirujuk `/lessfile/...`; tidak ada URL GAS hardcoded (`grep -r "script.google.com" app/src` hanya env/tipe) |
| G-02 | Deep link GitHub Pages | Refresh langsung `/lessfile/admin/barang`, `/lessfile/akun/riwayat`, `/lessfile/cart` → shell tepat termuat (admin noindex), tanpa 404 aset |
| G-03 | Aset statis | `data/*.txt`, `material/*.webp`, `i18n`, font termuat dari `/lessfile/`; tidak ada gambar menu rusak |
| G-04 | CSP & noindex | Source `index.html` & `admin/index.html` memuat meta CSP & robots sesuai PRD; konsol 0 pelanggaran CSP; `/lessfile/robots.txt` melarang `/lessfile/admin/` |
| G-05 | CI pipeline | Workflow GitHub Actions: install → lint → typecheck → unit test → build → deploy Pages; tidak ada langkah Rust; gagal test = tidak deploy |
| G-06 | Tanpa kredensial | `grep -ri` kredensial default pada artefak aktif (`app/`, `scripts/`, `.github/`, `README.md`, `admin/`, `index.html`) = 0; tidak ada hint di UI; `Code.gs` tidak men-seed admin; kredensial lama sudah dirotasi di produksi (dokumen audit di `docs/` hanya bukti temuan dan dapat diredaksi setelah presentasi) |
| G-07 | Dokumentasi | README menjelaskan arsitektur SPA + 8 sheet, env, setup manual `setupInitialAdmin` (tanpa password contoh), impor produk, deploy, dan rollback |
| G-08 | Live smoke & rollback | Setelah cutover: storefront & admin staging/produksi sehat; endpoint target URL merespons; prosedur rollback (backend+frontend) terdokumentasi & pernah diuji di staging |
| G-09 | Kebersihan legacy | Kode Rust/WASM, 9 HTML admin lama, CSS/JS legacy, vendor Flatpickr terhapus; tidak ada file yatim di repo |

---

## 6. Matriks Bukti & Sign-off

| Area | Pemilik | Alat/Bukti | Status |
|------|---------|------------|--------|
| A. Keamanan | Backend dev + reviewer | Output test harness, curl log, laporan grep | ☐ |
| B. Storefront | Frontend dev + QA | Rekaman Playwright, screenshot | ☐ |
| C. Admin | Frontend dev + QA | Rekaman Playwright, screenshot | ☐ |
| D. Responsif | QA | Laporan matrix 9 viewport + screenshot | ☐ |
| E. Design/A11y | QA + desainer | axe/Lighthouse, checklist | ☐ |
| F. Performa | Frontend dev | Lighthouse JSON, bundle analyzer | ☐ |
| G. Deploy/Docs | Tech lead + pemilik | Log CI, URL live, README | ☐ |

**Kriteria Go-Live:** semua baris A–G PASS; 0 Critical/High terbuka; pemilik menyetujui cutover; rollback siap.

| Peran | Nama | Tanda tangan | Tanggal |
|-------|------|--------------|---------|
| Pemilik Brand | | | |
| Tech Lead | | | |
| QA | | | |
