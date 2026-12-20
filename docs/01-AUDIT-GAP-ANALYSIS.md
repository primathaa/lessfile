# Laporan Audit & Gap Analysis — Chicken LessFille Solo

**Tanggal:** 20 Desember 2026
**Repo:** `primathaa/lessfile` @ `b38b937` (`main`)
**Live:** https://primathaa.github.io/lessfile/
**Cakupan:** arsitektur & performa, UI/UX & design system, responsif multi-device, keamanan frontend–backend `Code.gs`, serta kesiapan rilis.
**Bukti:** pembacaan penuh source code, verifikasi live read-only, dan pengukuran browser headless (Chrome CDP) pada 9 breakpoint.

> **Skala severity**
> **Critical** — dapat dieksploitasi langsung tanpa kredensial sah / menyebabkan kerugian data atau finansial langsung; wajib beres sebelum produksi.
> **High** — risiko tinggi atau menghambat operasional/konversi signifikan; wajib beres dalam fase ini.
> **Medium** — perlu perbaikan terjadwal; memengaruhi kualitas, biaya maintenance, atau risiko sekunder.
> **Low** — kosmetik/teknis kecil; dapat diselesaikan bersama pembersihan.

---

## 1. Ringkasan Eksekutif

| Dimensi | Skor kesiapan | Ringkasan |
|---------|---------------|-----------|
| Keamanan backend | 🔴 Kritis | Token dapat dipalsukan, endpoint publik membuka data transaksi/announcement/user, `password_hash` bocor, tidak ada lock & rate limit, integritas pesanan sepenuhnya di tangan client |
| Keamanan frontend | 🔴 Kritis | Sesi admin/member di `localStorage`, token member dapat dipalsukan, fallback diam-diam ke adapter lokal saat 401/404, CSP/`noindex` belum ada |
| Arsitektur & performa | 🟠 Tinggi | Dual stack Rust/WASM + legacy JS + 9 halaman admin; binary WASM 2,4 MB; auto-refresh 60 dtk tanpa pause; URL GAS tidak sinkron |
| Design system & UI/UX | 🟠 Tinggi | Dua sistem tema bertabrakan, override `!important`, font ganda, placeholder mentah, copy tidak konsisten, login admin belum mengikuti Astryx |
| Responsif | 🟠 Tinggi | 0 overflow halaman (disamarkan `overflow-x: clip`) tetapi clipping internal parah: katalog 118px@1024, KPI 148×218@960, kalender overflow 4 breakpoint, touch target 28–38px, input 14,4px, toast & nav bertabrakan |
| Fungsional storefront | 🟠 Tinggi | Voucher quick cart vs `/cart` tidak sinkron; checkout bisa membuka WhatsApp walau record gagal |
| Fungsional admin | 🟡 Sedang | 8 modul ada, tetapi state loading/empty mentah, tanggal memakai Flatpickr legacy, navigasi legacy 7 vs 8 modul |
| Deployment & dokumentasi | 🟠 Tinggi | `README.md` usang (Rust, 7 sheet, kredensial default); workflow CI masih compile Rust; URL API target belum dipakai |

**Jumlah temuan utama:** **24 temuan Critical/High** (6 Critical, 18 High; lihat daftar di bawah) + sejumlah Medium/Low yang dikelompokkan per kategori. Detail lengkap ada di Section 3–6; pemetaan Before → After ada di Section 7.

### Daftar temuan Critical & High (ringkas)

| ID | Severity | Temuan | Bukti utama |
|----|----------|--------|-------------|
| SEC-01 | **Critical** | Token admin `lf_` dapat dipalsukan tanpa password | `Code.gs:93-103,141,144` |
| SEC-02 | **Critical** | Token member `lfu_` dapat dipalsukan; `PUT /auth/user/profile` tanpa verifikasi token | `Code.gs:294,309,312-335` |
| SEC-03 | **Critical** | `GET /transactions` publik membuka semua pesanan & pengeluaran; riwayat member memfilter di client | `Code.gs:160-162`; `customer/riwayat.rs` |
| SEC-04 | **Critical** | `POST /users` publik dapat menimpa akun terdaftar dan mengembalikan `password_hash` | `Code.gs:193-220` |
| SEC-05 | **Critical** | Kredensial default di-seed otomatis & dipublikasikan di UI login + `README.md` | `Code.gs:45-53`; `admin/index.html:45,85-88`; `README.md:78-80` |
| SEC-06 | **Critical** | Manipulasi harga, tipe/status transaksi, diskon, dan stok dari client; kode menu tidak dinormalisasi | `Code.gs:163-192`; `customer/home.rs:1059-1061` |
| SEC-07 | **High** | `password_hash` bocor di `/users`, `/auth/profile`, `/backup`; SHA-256 tanpa salt | `Code.gs:29-37,445-446,477-487,511-516` |
| SEC-08 | **High** | `GET /announcements` membocorkan `target_emails` dan voucher personal | `Code.gs:222-224,274-292` |
| SEC-09 | **High** | Tidak ada TTL/revoke sesi, tidak ada rate-limit login, token berlaku selamanya; urutan logout salah di WASM | `Code.gs:133-147`; `admin/auth.rs:80-83` |
| SEC-10 | **High** | Tanpa `LockService`; seluruh write memakai `clearContents` + tulis ulang (`writeAllRows`) → race/lost update | `Code.gs:82-91,105-117` |
| SEC-11 | **High** | Formula injection Google Sheets dari field client tanpa sanitasi | `Code.gs:82-91,163-220,519-560` |
| SEC-12 | **High** | Endpoint destruktif terbuka bagi token palsu: `/sync/import`, `/reset`, `/sheets/init`, `/backup` | `Code.gs:338-357,511-517,562-567` |
| SEC-13 | **High** | Fallback diam-diam ke `local_adapter` saat 401/404; sesi & cache PII di `localStorage` | `api.rs:2211-2222`; `admin/auth.rs`; `storage.rs` |
| ARCH-01 | **High** | Dual stack Rust/WASM (2,4 MB) + legacy JS + halaman statis; CI compile Rust | `assets/wasm/lessfile_wasm_bg.wasm`; `.github/workflows/deploy.yml`; `README.md:3-19` |
| ARCH-02 | **High** | 9 halaman admin multi-page; shell/script/CSS terduplikasi; navigasi 7 vs 8 modul | `admin/*.html`; `admin-shell.js`; `admin/shell.rs` |
| ARCH-03 | **High** | URL Apps Script hardcoded berbeda dari URL target; legacy JS default lokal vs WASM default live | `storage.rs:17`; `assets/js/config.js:2` |
| ARCH-04 | **High** | Auto-refresh dashboard 60 dtk berjalan saat tab tersembunyi & closure di-`forget()` | `admin/home.rs:333-335` |
| UI-01 | **High** | Dua design system/token bertabrakan + `!important` 585 baris; font Plus Jakarta Sans vs Antropik | `css/brand.css:69-...`; `assets/css/base.css:73-74` |
| UI-02 | **High** | Voucher tidak ada di quick cart desktop; checkout mengirim `voucher_code: None, discount_idr: 0`; error tetap buka WhatsApp | `customer/home.rs:1050-1090`; `customer/cart.rs:790-830` |
| UI-03 | **High** | Katalog 3 kolom di 1024–1279 → kartu 118px @1024, 143px @1100, 176px @1200 | Pengukuran CDP; `css/input.css:269-270` |
| UI-04 | **High** | KPI admin 4 kolom mulai 960 → kartu 148×218px @960, 164×218px @1024 | Pengukuran CDP; `assets/css/layout.css` `.col-3` |
| UI-05 | **High** | Kalender mini overflow horizontal di 320, 360, 960, 1280; sel `min-width:40px` | Pengukuran CDP; `assets/css/components.css:446-476` |
| UI-06 | **High** | Toast menimpa sticky topbar admin; floating cart menimpa bottom nav (2px @360×740) | Pengukuran CDP; `assets/css/components.css:391` |
| UI-07 | **High** | Header storefront 320px: brand link tinggal 17px; touch target 28–38px; input 14px/14,4px; brand tidak terbaca | Pengukuran CDP |

