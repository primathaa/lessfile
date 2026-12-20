# Prompt Eksekusi Teknis (Siap Salin untuk Coding Agent)

Dokumen ini berisi prompt per fase yang merujuk pada PRD dan QA Checklist. Jalankan **satu fase per sesi** dan jangan lanjut sebelum gate keluar fase sebelumnya terpenuhi. Ganti placeholder `<...>` sesuai kebutuhan.

> **Aturan umum untuk semua fase**
> - Bahasa dokumentasi & komentar: ringkas, mengikuti gaya repo; jangan menambah komentar AI-slop.
> - Jangan pernah menulis password, token, hash, atau `TOKEN_SECRET` asli ke repo, log, commit, atau pesan.
> - Jangan mengubah data/URL produksi pada Phase 1–2. Semua uji backend memakai spreadsheet & deployment **staging**.
> - Jangan menghapus kode legacy sebelum cutover Phase 3 terverifikasi (kecuali diminta eksplisit).
> - Setiap selesai task: jalankan test/lint yang relevan, laporkan file yang diubah, dan tandai checklist PRD/QA yang terpenuhi.

---

## Prompt Phase 1 — Hardening Backend `Code.gs`

```markdown
Kamu adalah senior backend engineer untuk proyek Chicken LessFille Solo.

## Konteks & Lokasi
- Repo: /home/primatha/youragen/lessfile/projek (branch main, git repo aktif).
- Baca wajib sebelum menulis kode:
  1. docs/README.md
  2. docs/01-AUDIT-GAP-ANALYSIS.md (bagian 3 Keamanan & bagian 7 Gap Analysis)
  3. docs/02-PRD-LESSFILE.md (bagian 4 Arsitektur, 5 Model Data, 10 Kontrak API & Keamanan)
  4. docs/03-RENCANA-EKSEKUSI-QA.md (bagian 2 Phase 1 & Checklist A)
  5. scripts/google-apps-script/Code.gs (kode existing, 573 baris)
- URL target produksi (JANGAN diubah/di-deploy sekarang):
  https://script.google.com/macros/s/AKfycbwGMGC7AeHJ4wJCiknENoNW3SmXdMpHrJl2f0MKFARIXccekHgBrfZdAhV7zinK50muGw/exec

## Misi (Phase 1)
Implementasikan ulang scripts/google-apps-script/Code.gs menjadi v2 yang aman sesuai PRD bagian 10,
tanpa menyentuh produksi. Semua pekerjaan diverifikasi di staging (deployment Apps Script terpisah
dengan spreadsheet uji). Frontend TIDAK diubah pada fase ini.

## Task Wajib (lihat P1-01 s.d. P1-10 di dokumen 03)
1. Buat helper inti: envelope {ok, code, error?}, error 500 generik, logger internal,
   sanitizeCell (prefix ' untuk string berawalan = + - @ \t \r), normalisasi kode menu 1–5 digit
   ke kanonik 4 digit (regex /^\d{1,5}$/ lalu String(parseInt(clean, 10)).padStart(4, "0"); mis.
   00046 -> 0046, 47 -> 0047),
   normalisasi HP Indonesia, validator email/panjang/enum/integer, withLock (LockService
   getScriptLock tryLock 15000 + finally release).
2. migrateSchemas(): tambah kolom Transactions di belakang: user_phone, subtotal, discount_idr,
   voucher_code, items_json, stock_restored (idempoten). getOrCreateSheet TIDAK boleh men-seed
   AdminAuth. Settings default non-sensitif dipertahankan.
3. Fungsi manual editor Apps Script: setupSecrets(), setupInitialAdmin(email, password, name)
   (tolak jika AdminAuth sudah ada), resetAdminPassword(email, newPassword). Tidak ada endpoint HTTP
   untuk fungsi ini. TOKEN_SECRET disimpan di ScriptProperties.
4. Password: salted SHA-256 format sha256$<salt>$<hex>, verify constant-time, dukung hash lama
   64-hex dan rehash otomatis saat login berhasil. Minimal 8 karakter.
5. Sesi: token lfs_<jti>.<sig> (HMAC-SHA256 jti dengan TOKEN_SECRET), sesi CacheService TTL admin
   7200 dtk / member 21600 dtk, verifikasi signature + cache + exp + akun + status Blocked.
   Endpoint: /auth/login, /auth/logout (audit admin dulu baru revoke), /auth/session,
   /auth/profile (PUT nama saja), /auth/password, /auth/user/register, /auth/user/login,
   /auth/user/profile GET & PUT (identitas dari sesi, email body diabaikan).
   Rate limit login 5 gagal / 15 menit per identifier (CacheService, key rl_login_<sha256>).
6. Storefront: GET /products (hanya Aktif + upgrade_eligible), GET /settings (allowlist publik:
   store_name, maintenance_mode, maintenance_message, whatsapp_admin, open_hours),
   GET /announcements (filter server: aktif, belum kedaluwarsa, audience all; bila token member
   valid tambahkan specific yang target_emails memuat email sesi; keluarkan field aman + voucher
   eligible; JANGAN pernah kirim target_emails/created_by),
   POST /transactions (server hitung ulang harga dari Products, upgrade 4000 hanya kategori
   Chicken Burger, normalisasi kode 1–5 digit ke kanonik 4 digit numerik seperti di atas, validasi
   qty 1-100 & maks 50 baris, tolak stok kurang, selalu type=IN & status=Proses, validasi voucher
   fixed/percent + min_order + expiry + audience specific wajib member target; token member
   opsional: bila token valid, user_email dipaksa dari email sesi token dan body.customer.email
   diabaikan agar riwayat member tidak bisa di-spoof; lock, kurangi stok, tulis
   Products+Transactions+audit, idempotensi client_order_id via CacheService 600 dtk, cek
   maintenance -> 503),
   POST /transactions/lookup (id + contact email/HP, respons generik 404, rate limit 10/15 mnt),
   GET /transactions/my (token member, hanya email sesi).
7. Admin (semua wajib token admin valid):
   - /admin/products GET/POST, /admin/products/:id PUT/DELETE, /admin/products/import (maks 500,
     validasi semua dulu, upsert by code, audit IMPORT).
   - GET /transactions (admin), POST /admin/transactions (manual IN/OUT), PUT /transactions/:id
     (status Proses->Selesai|Batal; Batal restore stok sekali lewat stock_restored; transisi ilegal
     ditolak), DELETE /transactions/:id (owner only).
   - /schedules GET/POST/PUT/:id/DELETE/:id (validasi tanggal/jam, durasi dihitung server).
   - /users GET (sanitized tanpa password_hash), /users/:id PUT (tanpa password_hash/email,
     status Aktif|Blocked), /admin/users POST (opsional, email unik, tanpa password).
   - /admin/announcements GET (lengkap), /announcements POST, /announcements/:id PUT/DELETE
     (validasi field, keunikan voucher_code persis PRD 5.1: audience all -> kode unik di antara
     pengumuman aktif; audience specific -> kode sama boleh untuk target email berbeda tetapi satu
     email target maksimal satu pengumuman aktif per kode, jangan tolak WELCOME5K untuk member
     berikutnya; audit).
   - /admin/settings GET, PUT /settings (whitelist key + validasi, audit SETTINGS).
   - /audit GET (500 terbaru, read-only).
   - /backup GET (owner only, dump 8 sheet, HAPUS password_hash dari AdminAuth & Users, audit).
8. Hapus total dari router: GET /transactions publik, POST /users publik, POST /audit,
   POST /sync/import, POST /reset, POST /sheets/init (kembalikan 404 Endpoint not found).
   Semua respons user/admin lewat sanitizeUser/sanitizeAdmin; error tak terduga generik.
9. Buat scripts/generate-products-csv.mjs yang membaca data/lessfilemenu.txt dan menghasilkan
   CSV 46 item (code,name,category,variant,price,stock,status) untuk diimpor ke staging/produksi.
10. Buat tests/backend/ (Node + vm) yang memuat Code.gs dengan mock SpreadsheetApp, CacheService,
    LockService, PropertiesService, Utilities, ContentService. Tulis test otomatis untuk seluruh
    Checklist A (A-01 s.d. A-25) yang relevan dengan backend: token palsu, rate limit, sesi/revoke,
    kebocoran hash, register/POST users, kalkulasi checkout & voucher (termasuk keunikan voucher
    `all`/`specific` dan `WELCOME5K` per member), stok, idempotensi, user_email dari sesi saat
    token member ada, konkurensi lock, formula injection, backup tersanitasi, error generik,
    endpoint dihapus.
    Sertakan npm script atau perintah `node --test tests/backend/*.test.mjs` yang jelas.

> **Catatan keunikan voucher (PRD 5.1):** jangan implementasikan "kode unik di antara semua
> pengumuman aktif". Aturan tepat: `audience="all"` unik global di antara pengumuman aktif;
> `audience="specific"` boleh berbagi kode yang sama untuk target email berbeda (registrasi tiap
> member otomatis membuat `WELCOME5K` specific), tetapi satu email target tidak boleh punya lebih
> dari satu pengumuman aktif dengan kode sama. Konflik dihitung per aturan ini dan dibalas `409`.

## Batasan
- Jangan mengubah file frontend, jangan menghapus kode legacy, jangan commit/push tanpa diminta.
- Jangan memakai kredensial produksi atau memanggil endpoint produksi yang mengubah data.
- Jangan menulis password/token asli di file test (gunakan nilai dummy yang jelas).

## Definisi Selesai
- Semua task di atas selesai; `node --test tests/backend` hijau.
- Ringkasan perubahan + hasil test + langkah manual pemilik untuk staging (setupSecrets,
  setupInitialAdmin, migrateSchemas, deploy staging) ditulis di laporan akhir.
- Tandai checklist Gate Phase 1 di docs/03-RENCANA-EKSEKUSI-QA.md (atau laporkan status tiap item).
```

---

## Prompt Phase 2 — Migrasi Frontend React + Vite + Astryx

```markdown
Kamu adalah senior frontend engineer + UI engineer untuk proyek Chicken LessFille Solo.

## Konteks & Lokasi
- Repo: /home/primatha/youragen/lessfile/projek
- Baca wajib sebelum menulis kode:
  1. docs/README.md
  2. docs/01-AUDIT-GAP-ANALYSIS.md (bagian 5 UI/UX & 6 Matriks Responsif)
  3. docs/02-PRD-LESSFILE.md (bagian 4, 6, 7, 8, 9, 10, 11, 12, 13)
  4. docs/03-RENCANA-EKSEKUSI-QA.md (bagian 3 Phase 2, Checklist B–F)
  5. Source existing untuk referensi perilaku & data (bukan untuk disalin mentah):
     data/lessfilemenu.txt, data/Chicken LessFille Solo.txt, i18n/id.json, i18n/en.json,
     crates/lessfile-wasm/src/customer/*.rs, admin/*.rs, crates/lessfile-core/src/parser.rs,
     material/*.webp, design/tokens/astryx-tokens.css, design/PROMPT-UPDATE-ASTRYX.md
- Backend target Phase 2: URL deployment STAGING (isi dari env VITE_API_URL, jangan hardcode).
  Kontrak API: PRD bagian 10. Jangan memakai adapter lokal atau fallback localStorage.
- Base path GitHub Pages: /lessfile/

## Misi (Phase 2)
Bangun SPA baru di folder app/ dengan React + TypeScript strict + Vite + Tailwind CSS v4 +
React Router (basename /lessfile/), design system Astryx terpadu (Bloodwine #780115, Sunflare
#F7B638, Plus Jakarta Sans, Lucide, Light/Dark via [data-astryx-colors="Dark"]), yang
menggantikan seluruh storefront dan 9 halaman admin. Folder legacy TETAP ADA sampai cutover.

## Task Wajib (lihat P2-01 s.d. P2-16 di dokumen 03)
1. Scaffold app/: Vite multi-entry (index.html storefront + admin/index.html ber-meta
   robots noindex,nofollow), public/404.html + 404-init.js untuk fallback SPA GitHub Pages
   (admin/* -> admin shell, lainnya -> storefront shell; 404-init.js menyimpan path asli ke
   sessionStorage lalu main.tsx/admin.tsx memanggil history.replaceState sebelum React Router
   mount agar refresh /lessfile/admin/barang tidak terlempar ke /lessfile/admin/), Tailwind v4 via
   @tailwindcss/vite, alias @/, ESLint + Prettier + Vitest + Playwright, script copy-assets untuk
   menyalin data/, material/, i18n/, font ke app/public (tanpa Rust).
2. Design system (PRD 6): tokens.css Light/Dark lengkap (kontras sesuai tabel), font Plus Jakarta
   Sans self-hosted woff2 via @fontsource-variable/plus-jakarta-sans atau file .woff2 lokal
   (jangan pakai CDN Google Fonts karena CSP font-src 'self'), theme-init.js eksternal (bukan
   inline script) untuk CSP, ThemeProvider
   dengan localStorage key tunggal. Primitives: Button, IconButton, Input, Select, Textarea, Field,
   Badge, Card, Tabs/SegmentedControl, Pill, Skeleton, EmptyState, ErrorState, Toast, Dialog,
   Sheet/Drawer (bottom sheet mobile + dvh + safe-area), Stepper 44px, Table, Calendar, VoucherField,
   LoginSplit. Semua target sentuh >=40px (44px alur utama), input 16px di <=768px, fokus terlihat,
   reduced motion, Lucide icons, tanpa !important token dan tanpa font Antropik.
3. Core lib: API client sesuai PRD 11 (POST envelope text/plain, FIFO limiter 1000ms untuk
   script.google.com, retry [1000,2000,4000] hanya untuk network/timeout/5xx, timeout 25s,
   SWR cache + TTL, in-flight coalescing, mutate + optimistic rollback, ApiError), auth storage
   (admin sessionStorage key lessfile.admin.session + idle 30 menit; member localStorage
   lessfile.member.session), 401 handler tanpa fallback lokal + pembersihan key lama,
   i18n ID/EN dengan parity test, formatter IDR/tanggal Asia/Jakarta, CSV RFC4180 formula-safe,
   port parser menu ke TS + unit test 46 item, WhatsApp message builder, normalisasi kode/HP.
4. Storefront (PRD 8): shell responsif (sidebar 240px >=1024, AppShell 3 kolom 240/1fr/340 >=1280,
   katalog 2 kolom di 1024-1279 + cart drawer, 2 kolom mobile/tablet, bottom nav + floating bar
   mobile dengan gap >=8px + safe-area); hero, pil kategori, search, kartu menu dengan varian,
   toggle Upgrade Paket +Rp4000 hanya kategori eligible, add-on list, overlay harga/stok dari
   /products; satu cart store untuk semua permukaan; VoucherField yang sama di inspector/drawer/
   bottom sheet//cart; checkout dengan client_order_id, submit POST /transactions, tampilkan total
   kanonik dari server, buka WhatsApp HANYA setelah sukses, error inline + retry tanpa WhatsApp,
   halaman /cart, /lacak-pesanan; portal /akun/masuk, /akun/daftar, /akun, /akun/alamat,
   /akun/riwayat; notifikasi; maintenance banner.
5. Admin (PRD 9): /admin LoginSplit (max-width 1000px, container query <=511px visual pindah ke
   atas max-height 180px, error inline role=alert, loading state, EmptyState sukses sebelum redirect,
   tanpa hint kredensial/OAuth/signup); guard + GET /auth/session; shell sidebar off-canvas <960,
   topbar ringkas <480 (judul >=120px, bahasa & tema di overflow), 8 modul lazy:
   Dashboard (skeleton, auto-refresh 60 dtk visibility-aware + cleanup, Chart.js v4 lazy responsive
   seri Bloodwine/Sunflare), Barang (CRUD + CSV import preview/validasi + export formula-safe),
   Uang & Transaksi (ringkasan, filter, tabel/kartu responsive tabular-nums, transaksi manual,
   ubah status, restore stok lewat server, delete owner), Jam & Shift (kalender mini tanpa overflow
   sel >=40px di 320px via full-bleed, date picker Astryx tanpa Flatpickr, CRUD), User (tanpa hash,
   blokir/buka), Pengumuman & Voucher (target chips, keunikan voucher sesuai PRD 5.1: `all` unik
   global, `specific` boleh sama untuk target berbeda; preview), Pengaturan (toko,
   WhatsApp, jam buka, maintenance + preview, notifikasi/threshold, nama admin, ubah password ->
   login ulang, backup owner, status koneksi read-only), Audit Log (read-only, filter, detail).
   Toast di bawah topbar; error boundary; idle timeout 30 menit panggil logout server sebelum hapus token.
6. Copy & i18n: hapus "Astryx Ordering", "BUKA NOW", "Akses Default", placeholder .../0;
   selaraskan "Semua Pesanan" dengan glossary; parity ID/EN 100%; redirect route legacy
   (/admin/index.html -> /admin, /admin/home.html -> /admin/dashboard, dst, /cart/index.html,
   /user/*.html); meta SEO storefront + JSON-LD; meta CSP sesuai PRD 11.3 di kedua shell.
7. Test: Vitest + Testing Library untuk parser, API client, cart/voucher, validasi, CSV, i18n parity;
   Playwright smoke terhadap mock atau staging untuk alur utama storefront & admin; pastikan
   `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` hijau. Ukur bundle awal
   (target <=220 KB gzip JS+CSS storefront) dan laporkan.

## Batasan
- Jangan mengubah Code.gs pada fase ini (kecuali menemukan ketidaksesuaian kontrak: laporkan,
  jangan diam-diam menambah fallback lokal).
- Jangan memakai dangerouslySetInnerHTML untuk data dinamis; jangan menambah inline script
  (CSP script-src 'self'); jangan memuat Google Fonts/CDN (font-src 'self' -> pakai font lokal);
  jangan menaruh sesi admin atau cache admin di localStorage.
- `404-init.js` harus menjaga path asli (sessionStorage) dan `main.tsx`/`admin.tsx` wajib
  `history.replaceState` sebelum React Router mount; uji refresh deep link admin & storefront.
- Jangan menghapus file legacy; jangan push/merge ke main tanpa instruksi.
- Jangan menulis kredensial default di test/UI/dokumentasi.

## Definisi Selesai
- Semua route storefront & 8 modul admin berfungsi terhadap backend staging.
- Build produksi base /lessfile/ sukses; deep link & 404 fallback bekerja di preview statis.
- Laporan akhir: daftar file, hasil test/build, ukuran bundle, checklist parity PRD 13.2–13.3
  yang sudah terpenuhi dan yang masih menunggu QA Phase 3.
```

---

## Prompt Phase 3 — Verifikasi, QA Multi-Device & Cutover

```markdown
Kamu adalah QA lead + release engineer untuk proyek Chicken LessFille Solo.

## Konteks & Lokasi
- Repo: /home/primatha/youragen/lessfile/projek
- Baca wajib:
  1. docs/README.md
  2. docs/02-PRD-LESSFILE.md (bagian 10–13, terutama Acceptance Criteria)
  3. docs/03-RENCANA-EKSEKUSI-QA.md (bagian 4 Phase 3, Checklist A–G, cutover & rollback)
  4. Laporan Phase 1 & Phase 2 (file/commit terakhir)
- Lingkungan: staging Apps Script + spreadsheet uji untuk semua uji destruktif; PRODUKSI hanya
  disentuh pada langkah cutover yang disetujui manusia. Jangan pernah memegang password admin
  produksi; langkah setup manual dijalankan pemilik.

## Misi (Phase 3)
1. Jalankan & otomatiskan seluruh Checklist A–G di dokumen 03 terhadap staging + build kandidat.
   Perbaiki temuan (bila perbaikan menyentuh backend/frontend, ikuti batasan fase masing-masing).
2. QA responsif otomatis: Playwright matrix 9 viewport (320, 360, 390, 430, 768, 960, 1024, 1280,
   1440) untuk semua route storefront & admin; assert:
   - 0 horizontal overflow halaman & komponen internal;
   - header mobile brand >=96px, kontrol kanan ringkas; katalog 2 kolom di 1024–1279 + drawer,
     3 kolom penuh 240/1fr/340 di >=1280; KPI admin 1 kolom <480, 2x2 480–1279, 4 kolom >=1280;
     kalender mini tanpa overflow dan sel >=40x40 di 320px; topbar 320 judul >=120px;
   - target sentuh >=40x40 di <=430px; input font-size >=16px di <=768px;
     toast tidak overlap topbar; floating bar >=8px di atas bottom nav; dvh + safe-area ada.
   Simpan screenshot/log sebagai bukti.
3. QA fungsional E2E: alur katalog -> varian -> upgrade -> cart -> voucher (di semua permukaan) ->
   checkout sukses (WhatsApp berisi ID & total kanonik) / gagal (tidak buka WhatsApp);
   lacak pesanan; member; seluruh 8 modul admin; CSV import/export; status order & restore stok;
   auto-refresh berhenti saat tab hidden; role staff vs owner; 401 tanpa fallback lokal;
   idle 30 menit memanggil logout.
4. Keamanan & kualitas: jalankan test backend, uji konkurensi checkout (dua paralel stok 1),
   formula injection, XSS payload, grep password_hash di semua respons, CSP violation,
   Lighthouse + axe; perbaiki sampai target PRD (0 Critical/High, Lighthouse storefront >=90,
   Accessibility >=95, 0 overflow).
5. Cutover (hanya setelah semua gate PASS dan persetujuan manusia):
   a. Backup spreadsheet produksi; tag git pre-v2; pastikan tidak ada transaksi berjalan.
   b. Minta pemilik menjalankan langkah manual di editor Apps Script produksi: tempel Code.gs v2,
      setupSecrets(), migrateSchemas(), setupInitialAdmin/resetAdminPassword dengan password
      pilihan pemilik, impor 46 produk + stok. Perbarui deployment produksi yang sama agar URL
      target tidak berubah.
   c. Build app/ dengan VITE_API_URL = URL target produksi, deploy ke GitHub Pages.
   d. Smoke test live: storefront, katalog, login admin, dashboard, 1 transaksi uji yang langsung
      dibatalkan & verifikasi stok kembali, audit log, deep link, CSP, noindex admin. Monitor 24 jam.
6. Pasca-cutover (setelah live terverifikasi): hapus kode legacy (crates/, assets/wasm/,
   admin/*.html lama, assets/css/, assets/js/, js/, css/, vendor/, user/, cart/, index.html lama,
   Cargo.toml/Cargo.lock, db/ bila tak terpakai) dalam commit terpisah; ganti scripts/sync-assets.sh
   dengan skrip Node copy data+material+i18n; perbarui .github/workflows/deploy.yml (npm ci,
   lint, typecheck, test, build app/dist, deploy Pages — tanpa Rust); tulis ulang README.md tanpa
   kredensial default dan tanpa hint password; pastikan ulang G-01..G-09.
7. Dokumentasikan rollback (deployment Apps Script versi sebelumnya + GitHub Pages commit pre-v2)
   dan lakukan drill di staging. Laporkan hasil semua checklist A–G dengan status PASS/FAIL + bukti.

## Batasan
- Jangan menghapus kode legacy sebelum cutover live dinyatakan sukses.
- Jangan commit/push atau mengubah produksi tanpa konfirmasi eksplisit manusia pada langkah cutover.
- Jangan menulis password/token asli ke file, log, atau laporan.

## Definisi Selesai
- Checklist A–G PASS (0 Critical/High), laporan QA + bukti tersedia, live sehat, rollback
  terdokumentasi & teruji, repo bersih dari legacy/kredensial, README baru.
```

---

## Prompt Singkat — Review Gate (opsional sebelum tiap cutover)

```markdown
Review perubahan repo Chicken LessFille Solo terhadap dokumen:
- docs/01-AUDIT-GAP-ANALYSIS.md (temuan Critical/High)
- docs/02-PRD-LESSFILE.md (Acceptance Criteria bagian 13)
- docs/03-RENCANA-EKSEKUSI-QA.md (Checklist A–G)

Fokus: (1) apakah semua temuan Critical/High sudah tertutup dengan bukti; (2) apakah ada
penyimpangan kontrak API, fallback lokal, kebocoran password_hash, atau pelanggaran CSP;
(3) apakah semua route lolos syarat responsif & aksesibilitas; (4) apakah cutover/rollback aman.
Keluarkan daftar temuan berperingkat dengan path file & baris, atau nyatakan GO / NO-GO.
Jangan mengubah kode pada sesi review ini.
```
