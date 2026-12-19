import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { cleanProxyEnv, localRequest } from "./http.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, "../../..");
export const STUB_SERVER_PATH = path.resolve(__dirname, "../selftest/stub-server.mjs");

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
    srv.on("error", reject);
  });
}

export async function spawnEphemeralServer(
  runCtx,
  { dataDir = "", materialDir = "", dbPath = "", port = 0, envOverrides = {} } = {}
) {
  const chosenPort = port || (await getFreePort());
  const env = cleanProxyEnv({
    ...process.env,
    HOST: "127.0.0.1",
    PORT: String(chosenPort),
  });
  if (dataDir !== undefined && dataDir !== "") env.LESSFILE_DATA_DIR = dataDir;
  if (materialDir !== undefined && materialDir !== "") env.LESSFILE_MATERIAL_DIR = materialDir;
  if (dbPath !== undefined && dbPath !== "") env.LESSFILE_DB_PATH = dbPath;
  Object.assign(env, envOverrides);

  let cmd;
  let args;
  if (runCtx.selfTest) {
    cmd = process.execPath;
    args = [STUB_SERVER_PATH];
  } else {
    if (!runCtx.serverBin) {
      throw new Error("Ephemeral server test requires --server-bin (or built lessfile-server binary)");
    }
    cmd = runCtx.serverBin;
    args = [];
  }

  const proc = spawn(cmd, args, {
    cwd: PROJECT_ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  proc.stdout.on("data", (d) => (stdout += d.toString("utf8")));
  proc.stderr.on("data", (d) => (stderr += d.toString("utf8")));

  const exitPromise = new Promise((resolve) => {
    proc.once("exit", (code, signal) => resolve({ code, signal }));
  });

  const baseUrl = `http://127.0.0.1:${chosenPort}`;
  const deadline = Date.now() + 10000;
  let ready = false;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) break;
    try {
      const r = await localRequest(`${baseUrl}/api/site-data`, { timeoutMs: 1000 });
      if (r.status === 200) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(60);
  }

  if (!ready && !envOverrides.PORT) {
    try { proc.kill("SIGKILL"); } catch {}
    throw new Error(`Server failed to start on ${baseUrl}. stdout=${stdout} stderr=${stderr}`);
  }

  return {
    baseUrl,
    port: chosenPort,
    proc,
    exitPromise,
    getOutput: () => ({ stdout, stderr }),
    async close() {
      if (proc.exitCode === null) {
        try { proc.kill("SIGTERM"); } catch {}
        const exited = await Promise.race([exitPromise.then(() => true), sleep(2500).then(() => false)]);
        if (!exited) {
          try { proc.kill("SIGKILL"); } catch {}
          await Promise.race([exitPromise, sleep(1500)]);
        }
      }
    },
  };
}

export async function runSyncCli(runCtx, args = [], { cwd = PROJECT_ROOT } = {}) {
  let cmd;
  let fullArgs;
  if (runCtx.selfTest) {
    cmd = process.execPath;
    fullArgs = [STUB_SERVER_PATH, "--sync-stub", ...args];
  } else {
    if (!runCtx.syncBin) {
      throw new Error("Sync CLI test requires --sync-bin (or built lessfile-sync binary)");
    }
    cmd = runCtx.syncBin;
    fullArgs = args;
  }

  try {
    const { stdout, stderr } = await execFileAsync(cmd, fullArgs, {
      cwd,
      env: cleanProxyEnv(process.env),
      timeout: 15000,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (err) {
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout || "",
      stderr: err.stderr || err.message || "",
    };
  }
}

export async function runExec(cmd, args = [], { cwd = PROJECT_ROOT, timeout = 120000 } = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd,
      env: cleanProxyEnv(process.env),
      timeout,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (err) {
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout || "",
      stderr: err.stderr || err.message || "",
    };
  }
}

export function makeTempDir(prefix = "lessfile-e2e-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export async function populateSqliteFromSiteData(dbPath, siteData) {
  const schemaSql = fs.readFileSync(path.join(PROJECT_ROOT, "db/schema.sql"), "utf8");
  const esc = (v) => `'${String(v ?? "").replace(/'/g, "''")}'`;
  const b = siteData.business || {};
  const lines = [
    schemaSql,
    "BEGIN TRANSACTION;",
    `INSERT INTO business (id, name, title, profile_history, dining_experience, additional_notes, summary, whatsapp, email, instagram, tiktok, linktree) VALUES (1, ${esc(b.name)}, ${esc(b.title)}, ${esc(b.profile_history)}, ${esc(JSON.stringify(b.dining_experience || []))}, ${esc(JSON.stringify(b.additional_notes || []))}, ${esc(b.summary)}, ${esc(b.contact?.whatsapp)}, ${esc(b.contact?.email)}, ${esc(b.contact?.instagram)}, ${esc(b.contact?.tiktok)}, ${esc(b.contact?.linktree)});`,
  ];
  (b.packages || []).forEach((p, idx) => {
    lines.push(
      `INSERT INTO business_packages (business_id, slug, name, starting_price_note, features_json, sort_order) VALUES (1, ${esc(p.slug)}, ${esc(p.name)}, ${esc(p.starting_price_note)}, ${esc(JSON.stringify(p.features || []))}, ${idx});`
    );
  });
  (b.sauces || []).forEach((s, idx) => {
    lines.push(
      `INSERT INTO business_sauces (business_id, name, note, sort_order) VALUES (1, ${esc(s.name)}, ${esc(s.note || "")}, ${idx});`
    );
  });
  (siteData.branches || []).forEach((br, idx) => {
    lines.push(
      `INSERT INTO branches (business_id, branch_number, name, area, address, sort_order) VALUES (1, ${Number(br.branch_number)}, ${esc(br.name)}, ${esc(br.area)}, ${esc(br.address)}, ${idx});`
    );
  });
  let catId = 1;
  let itemId = 1;
  (siteData.menu || []).forEach((cat, cIdx) => {
    const cid = catId++;
    lines.push(
      `INSERT INTO menu_categories (id, slug, name, badge, description, upgrade_price_idr, upgrade_description, sort_order) VALUES (${cid}, ${esc(cat.slug)}, ${esc(cat.name)}, ${cat.badge ? esc(cat.badge) : "NULL"}, ${cat.description ? esc(cat.description) : "NULL"}, ${cat.upgrade ? Number(cat.upgrade.price_idr) : "NULL"}, ${cat.upgrade ? esc(cat.upgrade.description) : "NULL"}, ${cIdx});`
    );
    (cat.items || []).forEach((it, iIdx) => {
      const iid = itemId++;
      lines.push(
        `INSERT INTO menu_items (id, category_id, slug, name, flavor_note, availability_note, group_label, sort_order) VALUES (${iid}, ${cid}, ${esc(it.slug)}, ${esc(it.name)}, ${it.flavor_note ? esc(it.flavor_note) : "NULL"}, ${it.availability_note ? esc(it.availability_note) : "NULL"}, ${it.group_label ? esc(it.group_label) : "NULL"}, ${iIdx});`
      );
      (it.variants || []).forEach((v, vIdx) => {
        lines.push(
          `INSERT INTO menu_variants (menu_item_id, menu_code, variant_name, price_idr, is_available, sort_order) VALUES (${iid}, ${esc(v.menu_code)}, ${esc(v.variant_name)}, ${Number(v.price_idr)}, ${v.is_available ? 1 : 0}, ${vIdx});`
        );
      });
    });
  });
  lines.push("COMMIT;");
  const sqlFile = dbPath + ".seed.sql";
  fs.writeFileSync(sqlFile, lines.join("\n"), "utf8");
  try {
    await execFileAsync("/usr/bin/sqlite3", [dbPath, `.read ${sqlFile}`], { timeout: 10000 });
  } finally {
    fs.rmSync(sqlFile, { force: true });
  }
}

export async function loginAdminUi(bctx, baseUrl, email = "admin@lessfille.com", pwd = "lessfille2026") {
  await bctx.goto(`${baseUrl}/admin/index.html`, { waitIdleMs: 250 });
  await bctx.waitForSelector("#login-form");
  await bctx.fill("#login-email", email);
  await bctx.fill("#login-password", pwd);
  await bctx.click("#login-submit");
  await bctx.waitForUrl("/admin/home.html");
  await bctx.waitForSelector("#kpi-products");
  await sleep(150);
}

export async function seedAdminSession(bctx, baseUrl, { apiBase = "", adminLang = "id", adminTheme = "light" } = {}) {
  await bctx.goto(`${baseUrl}/admin/index.html`, { waitIdleMs: 150 });
  await bctx.evalJs(
    (cfg) => {
      const now = Date.now();
      const tok = "lf_" + btoa("admin@lessfille.com:" + now).replace(/=+$/, "");
      localStorage.setItem(
        "lessfile_admin_session",
        JSON.stringify({
          token: tok,
          admin: { id: "ADM-001", email: "admin@lessfille.com", name: "Admin LessFille Solo", role: "owner" },
          lastActivity: now,
          expiresAt: now + 1800000,
        })
      );
      localStorage.setItem("lessfille_admin_lang", cfg.adminLang);
      localStorage.setItem("lessfille_admin_theme", cfg.adminTheme);
      if (cfg.apiBase) localStorage.setItem("lessfile_api_base", cfg.apiBase);
      else localStorage.removeItem("lessfile_api_base");
    },
    { apiBase, adminLang, adminTheme }
  );
}

export async function toggleAdminLangTo(bctx, targetLang) {
  const cur = await bctx.evalJs(() => document.documentElement.lang || "id");
  if (cur === targetLang) return true;
  const clicked = await bctx.evalJs((tgt) => {
    const explicit = document.querySelector(`[data-admin-lang="${tgt}"]`);
    if (explicit) { explicit.click(); return true; }
    const toggle = document.querySelector("[data-admin-lang-toggle], #admin-lang-toggle");
    if (toggle) { toggle.click(); return true; }
    const btns = Array.from(document.querySelectorAll("button"));
    const match = btns.find((b) => {
      const txt = b.textContent.trim().toLowerCase();
      const lbl = ((b.getAttribute("aria-label") || "") + " " + (b.title || "")).toLowerCase();
      return (tgt === "en" && /^(en|eng)$/.test(txt)) || (tgt === "id" && /^id$/.test(txt)) || /bahasa|language|lang/.test(lbl);
    });
    if (match) { match.click(); return true; }
    return false;
  }, targetLang);
  await sleep(120);
  return clicked;
}

export async function toggleAdminThemeTo(bctx, targetTheme) {
  const cur = await bctx.evalJs(() => document.documentElement.getAttribute("data-admin-theme") || "light");
  if (cur === targetTheme) return true;
  const clicked = await bctx.evalJs(() => {
    const toggle = document.querySelector("[data-admin-theme-toggle], #admin-theme-toggle");
    if (toggle) { toggle.click(); return true; }
    const btns = Array.from(document.querySelectorAll("button"));
    const match = btns.find((b) => {
      const lbl = ((b.getAttribute("aria-label") || "") + " " + (b.title || "") + " " + b.textContent).toLowerCase();
      return /tema|theme|light|dark|terang|gelap/.test(lbl);
    });
    if (match) { match.click(); return true; }
    return false;
  });
  await sleep(120);
  return clicked;
}