> Temuan Medium/Low (copy placeholder, `ax-btn-ghost` hilang, `100vh`, `noindex`, CSP, error `String(err)`, i18n drift, README usang, dll.) diuraikan di Section 3–6 dan dipetakan di Section 7.

---

## 2. Metodologi & Bukti

| Jenis bukti | Cara | Catatan |
|-------------|------|---------|
| Source code | Baca penuh `Code.gs` (573 baris), modul WASM (`api.rs`, `storage.rs`, `admin/*.rs`, `customer/*.rs`), legacy JS (`assets/js/*.js`, `js/*.js`), CSS (`css/*`, `assets/css/*`), 9 halaman admin, `i18n/*.json`, `README.md`, workflow CI | Commit `b38b937` |
| Live read-only | `curl` endpoint publik GAS: `/settings`, `/products`, `/announcements`, `/transactions`; endpoint admin (`/schedules`, `/audit`, `/backup`, `/users`) → `401` | Tab data live kosong (0 item) saat audit; tidak ada PII yang terverifikasi bocor di data live, tetapi **jalur kode tetap terbuka** |
| Live storefront | `curl -I https://primathaa.github.io/lessfile/` → 200; `assets/js/config.js` live identik (sha256 sama) dengan lokal | — |
| Pengukuran UI | Chrome headless + CDP via `tests/e2e/lib/cdp.mjs` terhadap static server lokal `python3 -m http.server 8765` | Host lokal memicu adapter lokal WASM; metrik layout, ukuran, overflow, dan posisi tidak bergantung data live |
| Pengukuran aset | Ukuran file di disk (uncompressed) | WASM 2.405.451 byte; `style.css` 48.522 byte; Chart.js 205.889 byte; Flatpickr JS 50.679 byte; CSS admin total 24.646 byte |

**Breakpoint yang diuji:** 320×740, 360×740, 390×844, 430×932, 768×1024, 960×900, 1024×768, 1100×900 (tambahan), 1200×900 (tambahan), 1279×900 (tambahan), 1280×800, 1440×900.
**Catatan metrik:** di desktop, `document.scrollWidth` lebih kecil dari `innerWidth` karena scrollbar 15px — itu normal, bukan overflow.

---

## 3. Temuan Keamanan

### SEC-01 — Token admin `lf_` dapat dipalsukan tanpa password · **Critical**

**Bukti kode**
- `Code.gs:93-103` — `verifyToken` hanya mengecek prefix `lf_`, men-decode Base64, mengambil teks sebelum `:` sebagai email, lalu mencari admin dengan email tersebut. Tidak ada tanda tangan, tidak ada expiry, tidak ada lookup sesi.
- `Code.gs:141-145` — token dibuat sebagai `"lf_" + base64(email + ":" + Date.now())`.
- `doPost` memakai token yang sama untuk seluruh endpoint admin (`Code.gs:338-339`).

**Dampak bisnis:** siapa pun yang mengetahui email admin (kredensial default dipublikasikan — lihat SEC-05) dapat membuat token sendiri dan mengakses seluruh data, mengubah produk/harga, membaca backup, hingga menjalankan `/reset`. Ini adalah kompromi penuh atas panel admin dan data pelanggan.

**Target:** token opaque acak (`lfs_<jti>.<signature>`), ditandatangani HMAC-SHA256 dengan `TOKEN_SECRET` di `ScriptProperties`, sesi disimpan di `CacheService` dengan TTL, logout me-revoke, verifikasi signature + sesi + TTL + status akun di server.

---

### SEC-02 — Token member `lfu_` dapat dipalsukan; update profil tanpa token · **Critical**

**Bukti kode**
- `Code.gs:294,309` — token member `lfu_` juga Base64 dari `email:timestamp`.
- `Code.gs:312-335` — `PUT /auth/user/profile` menentukan user dari `body.email` tanpa memeriksa token; siapa pun dapat mengubah nama, username, telepon, alamat, `saved_addresses`, dan branch milik email mana pun.
- `admin.rs`/`customer/account.rs` memakai token `lfu_` yang sama di `localStorage` (`USER_SESSION_KEY`).

**Dampak bisnis:** pengambilalihan akun pelanggan, perubahan alamat pengiriman, dan penyalahgunaan voucher personal yang menempel pada email korban.

**Target:** token member memakai mekanisme sesi bertanda tangan yang sama dengan tipe `member`; `PUT /auth/user/profile` wajib token member valid dan mengabaikan `email` dari body (identitas dari sesi); `lfu_` lama ditolak.

---

### SEC-03 — `GET /transactions` publik & riwayat memfilter di client · **Critical**

**Bukti kode**
- `Code.gs:160-162` — endpoint publik mengembalikan `readRows(ss, "Transactions")` tanpa autentikasi: seluruh pesanan pelanggan (nama, email, deskripsi, jumlah) **dan** transaksi `OUT`/pengeluaran bisnis.
- `customer/riwayat.rs` memanggil `api::get_transactions(false)` (semua transaksi) lalu memfilter berdasarkan email/nama di client; data lengkap sudah terunduh ke browser.
- Pengukuran live: endpoint merespons 200; saat ini 0 baris, tetapi kode siap membocorkan begitu ada transaksi.

**Dampak bisnis:** kebocoran PII pelanggan, daftar pesanan kompetitor bisa diintip, rahasia arus kas/pengeluaran terlihat publik, dan pelanggan bisa melihat pesanan orang lain.

**Target:** hapus `GET /transactions` publik; admin memakai endpoint ber-token; member memakai `GET /transactions/my` (difilter server berdasarkan email sesi); tamu memakai `POST /transactions/lookup` dengan `id` + email/HP; rate-limit lookup & respons generik.

---

### SEC-04 — `POST /users` publik dapat menimpa akun terdaftar · **Critical**

**Bukti kode**
- `Code.gs:193-220` — tanpa autentikasi, jika email ditemukan maka `name`, `phone`, `address`, `branch`, `last_login` diubah; respons `{ item: users[idx] }` menyertakan seluruh baris termasuk `password_hash`.
- Tidak ada audit log untuk aksi ini.

**Dampak bisnis:** penyerang tanpa login bisa mengubah data kontak/alamat pelanggan lain (misalnya mengarahkan pesanan) dan mendapatkan hash password untuk cracking offline. Dikombinasikan dengan SHA-256 tanpa salt (SEC-07), risiko sangat tinggi.

**Target:** hapus `POST /users` publik. Registrasi hanya lewat `/auth/user/register` dengan cek duplikat tegas (email & username unik), tolak menimpa baris yang sudah ada; pembuatan user oleh admin (bila diperlukan) hanya lewat endpoint admin ber-token dan tanpa pernah menyentuh `password_hash` milik akun yang ada.

---

### SEC-05 — Kredensial default terekspos & di-seed otomatis · **Critical**

**Bukti**
- `Code.gs:45-53` — setiap kali sheet `AdminAuth` dibuat ulang, langsung di-seed `[REDACTED_EMAIL]` dengan `sha256Hex("[REDACTED]")`.
- `admin/index.html:45,85-88` — placeholder email dan kotak "Akses Default" menampilkan email + password.
- `README.md:78-80` — kredensial default ditulis untuk publik.
- `i18n/id.json:290` — string "Akses Default:".

**Dampak bisnis:** siapa pun yang membaca repo publik atau halaman login dapat masuk sebagai owner. Jika AdminAuth terhapus/berpindah spreadsheet, akun default muncul kembali.

**Target:** hapus auto-seed dan seluruh teks kredensial; admin awal dibuat manual lewat fungsi `setupInitialAdmin(email, password)` di editor Apps Script (tidak diekspos sebagai endpoint HTTP); password min 8 karakter; `README.md` bersih; login admin tanpa hint.

