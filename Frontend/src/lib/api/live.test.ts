import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SESSION_KEY = "emandi.session.tokens";
const envFor = (demoMode: boolean) => ({
  env: { demoMode, isDemoBuild: demoMode, apiUrl: "https://api.test", wsUrl: "", googleClientId: undefined, paymentPublicKey: undefined, appEnv: "development", isProd: false, isGoogleEnabled: false },
});
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

async function loadLive(demoMode = false) {
  vi.resetModules();
  vi.doMock("@/config/env", () => envFor(demoMode));
  const errors = await import("./errors");
  const client = await import("./client");
  const dualMod = await import("./dual");
  const live = await import("./live");
  return { ...errors, ...client, ...dualMod, ...live };
}

const fetchMock = vi.fn();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); window.sessionStorage.clear(); window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("@/config/env"); });

describe("live router (dual)", () => {
  it("runs only the live branch, unwraps the {data, meta} envelope and targets /api/v1", async () => {
    const { dual } = await loadLive();
    fetchMock.mockResolvedValueOnce(json(200, { data: { id: "u1", fullName: "Asha" }, meta: null }));
    const demo = vi.fn();
    const me = await dual(demo, (c) => c.auth.me());
    expect(me).toMatchObject({ id: "u1" });
    expect(demo).not.toHaveBeenCalled();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://api.test/api/v1/auth/me");
  });

  it("converts the client's ApiError into the app ApiError (instanceof, fieldErrors, requestId, Retry-After)", async () => {
    const { dual, ApiError } = await loadLive();
    fetchMock.mockResolvedValueOnce(
      json(422, { error: { code: "validation_error", message: "Request validation failed", details: [{ field: "basePrice", message: "Price can have at most 2 decimal places" }], requestId: "req-1" } }, { "Retry-After": "7" }),
    );
    const err = await dual(vi.fn(), (c) => c.users.me()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, code: "validation_error", requestId: "req-1", retryAfterSeconds: 7, isValidation: true });
    expect((err as InstanceType<typeof ApiError>).fieldErrors()).toEqual({ basePrice: "Price can have at most 2 decimal places" });
  });

  it("maps a fetch network failure to ApiError(0, NETWORK)", async () => {
    const { dual, ApiError } = await loadLive();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const err = await dual(vi.fn(), (c) => c.users.me()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 0, code: "NETWORK", isNetwork: true });
  });

  it("session loss (refresh fails) fires the shared unauthorized handler exactly once and clears the tokens", async () => {
    const { dual, setUnauthorizedHandler } = await loadLive();
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 1000 }));
    const lost = vi.fn();
    setUnauthorizedHandler(lost);
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: "unauthorized", message: "expired", details: [], requestId: "x" } })) // original call
      .mockResolvedValueOnce(json(401, { error: { code: "unauthorized", message: "Session is no longer valid", details: [], requestId: "y" } })); // refresh
    const err = await dual(vi.fn(), (c) => c.users.me()).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 401 });
    expect(lost).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
    const first = fetchMock.mock.calls[0]?.[1] as { headers: Record<string, string> };
    expect(first.headers.Authorization).toBe("Bearer a");
  });

  it("sends tokens only to the API, and persists them in sessionStorage (never localStorage)", async () => {
    const { dual } = await loadLive();
    fetchMock.mockResolvedValueOnce(
      json(200, { data: { accessToken: "AT", refreshToken: "RT", expiresIn: 900, user: { id: "u", fullName: "A", role: "BUYER", isDemo: false, emailVerified: true, phoneVerified: false, createdAt: "", email: "a@b.c", phone: null } }, meta: null }),
    );
    await dual(vi.fn(), (c) => c.auth.login({ email: "a@b.c", password: "pw123456" }));
    expect(JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? "{}")).toMatchObject({ accessToken: "AT", refreshToken: "RT" });
    expect(window.localStorage.length).toBe(0);
  });
});

describe("legacy request path in a live build", () => {
  it("fails loudly with NOT_MIGRATED and never touches the network", async () => {
    const { api } = await loadLive();
    await expect(api.get("/listings")).rejects.toMatchObject({ status: 0, code: "NOT_MIGRATED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("invariant", () => {
  it("getLiveClient() throws if called while in offline demo mode", async () => {
    const { getLiveClient } = await loadLive(true);
    expect(() => getLiveClient()).toThrow(/offline demo/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
