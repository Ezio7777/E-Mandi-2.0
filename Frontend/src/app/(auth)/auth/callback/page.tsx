import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AuthCallback } from "@/features/auth/auth-callback";

export const metadata: Metadata = { title: "Signing in" };

export default function AuthCallbackPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1" className="text-2xl">Almost there</CardTitle>
        <CardDescription>Finishing your sign-in securely.</CardDescription>
      </CardHeader>
      <CardContent>
        <Suspense fallback={<p className="text-center text-sm text-muted-foreground">Signing you in…</p>}><AuthCallback /></Suspense>
      </CardContent>
    </Card>
  );
}
