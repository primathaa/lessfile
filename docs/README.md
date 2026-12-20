# Chicken LessFille Solo — Paket Audit, PRD & Rencana Eksekusi

**Tanggal audit:** 20 Desember 2026
**Repo:** `primathaa/lessfile` (`main`, commit `b38b937`, working tree bersih saat audit)
**Lokasi kerja:** `/home/primatha/youragen/lessfile/projek`
**Live storefront:** https://primathaa.github.io/lessfile/
**Backend:** Google Apps Script + Google Sheets (8 tab), URL target:
`https://script.google.com/macros/s/AKfycbwGMGC7AeHJ4wJCiknENoNW3SmXdMpHrJl2f0MKFARIXccekHgBrfZdAhV7zinK50muGw/exec`

---

## Dokumen dalam Paket Ini

| # | Dokumen | Isi | Audiens |
|---|---------|-----|---------|
| 1 | [01-AUDIT-GAP-ANALYSIS.md](./01-AUDIT-GAP-ANALYSIS.md) | Laporan audit menyeluruh + Gap Analysis Before vs After, bukti kode & metrik browser, severity, dampak bisnis, target perbaikan | Pemilik brand, tech lead |
| 2 | [02-PRD-LESSFILE.md](./02-PRD-LESSFILE.md) | PRD lengkap: tujuan bisnis, arsitektur target, design system Astryx, spesifikasi storefront & 8 modul admin, kontrak API + keamanan `Code.gs`, acceptance criteria | Tech lead, developer, QA |
| 3 | [03-RENCANA-EKSEKUSI-QA.md](./03-RENCANA-EKSEKUSI-QA.md) | Roadmap 3 fase, dependency, risiko, **QA Audit Checklist terukur**, rencana cutover & rollback | PM, tech lead, QA |
| 4 | [04-PROMPT-EKSEKUSI-TEKNIS.md](./04-PROMPT-EKSEKUSI-TEKNIS.md) | Prompt siap salin untuk coding agent (Phase 1, 2, 3) yang merujuk PRD & checklist | Developer / AI coding agent |

---

## Ringkasan Eksekutif (1 Halaman)

### Kondisi saat ini

Aplikasi **sudah berjalan dan fiturnya lengkap di permukaan** (katalog, keranjang, checkout WhatsApp, akun member, 8 modul admin), tetapi belum layak menerima data pelanggan nyata atau dipakai operasional penuh:

1. **Keamanan backend kritis.** Token admin `lf_` dan token member `lfu_` hanya Base64 dari `email:timestamp` tanpa tanda tangan dan tanpa masa berlaku — siapa pun yang tahu email admin bisa memalsukan sesi. Sejumlah endpoint publik membuka data sensitif: `GET /transactions` mengembalikan semua transaksi (termasuk pengeluaran), `GET /announcements` membocorkan `target_emails` dan voucher personal, `POST /users` tanpa autentikasi bisa mengubah akun terdaftar dan mengembalikan `password_hash`, serta `GET /users`, `GET /backup`, dan respons `PUT /auth/profile` memuat `password_hash` dengan hash SHA-256 tanpa salt.
2. **Integritas pesanan & stok tidak terjamin.** Harga, total, tipe transaksi (`IN`/`OUT`), status, dan diskon voucher ditentukan dari client. Server tidak menghitung ulang harga, tidak memvalidasi kecukupan stok, mencocokkan kode menu tanpa normalisasi 4 digit, dan tidak memakai `LockService` saat read-modify-write seluruh sheet.
3. **Kredensial default terekspos.** `[REDACTED_EMAIL]` / `[REDACTED]` di-seed otomatis di `Code.gs`, ditampilkan di halaman login admin, dan ditulis di `README.md`.
4. **Dua design system bertabrakan.** Storefront memakai Astryx + Plus Jakarta Sans dengan override `!important` skin kuning-merah (`css/brand.css`, 585 baris); admin memakai tema legacy `data-admin-theme` + font Antropik. Tema, token, dan bahasa visual tidak konsisten.
5. **Responsif belum lolos target.** Diukur dengan Chrome headless: kartu katalog hanya **118px** di 1024px; KPI admin **148×218px** di 960px; kalender mini overflow di 320, 360, 960, dan 1280px; toast menimpa topbar admin (12px overlap); floating cart menimpa bottom nav 2px pada 360×740; brand header storefront tinggal **17px** di 320px; input admin **14.4px** (memicu auto-zoom iOS); touch target stepper **28×28px**.
6. **Beban maintenance tinggi.** Modul Rust/WASM (binary **2,4 MB**) + 9 halaman admin statis multi-page + jalur legacy JS/localStorage berjalan berdampingan. CI masih meng-compile Rust. URL Apps Script hardcoded di `storage.rs`/WASM berbeda dari URL target. Auto-refresh dashboard 60 detik berjalan terus meski tab tersembunyi dan closure-nya bocor.
7. **Kebocoran pengalaman jualan.** Quick cart desktop tidak punya input voucher dan mengirim `voucher_code: None, discount_idr: 0`; `/cart` menghitung voucher di client. Jika server gagal, checkout tetap membuka WhatsApp diam-diam sehingga pesanan bisa masuk tanpa tercatat.

