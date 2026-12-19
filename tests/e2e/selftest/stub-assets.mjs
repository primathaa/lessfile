/**
 * Opaque-box --self-test fixture parsers, CSS, and client runtime module.
 * Used ONLY when `--self-test` is passed to `tests/e2e/run.mjs`.
 */

export function parseBusinessText(rawText) {
  const lines = String(rawText || "")
    .replace(/[\u200B\uFEFF\r]/g, "")
    .split("\n")
    .map((l) => l.trim());

  const title = lines.find((l) => l.length > 0) || "Chicken LessFille Solo";
  const business = {
    name: "Chicken LessFille Solo",
    title,
    profile_history: "",
    packages: [],
    sauces: [],
    dining_experience: [],
    additional_notes: [],
    contact: { whatsapp: "", email: "", instagram: "", tiktok: "", linktree: "" },
    summary: "",
  };
  const branches = [];

  let section = "";
  let currentPkg = null;
  let currentBranch = null;

  for (const line of lines) {
    if (!line || line === title) continue;
    if (line.startsWith("Profil Singkat")) { section = "profile"; continue; }
    if (line.startsWith("Varian & Harga Menu")) { section = "packages"; continue; }
    if (line.startsWith("Varian Saus")) { section = "sauces"; currentPkg = null; continue; }
    if (line.startsWith("Pengalaman Makan")) { section = "experience"; continue; }
    if (line.startsWith("Daftar Cabang Resmi")) { section = "branches"; continue; }
    if (line.startsWith("Kontak & Media Sosial")) { section = "contact"; currentBranch = null; continue; }
    if (line.startsWith("Catatan Tambahan")) { section = "notes"; continue; }
    if (line.startsWith("Rangkuman")) { section = "summary"; continue; }

    if (section === "profile") {
      business.profile_history = business.profile_history ? `${business.profile_history} ${line}` : line;
    } else if (section === "packages") {
      if (!line.startsWith("-")) {
        currentPkg = {
          slug: line.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
          name: line,
          starting_price_note: "",
          features: [],
        };
        business.packages.push(currentPkg);
      } else if (currentPkg) {
        const val = line.replace(/^-\s*/, "").trim();
        if (val.toLowerCase().startsWith("harga:")) {
          currentPkg.starting_price_note = val.replace(/^harga:\s*/i, "").trim();
        } else {
          currentPkg.features.push(val);
        }
      }
    } else if (section === "sauces") {
      if (line.startsWith("-")) {
        business.sauces.push({ name: line.replace(/^-\s*/, "").trim(), note: "" });
      }
    } else if (section === "experience") {
      if (line.startsWith("-")) {
        business.dining_experience.push(line.replace(/^-\s*/, "").trim());
      }
    } else if (section === "branches") {
      const bm = line.match(/^(\d+)\.\s*(.+)$/);
      if (bm) {
        const name = bm[2].trim();
        const area = name.split("–").pop()?.trim() || name;
        currentBranch = { branch_number: Number(bm[1]), name, area, address: "" };
        branches.push(currentBranch);
      } else if (line.startsWith("-") && currentBranch) {
        currentBranch.address = line.replace(/^-\s*/, "").trim();
      }
    } else if (section === "contact") {
      const val = line.replace(/^-\s*/, "").trim();
      const lower = val.toLowerCase();
      if (lower.startsWith("whatsapp")) business.contact.whatsapp = val.split(":").slice(1).join(":").trim();
      else if (lower.startsWith("email")) business.contact.email = val.split(":").slice(1).join(":").trim();
      else if (lower.startsWith("instagram")) business.contact.instagram = val.split(":").slice(1).join(":").trim();
      else if (lower.startsWith("tiktok")) business.contact.tiktok = val.split(":").slice(1).join(":").trim();
      else if (lower.startsWith("link info")) business.contact.linktree = val.split(":").slice(1).join(":").trim();
    } else if (section === "notes") {
      if (line.startsWith("-")) business.additional_notes.push(line.replace(/^-\s*/, "").trim());
    } else if (section === "summary") {
      business.summary = business.summary ? `${business.summary} ${line}` : line;
    }
  }
  return { business, branches };
}

