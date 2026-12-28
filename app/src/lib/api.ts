export class ApiError extends Error {
  readonly code: number;
  readonly details?: Record<string, unknown>;

  constructor(code: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface ApiRequestOptions {
  method?: HttpMethod;
  token?: string | null;
  body?: Record<string, unknown>;
  timeoutMs?: number;
  authScope?: 'admin' | 'member' | 'cashier' | 'public';
  skipRetry?: boolean;
}

const DEFAULT_TIMEOUT_MS = 25_000;
const LOGIN_TIMEOUT_MS = 15_000;
const RETRY_DELAYS_MS = [1000, 2000, 4000];

let apiUrlOverride: string | null = null;
let rateLimitOverrideMs: number | null = null;
let retryScaleOverride: number | null = null;

type UnauthorizedListener = (scope: 'admin' | 'member' | 'cashier') => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onApiUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function getConfiguredApiUrl(): string {
  if (apiUrlOverride !== null) return apiUrlOverride;
  return String(import.meta.env.VITE_API_URL ?? '').trim();
}

export function setApiUrlForTesting(url: string | null): void {
  apiUrlOverride = url;
}

export function setRateLimitMsForTesting(ms: number | null): void {
  rateLimitOverrideMs = ms;
}

export function setRetryScaleForTesting(scale: number | null): void {
  retryScaleOverride = scale;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getEffectiveRateLimitMs(targetUrl: string): number {
  if (rateLimitOverrideMs !== null) return rateLimitOverrideMs;
  try {
    const parsed = new URL(targetUrl, 'https://localhost');
    if (parsed.hostname.endsWith('.google.com') || parsed.hostname.endsWith('.googleusercontent.com')) {
      return 1000;
    }
  } catch {
    // Fall back to zero for relative local paths
  }
  return 0;
}

// FIFO queue enforcing >= 1000ms gap between Google Apps Script requests
let queueChain: Promise<void> = Promise.resolve();
let lastDispatchedAt = 0;

function enqueueRateLimited<T>(minIntervalMs: number, task: () => Promise<T>): Promise<T> {
  if (minIntervalMs <= 0) {
    return task();
  }
  const run = queueChain.then(async () => {
    const now = Date.now();
    const elapsed = now - lastDispatchedAt;
    if (lastDispatchedAt > 0 && elapsed < minIntervalMs) {
      await sleep(minIntervalMs - elapsed);
    }
    lastDispatchedAt = Date.now();
    return task();
  });
  queueChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function resetRateLimiterForTesting(): void {
  queueChain = Promise.resolve();
  lastDispatchedAt = 0;
}

function isAuthLoginEndpoint(endpoint: string): boolean {
  return (
    endpoint === '/auth/login' ||
    endpoint === '/auth/user/login' ||
    endpoint === '/auth/user/google' ||
    endpoint === '/cashier/login'
  );
}

function isNonRetryable429Endpoint(endpoint: string): boolean {
  return (
    isAuthLoginEndpoint(endpoint) ||
    endpoint === '/transactions/lookup' ||
    endpoint === '/auth/user/register' ||
    endpoint === '/auth/user/register/request-otp'
  );
}

function shouldRetryError(endpoint: string, err: unknown): boolean {
  if (err instanceof ApiError) {
    if (err.code >= 500) return true;
    // Retry transient GAS quota 429 except on explicit login/OTP/order-lookup rate limiters
    if (err.code === 429 && !isNonRetryable429Endpoint(endpoint)) {
      return true;
    }
    return false;
  }
  return true;
}

async function performSingleAttempt<T>(
  apiUrl: string,
  endpoint: string,
  options: ApiRequestOptions,
): Promise<T> {
  const method = options.method ?? 'GET';
  const timeoutMs =
    options.timeoutMs ?? (isAuthLoginEndpoint(endpoint) ? LOGIN_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const envelope: Record<string, unknown> = {
      endpoint,
      method,
    };
    if (options.token) {
      envelope.token = options.token;
    }
    if (options.body) {
      envelope.body = options.body;
    }

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(envelope),
      redirect: 'follow',
      signal: controller.signal,
    });

    if (response.status >= 500) {
      throw new ApiError(response.status, 'Server sedang sibuk, silakan coba lagi.');
    }

    const rawText = await response.text();
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new ApiError(
        response.status >= 400 ? response.status : 502,
        'Respons server tidak valid.',
      );
    }

    if (data.ok !== true) {
      const code = typeof data.code === 'number' ? data.code : response.status || 400;
      const message =
        typeof data.error === 'string' && data.error.trim()
          ? data.error
          : 'Permintaan gagal diproses.';
      throw new ApiError(code, message, data);
    }

    return data as unknown as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(504, 'Waktu koneksi habis, silakan coba lagi.');
    }
    throw new ApiError(503, 'Gagal terhubung ke server, periksa jaringan Anda.');
  } finally {
    clearTimeout(timer);
  }
}

export async function apiRequest<T>(
  endpoint: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const apiUrl = getConfiguredApiUrl();
  if (!apiUrl) {
    throw new ApiError(503, 'VITE_API_URL belum dikonfigurasi.');
  }

  const minInterval = getEffectiveRateLimitMs(apiUrl);
  const scale = retryScaleOverride ?? 1;
  const maxRetries = options.skipRetry ? 0 : RETRY_DELAYS_MS.length;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await enqueueRateLimited(minInterval, () =>
        performSingleAttempt<T>(apiUrl, endpoint, options),
      );
    } catch (err) {
      lastError = err;

      if (
        err instanceof ApiError &&
        err.code === 401 &&
        !isAuthLoginEndpoint(endpoint) &&
        options.authScope &&
        options.authScope !== 'public'
      ) {
        for (const listener of unauthorizedListeners) {
          listener(options.authScope);
        }
      }

      if (attempt < maxRetries && shouldRetryError(endpoint, err)) {
        await sleep(RETRY_DELAYS_MS[attempt] * scale);
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new ApiError(500, 'Permintaan gagal.');
}
