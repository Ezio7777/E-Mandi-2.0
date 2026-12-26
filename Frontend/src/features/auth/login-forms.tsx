"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { env } from "@/config/env";
import { ApiError } from "@/lib/api/errors";
import { useCountdown } from "@/hooks/use-countdown";
import { useLogin, useRequestOtp, useVerifyOtp } from "@/services/auth";
import { useT } from "@/lib/i18n";
import type { SignupRole } from "@/lib/api/adapters";
import { cn } from "@/utils/cn";
import { describeAuthError } from "./auth-errors";
import { loginSchema, otpSchema, phoneSchema, type LoginValues } from "./auth.schema";

const RESEND_AFTER_MS = 60_000;
const MAX_WRONG_CODES = 5; // the backend kills a challenge after 5 wrong attempts

export function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}

function EmailForm() {
  const { t } = useT();
  const login = useLogin();
  const { register, handleSubmit, formState: { errors } } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  return (
    <form onSubmit={handleSubmit((v) => login.mutate(v))} className="space-y-4" noValidate>
      <Field id="email" label={t("auth.email")} error={errors.email?.message}>
        <Input id="email" type="email" autoComplete="email" inputMode="email" aria-invalid={!!errors.email} aria-describedby={errors.email ? "email-error" : undefined} {...register("email")} />
      </Field>
      <Field id="password" label={t("auth.password")} error={errors.password?.message}>
        <Input id="password" type="password" autoComplete="current-password" aria-invalid={!!errors.password} {...register("password")} />
      </Field>
      {login.isError && <p role="alert" className="text-sm text-danger">{describeAuthError(login.error)}</p>}
      <Button type="submit" className="w-full" loading={login.isPending}>{t("auth.login")}</Button>
    </form>
  );
}

interface Challenge { phone: string; challengeId?: string; expiresAt: number | null; resendAt: number }

function OtpForm() {
  const { t } = useT();
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [wrongCodes, setWrongCodes] = useState(0);
  const [role, setRole] = useState<SignupRole>("buyer");
  const [fullName, setFullName] = useState("");
  const request = useRequestOtp();
  const verify = useVerifyOtp();
  const phoneForm = useForm<{ phone: string }>({ resolver: zodResolver(phoneSchema) });
  const otpForm = useForm<{ code: string }>({ resolver: zodResolver(otpSchema) });
  const expiresIn = useCountdown(challenge?.expiresAt ?? null);
  const resendIn = useCountdown(challenge?.resendAt ?? null);

  const send = (phone: string) =>
    request.mutate(phone, {
      onSuccess: (r) => {
        setWrongCodes(0);
        otpForm.reset();
        setChallenge({ phone, challengeId: r.challengeId, expiresAt: r.expiresIn ? Date.now() + r.expiresIn * 1000 : null, resendAt: Date.now() + RESEND_AFTER_MS });
      },
    });

  if (!challenge) {
    return (
      <form onSubmit={phoneForm.handleSubmit((v) => send(v.phone))} className="space-y-4" noValidate>
        <Field id="phone" label={t("auth.phone")} error={phoneForm.formState.errors.phone?.message}>
          <Input id="phone" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" {...phoneForm.register("phone")} />
        </Field>
        {request.isError && <p role="alert" className="text-sm text-danger">{describeAuthError(request.error)}</p>}
        <Button type="submit" className="w-full" loading={request.isPending}>{t("auth.sendOtp")}</Button>
      </form>
    );
  }

  const live = !env.isDemoBuild;
  const expired = live && challenge.expiresAt !== null && expiresIn === 0;
  const dead = wrongCodes >= MAX_WRONG_CODES; // challenge is gone server-side: a new code is required
  const mmss = `${Math.floor(expiresIn / 60)}:${String(expiresIn % 60).padStart(2, "0")}`;

  return (
    <form
      onSubmit={otpForm.handleSubmit((v) =>
        verify.mutate(
          { phone: challenge.phone, code: v.code, challengeId: challenge.challengeId, role, fullName },
          { onError: (e) => { if (e instanceof ApiError && [400, 401, 422].includes(e.status)) setWrongCodes((n) => n + 1); } },
        ),
      )}
      className="space-y-4"
      noValidate
    >
      <p className="text-sm text-muted-foreground">We sent a 6-digit code to {challenge.phone}.</p>
      <Field id="code" label={t("auth.otp")} error={otpForm.formState.errors.code?.message}>
        <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="tracking-[0.4em]" disabled={expired || dead} {...otpForm.register("code")} />
      </Field>
      {live && challenge.expiresAt !== null && (
        <p className="text-xs text-muted-foreground" aria-live="polite">{expired ? "This code has expired." : `Code expires in ${mmss}`}</p>
      )}
      {live && (
        <fieldset className="space-y-2 rounded-md border p-3">
          <legend className="px-1 text-xs text-muted-foreground">New number? Tell us who you are (ignored if you already have an account)</legend>
          <div role="radiogroup" aria-label="I am a" className="grid grid-cols-2 gap-2">
            {(["buyer", "farmer"] as const).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={role === r} onClick={() => setRole(r)}
                className={cn("min-h-touch rounded-md border text-sm font-medium capitalize", role === r ? "border-primary bg-primary/10" : "text-muted-foreground")}>
                {r}
              </button>
            ))}
          </div>
          <Input aria-label="Your name (optional)" placeholder="Your name (optional)" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={200} />
        </fieldset>
      )}
      {verify.isError && !dead && <p role="alert" className="text-sm text-danger">{describeAuthError(verify.error)}</p>}
      {dead && <p role="alert" className="text-sm text-danger">Too many wrong codes. Please request a new code.</p>}
      {request.isError && <p role="alert" className="text-sm text-danger">{describeAuthError(request.error)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => { setChallenge(null); setWrongCodes(0); }}>Change number</Button>
        {live && (
          <Button type="button" variant="outline" onClick={() => send(challenge.phone)} disabled={resendIn > 0 || request.isPending} loading={request.isPending}>
            {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
          </Button>
        )}
        <Button type="submit" className="flex-1" loading={verify.isPending} disabled={expired || dead}>{t("auth.verify")}</Button>
      </div>
    </form>
  );
}

export function LoginForms() {
  const [tab, setTab] = useState<"email" | "phone">("email");
  return (
    <div>
      <div role="tablist" aria-label="Login method" className="mb-5 grid grid-cols-2 rounded-lg bg-muted p-1">
        {(["email", "phone"] as const).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn("min-h-touch rounded-md text-sm font-medium transition-[background-color,color,box-shadow] duration-200", tab === k ? "bg-background shadow-sm" : "text-muted-foreground")}
          >
            {k === "email" ? "Email" : "Phone OTP"}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tab === "email" ? <EmailForm /> : <OtpForm />}</div>
    </div>
  );
}