---

### SEC-06 — Manipulasi harga, tipe/status transaksi, diskon, dan stok dari client · **Critical**

**Bukti kode**
- `Code.gs:163-192` — `POST /transactions` menerima `amount`, `type`, `status`, `category`, `timestamp`, `user_email`, `items` dari body. `type` hanya membatasi `OUT`/`IN`; `status` bebas; `amount = Number(body.amount)`.
- Stok: `products.find(p => String(p.code) === String(it.menuCode))` — tidak ada normalisasi 4 digit (`"47"` ≠ `"0047"`), tidak ada cek stok cukup, `Math.max(0, ...)` membuat stok diam-diam menjadi 0, qty default 1 tanpa validasi bilangan bulat positif.
- Voucher/diskon dihitung di client (`customer/cart.rs:614-651`, `compute_active_discount`), dan quick cart mengirim `voucher_code: None, discount_idr: 0` (`customer/home.rs:1059-1061`).
- Tidak ada verifikasi bahwa `upgrade` paket hanya untuk kategori yang berhak atau bahwa harganya +Rp4.000.
- Request customer juga dapat mengirim `type: "OUT"` dan `status: "Selesai"` untuk memalsukan pengeluaran atau melewati alur.

**Dampak bisnis:** pembeli dapat membayar Rp1 untuk paket lengkap, membuat transaksi `OUT` palsu yang merusak laporan keuangan, memesan melebihi stok, atau memakai voucher yang bukan miliknya.

**Target:** server adalah satu-satunya sumber kebenaran: normalisasi kode input 1–5 digit secara numerik ke kanonik 4 digit, validasi item/qty/upgrade, hitung harga dari `Products`, validasi voucher dari `Announcements` (aktif, belum kedaluwarsa, target cocok, min order), kunci `type="IN"` & `status="Proses"` untuk customer, tolak stok kurang, decrement stok dalam lock, idempotensi via `client_order_id`.

---

### SEC-07 — `password_hash` bocor di beberapa respons; SHA-256 tanpa salt · **High**

**Bukti kode**
- `Code.gs:29-37` — `sha256Hex` satu putaran tanpa salt. Hash identik untuk password identik, rentan rainbow table/GPU cracking.
- `Code.gs:445-446` — `GET /users` mengembalikan seluruh baris termasuk `password_hash`.
- `Code.gs:477-487` — `PUT /auth/profile` mengembalikan objek admin termasuk `password_hash`.
- `Code.gs:511-516` — `GET /backup` men-dump semua sheet termasuk `AdminAuth` & `Users` dengan hash.
- `Code.gs:448-456` — `PUT /users/:id` juga mengembalikan baris lengkap dengan hash.
- `Code.gs:250,263,273` — register menyimpan hash ke baris dan sebenarnya `pubUser` di-strip, tetapi jalur lain tidak.

**Dampak bisnis:** kebocoran kredensial (banyak orang memakai password yang sama di tempat lain), pelanggaran data pribadi, dan risiko hukum/reputasi.

**Target:** hash `sha256$<salt>$<hex>` dengan salt acak per akun; verifikasi constant-time; migrasi transparan hash lama saat login berhasil (rehash) atau reset via admin; helper `sanitizeUser`/`sanitizeAdmin` dipakai di **semua** respons termasuk `/users`, `/users/:id`, `/auth/profile`, `/backup`, error log. `/backup` hanya owner dan tanpa hash.

---

### SEC-08 — `GET /announcements` membocorkan target & voucher personal · **High**

**Bukti kode**
- `Code.gs:222-224` — mengembalikan semua baris `Announcements` apa adanya, termasuk `target_emails`, `created_by`, `voucher_code`, `discount_*`.
- `Code.gs:274-292` — setiap registrasi membuat pengumuman `audience: "specific"`, `target_emails: email`, `voucher_code: "WELCOME5K"`.

**Dampak bisnis:** siapa pun dapat melihat daftar email pelanggan sasaran dan mengklaim kode voucher personal yang bukan miliknya; daftar email juga merupakan data pribadi.

**Target:** saring di server: hanya `active=true` & belum kedaluwarsa; tanpa token hanya `audience="all"`; dengan token member hanya `all` + baris yang `target_emails` memuat email sesi; field keluar `target_emails`/`created_by` dibuang; voucher hanya dikirim bila eligible; admin melihat semua lewat endpoint admin.

---

### SEC-09 — Sesi tanpa TTL/revoke, tanpa rate-limit login, urutan logout salah · **High**

**Bukti**
- `Code.gs:133-147` — login admin tidak membatasi percobaan; token tidak disimpan dan tidak pernah kedaluwarsa.
- `Code.gs:297-311` — login member juga tanpa rate-limit.
- `admin/auth.rs:80-83` — `clear_session()` dipanggil lebih dulu, baru `spawn_local(api::log_audit("LOGOUT", ...))`; jika audit gagal tidak ada jejak, dan sesi lokal sudah hilang.
- `crates/lessfile-wasm/src/admin/auth.rs:9` — idle timeout 30 menit hanya dicek di client, tidak ada validasi server.

**Dampak bisnis:** brute-force password tak terbatas; token yang pernah bocor berlaku selamanya; logout tidak dapat diaudit/di-revoke di server.

**Target:** sesi `CacheService` + TTL (admin 2 jam, member 6 jam — batas maksimum CacheService), token HMAC-SHA256 dengan secret di `ScriptProperties`, rate-limit login 5 percobaan gagal / 15 menit per email (kode 429), logout wajib memanggil endpoint server (audit lalu revoke), frontend tetap memanggil logout sebelum menghapus token.

---

### SEC-10 — Tanpa `LockService`; read-modify-write seluruh sheet · **High**

**Bukti kode**
- `Code.gs:82-91` — `writeAllRows` menjalankan `clearContents()` lalu menulis ulang seluruh tabel. Dua request bersamaan (dua pesanan, atau pesanan + update admin) dapat saling menimpa (lost update).
- `Code.gs:105-117` — `appendAudit` membaca seluruh `AuditLog` lalu menulis ulang.
- `Code.gs:163-190` — baca produk → ubah stok → `writeAllRows(Products)` → baca/tulis `Transactions` tanpa lock.

**Dampak bisnis:** pesanan hilang dari catatan, stok tidak akurat, audit log hilang. Gejala akan muncul saat jam sibuk (tepat ketika penjualan penting).

**Target:** `LockService.getScriptLock().tryLock(15000)` membungkus setiap operasi baca-ubah-tulis (checkout, CRUD, register, audit) dengan `try/finally releaseLock()`; baca ulang data di dalam lock; gunakan `appendRow` bila memungkinkan.

---

### SEC-11 — Formula injection Google Sheets · **High**

**Bukti**
- Semua field string dari client (`user_name`, `description`, `address`, `name`, `title`, `target_emails`, `details`, dll.) ditulis mentah ke sheet melalui `writeAllRows` (`Code.gs:82-91,163-220,518-560`).
- String diawali `=`, `+`, `-`, `@`, tab, atau CR akan dievaluasi sebagai formula oleh Google Sheets (mis. `=IMPORTDATA(...)`, `=HYPERLINK(...)`), dan membahayakan export CSV.

**Dampak bisnis:** eksekusi formula berbahaya di spreadsheet internal, exfiltrasi data, kerusakan tampilan laporan; CSV export dapat mengeksekusi formula di Excel pengguna admin.

**Target:** `sanitizeCell(value)` untuk semua string yang ditulis ke sheet (prefix `'` bila diawali `= + - @ \t \r`), plus konversi tipe eksplisit (angka tetap number, boolean tetap boolean); sanitasi serupa saat serialisasi CSV export; validasi/whitelist field per endpoint.

---

