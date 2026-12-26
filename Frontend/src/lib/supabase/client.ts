"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/config/env";
import { ApiError } from "@/lib/api/errors";
import type { SignupRole } from "@/lib/api/adapters";

/**
 * Supabase is used ONLY to prove who the user is. As soon as we hold a Supabase access token we exchange it for the app's own
 * session (`authApi.bootstrap`) and drop the Supabase session again, so the API never sees (and the tab never keeps) Supabase tokens.
 * PKCE needs the Supabase session/verifier in localStorage for the duration of an OAuth/email-link round trip, hence `persistSession`.
 */
let client: SupabaseClient | null = null;
export function getSupabase(): SupabaseClient {
  if (!env.supabaseUrl || !env.supabaseAnonKey) throw new ApiError(503, "Sign-in is not configured.", "supabase_not_configured");
  client ??= createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { flowType: "pkce", persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "emandi.sb" },
  });
  return client;
}

export async function dropSupabaseSession(): Promise<void> {
  try { await getSupabase().auth.signOut({ scope: "local" }); } catch { /* nothing to drop */ }
}

const callbackUrl = (params: Record<string, string> = {}) => {
  const next = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("next") : null;
  const u = new URL("/auth/callback", window.location.origin);
  for (const [k, v] of Object.entries({ ...params, ...(next ? { next } : {}) })) u.searchParams.set(k, v);
  return u.toString();
};

function fail(message: string, status = 401, code = "invalid_credentials"): never {
  throw new ApiError(status, message, code);
}

/** Password sign-in. Returns the Supabase access token (caller exchanges it, then drops the Supabase session). */
export async function supabasePasswordToken(email: string, password: string): Promise<string> {
  const { data, error } = await getSupabase().auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    if (error && /confirm/i.test(error.message)) fail("Please confirm your email first. Check your inbox for the link.", 403, "email_not_confirmed");
    if (error && /rate|too many/i.test(error.message)) fail("Too many attempts. Please try again in a few minutes.", 429, "rate_limited");
    fail("Invalid credentials");
  }
  return data.session.access_token;
}

export type SupabaseSignUp = { accessToken: string } | { confirmEmail: true };

/** `role`/`fullName` ride in user_metadata only as a hint for the email-confirmation round trip; the API validates the role itself. */
export async function supabaseSignUp(v: { email: string; password: string; fullName: string; role: SignupRole }): Promise<SupabaseSignUp> {
  const { data, error } = await getSupabase().auth.signUp({
    email: v.email, password: v.password,
    options: { data: { full_name: v.fullName, role: v.role }, emailRedirectTo: callbackUrl() },
  });
  if (error) {
    if (/already|registered/i.test(error.message)) fail("An account with this email already exists. Try logging in instead.", 409, "conflict");
    if (/password/i.test(error.message)) fail(error.message, 422, "weak_password");
    fail("Could not create your account. Please try again.", 400, "signup_failed");
  }
  // Supabase hides "already registered" behind an empty identities list when confirmation is on.
  if (data.user && data.user.identities?.length === 0) fail("An account with this email already exists. Try logging in instead.", 409, "conflict");
  return data.session ? { accessToken: data.session.access_token } : { confirmEmail: true };
}

export async function supabaseGoogleRedirect(role: SignupRole): Promise<void> {
  const { error } = await getSupabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: callbackUrl({ role }) } });
  if (error) fail("Could not start Google sign-in. Please try again.", 400, "oauth_failed");
}

/** Callback page: finish an OAuth / email-link round trip and return the Supabase session's token plus role hint from metadata. */
export async function supabaseSessionFromCallback(code: string | null): Promise<{ accessToken: string; metaRole?: SignupRole; fullName?: string }> {
  const sb = getSupabase();
  if (code) {
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (error) fail("This sign-in link has expired or was opened in a different browser. Please log in again.", 400, "link_expired");
  }
  const { data } = await sb.auth.getSession();
  if (!data.session) fail("We couldn't complete sign-in. Please try again.", 401, "no_session");
  const meta = data.session.user.user_metadata as { role?: string; full_name?: string } | undefined;
  const metaRole = meta?.role === "farmer" || meta?.role === "buyer" ? meta.role : undefined;
  return { accessToken: data.session.access_token, metaRole, fullName: meta?.full_name };
}
