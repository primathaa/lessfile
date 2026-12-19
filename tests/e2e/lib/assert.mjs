import assert from "node:assert/strict";

export class TestAssertionError extends Error {
  constructor(message, { actual, expected, detail } = {}) {
    super(message);
    this.name = "TestAssertionError";
    this.actual = actual;
    this.expected = expected;
    this.detail = detail;
  }
}

function fmt(v) {
  try {
    if (typeof v === "string") return JSON.stringify(v);
    return JSON.stringify(v, null, 0);
  } catch {
    return String(v);
  }
}

export function ok(cond, msg = "Expected condition to be truthy") {
  if (!cond) {
    throw new TestAssertionError(msg, { actual: cond, expected: true });
  }
}

export const assertTrue = ok;

export function fail(msg = "Explicit test failure", detail = null) {
  throw new TestAssertionError(msg, { detail });
}

export function eq(actual, expected, msg = "") {
  if (!Object.is(actual, expected)) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(expected)}, got ${fmt(actual)}`,
      { actual, expected }
    );
  }
}

export function neq(actual, notExpected, msg = "") {
  if (Object.is(actual, notExpected)) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected value not to equal ${fmt(notExpected)}`,
      { actual, expected: `!= ${fmt(notExpected)}` }
    );
  }
}

export function deepEq(actual, expected, msg = "") {
  try {
    assert.deepStrictEqual(actual, expected);
  } catch (err) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}${err.message}`,
      { actual, expected }
    );
  }
}

export function includes(haystack, needle, msg = "") {
  const found =
    typeof haystack === "string"
      ? haystack.includes(String(needle))
      : Array.isArray(haystack)
        ? haystack.includes(needle)
        : false;
  if (!found) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(haystack)} to include ${fmt(needle)}`,
      { actual: haystack, expected: `includes ${fmt(needle)}` }
    );
  }
}

export function notIncludes(haystack, needle, msg = "") {
  const found =
    typeof haystack === "string"
      ? haystack.includes(String(needle))
      : Array.isArray(haystack)
        ? haystack.includes(needle)
        : false;
  if (found) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(haystack)} NOT to include ${fmt(needle)}`,
      { actual: haystack, expected: `excludes ${fmt(needle)}` }
    );
  }
}

export function match(str, regex, msg = "") {
  const s = String(str ?? "");
  if (!regex.test(s)) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(s)} to match ${regex}`,
      { actual: s, expected: String(regex) }
    );
  }
}

export function gt(actual, min, msg = "") {
  if (!(actual > min)) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected ${actual} > ${min}`,
      { actual, expected: `> ${min}` }
    );
  }
}

export function gte(actual, min, msg = "") {
  if (!(actual >= min)) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected ${actual} >= ${min}`,
      { actual, expected: `>= ${min}` }
    );
  }
}

export function lt(actual, max, msg = "") {
  if (!(actual < max)) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected ${actual} < ${max}`,
      { actual, expected: `< ${max}` }
    );
  }
}

export function lte(actual, max, msg = "") {
  if (!(actual <= max)) {
    throw new TestAssertionError(
      `${msg ? msg + ": " : ""}expected ${actual} <= ${max}`,
      { actual, expected: `<= ${max}` }
    );
  }
}

export async function throwsAsync(fn, msg = "Expected async function to throw") {
  let threw = false;
  try {
    await fn();
  } catch (err) {
    threw = true;
    return err;
  }
  if (!threw) {
    throw new TestAssertionError(msg);
  }
  return null;
}