### SEC-12 — Endpoint destruktif terbuka bagi token palsu · **High**

**Bukti kode**
- `Code.gs:341-351` — `/sync/import` menimpa seluruh sheet dari `body.dump` (termasuk `AdminAuth`!), tanpa validasi skema.
- `Code.gs:353-357` — `/sheets/init` membuat sheet dari nama bebas di body.
- `Code.gs:562-567` — `/reset` menghapus seluruh data Produk, Transaksi, Jadwal, User, Pengumuman, AuditLog hanya dengan `confirm: "RESET"`.
- `Code.gs:511-517` — `/backup` men-dump seluruh data sensitif.

**Dampak bisnis:** dengan SEC-01, penyerang dapat menghapus seluruh data bisnis atau mengganti akun admin. Bahkan dengan token valid, endpoint tanpa validasi memperbesar dampak XSS/sesi bocor.

**Target:** hapus `/sync/import`, `/reset`, `/sheets/init`, dan `POST /audit` dari API Web App (operasi pemeliharaan hanya lewat editor Apps Script). `/backup` khusus role `owner`, disanitasi (tanpa `password_hash`), dicatat di audit. Validasi whitelist field di semua endpoint.

---

### SEC-13 — Fallback diam-diam ke localStorage saat 401/404 · **High**

**Bukti kode**
- `api.rs:2211-2222` — `request_with_local_404_fallback`: jika respons 404 **atau** (endpoint publik baru && 401), request dijawab oleh `local_adapter()` sehingga UI tampak berhasil padahal server menolak.
- `admin/auth.rs:60-83`, `storage.rs` — sesi admin (`lessfile_admin_session`) dan member (`lessfile_user_session`) disimpan di `localStorage`; cache SWR admin juga di `localStorage`.
- `assets/js/api.js` + `assets/js/config.js:2` — jalur legacy JS default `API_BASE=""` → `LocalSheetAdapter` di localStorage.
- `assets/js/auth.js` — sesi admin legacy di `localStorage`.

**Dampak bisnis:** admin mengira perubahan tersimpan padahal hanya tersimpan di browser; data pelanggan/admin tersimpan permanen di `localStorage` (rentan XSS/perangkat bersama); data lokal dan server bisa berbeda tanpa peringatan.

**Target:** hapus seluruh fallback lokal untuk mode live (kegagalan 401 → logout & redirect; error jaringan → tampilkan error + retry). Sesi admin di `sessionStorage` + idle timeout 30 menit; cache data admin hanya di memori; hapus modul legacy `api.js`, `auth.js`, `data-loader.js`, `customer-bridge.js`, `cart-store.js` setelah migrasi.

---

### Temuan keamanan Medium/Low (tambahan)

| ID | Severity | Temuan | Bukti | Target |
|----|----------|--------|-------|--------|
| SEC-14 | Medium | Error 500 mengembalikan `String(err)` ke client (bisa memuat detail internal sheet/URL) | `Code.gs:570-572` | Pesan generik + `error_id`; detail hanya ke `console.error` |
| SEC-15 | Medium | Password member minimal 6 karakter; ubah password admin tidak memvalidasi panjang baru; sesi lama tidak di-revoke | `Code.gs:234,490-500` | Minimal 8 karakter, konfirmasi, revoke sesi saat ubah password |
| SEC-16 | Medium | `PUT /auth/profile` mengubah email admin dari body tanpa verifikasi/re-login; respons memuat hash | `Code.gs:481-486` | Hanya nama yang boleh diubah mandiri; email khusus owner + verifikasi password |
| SEC-17 | Medium | `POST /audit` menerima entri audit dari client; `POST /users` & `PUT /auth/profile` tidak tercatat | `Code.gs:506-509` | Audit hanya ditulis server; hapus `POST /audit` |
| SEC-18 | Medium | Tidak ada rate-limit pada `POST /transactions` & lookup → spam pesanan / enumerasi | `Code.gs:163-192` | Idempotency key + rate-limit per kontak; lookup respons generik 404 |
| SEC-19 | Medium | Tidak ada CSP, `noindex`, atau kontrol header; halaman admin statis dapat diakses/diindeks | `admin/*.html`; tidak ada meta CSP/robots | Meta CSP ketat, admin shell `noindex,nofollow`, `robots.txt`, hindari `dangerouslySetInnerHTML` |
| SEC-20 | Medium | GET publik `/settings` mengembalikan semua key termasuk preferensi notifikasi internal | `Code.gs:152-159` | Allowlist setting publik; admin endpoint untuk semua key |
| SEC-21 | Low | ID transaksi/user memakai `Date.now().slice(-6)` → mudah ditebak/kolisi dalam lock tidak ada | `Code.gs:166,208,259` | Prefix + timestamp + random suffix (mis. 4 char) |
| SEC-22 | Low | Pesan error login membedakan "Akun atau password salah" vs "Akun diblokir" (enumerasi status) | `Code.gs:303-305` | Pesan generik untuk login gagal; info blokir setelah kredensial benar |

---

## 4. Temuan Arsitektur & Performa

### ARCH-01 — Dual stack Rust/WASM + legacy JS + halaman statis · **High**

**Bukti**
- `assets/wasm/lessfile_wasm_bg.wasm` berukuran **2.405.451 byte** (2,4 MB uncompressed) dimuat untuk seluruh logika UI storefront & admin; ditambah wrapper `assets/js/*.js`, `js/*.js`, `vendor/chart.umd.min.js` (205.889 byte), `vendor/flatpickr.min.js` (50.679 byte).
- Dua generasi kode hidup berdampingan: Rust/WASM (`crates/lessfile-wasm`) dan legacy JS (`assets/js/api.js`, `auth.js`, `data-loader.js`, `js/cart-store.js`, `js/customer-bridge.js`) yang masih terbundel.
- `.github/workflows/deploy.yml` masih memasang Rust toolchain dan menjalankan `scripts/sync-assets.sh --ci` yang bergantung pada `cargo run -p lessfile-sync`.
- `README.md:3-19` mendokumentasikan workspace Rust 4 crate, SQLite, dan 7 tab padahal produk sekarang memakai WASM + 8 tab.

**Dampak bisnis:** setiap perubahan UI harus dikerjakan di Rust/WASM atau JS legacy, memperlambat iterasi dan menaikkan risiko regresi; pengunjung mobile mengunduh 2,4 MB sebelum aplikasi interaktif; dua jalur data membingungkan (satu bisa jatuh ke localStorage).

**Target:** migrasi penuh ke React + TypeScript + Vite + Tailwind CSS v4, hapus Rust/WASM & legacy JS setelah cutover; CI hanya `npm ci && npm run build && deploy dist`.

---

### ARCH-02 — Admin multi-page: 9 halaman, shell terduplikasi, navigasi tidak konsisten · **High**

**Bukti**
- Halaman `admin/index.html`, `home.html`, `barang.html`, `uang.html`, `jam.html`, `user.html`, `pengumuman.html`, `pengaturan.html`, `audit.html` masing-masing memuat 3 CSS legacy, skrip tema inline, dan shell sendiri (sidebar/topbar).
- `admin-shell.js` (legacy) mendefinisikan 7 item nav (tanpa Pengumuman), sedangkan `admin/shell.rs` mendefinisikan 8 modul. Dua sumber kebenaran navigasi.
- Setiap navigasi = full page reload; state filter/pencarian hilang; cache hangat bergantung localStorage.

**Dampak bisnis:** biaya maintenance 9 file untuk satu perubahan layout; inkonsistensi menu antar jalur; transisi terasa lambat.

**Target:** satu SPA dengan router & layout admin tunggal, lazy-loaded per modul; satu sumber definisi menu (8 modul).

---

### ARCH-03 — URL Apps Script tidak sinkron & split-brain lokal/live · **High**

