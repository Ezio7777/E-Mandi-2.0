"use client";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRegister } from "@/services/auth";
import { cn } from "@/utils/cn";
import { applyFieldErrors, describeAuthError } from "./auth-errors";
import { registerSchema, type RegisterValues } from "./auth.schema";
import { GoogleButton } from "./google-button";
import { Field } from "./login-forms";

const FIELDS = ["fullName", "email", "password", "phone", "role"] as const;
const ROLES = [
  { value: "farmer", title: "Farmer", hint: "I grow and want to sell" },
  { value: "buyer", title: "Buyer", hint: "I want to buy produce" },
] as const;

export function RegisterForm() {
  const reg = useRegister();
  const [showPw, setShowPw] = useState(false);
  const { register, handleSubmit, setValue, setError, control, formState: { errors } } = useForm<RegisterValues>({ resolver: zodResolver(registerSchema) });
  const role = useWatch({ control, name: "role" });

  if (reg.data && "confirmEmail" in reg.data) {
    return (
      <div role="status" className="space-y-2 rounded-lg border bg-muted/40 p-4 text-sm">
        <p className="font-semibold">Check your email</p>
        <p className="text-muted-foreground">We sent you a confirmation link. Open it on this device to finish creating your account.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <form
        noValidate
        className="space-y-4"
        onSubmit={handleSubmit((v) =>
          reg.mutate(
            { role: v.role, fullName: v.fullName, email: v.email, password: v.password, phone: v.phone || undefined },
            { onError: (e) => { applyFieldErrors(e, FIELDS, (n, err) => setError(n, err)); } },
          ),
        )}
      >
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">I am a…</legend>
          <div role="radiogroup" aria-label="Account type" className="grid grid-cols-2 gap-2">
            {ROLES.map((r) => (
              <button key={r.value} type="button" role="radio" aria-checked={role === r.value} onClick={() => setValue("role", r.value, { shouldValidate: true })}
                className={cn("min-h-touch rounded-lg border p-3 text-left transition-colors", role === r.value ? "border-primary bg-primary/10" : "hover:bg-muted")}>
                <span className="block text-sm font-semibold">{r.title}</span>
                <span className="block text-xs text-muted-foreground">{r.hint}</span>
              </button>
            ))}
          </div>
          {errors.role && <p role="alert" className="text-sm text-danger">{errors.role.message}</p>}
        </fieldset>

        <Field id="fullName" label="Full name" error={errors.fullName?.message}>
          <Input id="fullName" autoComplete="name" aria-invalid={!!errors.fullName} {...register("fullName")} />
        </Field>
        <Field id="email" label="Email" error={errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" inputMode="email" aria-invalid={!!errors.email} {...register("email")} />
        </Field>
        <Field id="password" label="Password" error={errors.password?.message}>
          <div className="flex gap-2">
            <Input id="password" type={showPw ? "text" : "password"} autoComplete="new-password" aria-invalid={!!errors.password} aria-describedby="password-hint" {...register("password")} />
            <Button type="button" variant="outline" onClick={() => setShowPw((s) => !s)} aria-pressed={showPw}>{showPw ? "Hide" : "Show"}</Button>
          </div>
          <p id="password-hint" className="text-xs text-muted-foreground">8 to 128 characters, with letters and numbers.</p>
        </Field>
        <Field id="phone" label="Mobile number (optional)" error={errors.phone?.message}>
          <Input id="phone" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" aria-invalid={!!errors.phone} {...register("phone")} />
        </Field>

        {reg.isError && <p role="alert" className="text-sm text-danger">{describeAuthError(reg.error)}</p>}
        <Button type="submit" className="w-full" loading={reg.isPending}>Create account</Button>
      </form>

      {/* The backend only uses `role` when a Google account is new, so it must be chosen before the button appears. */}
      {role && (
        <div className="space-y-2">
          <p className="text-center text-xs text-muted-foreground">or sign up with Google as a {role}</p>
          <GoogleButton role={role} />
        </div>
      )}
    </div>
  );
}
