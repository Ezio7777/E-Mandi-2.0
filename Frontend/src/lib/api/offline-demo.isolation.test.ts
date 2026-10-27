import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ABSOLUTE RULE: the offline demo (and the guided tour that runs on it) has ZERO dependency on a backend.
 * These tests run the real demo router + real demo handler with every network primitive replaced by a spy that
 * must never be called, and prove the live module is never even imported. They run with the API URL both set
 * (and unreachable) and missing.
 */
const net = { fetch: vi.fn(), xhr: vi.fn(), ws: vi.fn(), es: vi.fn(), beacon: vi.fn() };
const liveModuleLoaded = vi.fn();

async function load(apiUrl: string) {
  vi.resetModules();
  vi.doMock("@/config/env", () => ({
    env: { demoMode: true, isDemoBuild: true, apiUrl, wsUrl: "", googleClientId: undefined, paymentPublicKey: undefined, appEnv: "development", isProd: false, isGoogleEnabled: false },
  }));
  vi.doMock("./live", () => {
    liveModuleLoaded();
    return { getLiveClient: () => { throw new Error("live client must not be used in offline demo"); }, toAppError: (e: unknown) => e, peekLiveClient: () => null };
  });
  const client = await import("./client");
  const dualMod = await import("./dual");
  return { ...client, ...dualMod };
}

beforeEach(() => {
  Object.values(net).forEach((m) => m.mockReset());
  vi.stubGlobal("fetch", net.fetch);
  vi.stubGlobal("XMLHttpRequest", net.xhr);
  vi.stubGlobal("WebSocket", net.ws);
  vi.stubGlobal("EventSource", net.es);
  Object.defineProperty(navigator, "sendBeacon", { value: net.beacon, configurable: true });
  liveModuleLoaded.mockReset();
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("@/config/env"); vi.doUnmock("./live"); });

const expectNoNetwork = () => {
  for (const [name, m] of Object.entries(net)) expect(m, `${name} must not be touched`).not.toHaveBeenCalled();
  expect(liveModuleLoaded).not.toHaveBeenCalled();
};

describe.each([
  ["API URL set but unreachable", "http://backend.invalid:9"],
  ["API URL missing", ""],
])("offline demo with %s", (_label, apiUrl) => {
  it("dual() runs only the demo branch and never loads the live module", async () => {
    const { dual } = await load(apiUrl);
    const live = vi.fn();
    await expect(dual(async () => "demo", live)).resolves.toBe("demo");
    expect(live).not.toHaveBeenCalled();
    expectNoNetwork();
  });

  it("a full demo session (login, read, mutate) is answered in the browser", async () => {
    const { api } = await load(apiUrl);
    await expect(api.get("/auth/me")).rejects.toMatchObject({ status: 401 }); // no session yet: handled locally, not a network error
    const session = await api.post<{ user: { role: string } }>("/auth/demo", { role: "farmer" });
    expect(session.user.role).toBe("farmer");
    const dash = await api.get<{ activeListings: number }>("/farmer/dashboard");
    expect(typeof dash.activeListings).toBe("number");
    expectNoNetwork();
  });

  it("the guided tour's step list resolves without any backend (incl. the demo-only step)", async () => {
    await load(apiUrl);
    const { tourSteps } = await import("@/features/tour/tour-steps");
    expect(tourSteps("buyer").some((s) => s.id === "b5")).toBe(true);
    expect(tourSteps("farmer").length).toBeGreaterThan(0);
    expectNoNetwork();
  });
});
