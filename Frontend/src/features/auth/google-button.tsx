"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { env } from "@/config/env";
import { useGoogleLogin } from "@/services/auth";
import type { SignupRole } from "@/lib/api/adapters";
import { supabaseGoogleRedirect } from "@/lib/supabase/client";
import { describeAuthError } from "./auth-errors";

interface GoogleId {
  initialize: (o: { client_id: string; callback: (r: { credential: string }) => void }) => void;
  renderButton: (el: HTMLElement, o: Record<string, string | number>) => void;
}
declare global {
  interface Window { google?: { accounts: { id: GoogleId } } }
}

const SRC = "https://accounts.google.com/gsi/client";

/**
 * Official Google Identity button. The credential (ID token) is verified by the backend.
 * `role` only matters when the Google account is new (the backend ignores it for existing accounts); defaults to buyer.
 */
export function GoogleButton({ role = "buyer" }: { role?: SignupRole }) {
  // Supabase mode: the redirect flow replaces Google's own button; still shown only when NEXT_PUBLIC_GOOGLE_CLIENT_ID is set.
  if (env.isSupabaseAuth) return env.isGoogleEnabled ? <SupabaseGoogleButton role={role} /> : null;
  return <GsiGoogleButton role={role} />;
}

function SupabaseGoogleButton({ role }: { role: SignupRole }) {
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <Button type="button" variant="outline" className="w-full" loading={busy}
        onClick={() => { setBusy(true); setError(null); supabaseGoogleRedirect(role).catch((e) => { setError(e); setBusy(false); }); }}>
        Continue with Google
      </Button>
      {error != null && <p role="alert" className="mt-2 text-sm text-danger">{describeAuthError(error)}</p>}
    </div>
  );
}

function GsiGoogleButton({ role = "buyer" }: { role?: SignupRole }) {
  const ref = useRef<HTMLDivElement>(null);
  const login = useGoogleLogin();
  const [ready, setReady] = useState(false);
  const roleRef = useRef(role);
  useEffect(() => { roleRef.current = role; }, [role]); // the Google callback is registered once; read the latest role at click time

  useEffect(() => {
    if (!env.googleClientId) return;
    const init = () => {
      if (!window.google || !ref.current || !env.googleClientId) return;
      window.google.accounts.id.initialize({ client_id: env.googleClientId, callback: (r) => login.mutate({ credential: r.credential, role: roleRef.current }) });
      window.google.accounts.id.renderButton(ref.current, {
        type: "standard", theme: "outline", size: "large", text: "continue_with", shape: "rectangular", width: Math.min(ref.current.offsetWidth, 400),
      });
      setReady(true);
    };
    if (window.google) { init(); return; }
    const s = document.createElement("script");
    s.src = SRC; s.async = true; s.defer = true; s.onload = init;
    document.head.appendChild(s);
    return () => { s.onload = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!env.isGoogleEnabled) return null;
  return (
    <div>
      <div ref={ref} className="flex min-h-[44px] w-full justify-center" aria-busy={!ready} />
      {login.isError && <p role="alert" className="mt-2 text-sm text-danger">{describeAuthError(login.error)}</p>}
    </div>
  );
}
