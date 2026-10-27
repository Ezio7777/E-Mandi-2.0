/** Where the live session's tokens live. Dependency-free so demo-entry can wipe them without loading the live client. */
export const LIVE_TOKEN_KEY = "emandi.session.tokens";

/** Forget the live session in this tab (local only: NO network call, so it is safe on the offline-demo path). */
export function clearLiveSession(): void {
  try { if (typeof window !== "undefined") window.sessionStorage.removeItem(LIVE_TOKEN_KEY); } catch { /* storage unavailable */ }
}
