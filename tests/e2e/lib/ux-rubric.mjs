/**
 * Automated /ui-ux-pro-max Evaluator (UX-1.1 .. UX-5.2)
 * Implements Explorer 3's exact compositing, contrast, responsiveness,
 * bilingual i18n, ARIA, keyboard/focus, reduced-motion, and hygiene checks.
 */

export async function runCoreUxAuditInPage(ctx, { pageName = "", lang = "id", theme = "light", viewport = "1440x900", isAuthenticatedAdmin = true } = {}) {
  return ctx.evalJs(
    (opts) => {
      function parseRgba(str) {
        if (!str || str === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
        const m = str.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i);
        if (!m) return { r: 0, g: 0, b: 0, a: 0 };
        return {
          r: Number(m[1]),
          g: Number(m[2]),
          b: Number(m[3]),
          a: m[4] !== undefined ? Number(m[4]) : 1,
        };
      }
      function compositeOver(fg, bg) {
        const a = fg.a + bg.a * (1 - fg.a);
        if (a === 0) return { r: 255, g: 255, b: 255, a: 1 };
        return {
          r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
          g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
          b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
          a,
        };
      }
      function relLuminance({ r, g, b }) {
        const lin = [r, g, b].map((c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
      }
      function contrastRatio(c1, c2) {
        const l1 = relLuminance(c1);
        const l2 = relLuminance(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      }
      function effectiveBg(el) {
        const layers = [];
        for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
          const bg = parseRgba(getComputedStyle(cur).backgroundColor);
          if (bg.a > 0) layers.push(bg);
          if (bg.a >= 0.999) break;
        }
        const isDark = document.documentElement.getAttribute("data-admin-theme") === "dark";
        const base = isDark ? { r: 11, g: 18, b: 24, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
        let acc = base;
        for (let i = layers.length - 1; i >= 0; i--) {
          acc = compositeOver(layers[i], acc);
        }
        return acc;
      }
      function isVisible(el) {
        if (!el || el.nodeType !== 1) return false;
        if (el.closest("[hidden], .sr-only, script, style, noscript")) return false;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0.5 && r.height > 0.5;
      }

      const results = {};

      // UX-1.1: Composited WCAG AA text contrast
      {
        const failures = [];
        const all = document.querySelectorAll("*");
        for (const el of all) {
          if (!isVisible(el)) continue;
          if (el.disabled || el.closest("[disabled], [aria-disabled='true']")) continue;
          const hasTextNode = Array.from(el.childNodes).some(
            (n) => n.nodeType === 3 && n.textContent.trim().length > 0
          );
          const isFormVal =
            (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") &&
            el.type !== "hidden" &&
            el.type !== "checkbox" &&
            el.type !== "radio" &&
            String(el.value || "").trim().length > 0;
          if (!hasTextNode && !isFormVal) continue;

          const cs = getComputedStyle(el);
          const bg = effectiveBg(el);
          const fg = compositeOver(parseRgba(cs.color), bg);
          const ratio = contrastRatio(fg, bg);
          const fontSize = parseFloat(cs.fontSize) || 14;
          const weight = parseInt(cs.fontWeight, 10) || (cs.fontWeight === "bold" ? 700 : 400);
          const isLarge = fontSize >= 24 || (fontSize >= 18 && weight >= 700);
          const minRatio = isLarge ? 3.0 : 4.5;
          if (ratio < minRatio - 0.05) {
            failures.push({
              tag: el.tagName.toLowerCase(),
              id: el.id || "",
              cls: String(el.className || "").slice(0, 60),
              text: (el.textContent || el.value || "").trim().slice(0, 40),
              ratio: Number(ratio.toFixed(2)),
              minRatio,
              fg: cs.color,
              bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`,
            });
          }
        }
        results["UX-1.1"] = {
          blocking: true,
          passed: failures.length === 0,
          failures: failures.slice(0, 10),
        };
      }

      // UX-1.2: Border / control contrast >= 3.0
      {
        const failures = [];
        const controls = document.querySelectorAll(
          ".form-control, .toggle-input, .hamburger-btn, .notif-btn, .flatpickr-calendar.open"
        );
        for (const el of controls) {
          if (!isVisible(el)) continue;
          const parentBg = effectiveBg(el.parentElement || document.body);
          const cs = getComputedStyle(el);
          if (el.classList.contains("toggle-input")) {
            const track = compositeOver(parseRgba(cs.backgroundColor), parentBg);
            const hasBorder = parseFloat(cs.borderTopWidth) > 0;
            const border = hasBorder ? compositeOver(parseRgba(cs.borderTopColor), parentBg) : track;
            const best = Math.max(contrastRatio(track, parentBg), contrastRatio(border, parentBg));
            if (best < 2.95) {
              failures.push({ id: el.id, cls: el.className, ratio: Number(best.toFixed(2)) });
            }
            const afterCs = getComputedStyle(el, "::after");
            if (afterCs && afterCs.content !== "none") {
              const thumb = compositeOver(parseRgba(afterCs.backgroundColor), track);
              const thumbRatio = contrastRatio(thumb, track);
              if (thumbRatio < 2.95) {
                failures.push({ id: el.id + "::after", ratio: Number(thumbRatio.toFixed(2)) });
              }
            }
          } else {
            const hasBorder = parseFloat(cs.borderTopWidth) > 0;
            const border = hasBorder ? compositeOver(parseRgba(cs.borderTopColor), parentBg) : null;
            const fill = compositeOver(parseRgba(cs.backgroundColor), parentBg);
            const best = Math.max(
              border ? contrastRatio(border, parentBg) : 0,
              contrastRatio(fill, parentBg)
            );
            if (best < 2.95) {
              failures.push({ id: el.id, cls: el.className, ratio: Number(best.toFixed(2)) });
            }
          }
        }
        results["UX-1.2"] = {
          blocking: false,
          passed: failures.length === 0,
          failures: failures.slice(0, 10),
        };
      }

      // UX-1.3: Dark mode surface luminance + Flatpickr + Chart.js
      {
        const isDark = document.documentElement.getAttribute("data-admin-theme") === "dark";
        const failures = [];
        if (isDark) {
          for (const sel of ["body", ".card", ".modal", ".table", ".login-card"]) {
            for (const el of document.querySelectorAll(sel)) {
              if (!isVisible(el)) continue;
              const lum = relLuminance(effectiveBg(el));
              if (lum >= 0.25) {
                failures.push({ sel, lum: Number(lum.toFixed(3)), reason: "surface too bright in dark mode" });
              }
            }
          }
          // Check open Flatpickr if present
          const openCal = document.querySelector(".flatpickr-calendar.open");
          if (openCal && isVisible(openCal)) {
            const calLum = relLuminance(effectiveBg(openCal));
            if (calLum >= 0.25) {
              failures.push({ sel: ".flatpickr-calendar.open", lum: Number(calLum.toFixed(3)) });
            }
            const calSamples = openCal.querySelectorAll(".flatpickr-day:not(.prevMonthDay):not(.nextMonthDay), .flatpickr-current-month");
            for (const dayEl of Array.from(calSamples).slice(0, 5)) {
              if (!isVisible(dayEl)) continue;
              const bg = effectiveBg(dayEl);
              const fg = compositeOver(parseRgba(getComputedStyle(dayEl).color), bg);
              const ratio = contrastRatio(fg, bg);
              if (ratio < 4.45) {
                failures.push({ sel: ".flatpickr-day", ratio: Number(ratio.toFixed(2)) });
              }
            }
          }
          // Check Chart.js canvases if present
          for (const canvas of document.querySelectorAll("canvas")) {
            if (!isVisible(canvas)) continue;
            const chart = window.Chart?.getChart ? window.Chart.getChart(canvas) : null;
            if (!chart) {
              failures.push({ sel: `canvas#${canvas.id}`, reason: "Chart instance missing" });
              continue;
            }
            if (canvas.width <= 0 || canvas.height <= 0) {
              failures.push({ sel: `canvas#${canvas.id}`, reason: "Canvas zero dimensions" });
              continue;
            }
            const optsObj = chart.options || {};
            const colorStr =
              optsObj?.scales?.x?.ticks?.color ||
              optsObj?.scales?.y?.ticks?.color ||
              optsObj?.plugins?.legend?.labels?.color ||
              window.Chart?.defaults?.color ||
              "#e2e8f0";
            const cardBg = effectiveBg(canvas.closest(".card") || canvas.parentElement || document.body);
            const tickFg = compositeOver(parseRgba(String(colorStr)), cardBg);
            const ratio = contrastRatio(tickFg, cardBg);
            if (ratio < 4.45) {
              failures.push({ sel: `canvas#${canvas.id}`, colorStr, ratio: Number(ratio.toFixed(2)) });
            }
          }
        }
        results["UX-1.3"] = {
          blocking: false,
          passed: failures.length === 0,
          failures: failures.slice(0, 10),
        };
      }

      // UX-2.1: Zero horizontal overflow
      {
        const docSw = document.documentElement.scrollWidth;
        const bodySw = document.body.scrollWidth;
        const iw = window.innerWidth;
        const hasViewportMeta = Boolean(document.querySelector('meta[name="viewport"]'));
        const okOverflow = docSw <= iw && bodySw <= iw && hasViewportMeta;
        results["UX-2.1"] = {
          blocking: true,
          passed: okOverflow,
          detail: { docSw, bodySw, iw, hasViewportMeta, viewport: opts.viewport },
        };
      }

      // UX-2.2: Mobile topbar non-overlap (checked when width <= 420)
      {
        const failures = [];
        if (window.innerWidth <= 420 && opts.isAuthenticatedAdmin) {
          const items = [];
          for (const sel of [".hamburger-btn", ".topbar-title-group", ".topbar-right > *"]) {
            for (const el of document.querySelectorAll(sel)) {
              if (!isVisible(el)) continue;
              const r = el.getBoundingClientRect();
              if (r.right > window.innerWidth + 1) {
                failures.push({ sel, right: Math.round(r.right), iw: window.innerWidth });
              }
              items.push({ sel: el.id || el.className || sel, r });
            }
          }
          for (let i = 0; i < items.length; i++) {
            for (let j = i + 1; j < items.length; j++) {
              const a = items[i].r;
              const b = items[j].r;
              const overlap = a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1;
              if (overlap) {
                failures.push({ a: items[i].sel, b: items[j].sel, reason: "topbar overlap" });
              }
            }
          }
        }
        results["UX-2.2"] = {
          blocking: false,
          passed: failures.length === 0,
          failures,
        };
      }

      // UX-2.3: Touch targets >= 40x40 on mobile
      {
        const failures = [];
        if (window.innerWidth <= 420) {
          const selectors =
            ".hamburger-btn, .notif-btn, [data-admin-lang-toggle], [data-admin-lang], [data-admin-theme-toggle], #admin-lang-toggle, #admin-theme-toggle, .toolbar .btn, .mini-cal-cell, #login-submit";
          for (const el of document.querySelectorAll(selectors)) {
            if (!isVisible(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 39.5 || r.height < 39.5) {
              failures.push({
                id: el.id || el.className,
                w: Math.round(r.width),
                h: Math.round(r.height),
              });
            }
          }
        }
        results["UX-2.3"] = {
          blocking: false,
          passed: failures.length === 0,
          failures: failures.slice(0, 10),
        };
      }

      // UX-3.1: Zero raw i18n keys & zero cross-language leaks
      {
        const failures = [];
        const docLang = document.documentElement.lang;
        if (docLang !== opts.lang) {
          failures.push({ reason: `html[lang] expected ${opts.lang}, got ${docLang}` });
        }
        const texts = [
          document.title,
          document.body.innerText || "",
          ...Array.from(document.querySelectorAll("[placeholder]")).map((e) => e.getAttribute("placeholder") || ""),
          ...Array.from(document.querySelectorAll("[aria-label]")).map((e) => e.getAttribute("aria-label") || ""),
        ].join("\n");

        const rawKeyMatch = texts.match(/\badmin\.[a-z0-9_.-]+\b/i);
        if (rawKeyMatch) failures.push({ reason: `raw key leak: ${rawKeyMatch[0]}` });
        const paramMatch = texts.match(/\{[a-z_][a-z0-9_]*\}/i);
        if (paramMatch) failures.push({ reason: `unsubstituted placeholder: ${paramMatch[0]}` });

        if (opts.lang === "en") {
          const idLeak = texts.match(
            /\b(Dashboard Operasional|Manajemen Barang|Manajemen Uang|Manajemen Jam|Manajemen User|Pengaturan Sistem|Audit Log Aktivitas|Semua Kategori|Semua Status|Semua Tipe|Semua Cabang|Tambah Barang|Catat Transaksi|Tambah Shift|Tambah User|Simpan Profil|Perbarui Password|Kembali ke Storefront|Keluar dari Sesi|Masuk ke Dashboard|Tidak ada .* ditemukan|Belum ada .* tercatat)\b/i
          );
          if (idLeak) failures.push({ reason: `Indonesian leak in en mode: ${idLeak[0]}` });
        } else if (opts.lang === "id") {
          const enLeak = texts.match(
            /\b(All Categories|All Status|All Types|All Branches|Add Product|Record Transaction|Add Shift|Add User|Save Profile|Update Password|Back to Storefront|Sign In to Dashboard)\b/i
          );
          if (enLeak) failures.push({ reason: `English leak in id mode: ${enLeak[0]}` });
        }
        results["UX-3.1"] = {
          blocking: true,
          passed: failures.length === 0,
          failures,
        };
      }

      // UX-4.1: Accessible names + decorative svg aria-hidden
      {
        const failures = [];
        const controls = document.querySelectorAll(
          "button, a[href], select, textarea, input:not([type='hidden'])"
        );
        for (const el of controls) {
          if (!isVisible(el)) continue;
          let name = (el.getAttribute("aria-label") || "").trim();
          if (!name && el.getAttribute("aria-labelledby")) {
            name = el
              .getAttribute("aria-labelledby")
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent?.trim() || "")
              .join(" ")
              .trim();
          }
          if (!name && el.id) {
            const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
            if (lbl) name = lbl.textContent.trim();
          }
          if (!name) {
            const wrapLbl = el.closest("label");
            if (wrapLbl) name = wrapLbl.textContent.trim();
          }
          if (!name && (el.tagName === "BUTTON" || el.tagName === "A")) {
            name = el.textContent.trim();
          }
          if (!name) {
            name = (el.getAttribute("title") || "").trim();
          }
          if (!name) {
            failures.push({
              tag: el.tagName.toLowerCase(),
              id: el.id || "",
              cls: String(el.className || "").slice(0, 40),
              reason: "missing accessible name",
            });
          }
        }
        for (const svg of document.querySelectorAll("button svg, a[href] svg")) {
          if (!isVisible(svg)) continue;
          const parent = svg.closest("button, a[href]");
          const hasParentName = Boolean(
            (parent.getAttribute("aria-label") || "").trim() || parent.textContent.trim()
          );
          if (hasParentName && svg.getAttribute("aria-hidden") !== "true") {
            failures.push({
              tag: "svg",
              parentId: parent.id || "",
              reason: "decorative svg missing aria-hidden='true'",
            });
          }
        }
        results["UX-4.1"] = {
          blocking: true,
          passed: failures.length === 0,
          failures: failures.slice(0, 10),
        };
      }

      // UX-4.2: Modal dialog ARIA semantics (role="dialog", aria-modal="true", aria-labelledby)
      {
        const failures = [];
        for (const modal of document.querySelectorAll(".modal")) {
          if (modal.getAttribute("role") !== "dialog") {
            failures.push({ id: modal.id || "", reason: "modal missing role='dialog'" });
          }
          if (modal.getAttribute("aria-modal") !== "true") {
            failures.push({ id: modal.id || "", reason: "modal missing aria-modal='true'" });
          }
          const lblId = modal.getAttribute("aria-labelledby");
          if (!lblId || !document.getElementById(lblId)) {
            failures.push({ id: modal.id || "", reason: "modal missing valid aria-labelledby" });
          }
        }
        results["UX-4.2"] = {
          blocking: false,
          passed: failures.length === 0,
          failures,
        };
      }

      // UX-4.3 (partial DOM state): aria-current & hamburger aria-controls/expanded
      {
        const failures = [];
        if (opts.isAuthenticatedAdmin) {
          const activeLinks = document.querySelectorAll(".sidebar-link.is-active");
          if (activeLinks.length > 0) {
            for (const al of activeLinks) {
              if (al.getAttribute("aria-current") !== "page") {
                failures.push({ reason: "active .sidebar-link missing aria-current='page'" });
              }
            }
          }
          for (const link of document.querySelectorAll(".sidebar-link:not(.is-active)")) {
            if (link.hasAttribute("aria-current")) {
              failures.push({ reason: "non-active .sidebar-link has aria-current" });
            }
          }
          const hbg = document.querySelector("#hamburger-btn");
          if (hbg) {
            if (hbg.getAttribute("aria-controls") !== "admin-sidebar") {
              failures.push({ reason: "#hamburger-btn missing aria-controls='admin-sidebar'" });
            }
            const exp = hbg.getAttribute("aria-expanded");
            if (exp !== "false" && exp !== "true") {
              failures.push({ reason: "#hamburger-btn missing aria-expanded" });
            }
          }
        }
        results["UX-4.3"] = {
          blocking: false,
          passed: failures.length === 0,
          failures,
        };
      }

      // UX-5.2: Zero emojis in headings/nav/buttons + tabular-nums on numeric cells
      {
        const failures = [];
        const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
        for (const el of document.querySelectorAll(
          "button, .sidebar-link, h1, h2, h3, .card-title, .kpi-label, .topbar-title"
        )) {
          if (!isVisible(el)) continue;
          const txt = el.textContent || "";
          if (emojiRe.test(txt)) {
            failures.push({ reason: `emoji found in ${el.tagName}: ${txt.trim().slice(0, 40)}` });
          }
        }
        for (const td of document.querySelectorAll("td, .kpi-value")) {
          if (!isVisible(td)) continue;
          const txt = (td.textContent || "").trim();
          if (/^Rp\s[\d.,]+$/.test(txt) || (td.classList.contains("tabular-nums") && /\d/.test(txt))) {
            const fvn = getComputedStyle(td).fontVariantNumeric || "";
            if (!td.classList.contains("tabular-nums") && !fvn.includes("tabular-nums")) {
              failures.push({ reason: `numeric cell missing tabular-nums: ${txt}` });
            }
          }
        }
        results["UX-5.2"] = {
          blocking: false,
          passed: failures.length === 0,
          failures: failures.slice(0, 10),
        };
      }

      return results;
    },
    { pageName, lang, theme, viewport, isAuthenticatedAdmin }
  );
}

/**
 * Computes weighted UX score (0..100) and evaluates blocking checks.
 */
export function scoreUxReport(checks) {
  const weights = {
    "UX-1.1": 15,
    "UX-1.2": 8,
    "UX-1.3": 8,
    "UX-2.1": 14,
    "UX-2.2": 7,
    "UX-2.3": 6,
    "UX-3.1": 14,
    "UX-3.2": 8,
    "UX-4.1": 10,
    "UX-4.2": 4,
    "UX-4.3": 2,
    "UX-5.1": 2,
    "UX-5.2": 2,
  };
  const blockingKeys = ["UX-1.1", "UX-2.1", "UX-3.1", "UX-3.2", "UX-4.1"];

  let totalWeight = 0;
  let earned = 0;
  let blockingPassed = true;

  for (const [k, w] of Object.entries(weights)) {
    if (checks[k] !== undefined) {
      totalWeight += w;
      if (checks[k].passed) earned += w;
    }
  }
  for (const bk of blockingKeys) {
    if (checks[bk] && !checks[bk].passed) {
      blockingPassed = false;
    }
  }
  const score = totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : 0;
  return {
    passed: blockingPassed && score >= 90,
    blockingPassed,
    score,
    checks,
  };
}
