import { ApiError } from "./errors";
import { isOfflineDemo } from "./mode";

type Query = Record<string, string | number | boolean | undefined | null>;
interface RequestOptions extends Omit<RequestInit, "body"> {
  query?: Query;
  body?: unknown;
}

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn; };
/** Invoked by demo 401s and by the live client's `onAuthLost`: one session-expiry path for both. */
export const fireUnauthorized = () => onUnauthorized?.();

/**
 * @deprecated Tokens are owned by the emandi client's `SessionTokenStorage`; the UI never holds them.
 * Kept as a no-op so existing call sites compile until Stage 1 removes them.
 */
export const setAccessToken = (_t: string | null) => { /* intentionally empty */ };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Demo mode: same contract, answered in the browser (code-split, only loaded when needed). No network. */
async function demoRequest<T>(path: string, opts: RequestOptions): Promise<T> {
  await sleep(120 + Math.random() * 180); // realistic latency so loading states are visible
  const { handleDemoRequest } = await import("@/lib/demo/handler");
  try {
    return (await handleDemoRequest(opts.method ?? "GET", path, opts.query, opts.body)) as T;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) fireUnauthorized();
    throw e;
  }
}

/**
 * LEGACY request path for the offline-demo contract only. It contains NO fetch: all live traffic goes through
 * `emandi/emandi-client.ts` via `dual()`. An endpoint that has not been migrated yet fails loudly in a live build
 * instead of speaking the old, incompatible contract to the real backend.
 */
export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  if (isOfflineDemo()) return demoRequest<T>(path, opts);
  const method = (opts.method ?? "GET").toUpperCase();
  throw new ApiError(0, `${method} ${path} is not wired to the live API yet.`, "NOT_MIGRATED");
}

export const api = {
  get: <T>(path: string, query?: Query, init?: RequestInit) => request<T>(path, { ...init, method: "GET", query }),
  post: <T>(path: string, body?: unknown, init?: RequestInit) => request<T>(path, { ...init, method: "POST", body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: "PUT", body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
