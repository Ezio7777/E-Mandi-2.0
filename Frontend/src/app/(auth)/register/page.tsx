import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EndOfflineDemoOnMount } from "@/features/auth/end-offline-demo";
import { RegisterForm } from "@/features/auth/register-form";
import { env } from "@/config/env";

export const metadata: Metadata = { title: "Create account" };

export default function RegisterPage() {
  // A pure demo build has no backend to register against: keep the original notice (offline demo is unchanged).
  if (env.isDemoBuild) {
    return (
      <Card>
        <CardHeader>
          <CardTitle as="h1" className="text-2xl">Create your account</CardTitle>
          <CardDescription>Registration opens once the backend registration endpoint is connected. Use Google, phone OTP or the demo in the meantime.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 sm:flex-row">
          <Button asChild className="flex-1"><Link href="/login">Log in</Link></Button>
          <Button asChild variant="outline" className="flex-1"><Link href="/demo">Explore demo</Link></Button>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1" className="text-2xl">Create your account</CardTitle>
        <CardDescription>Sell your harvest or source produce directly. It takes a minute.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <EndOfflineDemoOnMount />
        <RegisterForm />
        <p className="text-center text-sm text-muted-foreground">
          Already have an account? <Link href="/login" className="font-medium text-primary underline-offset-4 hover:underline">Log in</Link>
        </p>
        <p className="text-center text-xs text-muted-foreground">
          Just looking around? <Link href="/demo" className="underline-offset-4 hover:underline">Explore the demo</Link>
        </p>
      </CardContent>
    </Card>
  );
}
