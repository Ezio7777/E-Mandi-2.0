"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import type { SignupRole } from "@/lib/api/adapters";
import { supabaseSessionFromCallback } from "@/lib/supabase/client";
import { useSupabaseBootstrap } from "@/services/auth";
import { cn } from "@/utils/cn";
import { describeAuthError } from "./auth-errors";

const ROLES = [
  { value: "farmer", title: "Farmer", hint: "I grow and want to sell" },
  { value: "buyer", title: "Buyer", hint: "I want to buy produce" },
] as const;

const asRole = (v: string | null | undefined): SignupRole | undefined => (v === "farmer" || v === "buyer" ? v : undefined);

/** Landing page for Google sign-in and email-confirmation links: Supabase proof -> app session; asks for a role only for a brand-new account. */
export function AuthCallback() {
  const params = useSearchParams();
  const bootstrap = useSupabaseBootstrap();
  const started = useRef(false); // the code is single-use: never run twice (React strict mode)
  const held = useRef<{ accessToken: string; fullName?: string } | null>(null);
  const [needsRole, setNeedsRole] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [role, setRole] = useState<SignupRole | undefined>();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const s = await supabaseSessionFromCallback(params.get("code"));
        held.current = { accessToken: s.accessToken, fullName: s.fullName };
        const hint = asRole(params.get("role")) ?? s.metaRole;
        bootstrap.mutate({ accessToken: s.accessToken, role: hint, fullName: s.fullName }, {
          onError: (e) => (e instanceof ApiError && e.code === "role_required" ? setNeedsRole(true) : setFailure(e)),
        });
      } catch (e) { setFailure(e); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (failure) {
    return (
      <div className="space-y-4 text-center">
        <p role="alert" className="text-sm text-danger">{describeAuthError(failure)}</p>
        <Button asChild className="w-full"><Link href="/login">Back to log in</Link></Button>
      </div>
    );
  }

  if (needsRole) {
    return (
      <div className="space-y-4">
        <p className="text-sm font-medium">One last step: I am a…</p>
        <div role="radiogroup" aria-label="Account type" className="grid grid-cols-2 gap-2">
          {ROLES.map((r) => (
            <button key={r.value} type="button" role="radio" aria-checked={role === r.value} onClick={() => setRole(r.value)}
              className={cn("min-h-touch rounded-lg border p-3 text-left transition-colors", role === r.value ? "border-primary bg-primary/10" : "hover:bg-muted")}>
              <span className="block text-sm font-semibold">{r.title}</span>
              <span className="block text-xs text-muted-foreground">{r.hint}</span>
            </button>
          ))}
        </div>
        {bootstrap.isError && <p role="alert" className="text-sm text-danger">{describeAuthError(bootstrap.error)}</p>}
        <Button className="w-full" disabled={!role} loading={bootstrap.isPending}
          onClick={() => held.current && role && bootstrap.mutate({ accessToken: held.current.accessToken, role, fullName: held.current.fullName })}>
          Continue
        </Button>
      </div>
    );
  }

  return <p role="status" aria-live="polite" className="text-center text-sm text-muted-foreground">Signing you in…</p>;
}
