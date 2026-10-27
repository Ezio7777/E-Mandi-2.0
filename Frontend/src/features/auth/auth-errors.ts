import { ApiError } from "@/lib/api/errors";

/** "5 minutes", "45 seconds"... for Retry-After. */
export function formatWait(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "a few minutes";
  if (seconds < 90) return `${Math.ceil(seconds)} seconds`;
  return `${Math.ceil(seconds / 60)} minutes`;
}

/**
 * One place for what an auth failure says to the user. Server messages are already written for the UI
 * ("Invalid credentials", "Invalid or expired code"), so they pass through; we only improve the cases that need
 * context: throttling (Retry-After), server faults, and offline.
 */
export function describeAuthError(e: unknown): string {
  if (!(e instanceof ApiError)) return "Something went wrong. Please try again.";
  if (e.isRateLimited) return `Too many attempts. Please try again in ${formatWait(e.retryAfterSeconds)}.`;
  if (e.status >= 500) return "Something went wrong on our side. Please try again in a moment.";
  if (e.isConflict && e.code === "conflict") return "An account with this email already exists. Try logging in instead.";
  return e.message;
}

/** Copy backend field errors (422 `details[]`) onto react-hook-form fields we actually render. Returns true if any were applied. */
export function applyFieldErrors<F extends string>(
  e: unknown,
  fields: readonly F[],
  setError: (name: F, error: { type: string; message: string }) => void,
): boolean {
  if (!(e instanceof ApiError)) return false;
  let applied = false;
  for (const [path, message] of Object.entries(e.fieldErrors())) {
    const field = fields.find((f) => path === f || path.endsWith(`.${f}`));
    if (field) { setError(field, { type: "server", message }); applied = true; }
  }
  return applied;
}
