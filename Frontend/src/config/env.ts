import { z } from "zod";
import { readOfflineDemoFlag } from "./offline-demo";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const schema = z.object({
  NEXT_PUBLIC_API_URL: z.preprocess(blank, z.string().url().optional()),
  NEXT_PUBLIC_DEMO_MODE: z.preprocess(blank, z.enum(["true", "false"]).optional()),
  NEXT_PUBLIC_WS_URL: z.preprocess(blank, z.string().url().optional()),
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: z.preprocess(blank, z.string().optional()),
  NEXT_PUBLIC_PAYMENT_PUBLIC_KEY: z.preprocess(blank, z.string().optional()),
  NEXT_PUBLIC_SUPABASE_URL: z.preprocess(blank, z.string().url().optional()),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.preprocess(blank, z.string().optional()),
  NEXT_PUBLIC_APP_ENV: z.enum(["development", "staging", "production"]).default("development"),
});

// Literal reads so Next.js can inline NEXT_PUBLIC_* values.
const parsed = schema.safeParse({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_DEMO_MODE: process.env.NEXT_PUBLIC_DEMO_MODE,
  NEXT_PUBLIC_WS_URL: process.env.NEXT_PUBLIC_WS_URL,
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
  NEXT_PUBLIC_PAYMENT_PUBLIC_KEY: process.env.NEXT_PUBLIC_PAYMENT_PUBLIC_KEY,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
});

if (!parsed.success && !process.env.SKIP_ENV_VALIDATION) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

const data = parsed.success
  ? parsed.data
  : {
      NEXT_PUBLIC_API_URL: undefined, NEXT_PUBLIC_DEMO_MODE: undefined, NEXT_PUBLIC_WS_URL: undefined,
      NEXT_PUBLIC_GOOGLE_CLIENT_ID: undefined, NEXT_PUBLIC_PAYMENT_PUBLIC_KEY: undefined, NEXT_PUBLIC_SUPABASE_URL: undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined, NEXT_PUBLIC_APP_ENV: "development" as const,
    };

/**
 * Demo BUILD = built-in sample data answered inside the browser, no backend needed (e.g. a bare Vercel deploy).
 *  - NEXT_PUBLIC_DEMO_MODE=true  → always demo
 *  - NEXT_PUBLIC_DEMO_MODE=false → real backend (NEXT_PUBLIC_API_URL required)
 *  - unset                        → demo when no NEXT_PUBLIC_API_URL is configured, real backend otherwise
 * This is only the build default. `env.demoMode` below is ALSO true while the user is inside an offline-demo session
 * (a demo button was pressed in this tab), even on a build that has a live backend configured.
 */
const isDemoBuild = data.NEXT_PUBLIC_DEMO_MODE === "true" || (data.NEXT_PUBLIC_DEMO_MODE !== "false" && !data.NEXT_PUBLIC_API_URL);

if (!isDemoBuild && !data.NEXT_PUBLIC_API_URL && !process.env.SKIP_ENV_VALIDATION) {
  throw new Error("NEXT_PUBLIC_DEMO_MODE=false requires NEXT_PUBLIC_API_URL to be set.");
}

const apiUrl = (data.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");

export const env = {
  /** Offline demo is active: a demo build, OR a demo session in this tab. Evaluated on every read (a getter on purpose). */
  get demoMode(): boolean { return isDemoBuild || readOfflineDemoFlag(); },
  /** Build-time only: the whole deployment is a demo (no live mode exists in it). */
  isDemoBuild,
  apiUrl,
  wsUrl: isDemoBuild ? "" : (data.NEXT_PUBLIC_WS_URL ?? apiUrl.replace(/^http/, "ws")).replace(/\/+$/, ""),
  googleClientId: data.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
  paymentPublicKey: data.NEXT_PUBLIC_PAYMENT_PUBLIC_KEY,
  appEnv: data.NEXT_PUBLIC_APP_ENV,
  isProd: data.NEXT_PUBLIC_APP_ENV === "production",
  supabaseUrl: data.NEXT_PUBLIC_SUPABASE_URL,
  supabaseAnonKey: data.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  /** Sign in through Supabase Auth (needs the backend's AUTH_PROVIDER=supabase). Off in a demo build and unless both vars are set. */
  isSupabaseAuth: Boolean(data.NEXT_PUBLIC_SUPABASE_URL && data.NEXT_PUBLIC_SUPABASE_ANON_KEY) && !isDemoBuild,
  isGoogleEnabled: Boolean(data.NEXT_PUBLIC_GOOGLE_CLIENT_ID) && !isDemoBuild,
} as const;
