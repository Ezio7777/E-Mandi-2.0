/**
 * LIVE-ONLY module. Never import this statically; reach it through `dual()` (dynamic import) so that offline-demo
 * builds never load it. Enforced by `src/architecture.test.ts`.
 */
import { env } from "@/config/env";
import { ApiError } from "./errors";
import { fireUnauthorized } from "./client";
import { isOfflineDemo } from "./mode";
import { ApiError as ClientApiError, EMandiClient } from "./emandi/emandi-client";
import { SessionTokenStorage } from "./emandi/token-storage";

let instance: EMandiClient | null = null;

/** The one place the production client is constructed. */
export function getLiveClient(): EMandiClient {
  if (isOfflineDemo()) throw new Error("Invariant violated: the live API client was requested in offline demo mode.");
  return (instance ??= new EMandiClient({
    baseUrl: env.apiUrl, // origin only: the client appends /api/v1
    storage: new SessionTokenStorage(),
    // Session can no longer be refreshed: same path as every other 401 (clear session + caches, go to /login).
    onAuthLost: () => fireUnauthorized(),
  }));
}

/** Existing client or null; never constructs one (e.g. to stop SSE on logout). */
export const peekLiveClient = (): EMandiClient | null => instance;

/** Test helper. */
export function resetLiveClientForTests() { instance = null; }

/** Normalise anything the live client can throw into the app's single `ApiError`. Aborts pass through untouched. */
export function toAppError(e: unknown): unknown {
  if (e instanceof ApiError) return e;
  if (e instanceof ClientApiError) {
    return new ApiError(e.status, e.message, e.code, e.details, { requestId: e.requestId, retryAfterSeconds: e.retryAfterSeconds });
  }
  if (e instanceof DOMException && e.name === "AbortError") return e;
  // fetch() rejects with a TypeError on network failure; the client does not translate it.
  // Only genuine fetch failures ("Failed to fetch", "NetworkError when attempting to fetch resource", "Load failed").
  // Any other TypeError (e.g. "Body is unusable", undefined.x inside an adapter) is a programming error: do not disguise it.
  if (e instanceof TypeError && /fetch|network|load failed/i.test(e.message)) {
    return new ApiError(0, "Cannot reach the server. Check your connection and try again.", "NETWORK");
  }
  return e;
}