export function parseMenuText(rawText) {
  const lines = String(rawText || "")
    .replace(/[\u200B\uFEFF\r]/g, "")
    .split("\n");
  const categories = [];
  let currentCategory = null;
  let pendingGroup = null;

  const slugify = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.toLowerCase() === "menu :") continue;

    if (line.startsWith("Upgrade ke Paket") && currentCategory) {
      const pm = line.match(/\(\+?(\d+)K\)/i);
      currentCategory.upgrade = {
        price_idr: pm ? Number(pm[1]) * 1000 : 4000,
        description: line,
      };
      continue;
    }
    if (line.startsWith("Sudah termasuk") && currentCategory) {
      currentCategory.description = line;
      continue;
    }

    if (line.startsWith("-") && pendingGroup && currentCategory) {
      const m = line.match(/^-\s*(.+?)\s*\((\d{4})\)\s*$/);
      if (m) {
        const name = m[1].trim();
        const code = m[2];
        currentCategory.items.push({
          slug: slugify(name),
          name,
          flavor_note: null,
          availability_note: null,
          group_label: pendingGroup.label,
          variants: [
            {
              menu_code: code,
              variant_name: "Regular",
              price_idr: pendingGroup.price_idr,
              is_available: true,
              image: { url: `material/${code}`, file_name: `${code}.webp` },
            },
          ],
        });
      }
      continue;
    }

    if (line.includes("—")) {
      if (!currentCategory) continue;
      const partsDash = line.split("—");
      const lhs = partsDash[0].trim();
      const rhs = partsDash.slice(1).join("—").trim();

      const parenM = lhs.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      const itemName = parenM ? parenM[1].trim() : lhs;
      const flavorNote = parenM ? parenM[2].trim() : null;

      if (!/\(\d{4}\)/.test(rhs)) {
        const pm = rhs.match(/(\d+)\s*K/i);
        pendingGroup = { label: itemName, price_idr: pm ? Number(pm[1]) * 1000 : 0 };
        continue;
      }
      pendingGroup = null;

      const variants = [];
      let availabilityNote = null;
      const segs = rhs.split("|").map((s) => s.trim());
      for (const seg of segs) {
        const codeM = seg.match(/\((\d{4})\)\s*$/);
        if (!codeM) continue;
        const code = codeM[1];
        const beforeCode = seg.slice(0, codeM.index).trim();
        const noteM = beforeCode.match(/\(([^)]+)\)/);
        if (noteM && noteM[1].toLowerCase().includes("tidak tersedia")) {
          availabilityNote = noteM[1].trim();
        }
        const cleanBefore = beforeCode.replace(/\([^)]*\)/g, "").trim();
        const vm = cleanBefore.match(/^(?:(Original|Spicy)\s+)?(\d+)\s*K$/i);
        if (vm) {
          variants.push({
            menu_code: code,
            variant_name: vm[1] ? vm[1][0].toUpperCase() + vm[1].slice(1).toLowerCase() : "Regular",
            price_idr: Number(vm[2]) * 1000,
            is_available: true,
            image: { url: `material/${code}`, file_name: `${code}.webp` },
          });
        }
      }
      if (variants.length > 0) {
        currentCategory.items.push({
          slug: slugify(itemName),
          name: itemName,
          flavor_note: flavorNote,
          availability_note: availabilityNote,
          group_label: null,
          variants,
        });
      }
      continue;
    }

    // Category header check (uppercase words)
    const catM = line.match(/^([A-Z0-9\s\-]+?)(?:\s*\(([^)]+)\))?$/);
    if (catM && /[A-Z]{3,}/.test(catM[1])) {
      const catName = catM[1].trim();
      currentCategory = {
        slug: slugify(catName),
        name: catName,
        badge: catM[2] ? catM[2].trim() : null,
        description: null,
        upgrade: null,
        items: [],
      };
      categories.push(currentCategory);
      pendingGroup = null;
    }
  }
  return categories;
}

