import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearLiveSession, LIVE_TOKEN_KEY } from "../live-session";
import { SessionTokenStorage } from "./token-storage";

const tokens = { accessToken: "a", refreshToken: "r", expiresAt: 123 };
beforeEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); vi.restoreAllMocks(); });

describe("SessionTokenStorage", () => {
  it("round-trips through sessionStorage and survives a new instance (page reload)", () => {
    new SessionTokenStorage("k").set(tokens);
    expect(new SessionTokenStorage("k").get()).toEqual(tokens);
  });
  it("clears on set(null)", () => {
    const s = new SessionTokenStorage("k");
    s.set(tokens); s.set(null);
    expect(window.sessionStorage.getItem("k")).toBeNull();
    expect(s.get()).toBeNull();
  });
  it("discards corrupt or wrongly-shaped entries", () => {
    window.sessionStorage.setItem("k", "{not json");
    expect(new SessionTokenStorage("k").get()).toBeNull();
    window.sessionStorage.setItem("k", JSON.stringify({ accessToken: 1 }));
    expect(new SessionTokenStorage("k").get()).toBeNull();
    expect(window.sessionStorage.getItem("k")).toBeNull();
  });
  it("keeps working in memory when storage throws (private mode)", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    const s = new SessionTokenStorage("k");
    expect(() => s.set(tokens)).not.toThrow();
    expect(s.get()).toEqual(tokens);
  });
  it("never writes to localStorage", () => {
    new SessionTokenStorage("k").set(tokens);
    expect(window.localStorage.length).toBe(0);
  });
  it("clearLiveSession() signs the tab out even for an instance that already cached the tokens", () => {
    const s = new SessionTokenStorage();
    s.set(tokens);
    expect(s.get()).toEqual(tokens);
    clearLiveSession();
    expect(window.sessionStorage.getItem(LIVE_TOKEN_KEY)).toBeNull();
    expect(s.get()).toBeNull();
  });
});
