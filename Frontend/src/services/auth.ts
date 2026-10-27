"use client";
import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { authApi, type RegisterInput, type VerifyOtpInput } from "@/lib/api";
import { env } from "@/config/env";
import { isOfflineDemo, leaveOfflineDemo } from "@/lib/api/mode";
import type { SignupRole } from "@/lib/api/adapters";
import { queryKeys } from "@/lib/query/keys";
import { useAppDispatch } from "@/store/hooks";
import { sessionCleared, sessionLoaded } from "@/store/slices/auth.slice";
import { demoEnded, demoStarted } from "@/store/slices/demo.slice";
import { tourReset } from "@/store/slices/tour.slice";
import { resolveNext } from "@/utils/safe-redirect";
import type { AuthSessionDto, Role } from "@/types";

/** Non-sensitive hint cookie for the Next middleware (the API cookie may live on another origin). */
const setHint = (on: boolean) => {
  document.cookie = `emandi_session=${on ? "1" : ""}; path=/; SameSite=Lax; ${on ? "max-age=604800" : "max-age=0"}`;
};

export function useSession() {
  const dispatch = useAppDispatch();
  return useQuery({
    queryKey: queryKeys.session,
    queryFn: async () => {
      try {
        const user = await authApi.me();
        setHint(true);
        dispatch(sessionLoaded(user));
        return user;
      } catch (e) {
        setHint(false);
        dispatch(sessionCleared());
        throw e;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

/** `demo` is true ONLY for the offline-demo entry. A backend account flagged isDemo is just a normal live session. */
function useSessionSuccess() {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const qc = useQueryClient();
  return (s: AuthSessionDto, demo = false) => {
    setHint(true);
    dispatch(sessionLoaded(s.user));
    if (demo || (isOfflineDemo() && s.user.isDemo)) dispatch(demoStarted(s.user.role)); else dispatch(demoEnded());
    qc.setQueryData(queryKeys.session, s.user);
    router.replace(resolveNext(new URLSearchParams(window.location.search).get("next"), s.user.role));
  };
}

export const useLogin = () => {
  const ok = useSessionSuccess();
  return useMutation({ mutationFn: (v: { email: string; password: string }) => authApi.login(v.email, v.password), onSuccess: (s) => ok(s) });
};
export const useRegister = () => {
  const ok = useSessionSuccess();
  return useMutation({ mutationFn: (v: RegisterInput) => authApi.register(v), onSuccess: (s) => ok(s) });
};
export const useRequestOtp = () => useMutation({ mutationFn: (phone: string) => authApi.requestOtp(phone) });
export const useVerifyOtp = () => {
  const ok = useSessionSuccess();
  return useMutation({ mutationFn: (v: VerifyOtpInput) => authApi.verifyOtp(v), onSuccess: (s) => ok(s) });
};
export const useGoogleLogin = () => {
  const ok = useSessionSuccess();
  return useMutation({ mutationFn: (v: { credential: string; role?: SignupRole }) => authApi.google(v.credential, v.role), onSuccess: (s) => ok(s) });
};

/** Demo buttons: ALWAYS the offline, frontend-only demo (see `authApi.demo`). */
export const useDemoLogin = () => {
  const ok = useSessionSuccess();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (role: Role) => {
      qc.removeQueries(); // drop any cached live data so the demo never shows (or mixes with) it; local only
      return authApi.demo(role);
    },
    onSuccess: (s) => ok(s, true),
  });
};

export const useLogout = () => {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => authApi.logout(), // routed by mode: an offline-demo logout never touches the network
    onSettled: () => {
      setHint(false);
      dispatch(sessionCleared());
      dispatch(demoEnded());
      dispatch(tourReset());
      qc.clear();
      leaveOfflineDemo(); // back to live mode (no-op in a demo build)
      router.replace("/login");
    },
  });
};

/**
 * Ends an offline-demo session that was started inside a live build and returns the tab to live mode.
 * Runs when the user lands on the real login/register pages so live forms can never be answered by the demo handler.
 * No-op in a demo build and when no demo session is active. Local only (no network).
 */
export function useEndOfflineDemo() {
  const dispatch = useAppDispatch();
  const qc = useQueryClient();
  return useCallback(() => {
    if (env.isDemoBuild || !isOfflineDemo()) return;
    void import("@/lib/demo/handler").then((h) => h.handleDemoRequest("POST", "/auth/logout")).catch(() => undefined);
    setHint(false);
    dispatch(sessionCleared());
    dispatch(demoEnded());
    dispatch(tourReset());
    qc.clear();
    leaveOfflineDemo();
  }, [dispatch, qc]);
}
