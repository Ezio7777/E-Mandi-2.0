import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE rule: demo buttons and the tour are ALWAYS the offline, frontend-only experience, whether or not a live backend
 * is configured, running, or reachable. These tests use the REAL env module (vitest.setup sets NEXT_PUBLIC_API_URL, i.e.
 * a LIVE build) and every network primitive is a spy that must never fire when a demo is started.
 */
const net = { fetch: vi.fn(), xhr: vi.fn(), ws: vi.fn(), es: vi.fn() };
const liveLoaded = vi.fn();
let liveStub: (() => unknown) | null = null; // a test may let the live client exist (still never touching the network)
const SAVED_URL = process.env.NEXT_PUBLIC_API_URL;

async function load(apiUrl: string | undefined) {
  if (apiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL; else process.env.NEXT_PUBLIC_API_URL = apiUrl;
  vi.resetModules();
  vi.doMock("./live", () => {
    liveLoaded();
    return { getLiveClient: () => { if (liveStub) return liveStub(); throw new Error("live client must not be used"); }, toAppError: (e: unknown) => e, peekLiveClient: () => null };
  });
  const [{ env }, auth, mode, client, dualMod] = await Promise.all([import("@/config/env"), import("./auth"), import("./mode"), import("./client"), import("./dual")]);
  return { env, ...auth, ...mode, ...client, ...dualMod };
}

beforeEach(() => {
  Object.values(net).forEach((m) => m.mockReset());
  liveLoaded.mockReset();
  liveStub = null;
  vi.stubGlobal("fetch", net.fetch);
  vi.stubGlobal("XMLHttpRequest", net.xhr);
  vi.stubGlobal("WebSocket", net.ws);
  vi.stubGlobal("EventSource", net.es);
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("./live");
  if (SAVED_URL === undefined) delete process.env.NEXT_PUBLIC_API_URL; else process.env.NEXT_PUBLIC_API_URL = SAVED_URL;
});
const noNetwork = () => {
  for (const [n, m] of Object.entries(net)) expect(m, `${n} must not be touched`).not.toHaveBeenCalled();
  expect(liveLoaded).not.toHaveBeenCalled();
};

describe.each([
  ["a configured but UNREACHABLE backend", "http://backend.invalid:9", false],
  ["no API URL at all", undefined, true],
])("pressing a demo button with %s", (_label, url, isDemoBuild) => {
  it("is instant, offline, and ends in a working demo session", async () => {
    const m = await load(url);
    expect(m.env.isDemoBuild).toBe(isDemoBuild);
    for (const role of ["farmer", "buyer", "admin"] as const) {
      const s = await m.authApi.demo(role);
      expect(s.user.role).toBe(role);
      expect(s.user.isDemo).toBe(true);
      expect(m.isOfflineDemo()).toBe(true);
      expect(m.env.demoMode).toBe(true); // what tour-steps / uploads / realtime read
      expect((await m.authApi.me()).role).toBe(role); // later calls are answered by the demo handler too
    }
    noNetwork();
  });

  it("the whole tour surface (steps incl. the demo-only step, simulated upload, no-socket realtime) is backend-free", async () => {
    const m = await load(url);
    await m.authApi.demo("buyer");
    const { tourSteps } = await import("@/features/tour/tour-steps");
    expect(tourSteps("buyer").some((s) => s.id === "b5")).toBe(true);
    const { connectRealtime } = await import("@/lib/realtime/realtime-client");
    const close = connectRealtime({ path: "/ws/orders/o1", onMessage: () => undefined });
    expect(typeof close).toBe("function");
    close();
    noNetwork();
  });
});

describe("a live build outside a demo session", () => {
  it("is NOT in demo mode, so live forms are never answered by the demo handler", async () => {
    const m = await load("http://backend.invalid:9");
    expect(m.isOfflineDemo()).toBe(false);
    expect(m.env.demoMode).toBe(false);
    const { tourSteps } = await import("@/features/tour/tour-steps");
    expect(tourSteps("buyer").some((s) => s.id === "b5")).toBe(false); // demo-only steps stay out of live
    await expect(m.api.get("/listings")).rejects.toMatchObject({ code: "NOT_MIGRATED" });
    noNetwork();
  });

  it("entering the demo wipes the tab's live tokens locally and does not call the backend (no logout request)", async () => {
    const m = await load("http://backend.invalid:9");
    window.sessionStorage.setItem("emandi.session.tokens", JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 1e6 }));
    await m.authApi.demo("farmer");
    expect(window.sessionStorage.getItem("emandi.session.tokens")).toBeNull();
    noNetwork();
  });

  it("a demo session survives a reload (same tab) and ends cleanly: back to live, demo user gone", async () => {
    let m = await load("http://backend.invalid:9");
    await m.authApi.demo("farmer");
    m = await load("http://backend.invalid:9"); // reload: modules re-evaluated, sessionStorage + demo session kept
    expect(m.isOfflineDemo()).toBe(true);
    expect((await m.authApi.me()).role).toBe("farmer");
    await m.authApi.logout(); // offline logout: local
    m.leaveOfflineDemo();
    expect(m.isOfflineDemo()).toBe(false);
    liveStub = () => ({ isSignedIn: () => false }); // the live module is legitimately loaded now; it answers 401 locally
    await expect(m.authApi.me()).rejects.toMatchObject({ status: 401 }); // live path, no tokens: local 401, still no request
    for (const [n, spy] of Object.entries(net)) expect(spy, `${n} must not be touched`).not.toHaveBeenCalled();
  });
});
