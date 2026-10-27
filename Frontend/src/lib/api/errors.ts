/** Extra diagnostics the live backend provides (absent for demo-mode errors). */
export interface ApiErrorMeta {
  requestId?: string | null;
  retryAfterSeconds?: number | null;
}

/**
 * The app's single error type. Everything the UI and TanStack Query see is THIS class:
 *  - demo mode (`lib/demo/handler`) throws it directly with the original (status, message, code) signature;
 *  - live mode converts the emandi client's own `ApiError` into it at the router boundary (`toAppError` in `live.ts`),
 *    so `instanceof ApiError` checks (query retry policy, error-state) keep working.
 * Additive only: the original constructor arguments and getters are unchanged.
 */
export class ApiError extends Error {
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly details?: unknown,
    meta: ApiErrorMeta = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.requestId = meta.requestId ?? null;
    this.retryAfterSeconds = meta.retryAfterSeconds ?? null;
  }
  get isUnauthorized() { return this.status === 401; }
  get isForbidden() { return this.status === 403; }
  get isNotFound() { return this.status === 404; }
  get isConflict() { return this.status === 409; }
  get isValidation() { return this.status === 422; }
  get isRateLimited() { return this.status === 429; }
  get isNetwork() { return this.status === 0; }

  /** `{ "quantityKg": "message" }` from the backend's `details[]`, ready for react-hook-form `setError`. */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    if (Array.isArray(this.details)) {
      for (const d of this.details as unknown[]) {
        if (d && typeof d === "object") {
          const { field, message } = d as { field?: unknown; message?: unknown };
          if (typeof field === "string" && typeof message === "string") out[field] = message;
        }
      }
    }
    return out;
  }
}
