// @vitest-environment node
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BASELINE_PATH, hashProtected, protectedFiles } from "../tools/guard/protected-files";

/**
 * Mechanical guards for the live-integration rules. If one fails, the message says which rule was broken.
 *  1. All network goes through emandi-client.ts (no ad-hoc fetch/XHR/WebSocket/EventSource).
 *  2. The offline demo + tour never reference the live layer, the API URL, or the network.
 *  3. The live client module is only reachable through a dynamic import in dual.ts (offline builds never load it).
 *  4. Tokens never touch localStorage; the client's LocalTokenStorage is unused.
 *  5. The protected demo/tour files are byte-identical to the approved baseline.
 *  6. Demo is ALWAYS offline: the backend's demo endpoints are never used and `authApi.demo` has no live branch.
 *  7. The tour launcher is only rendered inside an offline-demo session.
 */
const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const rel = (p: string) => p.slice(ROOT.length + 1).split("\\").join("/");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const sources = walk(join(ROOT, "src"))
  .map((abs) => ({ path: rel(abs), text: readFileSync(abs, "utf8") }))
  .filter((f) => !/\.test\.(ts|tsx)$/.test(f.path) && !f.path.includes("/generated/"));
const code = sources.map((f) => ({ ...f, code: stripComments(f.text) }));

describe("architecture rules", () => {
  it("1. raw network primitives exist only where allowed (allowlist shrinks as stages retire legacy code)", () => {
    const NET = /\bfetch\s*\(|new\s+XMLHttpRequest\b|new\s+WebSocket\b|new\s+EventSource\b|sendBeacon\s*\(/;
    const ALLOWED = new Set([
      "src/lib/api/emandi/emandi-client.ts", // THE client
      "src/lib/api/uploads.ts",              // legacy XHR upload: retired in Stage 3
      "src/lib/realtime/realtime-client.ts", // legacy WebSocket: retired in Stages 4/7/9 (backend uses polling + SSE)
    ]);
    const offenders = code.filter((f) => NET.test(f.code) && !ALLOWED.has(f.path)).map((f) => f.path);
    expect(offenders, "Use emandi-client.ts for network access (rule 2). Do not write a custom fetch wrapper.").toEqual([]);
  });

  it("2. offline demo + tour never touch the live layer, the API URL or the network", () => {
    const FORBIDDEN = /lib\/api\/(live|emandi|adapters|dual|client)\b|\.\/live\b|emandi-client|\bapiUrl\b|\bwsUrl\b|NEXT_PUBLIC_API_URL|\/health\b|\bfetch\b|XMLHttpRequest|WebSocket|EventSource/;
    const scoped = code.filter((f) => f.path.startsWith("src/lib/demo/") || f.path.startsWith("src/features/tour/"));
    expect(scoped.length).toBeGreaterThan(0);
    const offenders = scoped.filter((f) => FORBIDDEN.test(f.code)).map((f) => f.path);
    expect(offenders, "The offline demo/tour must stay 100% frontend-side (zero backend dependency).").toEqual([]);
  });

  it("3. the live client is only reachable via dynamic import in dual.ts", () => {
    const LIVE_SPEC = String.raw`["'][^"']*(?:/live|emandi/emandi-client|emandi/token-storage)["']`;
    const staticValue = new RegExp(String.raw`(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+${LIVE_SPEC}`);
    const sideEffect = new RegExp(String.raw`(?:^|\n)\s*import\s+${LIVE_SPEC}`);
    const staticOffenders = code
      .filter((f) => f.path !== "src/lib/api/live.ts")
      .filter((f) => staticValue.test(f.code) || sideEffect.test(f.code))
      .map((f) => f.path);
    expect(staticOffenders, "Import the live layer only through dual() (dynamic import), never statically.").toEqual([]);

    const dynamicOffenders = code
      .filter((f) => /import\(\s*["'][^"']*\/live["']\s*\)/.test(f.code))
      .map((f) => f.path)
      .filter((p) => p !== "src/lib/api/dual.ts");
    expect(dynamicOffenders).toEqual([]);
  });

  it("4. tokens never use localStorage", () => {
    const tokenStore = code.find((f) => f.path === "src/lib/api/emandi/token-storage.ts");
    expect(tokenStore?.code).toBeDefined();
    expect(tokenStore?.code).not.toMatch(/localStorage/);
    const users = code.filter((f) => f.path !== "src/lib/api/emandi/emandi-client.ts" && /\bLocalTokenStorage\b/.test(f.code)).map((f) => f.path);
    expect(users).toEqual([]);
  });

  it("6. demo is ALWAYS offline: backend demo endpoints are never used and authApi.demo has no live branch", () => {
    const users = code
      .filter((f) => f.path !== "src/lib/api/emandi/emandi-client.ts" && /\bdemoLogin\b|\bdemoAccounts\b|\/auth\/demo\//.test(f.code))
      .map((f) => f.path);
    expect(users, "The backend's /auth/demo/* endpoints must never be called: demo is the offline frontend experience.").toEqual([]);

    const auth = code.find((f) => f.path === "src/lib/api/auth.ts");
    const demoEntry = /\n\s*demo:[\s\S]*?\n\s*logout:/.exec(auth?.code ?? "")?.[0] ?? "";
    expect(demoEntry, "could not find authApi.demo").toContain("enterOfflineDemo()");
    expect(demoEntry).not.toMatch(/dual\(|getLiveClient|\.auth\.|import\(/);
  });

  it("7. the tour launcher is only rendered inside an offline-demo session", () => {
    const users = code.filter((f) => /import\s*\{[^}]*\bTourLauncher\b[^}]*\}\s*from/.test(f.code) && !f.path.startsWith("src/features/tour/"));
    expect(users.length).toBeGreaterThan(0);
    const unguarded = users.filter((f) => !/useOfflineDemo\(\)/.test(f.code) || !/offlineDemo\s*&&/.test(f.code)).map((f) => f.path);
    expect(unguarded, "TourLauncher must be gated by useOfflineDemo() so the tour can never start over live data.").toEqual([]);
  });

  it("5. protected demo/tour files are unchanged vs the approved baseline", () => {
    const current = hashProtected(ROOT);
    if (process.env.UPDATE_PROTECTED === "1") {
      writeFileSync(join(ROOT, BASELINE_PATH), `${JSON.stringify(current, null, 2)}\n`);
      return;
    }
    expect(existsSync(join(ROOT, BASELINE_PATH)), `${BASELINE_PATH} is missing`).toBe(true);
    const baseline = JSON.parse(readFileSync(join(ROOT, BASELINE_PATH), "utf8")) as Record<string, string>;
    const changed = Object.keys({ ...baseline, ...current }).filter((f) => baseline[f] !== current[f]);
    expect(
      changed,
      `Protected offline-demo/tour files changed: ${changed.join(", ")}. If intentional, run: UPDATE_PROTECTED=1 npx vitest run src/architecture.test.ts`,
    ).toEqual([]);
    expect(protectedFiles(ROOT).length).toBe(Object.keys(baseline).length);
  });
});