**Bukti**
- `crates/lessfile-wasm/src/storage.rs:17` — `LIVE_APPS_SCRIPT_URL` hardcoded ke deployment lama `…AKfycbwXIqGbURQ_-blxMro9LpigP3ElPiunMHsuLpqLNuNL_MtbcgVuSC9jkl85zY4OGJGy/exec`.
- Binary WASM yang ter-deploy memuat URL lama tersebut.
- URL target pemilik: `…AKfycbwGMGC7AeHJ4wJCiknENoNW3SmXdMpHrJl2f0MKFARIXccekHgBrfZdAhV7zinK50muGw/exec`. Saat audit keduanya merespons `/settings` dengan 7 key yang sama, sehingga perbedaan tidak terlihat sampai salah satu deployment diubah.
- `assets/js/config.js:2` — `API_BASE: ""` sehingga jalur legacy JS default ke `LocalSheetAdapter` (localStorage), sementara WASM default ke Apps Script di host non-lokal.

**Dampak bisnis:** risiko salah deploy (frontend menembak backend lama setelah backend baru di-hardening), data terbelah antara localStorage dan Sheets, dan debugging membingungkan.

**Target:** satu `VITE_API_URL` di build/env yang menunjuk URL target; tidak ada URL hardcoded di kode; tidak ada adapter lokal di build produksi; verifikasi runtime bahwa endpoint staging/produksi sesuai.

---

### ARCH-04 — Auto-refresh 60 detik tanpa visibility pause & closure leak · **High**

**Bukti**
- `admin/home.rs:333-335` — `set_interval_with_callback_and_timeout_and_arguments_0(..., 60_000, ...)` tanpa pengecekan `document.hidden`/`visibilitychange`; closure di-`forget()` sehingga tidak pernah dibersihkan.
- Setiap refresh memanggil beberapa endpoint GAS melalui rate limiter 1 req/detik; saat tab dibiarkan terbuka semalaman, ratusan request terbuang.

**Dampak bisnis:** kuota Apps Script & baterai terbuang, beban server naik tanpa manfaat, data tetap dianggap "fresh" padahal tidak terlihat.

**Target:** `setInterval` + `visibilitychange`: jeda saat `document.hidden`, refresh segera saat kembali visible bila data lebih tua dari 60 detik; cleanup pada unmount; KPI skeleton saat load awal.

---

### ARCH-05 — Cache SWR & data sensitif di localStorage · **Medium/High**

**Bukti**
- `api.rs` menyimpan cache resource di localStorage (TTL fresh Products 45s / stale 300s, Tx 30/180, Users 45/300, Settings 60/300, Audit 20/120, Announcements 30/180).
- Cache admin (users, transaksi, audit) bertahan setelah logout/401; tidak ada pembersihan saat sesi berakhir.

**Dampak bisnis:** PII admin/pelanggan tertinggal di perangkat bersama; jika ada XSS, penyerang mendapat data historis tanpa perlu memanggil API.

**Target:** port mekanisme SWR (fresh/stale TTL, in-flight coalescing, optimistic update, retry backoff, FIFO limiter) ke client TypeScript; cache publik boleh di memori/sessionStorage, cache admin **hanya di memori**, dibersihkan saat logout/401; hapus cache lama dari localStorage saat boot.

---

### ARCH-06 — Logika bisnis terduplikasi & dihitung di client · **High**

**Bukti**
- Perhitungan voucher/diskon di `customer/cart.rs:158-170,243-350` dan `api.rs` model `Announcement::compute_discount`; upgrade +Rp4.000 dari parser teks; riwayat difilter di client; parser `.txt` di Rust dan legacy JS.
- `Code.gs` tidak memvalidasi harga/diskon/stok, sehingga aturan di client dan server tidak pernah cocok benar-benar.

**Dampak bisnis:** setiap perubahan aturan harga/voucher harus diubah di beberapa tempat; sulit diuji; rawan selisih angka antara tampilan dan kwitansi.

**Target:** aturan harga/diskon/stok kanonik di `Code.gs`; client hanya melakukan preview optimistis dan selalu menampilkan total final dari respons server; parser menu diporting sekali ke TypeScript dengan unit test terhadap 46 item.

---

### ARCH-07 — Skala Apps Script: baca/tulis seluruh sheet & 1 req/detik · **Medium**

**Bukti**
- Setiap endpoint memanggil `readRows` (baca `getDataRange().getValues()`), lalu `writeAllRows` (clear + setValues) untuk satu perubahan; `appendAudit` ikut membaca & menulis ulang hingga 500 baris.
- Client memakai antrean FIFO 1 request/detik ke `script.google.com` (`RATE_LIMIT_MS=1000`), retry `[1000,2000,4000]`.

**Dampak bisnis:** untuk volume warung kecil (puluhan pesanan/hari) masih memadai; saat ramai atau impor CSV besar, latensi bisa beberapa detik dan rawan timeout/lock. Perlu batas ukuran impor dan UX loading yang jelas.

**Target:** pertahankan Apps Script + 8 tab (sesuai keputusan), tambahkan lock, batasi impor 500 baris/aksi, idempotensi checkout, audit maksimal 500 baris, dan jangan menambah polling di luar kebutuhan; SWR + pause saat tab tersembunyi menekan jumlah request.

---

### ARCH-08 — Pipeline deploy & pengujian usang · **Medium**

**Bukti**
- `.github/workflows/deploy.yml` menjalankan Rust toolchain + `scripts/sync-assets.sh --ci` lalu meng-upload seluruh root repo (termasuk `crates/`, `target/`? `.gitignore` mengecualikan target) ke GitHub Pages.
- `tests/e2e` masih mengharapkan token `lf_` dan kredensial default — tidak sesuai target keamanan.
- Tidak ada unit test untuk `Code.gs`; tidak ada lint/typecheck frontend.

**Dampak bisnis:** regresi keamanan mudah lolos; build lambat & rapuh; tidak ada gerbang kualitas sebelum deploy.

**Target:** workflow baru: lint + typecheck + unit test + build Vite → upload `dist`; test backend via harness Node dengan mock Apps Script services; E2E Playwright terhadap staging/mock GAS; test lama diperbarui total.

---

### ARCH-09 — i18n drift & placeholder copy · **Medium**

**Bukti**
- `i18n/id.json` 609 leaf key vs `en.json` 666 leaf key (selisih 57); tidak ada pengecekan parity.
- Placeholder/istilah internal bocor ke UI: `"Astryx Ordering"` (`id.json:38`, `en.json:38`), `"BUKA NOW"` (`id.json:42`), `"Akses Default:"` (`id.json:290`), tombol admin "Semua Pesanan" (`id.json:181`).
- Placeholder mentah `...` untuk KPI di `admin/home.html`, `admin/uang.html`, dan `0` statis di `admin/pengumuman.html` sebelum data dimuat.

**Dampak bisnis:** terlihat tidak profesional di depan pelanggan/pemilik brand; teks campur bahasa; kepercayaan turun.

**Target:** kamus ID/EN dengan key parity 100% (test CI), hapus string placeholder, gunakan skeleton/EmptyState; glossary konsisten "Pesanan" (order pelanggan) vs "Transaksi" (buku kas).

---

### ARCH-10 — Aset & performa pemuatan · **Medium**

| Aset | Ukuran (uncompressed) | Catatan |
|------|-----------------------|---------|
| `assets/wasm/lessfile_wasm_bg.wasm` | 2.405.451 B | Harus diunduh & diinstansiasi sebelum UI interaktif |
| `css/style.css` | 48.522 B | Storefront hasil compile Tailwind; ditambah `brand.css` 585 baris override |
| `vendor/chart.umd.min.js` | 205.889 B | Dimuat di semua halaman admin tanpa code splitting |
| `vendor/flatpickr.min.js` | 50.679 B | Hanya dipakai modul Jam; akan diganti date picker Astryx |
| CSS admin legacy | 24.646 B | 3 file dimuat di semua halaman admin |

