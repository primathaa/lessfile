import { parseBusinessText, parseMenuText } from "./parser.js";
import { api } from "../assets/js/api.js";

function slugifyCategory(value) {
  return (
    String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "menu"
  );
}

function applyProductsOverlay(menu, productRows) {
  if (!Array.isArray(menu) || !Array.isArray(productRows) || productRows.length === 0) {
    return menu;
  }

  const byCode = new Map();
  productRows.forEach((p) => {
    const code = String(p?.code || "").trim();
    if (code) byCode.set(code, p);
  });

  const matchedCodes = new Set();

  menu.forEach((cat) => {
    cat.items = (cat.items || [])
      .map((item) => {
        const updatedVariants = [];
        for (const variant of item.variants || []) {
          const code = String(variant.menu_code || "").trim();
          const prod = byCode.get(code);
          if (!prod) {
            updatedVariants.push({ ...variant, stock: variant.stock ?? 50 });
            continue;
          }
          matchedCodes.add(code);
          if (String(prod.status || "Aktif") === "Nonaktif") {
            continue;
          }
          const nextPrice =
            prod.price !== "" &&
            prod.price !== null &&
            prod.price !== undefined &&
            Number.isFinite(Number(prod.price))
              ? Number(prod.price)
              : variant.price_idr;
          const nextStock =
            prod.stock !== "" &&
            prod.stock !== null &&
            prod.stock !== undefined &&
            Number.isFinite(Number(prod.stock))
              ? Number(prod.stock)
              : 50;
          updatedVariants.push({
            ...variant,
            variant_name: prod.variant || variant.variant_name,
            price_idr: nextPrice,
            stock: nextStock,
            is_available: nextStock > 0,
          });
        }
        if (updatedVariants.length === 0) return null;
        let nextName = item.name;
        if (updatedVariants.length === 1) {
          const p = byCode.get(String(updatedVariants[0].menu_code || "").trim());
          if (p?.name) nextName = p.name;
        }
        return {
          ...item,
          name: nextName,
          variants: updatedVariants,
        };
      })
      .filter(Boolean);
  });

  for (const prod of productRows) {
    const code = String(prod?.code || "").trim();
    if (!code || matchedCodes.has(code) || String(prod.status || "Aktif") === "Nonaktif") {
      continue;
    }
    const catName = String(prod.category || "Menu Tambahan").trim();
    const catSlug = slugifyCategory(catName);
    let targetCat = menu.find(
      (c) => c.slug === catSlug || c.name.toLowerCase() === catName.toLowerCase()
    );
    if (!targetCat) {
      targetCat = {
        slug: catSlug,
        name: catName,
        badge: "",
        description: "",
        upgrade: null,
        items: [],
      };
      menu.push(targetCat);
    }

    const stockNum =
      prod.stock !== "" &&
      prod.stock !== null &&
      prod.stock !== undefined &&
      Number.isFinite(Number(prod.stock))
        ? Number(prod.stock)
        : 50;
    const newVariant = {
      menu_code: code,
      variant_name: String(prod.variant || "Regular").trim() || "Regular",
      price_idr: Number(prod.price) || 0,
      stock: stockNum,
      is_available: stockNum > 0,
      image: { menu_code: code, url: `material/${code}.webp` },
    };

    const existingItem = targetCat.items.find(
      (it) => it.name.toLowerCase() === String(prod.name || "").trim().toLowerCase()
    );
    if (existingItem) {
      existingItem.variants.push(newVariant);
    } else {
      targetCat.items.push({
        slug: slugifyCategory(prod.name || code),
        name: String(prod.name || code).trim(),
        flavor_note: "",
        availability_note: "",
        group_label: "",
        variants: [newVariant],
      });
    }
  }

  return menu.filter((cat) => cat.items && cat.items.length > 0);
}

export async function loadSiteData(basePath = "./") {
  let payload = null;
  try {
    const apiRes = await fetch(`${basePath}api/site-data`, {
      headers: { Accept: "application/json" },
    });
    const contentType = apiRes.headers.get("content-type") || "";
    if (apiRes.ok && contentType.includes("application/json")) {
      const json = await apiRes.json();
      payload = { ...json, mode: "api" };
    }
  } catch (_) {
    // Fall through to static file loading (GitHub Pages mode).
  }

  if (!payload) {
    const [bizRes, menuRes] = await Promise.all([
      fetch(`${basePath}data/Chicken%20LessFille%20Solo.txt`),
      fetch(`${basePath}data/lessfilemenu.txt`),
    ]);

    if (!bizRes.ok || !menuRes.ok) {
      throw new Error("Unable to load business or menu source files.");
    }

    const [bizText, menuText] = await Promise.all([bizRes.text(), menuRes.text()]);
    const business = parseBusinessText(bizText);
    const menu = parseMenuText(menuText);

    payload = {
      source: "static-files",
      mode: "static",
      business,
      branches: business.branches,
      menu,
    };
  }

  try {
    const prodRes = await api.getProducts();
    if (Array.isArray(prodRes?.items) && prodRes.items.length > 0) {
      payload.menu = applyProductsOverlay(payload.menu, prodRes.items);
    }
  } catch (_) {
    // Keep base menu if products API is unavailable.
  }

  return payload;
}

export function bindMenuImage(imgEl, menuCode, basePath = "./", mode = "static") {
  const code = String(menuCode || "").trim();
  const candidates =
    mode === "api"
      ? [`${basePath}material/${code}`, `${basePath}material/${code}.webp`, `${basePath}material/0${code}.webp`]
      : [`${basePath}material/${code}.webp`, `${basePath}material/0${code}.webp`, `${basePath}material/${code}.png`, `${basePath}material/${code}.jpg`];

  let idx = 0;
  imgEl.onerror = () => {
    idx += 1;
    if (idx < candidates.length) {
      imgEl.src = candidates[idx];
    } else {
      imgEl.onerror = null;
      imgEl.classList.add("is-missing");
    }
  };
  imgEl.src = candidates[0];
}
