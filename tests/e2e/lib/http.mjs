import http from "node:http";
import https from "node:https";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PROXY_ENV_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "http_proxy",
  "https_proxy",
  "ALL_PROXY",
  "all_proxy",
];

export function cleanProxyEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  for (const k of PROXY_ENV_KEYS) {
    delete env[k];
  }
  env.NO_PROXY = "*";
  env.no_proxy = "*";
  return env;
}

/**
 * Parse URL preserving raw path/query WITHOUT normalizing `..` segments
 * so path traversal payloads like `/../Cargo.toml` are sent verbatim.
 */
function parseRawUrl(rawUrl) {
  const m = String(rawUrl).match(/^(https?):\/\/([^/:?#]+)(?::(\d+))?(\/.*)?$/i);
  if (!m) {
    throw new Error(`Invalid URL for localRequest: ${rawUrl}`);
  }
  const protocol = m[1].toLowerCase();
  const hostname = m[2];
  const port = m[3] ? Number(m[3]) : protocol === "https" ? 443 : 80;
  const path = m[4] || "/";
  return { protocol, hostname, port, path };
}

export function localRequest(urlOrOpts, opts = {}) {
  const merged =
    typeof urlOrOpts === "string" ? { ...opts, url: urlOrOpts } : { ...urlOrOpts };
  const {
    url,
    method = "GET",
    headers = {},
    body = null,
    timeoutMs = 10000,
  } = merged;

  const { protocol, hostname, port, path } = parseRawUrl(url);
  const transport = protocol === "https" ? https : http;

  const payload =
    body === null || body === undefined
      ? null
      : Buffer.isBuffer(body)
        ? body
        : typeof body === "string"
          ? Buffer.from(body, "utf8")
          : Buffer.from(JSON.stringify(body), "utf8");

  const reqHeaders = { ...headers };
  if (payload && !reqHeaders["content-length"] && !reqHeaders["Content-Length"]) {
    reqHeaders["Content-Length"] = String(payload.length);
  }

  return new Promise((resolve, reject) => {
    const req = transport.request(
      {
        protocol: `${protocol}:`,
        hostname,
        port,
        path,
        method: method.toUpperCase(),
        headers: reqHeaders,
        agent: false,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const bodyBuffer = Buffer.concat(chunks);
          const textStr = bodyBuffer.toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            bodyBuffer,
            text() {
              return textStr;
            },
            json() {
              return JSON.parse(textStr);
            },
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`localRequest timeout after ${timeoutMs}ms: ${method} ${url}`));
    });
    req.on("error", reject);

    if (payload && method.toUpperCase() !== "HEAD") {
      req.write(payload);
    }
    req.end();
  });
}

/**
 * External HTTPS probe via `/usr/bin/curl` so sandbox HTTPS_PROXY + CURL_CA_BUNDLE
 * and Google Apps Script 302 redirects work without Node undici proxy warnings.
 */
export async function liveRequest(
  url,
  { method = "GET", headers = {}, body = null, timeoutMs = 30000, retries = 5 } = {}
) {
  const maxSeconds = Math.max(5, Math.ceil(timeoutMs / 1000));
  const upperMethod = method.toUpperCase();
  const payload =
    body === null || body === undefined
      ? null
      : typeof body === "string"
        ? body
        : JSON.stringify(body);

  let lastError = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const args = [
      "-sS",
      "-L",
      "--max-time",
      String(maxSeconds),
      "-w",
      "\n__CURL_STATUS__:%{http_code}",
    ];
    // For POST with -L, avoid `-X POST` because curl would replay POST on 302
    // redirects (causing 405 on script.googleusercontent.com); `--data-raw` sends
    // POST initially and switches to GET on 302 just like browser fetch().
    if (upperMethod === "POST") {
      args.push("--data-raw", payload ?? "");
    } else {
      args.push("-X", upperMethod);
      if (payload !== null) {
        args.push("--data-raw", payload);
      }
    }
    for (const [k, v] of Object.entries(headers)) {
      args.push("-H", `${k}: ${v}`);
    }
    args.push(url);

    try {
      const { stdout } = await execFileAsync("/usr/bin/curl", args, {
        encoding: "buffer",
        maxBuffer: 16 * 1024 * 1024,
        timeout: timeoutMs + 5000,
      });
      const raw = stdout.toString("utf8");
      const marker = "\n__CURL_STATUS__:";
      const idx = raw.lastIndexOf(marker);
      if (idx === -1) {
        throw new Error(`curl output missing status marker: ${raw.slice(0, 200)}`);
      }
      const textBody = raw.slice(0, idx);
      const status = Number(raw.slice(idx + marker.length).trim());
      if (status === 502 || status === 503 || status === 504) {
        lastError = new Error(`Proxy/upstream HTTP ${status} on attempt ${attempt}: ${textBody.slice(0, 200)}`);
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 600 * attempt));
          continue;
        }
      }
      const bodyBuffer = Buffer.from(textBody, "utf8");
      return {
        status,
        attempts: attempt,
        bodyBuffer,
        text() {
          return textBody;
        },
        json() {
          return JSON.parse(textBody);
        },
      };
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
        continue;
      }
    }
  }
  throw lastError || new Error(`liveRequest failed after ${retries} attempts`);
}