### Dampak bisnis jika dibiarkan

- **Risiko penipuan & kerugian finansial:** pemalsuan sesi admin, manipulasi harga/diskon, stok minus, dan pesanan ganda/hilang karena race condition.
- **Risiko reputasi & kepatuhan:** kebocoran daftar pelanggan, nomor HP, alamat, riwayat belanja, dan hash password.
- **Kehilangan konversi:** katalog yang terjepit di tablet/laptop kecil, tombol kecil, header terpotong di ponsel, dan voucher yang tidak konsisten antara quick cart dan halaman cart.
- **Biaya operasional:** waktu admin terbuang pada UI padat, kalender overflow, dan input yang memicu zoom iOS; biaya kuota Apps Script terbuang oleh refresh saat tab tidak aktif.

### Target setelah perbaikan (3 fase)

| Area | Target |
|------|--------|
| Keamanan | 0 temuan Critical/High terbuka; token acak tersigner HMAC + sesi `CacheService` + TTL + revoke; salted SHA-256; rate-limit login; `LockService`; harga/diskon/stok dihitung server; tidak ada `password_hash` di respons mana pun; tanpa fallback localStorage saat 401 |
| Arsitektur | SPA **React + TypeScript + Vite + Tailwind CSS v4** (base `/lessfile/`), Astryx Design System terpadu (Light/Dark via `[data-astryx-colors="Dark"]`), `lucide-react`, Chart.js v4; lepas Rust/WASM & multi-page admin; Apps Script + 8 tab Sheets tetap di URL target |
| Desain | Kanvas netral Astryx, aksen **Bloodwine `#780115`** (kontras naik di Dark), **Sunflare `#F7B638`** hanya sebagai micro-accent; Plus Jakarta Sans; grid 4dp; radius konsentris; login admin split-style; copy dwibahasa bersih tanpa placeholder |
| Responsif | 0px horizontal overflow di **320, 360, 390, 430, 768, 960, 1024, 1280, 1440px**; katalog 2 kolom + cart drawer di 1024–1279 dan 3 kolom penuh (240 / 1fr / 340) di ≥1280; KPI admin 1 kolom <480, 2×2 di 480–1279, 4 kolom ≥1280; kalender mini proporsional; input 16px di mobile; touch target ≥40px; `dvh` + `env(safe-area-inset-bottom)`; toast tidak menimpa topbar/nav |
| Fungsional | Voucher sinkron di quick cart & `/cart`; upgrade paket +Rp4.000; checkout WhatsApp memakai nomor & total kanonik dari server; portal profil/alamat/riwayat; 8 modul admin lengkap termasuk CSV import/export, kalender shift, audit log read-only |
| Rilis | Staging Apps Script teruji → cutover serentak dengan SPA → GitHub Pages + CSP ketat + `noindex` `/admin` + README tanpa kredensial |

### Rekomendasi keputusan

**Jangan arahkan pengunjung atau transaksi nyata ke aplikasi live sebelum Phase 1 (hardening backend) dan Phase 2 (frontend) selesai serta lolos gate Phase 3.** Saat ini data live masih kosong (0 baris pada tab yang diuji read-only), sehingga jendela terbaik untuk hardening adalah sekarang — sebelum ada PII pelanggan yang harus dimigrasikan atau dibersihkan.

---

## Catatan Metodologi & Batasan

- Audit dilakukan terhadap **source code lokal** dan **verifikasi live read-only** (`/settings`, `/products`, `/announcements`, `/transactions`; endpoint admin mengembalikan 401). Tidak ada perubahan data live.
- Pengukuran UI/responsif dilakukan pada **static server lokal** (`http://127.0.0.1:8765`) dengan Chrome headless + CDP; pada host lokal, adapter WASM memakai data lokal (bukan data live). Login admin pengukuran memakai kredensial default di browser sementara tersebut. Angka yang dilaporkan adalah hasil pengukuran nyata pada viewport tersebut.
- Dokumen ini adalah **rencana & spesifikasi**; belum ada kode aplikasi yang diubah.
