import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = { env: { demoMode: false, isDemoBuild: false, apiUrl: "https://api.test", wsUrl: "", googleClientId: undefined, paymentPublicKey: undefined, appEnv: "development", isProd: false, isGoogleEnabled: false } };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const user = { id: "u1", email: "a@b.c", phone: null, fullName: "Asha Rao", role: "FARMER", isDemo: false, emailVerified: true, phoneVerified: false, createdAt: "2026-10-01T00:00:00Z", profile: { city: "Hosur", state: "Tamil Nadu" } };
const tokens = { accessToken: "AT", refreshToken: "RT", expiresIn: 900, user };

const fetchMock = vi.fn();
const bodyOf = (i: number) => JSON.parse(String((fetchMock.mock.calls[i]?.[1] as RequestInit).body));
const urlOf = (i: number) => String(fetchMock.mock.calls[i]?.[0]);

async function load() {
  vi.resetModules();
  vi.doMock("@/config/env", () => env);
  return import("./auth");
}
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); window.sessionStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("@/config/env"); });

describe("authApi (live)", () => {
  it("login: maps to the UI session, stores tokens in sessionStorage, never exposes them", async () => {
    const { authApi } = await load();
    fetchMock.mockResolvedValueOnce(json(200, { data: tokens, meta: null }));
    const s = await authApi.login("a@b.c", "pw123456");
    expect(urlOf(0)).toBe("https://api.test/api/v1/auth/login");
    expect(bodyOf(0)).toEqual({ email: "a@b.c", password: "pw123456" });
    expect(s.user).toMatchObject({ id: "u1", role: "farmer", name: "Asha Rao", location: "Hosur, Tamil Nadu" });
    expect(JSON.stringify(s)).not.toMatch(/AT|RT|refreshToken/);
    expect(JSON.parse(window.sessionStorage.getItem("emandi.session.tokens") ?? "{}")).toMatchObject({ accessToken: "AT", refreshToken: "RT" });
  });

  it("register: camelCase body, SCREAMING role, trimmed fields, optional phone as null", async () => {
    const { authApi } = await load();
    fetchMock.mockResolvedValueOnce(json(201, { data: tokens, meta: null }));
    await authApi.register({ role: "farmer", fullName: "  Asha Rao ", email: " a@b.c ", password: "pw123456", phone: "" });
    expect(urlOf(0)).toBe("https://api.test/api/v1/auth/register");
    expect(bodyOf(0)).toEqual({ role: "FARMER", fullName: "Asha Rao", email: "a@b.c", password: "pw123456", phone: null });
  });

  it("register: duplicate email surfaces as the app ApiError (409 conflict)", async () => {
    const { authApi } = await load();
    const { ApiError } = await import("./errors");
    fetchMock.mockResolvedValueOnce(json(409, { error: { code: "conflict", message: "Email already registered", details: [], requestId: "r" } }));
    const e = await authApi.register({ role: "buyer", fullName: "A", email: "a@b.c", password: "pw123456" }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 409, code: "conflict", isConflict: true });
  });

  it("OTP: request returns the challenge; verify sends challengeId + role + name; a missing challenge never hits the network", async () => {
    const { authApi } = await load();
    fetchMock.mockResolvedValueOnce(json(200, { data: { challengeId: "c-1", expiresIn: 300 }, meta: null }));
    expect(await authApi.requestOtp("9876543210")).toEqual({ sent: true, challengeId: "c-1", expiresIn: 300 });
    expect(bodyOf(0)).toEqual({ phone: "9876543210" });

    fetchMock.mockResolvedValueOnce(json(200, { data: { ...tokens, user: { ...user, role: "BUYER" } }, meta: null }));
    const s = await authApi.verifyOtp({ phone: "9876543210", code: "123456", challengeId: "c-1", role: "farmer", fullName: " Ravi " });
    expect(bodyOf(1)).toEqual({ challengeId: "c-1", code: "123456", role: "FARMER", fullName: "Ravi" });
    expect(s.user.role).toBe("buyer");

    const before = fetchMock.mock.calls.length;
    await expect(authApi.verifyOtp({ phone: "9876543210", code: "123456" })).rejects.toMatchObject({ code: "otp_challenge_missing" });
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  it("google: defaults a new account to BUYER, passes the chosen role otherwise", async () => {
    const { authApi } = await load();
    // a fresh Response per call: a Response body can only be read once ("Body is unusable" otherwise)
    fetchMock.mockImplementation(() => Promise.resolve(json(200, { data: tokens, meta: null })));
    await authApi.google("x".repeat(30));
    await authApi.google("y".repeat(30), "farmer");
    expect(bodyOf(0)).toEqual({ credential: "x".repeat(30), role: "BUYER" });
    expect(bodyOf(1)).toEqual({ credential: "y".repeat(30), role: "FARMER" });
  });

  it("me: answers 401 locally (no request) when the tab has no tokens; maps the user when it does", async () => {
    const { authApi } = await load();
    await expect(authApi.me()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
    window.sessionStorage.setItem("emandi.session.tokens", JSON.stringify({ accessToken: "AT", refreshToken: "RT", expiresAt: Date.now() + 1e6 }));
    fetchMock.mockResolvedValueOnce(json(200, { data: user, meta: null }));
    expect(await authApi.me()).toMatchObject({ id: "u1", role: "farmer" });
    expect((fetchMock.mock.calls[0]?.[1] as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer AT");
  });

  it("logout: revokes the refresh token server-side and clears the tab's tokens", async () => {
    const { authApi } = await load();
    window.sessionStorage.setItem("emandi.session.tokens", JSON.stringify({ accessToken: "AT", refreshToken: "RT", expiresAt: Date.now() + 1e6 }));
    fetchMock.mockResolvedValueOnce(json(200, { data: null, meta: null }));
    await authApi.logout();
    expect(urlOf(0)).toBe("https://api.test/api/v1/auth/logout");
    expect(bodyOf(0)).toEqual({ refreshToken: "RT" });
    expect(window.sessionStorage.getItem("emandi.session.tokens")).toBeNull();
  });
});
