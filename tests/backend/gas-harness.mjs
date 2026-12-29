import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE_GS_PATH = path.resolve(__dirname, "../../scripts/google-apps-script/Code.gs");

function signedBytes(buf) {
  return Array.from(buf, (b) => (b > 127 ? b - 256 : b));
}

function fromSignedBytes(arr) {
  return Buffer.from(arr.map((b) => (b < 0 ? b + 256 : b)));
}

function formatDateInTz(date, tz, pattern) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz === "Asia/Jakarta" ? "Asia/Jakarta" : "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return pattern
    .replace("yyyy", map.year)
    .replace("yy", map.year.slice(-2))
    .replace("MM", map.month)
    .replace("dd", map.day)
    .replace("HH", map.hour === "24" ? "00" : map.hour)
    .replace("mm", map.minute)
    .replace("ss", map.second);
}

export function createGasEnv({ forceLockFail = false, throwOnRead = false } = {}) {
  const sheets = new Map();
  const rawWrittenCells = [];
  const cacheStore = new Map();
  const propsStore = new Map();
  const consoleErrors = [];
  const sentEmails = [];
  let lockFailFlag = forceLockFail;
  let throwOnReadFlag = throwOnRead;
  let mailFailFlag = false;
  let urlFetchHandler = null;
  let lockCount = 0;
  let clockOffsetMs = 0;

  function nowMs() {
    return Date.now() + clockOffsetMs;
  }

  function createSheet(name) {
    let grid = [];
    let formatsGrid = [];
    let clearContentsCalls = 0;

    function trimTrailingEmptyRows() {
      while (
        grid.length > 0 &&
        grid[grid.length - 1].every((cell) => cell === "" || cell === null || cell === undefined)
      ) {
        grid.pop();
        formatsGrid.pop();
      }
    }

    const sheetObj = {
      name,
      appendRow(row) {
        const targetRow = grid.length;
        const stored = [];
        for (let c = 0; c < row.length; c++) {
          const val = row[c];
          rawWrittenCells.push({ sheet: name, row: targetRow + 1, col: c + 1, value: val });
          stored.push(typeof val === "string" && val.startsWith("'") ? val.slice(1) : val);
        }
        grid.push(stored);
        formatsGrid.push(row.map(() => "General"));
      },
      clearContents() {
        clearContentsCalls += 1;
        grid = [];
        formatsGrid = [];
      },
      getLastRow() {
        trimTrailingEmptyRows();
        return grid.length;
      },
      getLastColumn() {
        let maxC = 0;
        for (const r of grid) {
          if (r.length > maxC) maxC = r.length;
        }
        return maxC;
      },
      getDataRange() {
        return {
          getValues() {
            if (throwOnReadFlag) {
              throw new Error("Simulated internal spreadsheet failure: secret_sheet_id_123");
            }
            trimTrailingEmptyRows();
            if (grid.length === 0) return [[""]];
            const cols = sheetObj.getLastColumn() || 1;
            return grid.map((r) => {
              const copy = r.slice();
              while (copy.length < cols) copy.push("");
              return copy;
            });
          },
        };
      },
      getRange(startRow, startCol, numRows, numCols) {
        return {
          setNumberFormats(matrix) {
            for (let r = 0; r < numRows; r++) {
              const targetRow = startRow - 1 + r;
              while (formatsGrid.length <= targetRow) formatsGrid.push([]);
              for (let c = 0; c < numCols; c++) {
                const targetCol = startCol - 1 + c;
                formatsGrid[targetRow][targetCol] = matrix[r][c];
              }
            }
          },
          setValues(matrix) {
            for (let r = 0; r < numRows; r++) {
              const targetRow = startRow - 1 + r;
              while (grid.length <= targetRow) grid.push([]);
              while (formatsGrid.length <= targetRow) formatsGrid.push([]);
              for (let c = 0; c < numCols; c++) {
                const targetCol = startCol - 1 + c;
                const val = matrix[r][c];
                rawWrittenCells.push({ sheet: name, row: targetRow + 1, col: targetCol + 1, value: val });
                const fmt = formatsGrid[targetRow][targetCol] || "General";
                // Real Google Sheets keeps leading apostrophe literally when cell format is "@" (Plain Text)
                grid[targetRow][targetCol] =
                  fmt !== "@" && typeof val === "string" && val.startsWith("'") ? val.slice(1) : val;
              }
            }
          },
          clearContent() {
            for (let r = 0; r < numRows; r++) {
              const targetRow = startRow - 1 + r;
              if (targetRow >= grid.length) continue;
              for (let c = 0; c < numCols; c++) {
                const targetCol = startCol - 1 + c;
                if (targetCol < grid[targetRow].length) {
                  grid[targetRow][targetCol] = "";
                }
              }
            }
            trimTrailingEmptyRows();
          },
        };
      },
      _getRawGrid() {
        return grid;
      },
      _getClearContentsCalls() {
        return clearContentsCalls;
      },
    };
    sheets.set(name, sheetObj);
    return sheetObj;
  }

  const SpreadsheetApp = {
    getActiveSpreadsheet() {
      return {
        getSheetByName(name) {
          return sheets.get(name) || null;
        },
        insertSheet(name) {
          return createSheet(name);
        },
      };
    },
  };

  const CacheService = {
    getScriptCache() {
      return {
        put(key, value, ttlSec = 600) {
          cacheStore.set(String(key), {
            value: String(value),
            ttlSec,
            expiresAt: nowMs() + ttlSec * 1000,
          });
        },
        get(key) {
          const entry = cacheStore.get(String(key));
          if (!entry) return null;
          if (entry.expiresAt <= nowMs()) {
            cacheStore.delete(String(key));
            return null;
          }
          return entry.value;
        },
        remove(key) {
          cacheStore.delete(String(key));
        },
      };
    },
  };

  const LockService = {
    getScriptLock() {
      return {
        tryLock(_timeoutMs) {
          if (lockFailFlag || lockCount > 0) return false;
          lockCount += 1;
          return true;
        },
        releaseLock() {
          if (lockCount > 0) lockCount -= 1;
        },
      };
    },
  };

  const PropertiesService = {
    getScriptProperties() {
      return {
        getProperty(key) {
          return propsStore.has(key) ? propsStore.get(key) : null;
        },
        getProperties() {
          const out = {};
          for (const [k, v] of propsStore.entries()) {
            out[k] = v;
          }
          return out;
        },
        getKeys() {
          return Array.from(propsStore.keys());
        },
        setProperty(key, val) {
          propsStore.set(key, String(val));
        },
        deleteProperty(key) {
          propsStore.delete(key);
        },
      };
    },
  };

  const Utilities = {
    DigestAlgorithm: { SHA_256: "SHA_256" },
    Charset: { UTF_8: "UTF_8" },
    computeDigest(_algo, input) {
      const buf = crypto.createHash("sha256").update(String(input), "utf8").digest();
      return signedBytes(buf);
    },
    computeHmacSha256Signature(data, secret) {
      const buf = crypto.createHmac("sha256", String(secret)).update(String(data), "utf8").digest();
      return signedBytes(buf);
    },
    base64Encode(input) {
      const buf = Array.isArray(input) ? fromSignedBytes(input) : Buffer.from(String(input), "utf8");
      return buf.toString("base64");
    },
    base64EncodeWebSafe(input) {
      const buf = Array.isArray(input) ? fromSignedBytes(input) : Buffer.from(String(input), "utf8");
      return buf.toString("base64url");
    },
    base64Decode(str) {
      return signedBytes(Buffer.from(String(str), "base64"));
    },
    newBlob(bytes) {
      return {
        getDataAsString() {
          return fromSignedBytes(bytes).toString("utf8");
        },
      };
    },
    getUuid() {
      return crypto.randomUUID();
    },
    formatDate(date, tz, pattern) {
      return formatDateInTz(date, tz, pattern);
    },
  };

  const ContentService = {
    MimeType: { JSON: "application/json" },
    createTextOutput(text) {
      let mime = "text/plain";
      return {
        setMimeType(m) {
          mime = m;
          return this;
        },
        getContent() {
          return text;
        },
        getMimeType() {
          return mime;
        },
      };
    },
  };

  const MailApp = {
    sendEmail(arg1, subject, body, opts) {
      if (mailFailFlag) {
        throw new Error("Simulated MailApp quota failure");
      }
      if (typeof arg1 === "object" && arg1 !== null) {
        sentEmails.push({
          to: String(arg1.to || ""),
          subject: String(arg1.subject || ""),
          body: String(arg1.body || ""),
          htmlBody: String(arg1.htmlBody || ""),
        });
        return;
      }
      sentEmails.push({
        to: String(arg1 || ""),
        subject: String(subject || ""),
        body: String(body || ""),
        htmlBody: opts && opts.htmlBody ? String(opts.htmlBody) : "",
      });
    },
  };

  const UrlFetchApp = {
    fetch(url, options) {
      if (typeof urlFetchHandler === "function") {
        const res = urlFetchHandler(String(url), options || {});
        const status = typeof res.code === "number" ? res.code : 200;
        const text = typeof res.body === "string" ? res.body : JSON.stringify(res.body || {});
        return {
          getResponseCode: () => status,
          getContentText: () => text,
        };
      }
      return {
        getResponseCode: () => 500,
        getContentText: () => JSON.stringify({ error: "No UrlFetchApp mock handler configured" }),
      };
    },
  };

  const sandbox = {
    SpreadsheetApp,
    CacheService,
    LockService,
    PropertiesService,
    Utilities,
    ContentService,
    MailApp,
    UrlFetchApp,
    console: {
      log: () => {},
      warn: () => {},
      error: (...args) => consoleErrors.push(args.join(" ")),
    },
    Date: class MockDate extends Date {
      constructor(...args) {
        if (args.length === 0) super(nowMs());
        else super(...args);
      }
      static now() {
        return nowMs();
      }
    },
  };

  const code = fs.readFileSync(CODE_GS_PATH, "utf8");
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "Code.gs" });

  function callApi(endpoint, method = "GET", body = {}, token = "") {
    const out = sandbox.doPost({
      postData: {
        contents: JSON.stringify({ endpoint, method, token, body }),
      },
    });
    return JSON.parse(out.getContent());
  }

  function extractOtpFromEmail(mail) {
    if (!mail) return "";
    const text = String(mail.body || "") + " " + String(mail.subject || "");
    const m = text.match(/\b(\d{6})\b/);
    return m ? m[1] : "";
  }

  function registerMemberWithOtp(body = {}) {
    const req = callApi("/auth/user/register/request-otp", "POST", body);
    if (!req.ok) return req;
    const lastMail = sentEmails[sentEmails.length - 1];
    const otp = extractOtpFromEmail(lastMail);
    return callApi("/auth/user/register", "POST", { ...body, otp_code: otp });
  }

  return {
    sandbox,
    callApi,
    registerMemberWithOtp,
    extractOtpFromEmail,
    sheets,
    rawWrittenCells,
    cacheStore,
    propsStore,
    consoleErrors,
    sentEmails,
    setLockFail(v) {
      lockFailFlag = v;
    },
    setThrowOnRead(v) {
      throwOnReadFlag = v;
    },
    setMailFail(v) {
      mailFailFlag = Boolean(v);
    },
    setUrlFetchHandler(fn) {
      urlFetchHandler = typeof fn === "function" ? fn : null;
    },
    getLockCount() {
      return lockCount;
    },
    advanceClockMs(ms) {
      clockOffsetMs += ms;
    },
    setClockMs(targetEpochMs) {
      clockOffsetMs = targetEpochMs - Date.now();
    },
    clearCache() {
      cacheStore.clear();
    },
  };
}
