import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { cleanProxyEnv, liveRequest } from "./http.mjs";

const CHROME_BIN = process.env.CHROME_BIN || "/usr/bin/google-chrome";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function launchChrome({ timeoutMs = 15000 } = {}) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lessfile-e2e-chrome-"));
  const env = cleanProxyEnv(process.env);
  const args = [
    "--no-proxy-server",
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "about:blank",
  ];

  const proc = spawn(CHROME_BIN, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderrBuf = "";
  let wsUrl = null;
  let exitInfo = null;

  const exitPromise = new Promise((resolve) => {
    proc.once("exit", (code, signal) => {
      exitInfo = { code, signal };
      resolve(exitInfo);
    });
  });

  try {
    wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for Chrome DevTools WS URL. stderr:\n${stderrBuf}`));
      }, timeoutMs);

      const onData = (chunk) => {
        stderrBuf += chunk.toString("utf8");
        const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s\r\n]+)/);
        if (m) {
          clearTimeout(timer);
          proc.stderr.off("data", onData);
          resolve(m[1]);
        }
      };
      proc.stderr.on("data", onData);
      proc.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      proc.once("exit", (code, signal) => {
        clearTimeout(timer);
        reject(new Error(`Chrome exited prematurely (${code}/${signal}). stderr:\n${stderrBuf}`));
      });
    });
  } catch (err) {
    try {
      proc.kill("SIGKILL");
    } catch {}
    fs.rmSync(userDataDir, { recursive: true, force: true });
    throw err;
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WebSocket connect timeout")), timeoutMs);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    });
    ws.addEventListener("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`WebSocket error: ${e?.message || "unknown"}`));
    });
  });

  let nextId = 1;
  const pending = new Map();
  const sessionHandlers = new Map();

  ws.addEventListener("message", (event) => {
    let msg;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (msg.id !== undefined) {
      const entry = pending.get(msg.id);
      if (entry) {
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(`CDP ${entry.method} error (${msg.error.code}): ${msg.error.message}`));
        } else {
          entry.resolve(msg.result ?? {});
        }
      }
      return;
    }
    if (msg.sessionId && sessionHandlers.has(msg.sessionId)) {
      sessionHandlers.get(msg.sessionId)(msg.method, msg.params || {});
    }
  });

  ws.addEventListener("close", () => {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(`CDP WebSocket closed while awaiting ${entry.method}`));
      pending.delete(id);
    }
  });

  function send(method, params = {}, sessionId = undefined, cmdTimeoutMs = 20000) {
    if (ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP WebSocket not open for ${method}`));
    }
    const id = nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout (${cmdTimeoutMs}ms) on ${method}`));
      }, cmdTimeoutMs);
      pending.set(id, { method, resolve, reject, timer });
      ws.send(JSON.stringify(payload));
    });
  }

  let closed = false;

  async function close() {
    if (closed) return;
    closed = true;
    try {
      if (ws.readyState === WebSocket.OPEN) {
        await Promise.race([send("Browser.close", {}, undefined, 3000), sleep(3000)]);
      }
    } catch {}
    try {
      ws.close();
    } catch {}
    if (!exitInfo) {
      const exited = await Promise.race([exitPromise.then(() => true), sleep(3000).then(() => false)]);
      if (!exited) {
        try {
          proc.kill("SIGKILL");
        } catch {}
        await Promise.race([exitPromise, sleep(2000)]);
      }
    }
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }

  async function newContext({ defaultTimeoutMs = 20000 } = {}) {
    const { browserContextId } = await send("Target.createBrowserContext", {
      disposeOnDetach: true,
    });
    const { targetId } = await send("Target.createTarget", {
      url: "about:blank",
      browserContextId,
    });
    const { sessionId } = await send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });

    const state = {
      consoleErrors: [],
      consoleMessages: [],
      exceptions: [],
      failedRequests: [],
      networkRequests: [],
      networkResponses: [],
      dialogs: [],
      liveMutationAttempts: [],
      dialogAccept: true,
      fetchHandler: null,
      fetchEnabled: false,
      loadWaiters: [],
      intentionallyAbortedIds: new Set(),
      disposed: false,
    };

    const reqMap = new Map();

    sessionHandlers.set(sessionId, async (method, params) => {
      if (method === "Runtime.consoleAPICalled") {
        const text = (params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        state.consoleMessages.push({ type: params.type, text });
        if (params.type === "error") {
          state.consoleErrors.push(text);
        }
      } else if (method === "Runtime.exceptionThrown") {
        const det = params.exceptionDetails || {};
        const desc = det.exception?.description || det.text || "Uncaught exception";
        state.exceptions.push(desc);
      } else if (method === "Network.requestWillBeSent") {
        const req = params.request || {};
        reqMap.set(params.requestId, {
          requestId: params.requestId,
          url: req.url,
          method: req.method,
          headers: req.headers || {},
          postData: req.postData ?? null,
        });
        state.networkRequests.push(reqMap.get(params.requestId));
      } else if (method === "Network.responseReceived") {
        const res = params.response || {};
        state.networkResponses.push({
          requestId: params.requestId,
          url: res.url,
          status: res.status,
          mimeType: res.mimeType,
          headers: res.headers || {},
        });
        if (res.status >= 500) {
          state.failedRequests.push({
            url: res.url,
            status: res.status,
            type: "http_5xx",
          });
        }
      } else if (method === "Network.loadingFailed") {
        if (!state.intentionallyAbortedIds.has(params.requestId) && !params.canceled) {
          const orig = reqMap.get(params.requestId);
          state.failedRequests.push({
            url: orig?.url || params.requestId,
            errorText: params.errorText,
            type: "loading_failed",
          });
        }
      } else if (method === "Page.javascriptDialogOpening") {
        state.dialogs.push({
          type: params.type,
          message: params.message,
          defaultPrompt: params.defaultPrompt,
        });
        try {
          await send(
            "Page.handleJavaScriptDialog",
            { accept: state.dialogAccept },
            sessionId,
            3000
          );
        } catch {}
      } else if (method === "Page.loadEventFired") {
        const waiters = state.loadWaiters.splice(0, state.loadWaiters.length);
        for (const w of waiters) w();
      } else if (method === "Fetch.requestPaused") {
        const reqId = params.requestId;
        const networkId = params.networkId;
        try {
          let decision = { action: "continue" };
          if (state.fetchHandler) {
            decision = (await state.fetchHandler(params)) || { action: "continue" };
          }
          if (decision.action === "fail") {
            if (networkId) state.intentionallyAbortedIds.add(networkId);
            await send(
              "Fetch.failRequest",
              { requestId: reqId, errorReason: decision.errorReason || "BlockedByClient" },
              sessionId,
              5000
            );
          } else if (decision.action === "fulfill") {
            const bodyB64 = Buffer.isBuffer(decision.body)
              ? decision.body.toString("base64")
              : Buffer.from(String(decision.body ?? ""), "utf8").toString("base64");
            const headersArr = Object.entries(decision.headers || {}).map(([name, value]) => ({
              name,
              value: String(value),
            }));
            await send(
              "Fetch.fulfillRequest",
              {
                requestId: reqId,
                responseCode: decision.status ?? 200,
                responseHeaders: headersArr,
                body: bodyB64,
              },
              sessionId,
              5000
            );
          } else {
            await send("Fetch.continueRequest", { requestId: reqId }, sessionId, 5000);
          }
        } catch {
          try {
            await send("Fetch.continueRequest", { requestId: reqId }, sessionId, 3000);
          } catch {}
        }
      }
    });

    await send("Page.enable", {}, sessionId);
    await send("Runtime.enable", {}, sessionId);
    await send("Network.enable", {}, sessionId);
    await send("DOM.enable", {}, sessionId);

    const ctx = {
      sessionId,
      browserContextId,
      targetId,
      get consoleErrors() {
        return state.consoleErrors;
      },
      get exceptions() {
        return state.exceptions;
      },
      get failedRequests() {
        return state.failedRequests;
      },
      get networkRequests() {
        return state.networkRequests;
      },
      get networkResponses() {
        return state.networkResponses;
      },
      get dialogs() {
        return state.dialogs;
      },
      get liveMutationAttempts() {
        return state.liveMutationAttempts;
      },
      setDialogAccept(accept) {
        state.dialogAccept = Boolean(accept);
      },
      resetTelemetry() {
        state.consoleErrors = [];
        state.consoleMessages = [];
        state.exceptions = [];
        state.failedRequests = [];
        state.networkRequests = [];
        state.networkResponses = [];
        state.dialogs = [];
        state.liveMutationAttempts = [];
      },
      async cdp(method, params = {}) {
        return send(method, params, sessionId, defaultTimeoutMs);
      },
      async setViewport({ width, height, mobile = false, deviceScaleFactor }) {
        await send(
          "Emulation.setDeviceMetricsOverride",
          {
            width,
            height,
            deviceScaleFactor: deviceScaleFactor ?? (mobile ? 2 : 1),
            mobile,
          },
          sessionId
        );
      },
      async setReducedMotion(enabled) {
        await send(
          "Emulation.setEmulatedMedia",
          {
            features: enabled
              ? [{ name: "prefers-reduced-motion", value: "reduce" }]
              : [],
          },
          sessionId
        );
      },
      async goto(url, { waitIdleMs = 250, timeoutMs = defaultTimeoutMs } = {}) {
        const loadPromise = new Promise((resolve) => {
          state.loadWaiters.push(resolve);
        });
        await send("Page.navigate", { url }, sessionId, timeoutMs);
        await Promise.race([
          loadPromise,
          sleep(timeoutMs).then(() => {
            throw new Error(`Navigation load timeout (${timeoutMs}ms): ${url}`);
          }),
        ]);
        if (waitIdleMs > 0) await sleep(waitIdleMs);
      },
      async evalJs(fnOrExpr, ...args) {
        const expression =
          typeof fnOrExpr === "function"
            ? `(${fnOrExpr.toString()})(...${JSON.stringify(args)})`
            : String(fnOrExpr);
        const res = await send(
          "Runtime.evaluate",
          {
            expression,
            awaitPromise: true,
            returnByValue: true,
          },
          sessionId,
          defaultTimeoutMs
        );
        if (res.exceptionDetails) {
          const msg =
            res.exceptionDetails.exception?.description ||
            res.exceptionDetails.text ||
            "Evaluation error";
          throw new Error(`evalJs failed: ${msg}`);
        }
        return res.result ? res.result.value : undefined;
      },
      async waitFor(fnOrExpr, { timeoutMs = 8000, intervalMs = 60, args = [] } = {}) {
        const deadline = Date.now() + timeoutMs;
        let lastVal = null;
        while (Date.now() < deadline) {
          try {
            lastVal = await ctx.evalJs(fnOrExpr, ...args);
            if (lastVal) return lastVal;
          } catch {}
          await sleep(intervalMs);
        }
        throw new Error(`waitFor timeout (${timeoutMs}ms), last=${JSON.stringify(lastVal)}`);
      },
      async waitForSelector(selector, timeoutMs = 8000) {
        return ctx.waitFor((sel) => Boolean(document.querySelector(sel)), {
          timeoutMs,
          args: [selector],
        });
      },
      async waitForUrl(substrOrFn, timeoutMs = 8000) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const href = await ctx.evalJs(() => window.location.href);
          const ok =
            typeof substrOrFn === "function" ? substrOrFn(href) : String(href).includes(substrOrFn);
          if (ok) return href;
          await sleep(60);
        }
        const cur = await ctx.evalJs(() => window.location.href);
        throw new Error(`waitForUrl timeout (${timeoutMs}ms), current=${cur}`);
      },
      async click(selector) {
        const found = await ctx.evalJs((sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          el.scrollIntoView({ block: "center", inline: "center" });
          el.click();
          return true;
        }, selector);
        if (!found) throw new Error(`click: selector not found: ${selector}`);
        await sleep(50);
      },
      async clickAt(x, y) {
        await send(
          "Input.dispatchMouseEvent",
          { type: "mousePressed", x, y, button: "left", clickCount: 1 },
          sessionId
        );
        await send(
          "Input.dispatchMouseEvent",
          { type: "mouseReleased", x, y, button: "left", clickCount: 1 },
          sessionId
        );
        await sleep(60);
      },
      async fill(selector, value) {
        const found = await ctx.evalJs(
          (sel, val) => {
            const el = document.querySelector(sel);
            if (!el) return false;
            el.focus();
            el.value = val;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          },
          selector,
          String(value)
        );
        if (!found) throw new Error(`fill: selector not found: ${selector}`);
        await sleep(40);
      },
      async select(selector, value) {
        const found = await ctx.evalJs(
          (sel, val) => {
            const el = document.querySelector(sel);
            if (!el) return false;
            el.value = val;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          },
          selector,
          String(value)
        );
        if (!found) throw new Error(`select: selector not found: ${selector}`);
        await sleep(40);
      },
      async pressKey(key) {
        const keyMap = {
          Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
          Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
          Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
        };
        const info = keyMap[key] || { key, code: key };
        await send(
          "Input.dispatchKeyEvent",
          { type: "keyDown", ...info },
          sessionId
        );
        await send(
          "Input.dispatchKeyEvent",
          { type: "keyUp", ...info },
          sessionId
        );
        await sleep(50);
      },
      async setFileInput(selector, files) {
        const { root } = await send("DOM.getDocument", { depth: 1 }, sessionId);
        const { nodeId } = await send(
          "DOM.querySelector",
          { nodeId: root.nodeId, selector },
          sessionId
        );
        if (!nodeId) throw new Error(`setFileInput: selector not found: ${selector}`);
        await send(
          "DOM.setFileInputFiles",
          { nodeId, files: Array.isArray(files) ? files : [files] },
          sessionId
        );
        await sleep(80);
      },
      async enableFetchInterception(handler, patterns = [{ urlPattern: "*", requestStage: "Request" }]) {
        state.fetchHandler = handler;
        if (!state.fetchEnabled) {
          await send("Fetch.enable", { patterns }, sessionId);
          state.fetchEnabled = true;
        }
      },
      async disableFetchInterception() {
        state.fetchHandler = null;
        if (state.fetchEnabled) {
          await send("Fetch.disable", {}, sessionId);
          state.fetchEnabled = false;
        }
      },
      /**
       * Enforces strict read-only safety against live Google Apps Script URLs.
       * Any Apps Script POST whose envelope method !== "GET" is blocked immediately.
       * Also bridges read-only Apps Script calls via curl when sandbox HTTPS_PROXY is active.
       */
      async installLiveReadOnlyGuard({ bridgeViaProxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy) } = {}) {
        await ctx.enableFetchInterception(
          async (params) => {
            const req = params.request || {};
            if (!String(req.url || "").includes("script.google.com")) {
              return { action: "continue" };
            }
            if (req.method === "OPTIONS") {
              return {
                action: "fulfill",
                status: 204,
                headers: {
                  "Access-Control-Allow-Origin": "*",
                  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
                  "Access-Control-Allow-Headers": "Content-Type",
                },
                body: "",
              };
            }
            let envelopeMethod = req.method;
            let endpoint = "";
            if (req.method === "POST") {
              try {
                const parsed = JSON.parse(req.postData || "{}");
                envelopeMethod = String(parsed.method || "GET").toUpperCase();
                endpoint = String(parsed.endpoint || "");
              } catch {
                envelopeMethod = "INVALID";
              }
            }
            if (envelopeMethod !== "GET") {
              state.liveMutationAttempts.push({
                url: req.url,
                httpMethod: req.method,
                envelopeMethod,
                endpoint,
              });
              return { action: "fail", errorReason: "BlockedByClient" };
            }
            if (bridgeViaProxy) {
              try {
                const res = await liveRequest(req.url, {
                  method: req.method,
                  headers: { "Content-Type": "text/plain;charset=utf-8" },
                  body: req.postData ?? null,
                  timeoutMs: 30000,
                  retries: 5,
                });
                return {
                  action: "fulfill",
                  status: res.status,
                  headers: {
                    "Content-Type": "application/json; charset=utf-8",
                    "Access-Control-Allow-Origin": "*",
                  },
                  body: res.bodyBuffer,
                };
              } catch (err) {
                return { action: "fail", errorReason: "ConnectionFailed" };
              }
            }
            return { action: "continue" };
          },
          [{ urlPattern: "*script.google.com*", requestStage: "Request" }]
        );
      },
      assertClean({ allowConsoleErrorPatterns = [], allow5xx = false } = {}) {
        const unexpectedConsole = state.consoleErrors.filter(
          (msg) => !allowConsoleErrorPatterns.some((re) => re.test(msg))
        );
        if (state.exceptions.length > 0) {
          throw new Error(`Uncaught JS/WASM exceptions: ${state.exceptions.join(" | ")}`);
        }
        if (unexpectedConsole.length > 0) {
          throw new Error(`Console errors: ${unexpectedConsole.join(" | ")}`);
        }
        if (!allow5xx && state.failedRequests.length > 0) {
          throw new Error(`Failed network requests: ${JSON.stringify(state.failedRequests)}`);
        }
        if (state.liveMutationAttempts.length > 0) {
          throw new Error(`Live Apps Script mutation attempted: ${JSON.stringify(state.liveMutationAttempts)}`);
        }
      },
      async dispose() {
        if (state.disposed) return;
        state.disposed = true;
        sessionHandlers.delete(sessionId);
        try {
          await send("Target.closeTarget", { targetId }, undefined, 3000);
        } catch {}
        try {
          await send("Target.disposeBrowserContext", { browserContextId }, undefined, 3000);
        } catch {}
      },
    };

    return ctx;
  }

  return {
    wsUrl,
    userDataDir,
    newContext,
    close,
  };
}