**Dampak bisnis:** LCP/TBT buruk di ponsel kelas menengah dan jaringan 4G; pengunjung bisa meninggalkan halaman sebelum katalog tampil.

**Target budget:** initial JS+CSS storefront ≤ 220 KB gzip; chunk admin & Chart.js di-lazy-load; gambar `material/*.webp` lazy + dimensi eksplisit; cache SWR; preload font yang dipakai saja.

---

## 5. Temuan UI/UX & Design System

### UI-01 — Konflik dua design system & override `!important` · **High**

**Bukti**
- Storefront: token Astryx di `css/input.css` (`[data-astryx-colors="Dark"]`), font Plus Jakarta Sans, tetapi `css/brand.css` (585 baris) menimpa token & komponen dengan `!important` (mis. baris 69–73 `.bg-bg-body`, `.bg-bg-surface`, `.bg-accent`) untuk skin kuning-merah.
- Admin: `assets/css/base.css:73-74` memakai `--font: 'Antropik', Georgia, serif` dan `data-admin-theme="dark"`, plus skrip tema inline di tiap halaman; tidak memakai Astryx.
- Akibatnya mode gelap storefront dan admin tidak sinkron, dua set komponen, radius/tipe skala berbeda, dan class komponen storefront ada yang hilang (`ax-btn-ghost` dirujuk tetapi tidak terdefinisi di `css/input.css`/`css/style.css`).

**Dampak bisnis:** brand terasa terbelah antara storefront dan back-office; setiap perbaikan styling dikerjakan dua kali; risiko tombol tanpa gaya (fallback jelek) di beberapa state.

**Target:** satu token Astryx bersama untuk storefront + admin; `[data-astryx-colors="Dark"]` di `<html>`, Plus Jakarta Sans, grid 4dp, radius konsentris; hapus `brand.css` override dan `data-admin-theme`; Bloodwine `#780115` sebagai aksen utama, Sunflare `#F7B638` micro-accent; admin tetap kalem/netral. Detail token di PRD.

---

### UI-02 — Voucher tidak sinkron quick cart vs `/cart`; checkout fallback membuka WhatsApp saat gagal · **High**

**Bukti**
- Quick cart desktop (`ax-inspector`) tidak memiliki input/teks voucher: pengukuran `inspectorVoucherInputs: 0`, `inspectorHasVoucherText: false`; hanya link ke `./cart/`.
- `customer/home.rs:1059-1061` memanggil `record_customer_order` dengan `voucher_code: None, discount_idr: 0` dan `subtotal: totals.subtotal` (harga penuh).
- `/cart` menghitung voucher di client (`cart.rs:614-651`), lalu mengirim `subtotal` setelah diskon; `ACTIVE_VOUCHER_KEY` disimpan di localStorage tanpa sinkron ke quick cart.
- Pada error `record_customer_order`, quick cart hanya `console.warn` lalu tetap membuka WhatsApp (`customer/home.rs:1073-1090`); halaman cart menampilkan toast error namun juga membuka WhatsApp.

**Dampak bisnis:** pelanggan melihat harga berbeda antara drawer dan halaman cart; pesanan tercatat dengan total salah atau tidak tercatat sama sekali padahal WhatsApp terkirim; sengketa harga & laporan keuangan kacau.

**Target:** satu hook/store keranjang & voucher dipakai semua breakpoint; input voucher tersedia di quick cart, drawer, bottom sheet, dan `/cart`; voucher divalidasi ke server saat checkout dan total final dari server yang dipakai di pesan WhatsApp; jika gagal, **jangan** buka WhatsApp — tampilkan error inline + tombol coba lagi.

---

### UI-03 — Katalog 3 kolom terjepit di 1024–1279px · **High**

**Bukti pengukuran (CDP)**

| Viewport | Sidebar | Main width | Content menu | Grid kolom | Lebar kartu |
|----------|---------|------------|--------------|------------|-------------|
| 1024 | 240 | 429 | 381 | 3 × 117,66px | **118px** |
| 1100 | 240 | 505 | 457 | 3 × 143px | 143px |
| 1200 | 240 | 605 | 557 | 3 × 176px | 176px |
| 1279 | 240 | 684 | 636 | 3 × 202,66px | 203px |
| 1280 | 240 | 685 | 637 | 3 × 203px | 203px |
| 1440 | 240 | 845 | 797 | 3 × 256,33px | 256px |

Penyebab: `css/input.css:269-270` — `lg:grid lg:grid-cols-[240px_minmax(0,1fr)_340px]` dan grid menu `lg:grid-cols-3` aktif bersamaan di ≥1024px. Kartu 118px membuat gambar, nama, harga, dan tombol "+ Upgrade Paket (+Rp 4.000)" terpotong/membungkus ekstrem.

**Target:** 1024–1279px: sidebar kiri 240 + katalog **2 kolom** + cart drawer (tanpa inspector 340px); ≥1280px: 3 kolom penuh `240px / minmax(0,1fr) / 340px` dengan katalog 3 kolom; semua elemen kartu `min-w-0`, tombol tidak terpotong.

---

### UI-04 — KPI admin terjepit di 960px & grid belum bertahap · **High**

**Bukti pengukuran (CDP)**

| Viewport | Layout KPI | Ukuran tiap kartu |
|----------|------------|-------------------|
| 320–430 | 1 kolom | 296–406 × 124 |
| 768 | 2×2 | 345 × 124 |
| **960** | **4 kolom** | **148 × 218** |
| 1024 | 4 kolom | 164 × 218 |
| 1280 | 4 kolom | 226 × 143 |
| 1440 | 4 kolom | 266 × 124 |

Penyebab: `.col-3 { grid-column: span 3 }` di `assets/css/layout.css` aktif mulai 960px sehingga 4 kartu berbagi lebar konten 689px; label dan nilai (`Rp 302.000`) membungkus berat sampai tinggi 218px. Target meminta 1 kolom <480px dan 2×2 di 480–1279px.

**Target:** KPI grid 1 kolom `<480px`, 2×2 `480–1279px`, 4 kolom `≥1280px`; tinggi kartu konsisten ±112–128px; `tabular-nums`; skeleton saat loading.

---

### UI-05 — Kalender mini overflow di 320, 360, 960, 1280px · **High**

**Bukti pengukuran (CDP) — `.mini-cal-grid`**

| Viewport | Lebar kartu | `clientWidth` grid | `scrollWidth` grid | Sel | Overflow |
|----------|-------------|--------------------|--------------------|-----|----------|
| 320 | 296 | 258 | 265 | 40px | **Ya** |
| 360 | 336 | 298 | 299 | 40px | **Ya** |
| 960 | 208 | 170 | 189 | 40px | **Ya** |
| 1280 | 312 | 274 | 278 | 40px | **Ya** |

Penyebab: `assets/css/components.css:446-476` — `.mini-cal-grid` 7 kolom dengan `.mini-cal-cell { min-width: 40px }`; pada 960px kartu kalender berada dalam grid 3 kolom sempit (208px).

**Target:** sel `minmax(0, 1fr)` tanpa `min-width` tetap; tinggi sel proporsional (`aspect-ratio` / min-height 40px); di 320px grid boleh full-bleed di dalam kartu (padding 4px) sehingga tiap sel tetap ≥40×40px; di 960px kartu kalender membentang penuh (bukan terjepit grid 3 kolom); gunakan date picker Astryx (bukan Flatpickr).

---

### UI-06 — Toast menimpa topbar; floating cart menimpa bottom nav · **High**

**Bukti pengukuran (CDP)**
- Admin 390×844: `.toast-container` di `top:16px; right:16px`; toast `top:16, bottom:76` vs sticky topbar `top:0, bottom:64` → **overlap 12px**.
- Storefront 360×740: floating cart bar `bottom:662`, bottom nav `top:660` → **overlap 2px** saat kondisi terukur; label item bottom nav di 320px membungkus ("0\n") karena lebar sempit.
- Belum ada kompensasi `env(safe-area-inset-bottom)` untuk perangkat iOS ber-home-indicator.

