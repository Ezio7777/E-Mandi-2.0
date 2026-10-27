import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

/**
 * Files that make up the offline demo + guided tour. They must not change while the live integration is built.
 * Changing one on purpose (e.g. a tour copy edit) is allowed, but must be a deliberate act:
 *   UPDATE_PROTECTED=1 npx vitest run src/architecture.test.ts
 * which rewrites tools/guard/protected.baseline.json so the change shows up in code review.
 *
 * NOT protected on purpose (guarded edits planned in Stage 1): features/demo/demo-buttons.tsx, components/layout/header.tsx.
 */
export const PROTECTED_DIRS = ["src/features/tour", "src/lib/demo", "tools/qa", "public/demo-crops"];
export const PROTECTED_FILES = [
  "src/store/slices/tour.slice.ts",
  "src/store/slices/demo.slice.ts",
  "src/features/demo/demo-badge.tsx",
  "src/features/demo/demo-mode-note.tsx",
  "src/features/upload/sample-crops.ts",
  "src/features/farmer/sell-wizard.tsx",
  "src/features/matching/requirement-form.tsx",
];
export const BASELINE_PATH = "tools/guard/protected.baseline.json";

function walk(root: string, rel: string, out: string[]) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return;
  for (const name of readdirSync(abs).sort()) {
    const r = `${rel}/${name}`;
    const st = statSync(join(root, r));
    if (st.isDirectory()) walk(root, r, out);
    else out.push(r);
  }
}

export function protectedFiles(root: string): string[] {
  const out: string[] = [];
  for (const d of PROTECTED_DIRS) walk(root, d, out);
  for (const f of PROTECTED_FILES) if (existsSync(join(root, f))) out.push(f);
  return [...new Set(out)].sort();
}

/** sha256 of each file with CRLF normalised, so Windows checkouts (autocrlf) don't cause false alarms. */
export function hashProtected(root: string): Record<string, string> {
  const res: Record<string, string> = {};
  for (const f of protectedFiles(root)) {
    const text = readFileSync(join(root, f.split("/").join(sep)), "utf8").replace(/\r\n/g, "\n");
    res[f] = createHash("sha256").update(text).digest("hex");
  }
  return res;
}