export const STUB_CUSTOMER_CSS = `
:root {
  --color-bg-body: #F1F4F7;
  --color-surface: #FFFFFF;
  --color-text: #111827;
  --color-muted: #4B5563;
  --color-accent: #B91C1C;
  --color-border: #D1D5DB;
  --color-success: #047857;
}
html[data-astryx-colors="Dark"] {
  --color-bg-body: #111112;
  --color-surface: #1C1C1E;
  --color-text: #F9FAFB;
  --color-muted: #D1D5DB;
  --color-accent: #F87171;
  --color-border: #374151;
  --color-success: #34D399;
}
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background-color: var(--color-bg-body); color: var(--color-text); overflow-x: hidden; }
[hidden] { display: none !important; }
#maintenance-banner { background: #92400E; color: #FFFFFF; padding: 10px 16px; text-align: center; font-weight: 600; font-size: 14px; }
.ax-header { display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; background: var(--color-surface); border-bottom: 1px solid var(--color-border); gap: 12px; flex-wrap: wrap; }
.ax-appshell { display: grid; grid-template-columns: 240px 1fr 320px; gap: 16px; max-width: 1400px; margin: 0 auto; padding: 16px; }
.ax-sidenav, .ax-inspector { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 12px; padding: 16px; align-self: start; }
.ax-bnav-wrap { display: none; }
#floating-cart { display: none; position: fixed; bottom: 64px; left: 12px; right: 12px; background: var(--color-accent); color: #FFFFFF; padding: 12px 16px; border-radius: 12px; justify-content: space-between; align-items: center; z-index: 40; }
@media (max-width: 1023px) {
  .ax-appshell { grid-template-columns: 1fr; }
  .ax-sidenav, .ax-inspector { display: none; }
  .ax-bnav-wrap { display: flex; position: fixed; bottom: 0; left: 0; right: 0; background: var(--color-surface); border-top: 1px solid var(--color-border); padding: 8px; justify-content: space-around; z-index: 30; }
  #floating-cart:not([hidden]) { display: flex; }
}
.ax-card { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 12px; padding: 14px; }
.ax-card-media img, .ax-list-item img { width: 100%; max-height: 160px; object-fit: cover; border-radius: 8px; display: block; }
.ax-list-item img { width: 40px; height: 40px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.ax-list { display: flex; flex-direction: column; gap: 8px; }
.ax-list-item { display: flex; align-items: center; gap: 12px; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 10px; padding: 10px; }
.ax-btn-primary { background: var(--color-accent); color: #FFFFFF; border: none; padding: 8px 12px; border-radius: 8px; cursor: pointer; font-weight: 600; }
.ax-btn-primary[disabled] { opacity: 0.55; cursor: not-allowed; }
.ax-segmented { display: inline-flex; border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden; }
.ax-segmented-btn { background: transparent; color: var(--color-text); border: none; padding: 6px 10px; cursor: pointer; }
.ax-segmented-btn.is-active, .ax-segmented-btn[aria-pressed="true"] { background: var(--color-accent); color: #FFFFFF; }
.ax-pill-tab { border: 1px solid var(--color-border); background: var(--color-surface); color: var(--color-text); padding: 6px 12px; border-radius: 999px; cursor: pointer; }
.ax-pill-tab[aria-selected="true"] { background: var(--color-accent); color: #FFFFFF; }
.ax-nav-item { display: block; width: 100%; text-align: left; padding: 8px 10px; border: none; background: transparent; color: var(--color-text); border-radius: 8px; cursor: pointer; }
.ax-nav-item.is-active { background: var(--color-accent); color: #FFFFFF; }
.ax-input { width: 100%; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); color: var(--color-text); }
.ax-stepper { display: inline-flex; align-items: center; gap: 6px; }
.ax-badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--color-border); color: var(--color-text); }
.ax-badge-success { background: #065F46; color: #FFFFFF; }
.ax-badge-primary { background: #991B1B; color: #FFFFFF; }
.ax-badge-soft { background: #374151; color: #FFFFFF; }
.text-text-accent { color: var(--color-accent); font-weight: 700; }
.text-success { color: var(--color-success); font-weight: 600; }
.ax-table { width: 100%; border-collapse: collapse; }
.ax-table th, .ax-table td { padding: 10px; border-bottom: 1px solid var(--color-border); text-align: left; }
`;

