import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchChrome } from "./lib/cdp.mjs";
import { startMockAppsScript } from "./lib/mock-apps-script.mjs";
import { PROJECT_ROOT, spawnEphemeralServer } from "./lib/helpers.mjs";
import { startStubServer } from "./selftest/stub-server.mjs";
import { getTier1Tests } from "./suites/tier1.mjs";
import { getTier2Tests } from "./suites/tier2.mjs";
import { getTier3Tests } from "./suites/tier3.mjs";
import { getTier4Tests } from "./suites/tier4.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LIVE_URL =
  "https://script.google.com/macros/s/AKfycbwXIqGbURQ_-blxMro9LpigP3ElPiunMHsuLpqLNuNL_MtbcgVuSC9jkl85zY4OGJGy/exec";

function parseArgs(argv) {
  const opts = {
    tier: "all",
    baseUrl: "",
    liveUrl: DEFAULT_LIVE_URL,
    skipLive: false,
    selfTest: false,
    serverBin: "",
    syncBin: "",
    timeoutMs: 30000,
    mockDelayMs: 150,
    jsonReport: "",
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[++i];
    };
    if (a === "--tier") opts.tier = String(next()).toLowerCase();
    else if (a === "--base-url") opts.baseUrl = String(next()).replace(/\/+$/, "");
    else if (a === "--live-url") opts.liveUrl = String(next());
    else if (a === "--skip-live") opts.skipLive = true;
    else if (a === "--self-test") opts.selfTest = true;
    else if (a === "--server-bin") opts.serverBin = path.resolve(next());
    else if (a === "--sync-bin") opts.syncBin = path.resolve(next());
    else if (a === "--timeout") opts.timeoutMs = Number(next());
    else if (a === "--mock-delay-ms") opts.mockDelayMs = Number(next());
    else if (a === "--json-report") opts.jsonReport = path.resolve(next());
    else if (a === "--help" || a === "-h") {
      process.stdout.write(
        "Usage: node tests/e2e/run.mjs [--tier 1|2|3|4|all] [--base-url <url>] [--live-url <url>] [--skip-live] [--self-test] [--server-bin <path>] [--sync-bin <path>] [--timeout <ms>] [--mock-delay-ms <ms>] [--json-report <path>]\n"
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI argument: ${a}`);
    }
  }

  if (!["1", "2", "3", "4", "all"].includes(opts.tier)) {
    throw new Error(`Invalid --tier: ${opts.tier} (expected 1|2|3|4|all)`);
  }
  return opts;
}

function resolveBin(explicit, name) {
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`Specified binary not found: ${explicit}`);
    return explicit;
  }
  const rel = path.join(PROJECT_ROOT, "target/release", name);
  if (fs.existsSync(rel)) return rel;
  const dbg = path.join(PROJECT_ROOT, "target/debug", name);
  if (fs.existsSync(dbg)) return dbg;
  return "";
}

async function runWithTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Test timeout after ${ms}ms (${label})`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  let serverBin = "";
  let syncBin = "";
  if (!opts.selfTest) {
    serverBin = resolveBin(opts.serverBin, "lessfile-server");
    syncBin = resolveBin(opts.syncBin, "lessfile-sync");
    if (!opts.baseUrl && !serverBin) {
      throw new Error(
        "No --base-url provided and lessfile-server binary not found in target/{release,debug}. Pass --server-bin, --base-url, or --self-test."
      );
    }
  }

  const allTests = [];
  if (opts.tier === "all" || opts.tier === "1") allTests.push(...getTier1Tests());
  if (opts.tier === "all" || opts.tier === "2") allTests.push(...getTier2Tests());
  if (opts.tier === "all" || opts.tier === "3") allTests.push(...getTier3Tests());
  if (opts.tier === "all" || opts.tier === "4") allTests.push(...getTier4Tests());

  let managedServer = null;
  let mock = null;
  let chrome = null;

  const startedAt = Date.now();
  const results = [];
  const failures = [];

  try {
    mock = await startMockAppsScript({ delayMs: 0, coerceNumericCodes: true });

    let baseUrl = opts.baseUrl;
    if (!baseUrl) {
      if (opts.selfTest) {
        managedServer = await startStubServer();
      } else {
        managedServer = await spawnEphemeralServer({ selfTest: false, serverBin });
      }
      baseUrl = managedServer.baseUrl;
    }

    chrome = await launchChrome({ timeoutMs: 20000 });

    const ctx = {
      baseUrl,
      liveUrl: opts.liveUrl,
      skipLive: opts.skipLive,
      selfTest: opts.selfTest,
      serverBin,
      syncBin,
      mockDelayMs: opts.mockDelayMs,
      mock,
      chrome,
    };

    process.stdout.write(
      `Lessfile E2E Runner | mode=${opts.selfTest ? "SELF-TEST" : "REAL"} | tier=${opts.tier} | tests=${allTests.length} | baseUrl=${baseUrl} | live=${opts.skipLive ? "SKIPPED" : "ACTIVE"}\n`
    );

    for (const tc of allTests) {
      const t0 = Date.now();
      try {
        const tcTimeout = Math.max(opts.timeoutMs, tc.timeoutMs || 0);
        await runWithTimeout(tc.run(ctx), tcTimeout, tc.id);
        const dur = Date.now() - t0;
        results.push({ id: tc.id, tier: tc.tier, feature: tc.feature, title: tc.title, status: "PASS", durationMs: dur });
        process.stdout.write(`  PASS  ${tc.id} [${tc.feature}] (${dur}ms) — ${tc.title}\n`);
      } catch (err) {
        const dur = Date.now() - t0;
        const msg = err?.stack || err?.message || String(err);
        results.push({ id: tc.id, tier: tc.tier, feature: tc.feature, title: tc.title, status: "FAIL", durationMs: dur, error: msg });
        failures.push({ id: tc.id, tier: tc.tier, feature: tc.feature, title: tc.title, error: err?.message || String(err) });
        process.stderr.write(`  FAIL  ${tc.id} [${tc.feature}] (${dur}ms) — ${tc.title}\n        ${err?.message || err}\n`);
      }
    }
  } finally {
    if (chrome) {
      try { await chrome.close(); } catch {}
    }
    if (managedServer) {
      try { await managedServer.close(); } catch {}
    }
    if (mock) {
      try { await mock.close(); } catch {}
    }
  }

  const totalDurationMs = Date.now() - startedAt;
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;

  const byTier = {};
  const byFeature = {};
  for (const r of results) {
    const tk = `tier${r.tier}`;
    byTier[tk] = byTier[tk] || { total: 0, passed: 0, failed: 0 };
    byTier[tk].total++;
    if (r.status === "PASS") byTier[tk].passed++;
    else byTier[tk].failed++;

    for (const f of String(r.feature).split(",")) {
      const fk = f.trim();
      byFeature[fk] = byFeature[fk] || { total: 0, passed: 0, failed: 0 };
      byFeature[fk].total++;
      if (r.status === "PASS") byFeature[fk].passed++;
      else byFeature[fk].failed++;
    }
  }

  const report = {
    summary: {
      mode: opts.selfTest ? "self-test" : "real",
      tier: opts.tier,
      total: results.length,
      passed,
      failed,
      durationMs: totalDurationMs,
    },
    byTier,
    byFeature,
    failures,
    results,
  };

  if (opts.jsonReport) {
    fs.mkdirSync(path.dirname(opts.jsonReport), { recursive: true });
    fs.writeFileSync(opts.jsonReport, JSON.stringify(report, null, 2), "utf8");
  }

  process.stdout.write(
    `\nSummary: ${passed}/${results.length} passed, ${failed} failed in ${(totalDurationMs / 1000).toFixed(2)}s\n`
  );
  process.stdout.write(`By Tier: ${JSON.stringify(byTier)}\n`);

  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  process.stderr.write(`Fatal runner error: ${err?.stack || err}\n`);
  process.exit(1);
});