**Target:** toast admin `top: calc(var(--topbar-h) + 12px + env(safe-area-inset-top))`; toast mobile storefront di atas bottom nav / di bawah header tanpa menimpa kontrol; floating cart `bottom: calc(var(--bnav-h) + env(safe-area-inset-bottom) + 8px)`; saat bottom sheet/drawer terbuka floating bar disembunyikan; label bottom nav satu baris.

---

### UI-07 — Header storefront terpotong & touch target/input di bawah standar · **High**

**Bukti pengukuran (CDP)**

| Elemen | 320px | 360px | 390px | Target |
|--------|-------|-------|-------|--------|
| Link brand header | **17px** (terpotong) | 57px | 87px | Terbaca jelas, ≥100px |
| Kontrol kanan header | 5 kontrol = 267px | sama | sama | Maks 2–3 kontrol / overflow |
| Tombol notifikasi | 34×34 | 34×34 | 34×34 | ≥40×40 (idealnya 44) |
| Segmented ID | 32×34 | 32×34 | 32×34 | ≥40×40 |
| Theme toggle | 49×32 | 49×32 | 49×32 | ≥40 tinggi |
| Search input | font 14px, tinggi 38 | idem | idem | font 16px, tinggi ≥44 |
| Pill kategori | tinggi 38 | 38 | 38 | ≥40 |
| `+ Upgrade Paket` | tinggi 32 | 32 | 32 | ≥40 |
| `+ Tambah` | tinggi 34 | 34 | 34 | ≥40 |
| Stepper `−`/`+` | **28×28** | 28×28 | 28×28 | ≥40 (idealnya 44) |
| Input admin `.form-control` | 14,4px, tinggi 40 | 14,4px | 14,4px | 16px di mobile, ≥44 |
| Tombol admin `.btn-sm` | tinggi 34 | 34 | 34 | ≥40 |
| Tombol bahasa/tema admin | 38×34 / 38 | 38×34 | 38×34 | ≥40×40 |

**Dampak bisnis:** pengguna ponsel sulit menekan tombol stepper/tambah (salah tap), iOS otomatis zoom saat fokus input sehingga layout bergeser, dan identitas brand tidak terlihat di perangkat 320px.

**Target:** header mobile: logo/brand utuh + search bar terpisah; pindahkan bahasa/tema ke menu overflow/sheet; semua target sentuh ≥40px (standar desain 44px); input 16px di ≤768px; tombol stepper 44px di mobile.

---

### UI-08 — Topbar admin padat di 320px · **High**

**Bukti pengukuran:** pada 320px topbar memuat 5 kontrol (hamburger 40, ID 40, ENG 44, tema 40, notif 40) + judul; lebar judul halaman hanya **60px** (100px di 360px, 130px di 390px, 39px pada 960px saat sidebar muncul). Judul seperti "Manajemen Uang & Transaksi" terpotong.

**Target:** `<480px`: hamburger (44) + judul `flex-1 truncate` min 120px + notifikasi (44) + menu overflow (44) berisi bahasa & tema; bahasa tidak lagi dua tombol terpisah di topbar; pada ≥960 topbar menampilkan judul penuh + kontrol yang relevan.

---

### UI-09 — Login admin belum mengikuti pola Astryx & menampilkan kredensial default · **High**

**Bukti**
- `admin/index.html:45,85-88` — placeholder email default + kotak "Akses Default".
- `admin/login.rs` — tidak ada EmptyState sukses sebelum redirect (langsung `redirect_to("./home.html")`), error tidak dirancang inline/aria, bukan layout split 2 kolom Astryx, font Antropik.
- Halaman login memuat 3 CSS legacy + skrip tema inline.

**Dampak bisnis:** kesan pertama admin tidak profesional; kredensial default mengundang akses tidak sah; pengalaman login di ponsel belum optimal.

**Target:** route `/admin` menampilkan Astryx Login Split: kartu 2 kolom max-width 1000px; visual/brand panel pindah ke atas dengan `max-height` pada container ≤511px (container query); error inline (`role="alert"`), loading state pada tombol, EmptyState sukses (ikon centang + "Berhasil masuk") sebelum redirect; tanpa OAuth, tanpa sign-up publik, tanpa hint password default.

---

### UI-10 — Shell & viewport memakai `100vh` mentah; safe-area belum ditangani · **Medium**

**Bukti:** `assets/css/layout.css:3,414` dan `assets/css/components.css:503` (`min-height: 100vh`, `height: 100vh`); tidak ditemukan `dvh`/`env(safe-area-inset-bottom)` di CSS.

**Dampak bisnis:** di browser mobile dengan address bar dinamis, bottom nav/checkout bar tertutup atau terpotong; konten di belakang home indicator iOS.

**Target:** `min-height: 100dvh` (dengan fallback `100vh`), drawer/sheet `max-height: calc(100dvh - env(safe-area-inset-top))`, padding bawah `calc(... + env(safe-area-inset-bottom))`.

---

### UI-11 — Loading/empty/error state mentah & aksesibilitas · **Medium**

**Bukti**
- `admin/home.html`, `admin/uang.html` menampilkan `...` literal untuk KPI; `admin/pengumuman.html` menampilkan `0` statis; data baru muncul setelah fetch.
- Tidak ada skeleton; error fetch sering hanya toast/`console.warn` (quick cart) atau tidak terlihat.
- Input search mobile terukur tanpa `aria-label`; beberapa tombol ikon hanya mengandalkan ikon; kartu/statistik belum memakai `tabular-nums` konsisten.
- Fokus keyboard & reduced motion belum seragam antara storefront dan admin.

**Target:** komponen `Skeleton`, `EmptyState`, `ErrorState` dengan retry; semua ikon tombol punya `aria-label`; form label eksplisit; fokus terlihat; `prefers-reduced-motion`; kontras WCAG AA; `aria-live` untuk toast & error.

---

### UI-12 — Tabel 7–10 kolom & responsivitas data admin · **Medium**

**Bukti:** tabel admin (Uang & Transaksi, Barang, User, Audit) dirender di kontainer yang sama tanpa pola responsif baku; di layar sempit kolom terjepit atau mengandalkan scroll horizontal halaman; angka tidak konsisten memakai `tabular-nums` (class tersedia di `base.css:206` tetapi tidak menyeluruh).

**Target:** ≥768px tabel dengan wrapper scroll internal (`overflow-x:auto`) + sticky header + `tabular-nums`; <768px berubah menjadi daftar kartu/baris prioritas dengan detail sheet; kolom aksi tetap terlihat; tidak pernah overflow halaman.

---

## 6. Matriks Responsif Terukur (Existing)

| Breakpoint | Storefront (existing) | Admin (existing) | Status |
|------------|-----------------------|------------------|--------|
| **320** | Brand header 17px; 5 kontrol kanan 267px; stepper 28×28; search 14px; bottom nav label pecah; floating bar overlap | Sidebar off-canvas; KPI 1 kolom (296×124); topbar title 60px; kalender grid overflow (265 vs 258); toast bisa overlap; input 14,4px | ❌ |
| **360** | Brand 57px; floating cart overlap 2px dengan bnav (660 vs 662); touch target kecil | KPI 1 kolom; title 100px; kalender overflow (299 vs 298) | ❌ |
| **390** | Brand 87px; touch target kecil | KPI 1 kolom; title 130px; toast 16–76 vs topbar 0–64 → overlap 12px | ❌ |
| **430** | Brand 127px; touch target kecil | KPI 1 kolom; title 170px; kalender aman (368 vs 368) | ⚠️ |
| **768** | Layout tablet (drawer/inspector belum optimal) | KPI 2×2 (345×124); kalender aman; sidebar off-canvas; tombol bahasa 38×34, tema 38 tinggi | ⚠️ |
| **960** | — | Sidebar muncul; KPI 4 kolom → 148×218; kalender kartu 208px overflow (189 vs 170); judul topbar 39px | ❌ |
| **1024** | Sidebar 240 + inspector 340 + main 429; kartu katalog **118px** | KPI 4 kolom 164×218; kalender aman; topbar judul 103px | ❌ |
| **1280** | 3 kolom penuh; kartu katalog 203px | KPI 4 kolom 226×143; kalender overflow (278 vs 274) | ⚠️ |
| **1440** | 3 kolom; kartu katalog 256px | KPI 4 kolom 266×124; kalender aman (287 vs 287); layout stabil | ✅/⚠️ |

