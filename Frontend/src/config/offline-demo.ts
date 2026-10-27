/**
 * Offline-demo SESSION flag: "this browser tab is running the frontend-only demo/tour".
 *
 * Deliberately dependency-free (no env, no API, no network) so it can be read from `env.demoMode`.
 * It is set ONLY by an explicit user action (a demo button) and never by any backend/URL check.
 * Lives in sessionStorage: per tab, survives reloads, disappears when the tab closes, so a real user who once
 * tried the demo is never stuck in it. If storage is blocked, an in-memory mirror keeps the page working.
 */
const KEY = "emandi.offlineDemo";

let mirror = false;
let persistFailed = false;
const listeners = new Set<() => void>();

export function readOfflineDemoFlag(): boolean {
  if (typeof window === "undefined") return false;
  if (persistFailed) return mirror;
  try { return window.sessionStorage.getItem(KEY) === "1"; } catch { return mirror; }
}

export function setOfflineDemoFlag(on: boolean): void {
  mirror = on;
  try {
    if (typeof window !== "undefined") {
      if (on) window.sessionStorage.setItem(KEY, "1"); else window.sessionStorage.removeItem(KEY);
    }
    persistFailed = false;
  } catch { persistFailed = true; }
  listeners.forEach((l) => l());
}

export function subscribeOfflineDemo(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
