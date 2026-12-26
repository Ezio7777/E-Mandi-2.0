import { beforeEach, describe, expect, it, vi } from "vitest";

const sb = vi.hoisted(() => ({
  signInWithPassword: vi.fn(), signUp: vi.fn(), signInWithOAuth: vi.fn(), exchangeCodeForSession: vi.fn(), getSession: vi.fn(), signOut: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: sb }) }));
vi.mock("@/config/env", () => ({ env: { supabaseUrl: "https://x.supabase.co", supabaseAnonKey: "anon" } }));

import { supabaseGoogleRedirect, supabasePasswordToken, supabaseSessionFromCallback, supabaseSignUp } from "./client";

beforeEach(() => Object.values(sb).forEach((f) => f.mockReset()));

describe("supabase helpers", () => {
  it("password sign-in returns the access token; failures become friendly ApiErrors", async () => {
    sb.signInWithPassword.mockResolvedValueOnce({ data: { session: { access_token: "AT" } }, error: null });
    await expect(supabasePasswordToken("a@b.co", "pw")).resolves.toBe("AT");
    sb.signInWithPassword.mockResolvedValueOnce({ data: { session: null }, error: { message: "Invalid login credentials" } });
    await expect(supabasePasswordToken("a@b.co", "bad")).rejects.toMatchObject({ status: 401, message: "Invalid credentials" });
    sb.signInWithPassword.mockResolvedValueOnce({ data: { session: null }, error: { message: "Email not confirmed" } });
    await expect(supabasePasswordToken("a@b.co", "pw")).rejects.toMatchObject({ status: 403, code: "email_not_confirmed" });
  });

  it("sign-up: session -> token, no session -> confirmEmail, hidden duplicate -> conflict; role/name travel as metadata hints", async () => {
    sb.signUp.mockResolvedValueOnce({ data: { session: { access_token: "AT" }, user: { identities: [{}] } }, error: null });
    await expect(supabaseSignUp({ email: "a@b.co", password: "pw", fullName: "Asha", role: "farmer" })).resolves.toEqual({ accessToken: "AT" });
    expect(sb.signUp.mock.calls[0]?.[0].options.data).toEqual({ full_name: "Asha", role: "farmer" });
    sb.signUp.mockResolvedValueOnce({ data: { session: null, user: { identities: [{}] } }, error: null });
    await expect(supabaseSignUp({ email: "a@b.co", password: "pw", fullName: "A", role: "buyer" })).resolves.toEqual({ confirmEmail: true });
    sb.signUp.mockResolvedValueOnce({ data: { session: null, user: { identities: [] } }, error: null });
    await expect(supabaseSignUp({ email: "a@b.co", password: "pw", fullName: "A", role: "buyer" })).rejects.toMatchObject({ status: 409 });
  });

  it("google redirect targets our callback with the chosen role", async () => {
    sb.signInWithOAuth.mockResolvedValue({ error: null });
    await supabaseGoogleRedirect("farmer");
    const arg = sb.signInWithOAuth.mock.calls[0]?.[0];
    expect(arg.provider).toBe("google");
    expect(arg.options.redirectTo).toMatch(/\/auth\/callback\?.*role=farmer/);
  });

  it("callback: exchanges the code, reads role hint from metadata (valid values only)", async () => {
    sb.exchangeCodeForSession.mockResolvedValue({ error: null });
    sb.getSession.mockResolvedValue({ data: { session: { access_token: "AT", user: { user_metadata: { role: "farmer", full_name: "Asha" } } } } });
    await expect(supabaseSessionFromCallback("code1")).resolves.toEqual({ accessToken: "AT", metaRole: "farmer", fullName: "Asha" });
    sb.getSession.mockResolvedValue({ data: { session: { access_token: "AT", user: { user_metadata: { role: "ADMIN" } } } } });
    expect((await supabaseSessionFromCallback(null)).metaRole).toBeUndefined();
    sb.exchangeCodeForSession.mockResolvedValue({ error: { message: "bad" } });
    await expect(supabaseSessionFromCallback("code2")).rejects.toMatchObject({ code: "link_expired" });
    sb.getSession.mockResolvedValue({ data: { session: null } });
    await expect(supabaseSessionFromCallback(null)).rejects.toMatchObject({ code: "no_session" });
  });
});