**Catatan:** `document.scrollWidth <= innerWidth` terpenuhi di semua breakpoint karena `overflow-x: clip` menyembunyikan overflow, bukan menghilangkannya — clipping internal (kalender, kartu, tombol) tetap terjadi dan terdeteksi lewat pengukuran `scrollWidth > clientWidth` per elemen.

---

## 7. Gap Analysis Before vs After

| Aspek | Kondisi Existing (bukti) | Target After | Gap / Prioritas |
|-------|--------------------------|--------------|-----------------|
| **Autentikasi & sesi** | Token `lf_`/`lfu_` Base64 `email:timestamp`, tanpa signature/TTL/revoke; sesi di localStorage; idle timeout client-only | Token acak tersigner HMAC + sesi `CacheService` + TTL + revoke logout; salted SHA-256; rate-limit login; admin di `sessionStorage` + idle 30 mnt; member token opaque | **Critical** — Phase 1 backend + Phase 2 client |
| **Otorisasi endpoint** | `GET /transactions` publik, `GET /announcements` bocor target, `PUT /auth/user/profile` tanpa token, `POST /users` publik, `/backup` & `/users` bocor hash, `/sync/import` & `/reset` destruktif | Semua endpoint sesuai matriks peran; filter di server; `transactions/my` & `lookup`; announcements tersaring; backup owner-only tersanitasi; endpoint destruktif dihapus | **Critical** — Phase 1 |
| **Integritas pesanan & stok** | Harga/diskon/tipe/status dari client; kode tanpa normalisasi; stok `Math.max(0)` tanpa cek; tanpa LockService; tanpa idempotensi | Server hitung ulang harga + upgrade + voucher; tolak stok kurang; normalisasi kode input 1–5 digit ke kanonik 4 digit; `type=IN`, `status=Proses`; lock 15 dtk; idempotency key; restore stok saat batal sekali | **Critical** — Phase 1 |
| **Formula injection** | Semua string ditulis mentah ke Sheets | Sanitasi `= + - @ \t \r` di server & CSV export | **High** — Phase 1 |
| **Arsitektur frontend** | Rust/WASM 2,4 MB + legacy JS/localStorage + 9 halaman admin multi-page | SPA React + TS + Vite + Tailwind v4 (base `/lessfile/`), route lazy, satu shell admin, satu sumber menu; hapus legacy setelah cutover | **High** — Phase 2 |
| **Sinkronisasi backend & env** | `storage.rs` hardcode URL lama; `config.js` kosong → lokal; README 7 sheet | `VITE_API_URL` menunjuk URL target; verifikasi deployment; README 8 tab & prosedur setup baru | **High** — Phase 1–3 |
| **Design system** | Astryx + `brand.css` `!important` 585 baris + admin Antropik/`data-admin-theme`; class `ax-btn-ghost` hilang; 2 mode gelap | Satu Astryx token: Bloodwine `#780115` (+kontras Dark), Sunflare `#F7B638` micro-accent, Plus Jakarta Sans, 4dp, radius konsentris, Lucide, satu Light/Dark | **High** — Phase 2 |
| **Copy & i18n** | "Astryx Ordering", "BUKA NOW", "Akses Default", key drift 609 vs 666, placeholder `...`/`0` | ID/EN parity 100% (test CI), copy bersih, skeleton & EmptyState | **Medium/High** — Phase 2 |
| **Storefront UX** | Voucher hanya di `/cart`; quick cart kirim diskon 0; error tetap buka WhatsApp; katalog 3 kolom di 1024–1279; header 320 rusak | Satu cart store + voucher di semua permukaan; checkout server-authoritative; katalog 2 kolom 1024–1279 + drawer; 3 kolom ≥1280; header ringkas; bottom sheet & floating bar aman | **High** — Phase 2 |
| **Admin UX** | KPI 4 kolom di 960 (148×218); kalender overflow 4 breakpoint; topbar 320 title 60px; login belum split; tombol 34px; input 14,4px; `100vh` | KPI 1/2×2/4; kalender proporsional ≥40px; topbar ringkas; login Astryx split; target sentuh ≥40px; input 16px mobile; `dvh` + safe-area | **High** — Phase 2 |
| **Loading/error/empty** | Placeholder `...`/`0`; error senyap; tanpa skeleton | Skeleton, EmptyState, ErrorState + retry, optimistic update dengan rollback | **Medium** — Phase 2 |
| **Auto-refresh & cache** | Interval 60 dtk tanpa pause, closure leak; SWR & cache PII di localStorage | Interval visibility-aware + cleanup; SWR memori/sessionStorage; in-flight coalescing; retry backoff; FIFO 1 req/dtk | **High** — Phase 2 |
| **Aksesibilitas** | Target sentuh kecil, label/aria tidak konsisten, kontras belum teruji | WCAG 2.2 AA, target ≥40px (44px), fokus, keyboard, reduced motion, kontras teruji | **High** — Phase 2–3 |
| **Pengujian & CI** | E2E lama bergantung token `lf_` & kredensial default; tanpa unit test backend; CI compile Rust | Unit test backend (mock Apps Script), Vitest, Playwright 9 breakpoint, Lighthouse, CI build Vite → Pages | **High** — Phase 1–3 |
| **Dokumentasi & rahasia** | README memuat kredensial default & arsitektur usang | README bersih, runbook setup admin manual via `setupInitialAdmin`, tidak ada rahasia di repo/UI | **High** — Phase 1 & 3 |

---

## 8. Risiko Bisnis & Prioritas Penanganan

| Risiko | Kemungkinan | Dampak | Severity | Mitigasi |
|--------|-------------|--------|----------|----------|
| Penyerang masuk admin via token palsu / kredensial default | Tinggi (kredensial publik) | Penuh: data, stok, kas, reset | **Critical** | Phase 1: sesi HMAC + hapus seed default + setup manual + hapus endpoint destruktif |
| Manipulasi harga/diskon/stok saat checkout | Tinggi | Kerugian finansial langsung, stok kacau | **Critical** | Phase 1: kalkulasi & validasi server + lock |
| Kebocoran PII & hash password | Sedang–Tinggi | Reputasi, hukum, phishing | **Critical/High** | Phase 1: tutup endpoint, sanitasi respons, salted hash; Phase 2: hapus fallback lokal & cache PII |
| Pesanan ganda/hilang saat jam sibuk | Sedang | Kehilangan penjualan, komplain | **High** | Lock + idempotency + optimistic UI rollback |
| Konversi turun karena UI terjepit/tombol kecil | Tinggi di mobile/tablet | Kehilangan omzet | **High** | Phase 2 redesign responsif terukur |
| Maintenance membengkak (Rust + legacy + 9 halaman) | Tinggi | Biaya pengembangan, rilis lambat | **High** | Phase 2 migrasi SPA, hapus legacy |
| Kuota Apps Script habis karena auto-refresh | Sedang | Aplikasi lambat/down | **Medium** | Visibility pause + SWR + rate limiter |

**Urutan prioritas:** (1) kunci akses & tutup kebocoran data → (2) kalkulasi & validasi pesanan di server + lock → (3) migrasi frontend & design system/responsif → (4) verifikasi keamanan menyeluruh, QA 9 breakpoint, cutover & dokumentasi bersih.
