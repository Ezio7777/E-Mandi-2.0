import { api } from "./client";
import { dual } from "./dual";
import { enterOfflineDemo } from "./mode";
import { ApiError } from "./errors";
import { toSignupRole, toUiSession, toUiUser, type SignupRole } from "./adapters";
import type { AuthSessionDto, Role, UserDto } from "@/types";

export interface OtpChallenge {
  sent: boolean;
  /** Live backend only. Must be sent back with the code. */
  challengeId?: string;
  /** Seconds until the code expires (live backend only). */
  expiresIn?: number;
}
export interface RegisterInput { fullName: string; email: string; password: string; role: SignupRole; phone?: string }
export interface VerifyOtpInput {
  phone: string;
  code: string;
  challengeId?: string;
  /** Only used by the backend if this phone number creates a NEW account. */
  role?: SignupRole;
  fullName?: string;
}

export const authApi = {
  login: (email: string, password: string) =>
    dual<AuthSessionDto>(
      () => api.post("/auth/login", { email, password }),
      async (c) => toUiSession(await c.auth.login({ email, password })),
    ),

  register: (v: RegisterInput) =>
    dual<AuthSessionDto>(
      () => Promise.reject(new ApiError(501, "Registration is not available in the offline demo.", "DEMO_UNSUPPORTED")),
      async (c) =>
        toUiSession(await c.auth.register({ fullName: v.fullName.trim(), email: v.email.trim(), password: v.password, role: toSignupRole(v.role), phone: v.phone?.trim() || null })),
    ),

  requestOtp: (phone: string) =>
    dual<OtpChallenge>(
      () => api.post("/auth/otp/request", { phone }),
      async (c) => {
        const ch = await c.auth.otpRequest(phone);
        return { sent: true, challengeId: ch.challengeId, expiresIn: ch.expiresIn };
      },
    ),

  verifyOtp: (v: VerifyOtpInput) =>
    dual<AuthSessionDto>(
      () => api.post("/auth/otp/verify", { phone: v.phone, code: v.code }),
      async (c) => {
        if (!v.challengeId) throw new ApiError(400, "Request a new code first.", "otp_challenge_missing");
        return toUiSession(await c.auth.otpVerify({ challengeId: v.challengeId, code: v.code, role: toSignupRole(v.role ?? "buyer"), fullName: v.fullName?.trim() || null }));
      },
    ),

  google: (credential: string, role: SignupRole = "buyer") =>
    dual<AuthSessionDto>(
      () => api.post("/auth/google", { credential }),
      async (c) => toUiSession(await c.auth.google(credential, toSignupRole(role))),
    ),

  /** Supabase access token -> app session. Throws ApiError(409, "role_required") for a brand-new identity without a role. */
  bootstrap: (accessToken: string, extra: { role?: SignupRole; fullName?: string } = {}) =>
    dual<AuthSessionDto>(
      () => Promise.reject(new ApiError(501, "Supabase sign-in is not available in the offline demo.", "DEMO_UNSUPPORTED")),
      async (c) =>
        toUiSession(await c.auth.bootstrap(accessToken, { role: extra.role ? toSignupRole(extra.role) : undefined, fullName: extra.fullName?.trim() || undefined })),
    ),

  /**
   * THE demo entry. ALWAYS offline, regardless of NEXT_PUBLIC_API_URL or whether a backend exists or is reachable:
   * there is intentionally NO live branch here (the backend's /auth/demo/* endpoints are never used), the offline-demo
   * session is switched on first, and the request is then answered by the in-browser demo handler. Zero network.
   */
  demo: (role: Role) => {
    enterOfflineDemo();
    return api.post<AuthSessionDto>("/auth/demo", { role });
  },

  logout: () =>
    dual<void>(
      () => api.post("/auth/logout"),
      (c) => c.auth.logout(),
    ),

  me: () =>
    dual<UserDto>(
      () => api.get("/auth/me"),
      async (c) => {
        // No tokens in this tab: answer locally instead of sending a request that can only 401.
        if (!c.isSignedIn()) throw new ApiError(401, "Not signed in", "unauthorized");
        return toUiUser(await c.auth.me());
      },
    ),
};