export const STUB_ADMIN_CSS = `
:root, html[data-admin-theme="light"] {
  --bg: #F5EEDD;
  --surface: #FFFFFF;
  --surface-2: #F8FAFC;
  --text: #0F172A;
  --muted: #334155;
  --primary: #16587B;
  --primary-text: #FFFFFF;
  --border: #64748B;
  --warn-bg: #FEF3C7;
  --warn-text: #78350F;
  --info-bg: #E0F2FE;
  --info-text: #0C4A6E;
  --danger-bg: #FEE2E2;
  --danger-text: #7F1D1D;
}
html[data-admin-theme="dark"] {
  --bg: #0B1218;
  --surface: #131E29;
  --surface-2: #1B2836;
  --text: #F1F5F9;
  --muted: #CBD5E1;
  --primary: #38BDF8;
  --primary-text: #082F49;
  --border: #64748B;
  --warn-bg: #451A03;
  --warn-text: #FDE68A;
  --info-bg: #082F49;
  --info-text: #BAE6FD;
  --danger-bg: #450A0A;
  --danger-text: #FECACA;
}
html { scroll-behavior: smooth; }
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto !important; }
  *, *::before, *::after { transition-duration: 0s !important; animation-duration: 0s !important; animation-name: none !important; }
}
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background-color: var(--bg); color: var(--text); overflow-x: hidden; }
a { color: var(--primary); }
[hidden] { display: none !important; }
.admin-shell { display: flex; min-height: 100vh; }
.admin-sidebar { width: 250px; background: var(--surface); border-right: 1px solid var(--border); padding: 16px; display: flex; flex-direction: column; gap: 12px; transition: transform 0.2s ease; }
.sidebar-nav { display: flex; flex-direction: column; gap: 4px; flex: 1; }
.sidebar-link { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 8px; text-decoration: none; color: var(--text); font-weight: 500; }
.sidebar-link.is-active { background: var(--primary); color: var(--primary-text); }
.admin-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.admin-topbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 12px 16px; background: var(--surface); border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.topbar-left, .topbar-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.topbar-title { margin: 0; font-size: 18px; }
.hamburger-btn { display: none; min-width: 44px; min-height: 44px; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 8px; cursor: pointer; align-items: center; justify-content: center; }
.notif-btn, [data-admin-lang-toggle], [data-admin-theme-toggle] { min-width: 44px; min-height: 44px; padding: 6px 10px; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 8px; cursor: pointer; }
.sidebar-backdrop { display: none; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 40; }
.sidebar-backdrop.is-open { display: block; }
@media (max-width: 900px) {
  .hamburger-btn { display: inline-flex; }
  .admin-sidebar { position: fixed; top: 0; left: 0; bottom: 0; z-index: 50; transform: translateX(-100%); }
  .admin-sidebar.is-open { transform: translateX(0); }
}
.admin-content { padding: 16px; display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; min-width: 0; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.kpi-label { font-size: 13px; color: var(--muted); }
.kpi-value { font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; }
.toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }
.form-control { min-height: 40px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--text); max-width: 100%; }
.btn { min-height: 44px; padding: 8px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; gap: 6px; text-decoration: none; }
.btn-primary { background: var(--primary); color: var(--primary-text); border-color: var(--primary); }
.btn-danger { background: var(--danger-bg); color: var(--danger-text); border-color: var(--danger-text); }
.btn:focus-visible, .form-control:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.table-wrap { width: 100%; overflow-x: auto; }
.table { width: 100%; border-collapse: collapse; background: var(--surface); }
.table th, .table td { padding: 10px 8px; border-bottom: 1px solid var(--border); text-align: left; font-size: 14px; }
.tabular-nums { font-variant-numeric: tabular-nums; }
.badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.badge-info { background: var(--info-bg); color: var(--info-text); }
.badge-warn { background: var(--warn-bg); color: var(--warn-text); }
.badge-danger { background: var(--danger-bg); color: var(--danger-text); }
.modal-backdrop { display: none; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.55); z-index: 60; align-items: center; justify-content: center; padding: 16px; }
.modal-backdrop.is-open { display: flex; }
.modal { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 12px; padding: 20px; width: 100%; max-width: 520px; max-height: 90vh; overflow-y: auto; }
.toast-container { position: fixed; bottom: 16px; right: 16px; z-index: 80; display: flex; flex-direction: column; gap: 8px; }
.toast { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-left: 4px solid var(--primary); padding: 10px 14px; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.15); }
.toast.is-error { border-left-color: #DC2626; }
.toast.is-success { border-left-color: #059669; }
.login-page { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 16px; }
.login-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 24px; width: 100%; max-width: 420px; }
.login-error { color: var(--danger-text); background: var(--danger-bg); padding: 8px 10px; border-radius: 8px; margin-top: 8px; font-size: 14px; }
.mini-cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
.mini-cal-cell { min-height: 40px; min-width: 40px; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 8px; cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.mini-cal-cell.is-selected { background: var(--primary); color: var(--primary-text); }
.mini-cal-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--primary); margin-top: 2px; }
.mini-cal-cell.is-selected .mini-cal-dot { background: var(--primary-text); }
.toggle-input { appearance: none; width: 42px; height: 24px; border-radius: 999px; background: var(--surface-2); border: 2px solid var(--border); position: relative; cursor: pointer; vertical-align: middle; }
.toggle-input::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--text); transition: transform 0.15s; }
.toggle-input:checked { background: var(--primary); border-color: var(--primary); }
.toggle-input:checked::after { transform: translateX(18px); background: var(--primary-text); }
.skeleton { animation: pulse 1.5s infinite; }
@keyframes pulse { 0% { opacity: 0.6; } 50% { opacity: 1; } 100% { opacity: 0.6; } }
.conn-pill, .admin-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 999px; font-size: 13px; }
.admin-avatar { width: 24px; height: 24px; border-radius: 50%; background: var(--primary); color: var(--primary-text); display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; }
.empty-state { padding: 24px; text-align: center; color: var(--muted); }
html[data-admin-theme="dark"] .flatpickr-calendar { background: #131E29 !important; border-color: #64748B !important; color: #F1F5F9 !important; }
html[data-admin-theme="dark"] .flatpickr-months, html[data-admin-theme="dark"] .flatpickr-weekdays, html[data-admin-theme="dark"] span.flatpickr-weekday, html[data-admin-theme="dark"] .flatpickr-current-month { background: #131E29 !important; color: #F1F5F9 !important; fill: #F1F5F9 !important; }
html[data-admin-theme="dark"] .flatpickr-day { color: #F1F5F9 !important; }
html[data-admin-theme="dark"] .flatpickr-day.selected { background: #38BDF8 !important; color: #082F49 !important; border-color: #38BDF8 !important; }
`;
