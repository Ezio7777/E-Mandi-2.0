import type { TokenStorage, Tokens } from "./emandi-client";
import { LIVE_TOKEN_KEY } from "../live-session";

const isTokens = (v: unknown): v is Tokens => {
  if (!v || typeof v !== "object") return false;
  const t = v as Record<string, unknown>;
  return typeof t.accessToken === "string" && typeof t.refreshToken === "string" && typeof t.expiresAt === "number";
};

/**
 * Tokens live in `sessionStorage` (per tab, cleared when the tab closes). Never `localStorage`.
 * sessionStorage is the source of truth while it works (so `clearLiveSession()` from demo-entry really signs the tab out);
 * the in-memory mirror is used only if writing to storage fails (private mode / blocked).
 * Per-tab storage also avoids a cross-tab race on the backend's single-use rotating refresh token.
 * Hardening path: httpOnly cookies behind a Next.js BFF (planned for Stage 13).
 */
export class SessionTokenStorage implements TokenStorage {
  private mirror: Tokens | null = null;
  private persistFailed = false;
  constructor(private readonly key = LIVE_TOKEN_KEY) {}

  get(): Tokens | null {
    if (this.persistFailed) return this.mirror;
    try {
      const raw = typeof window === "undefined" ? null : window.sessionStorage.getItem(this.key);
      if (!raw) { this.mirror = null; return null; }
      const parsed: unknown = JSON.parse(raw);
      if (isTokens(parsed)) { this.mirror = parsed; return parsed; }
      window.sessionStorage.removeItem(this.key); // corrupt entry
    } catch { return this.mirror; /* storage unavailable */ }
    this.mirror = null;
    return null;
  }

  set(t: Tokens | null): void {
    this.mirror = t;
    try {
      if (typeof window === "undefined") return;
      if (t) window.sessionStorage.setItem(this.key, JSON.stringify(t));
      else window.sessionStorage.removeItem(this.key);
      this.persistFailed = false;
    } catch { this.persistFailed = true; /* the in-memory mirror holds the session for this page load */ }
  }
}
