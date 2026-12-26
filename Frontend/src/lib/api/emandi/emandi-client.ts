/**
 * E-MANDI 2.0 — hand-written API client (framework-agnostic; works in Next.js client components and route handlers).
 * Types come from ./generated/types.gen.ts (generated from openapi.json). Zod schemas: ./generated/zod.gen.ts.
 *
 * Contract recap
 *  - Success: { data, meta }  -> every method here returns `data` (and `meta` where it matters).
 *  - Error:   { error: { code, message, details[], requestId } } -> thrown as ApiError.
 *  - All JSON keys are camelCase. QUERY PARAMETERS ARE snake_case (e.g. min_price, quantity_kg, unread_only).
 *  - Money in responses is rupees (number); the backend works in paise internally. Never send amounts to payments.
 *  - Auth: `Authorization: Bearer <accessToken>`; refresh tokens rotate; reuse of an old one kills the session family.
 *
 * [FE PATCH] This copy differs from the backend handoff in ONE place: uploadToS3 uses XHR for upload progress (see PATCHES.md).
 */
import type * as T from './generated/types.gen';

export type * from './generated/types.gen';

// ───────────────────────────────────────────── errors
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: { field?: string; message: string }[] = [],
    public requestId: string | null = null,
    public retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  get isAuth() { return this.status === 401; }
  get isForbidden() { return this.status === 403; }
  get isConflict() { return this.status === 409; }
  get isValidation() { return this.status === 422; }
  get isRateLimited() { return this.status === 429; }
  /** field -> message map for form libraries (react-hook-form setError). */
  fieldErrors(): Record<string, string> {
    return Object.fromEntries(this.details.filter((d) => d.field).map((d) => [d.field as string, d.message]));
  }
}

// ───────────────────────────────────────────── token storage
export interface Tokens { accessToken: string; refreshToken: string; expiresAt: number /* epoch ms */ }
export interface TokenStorage {
  get(): Tokens | null;
  set(t: Tokens | null): void;
}
export class MemoryTokenStorage implements TokenStorage {
  private t: Tokens | null = null;
  get() { return this.t; }
  set(t: Tokens | null) { this.t = t; }
}
/** Persists across reloads. For stricter security keep tokens in httpOnly cookies behind a Next.js BFF instead. */
export class LocalTokenStorage implements TokenStorage {
  constructor(private key = 'emandi.tokens') {}
  get(): Tokens | null {
    try { const v = localStorage.getItem(this.key); return v ? (JSON.parse(v) as Tokens) : null; } catch { return null; }
  }
  set(t: Tokens | null) {
    try { t ? localStorage.setItem(this.key, JSON.stringify(t)) : localStorage.removeItem(this.key); } catch { /* private mode */ }
  }
}

// ───────────────────────────────────────────── core
export interface ClientOptions {
  baseUrl: string;                       // e.g. https://api.example.com  (no trailing slash, no /api/v1)
  storage?: TokenStorage;
  /** Called when the session can no longer be refreshed -> redirect to /login. */
  onAuthLost?: () => void;
  fetchImpl?: typeof fetch;
  /** [FE PATCH] Injectable XHR factory (tests). Defaults to `new XMLHttpRequest()`. */
  xhrFactory?: () => XMLHttpRequest;
}

/** [FE PATCH] Options for direct-to-storage uploads (real byte-level progress needs XHR; fetch cannot report it). */
export interface UploadOptions {
  /** 0..100. Reaches 100 only after storage has accepted the file. */
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}
type Query = Record<string, string | number | boolean | null | undefined>;
interface Req { query?: Query; body?: unknown; form?: FormData; idempotencyKey?: string; auth?: boolean; signal?: AbortSignal }
export interface Paged<I> { items: I[]; nextCursor: string | null }

export const newIdempotencyKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export class EMandiClient {
  private storage: TokenStorage;
  private refreshing: Promise<'ok' | 'lost' | 'transient'> | null = null;
  constructor(private opts: ClientOptions) { this.storage = opts.storage ?? new MemoryTokenStorage(); }

  private f = (...a: Parameters<typeof fetch>) => (this.opts.fetchImpl ?? fetch)(...a);
  private url(path: string, q?: Query) {
    const u = new URL(`${this.opts.baseUrl}/api/v1${path}`);
    for (const [k, v] of Object.entries(q ?? {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    return u.toString();
  }

  get accessToken() { return this.storage.get()?.accessToken ?? null; }
  isSignedIn() { return this.storage.get() !== null; }
  private save(r: T.TokenResponse) {
    this.storage.set({ accessToken: r.accessToken, refreshToken: r.refreshToken, expiresAt: Date.now() + r.expiresIn * 1000 });
  }

  private async raise(res: Response): Promise<never> {
    let body: any = null;
    try { body = await res.json(); } catch { /* non-JSON */ }
    const e = body?.error;
    const ra = res.headers.get('Retry-After');
    throw new ApiError(res.status, e?.code ?? 'http_error', e?.message ?? res.statusText, e?.details ?? [], e?.requestId ?? null, ra ? Number(ra) : null);
  }

  /** Single-flight refresh: concurrent 401s share one /auth/refresh call (refresh tokens are single-use). */
  private refresh(): Promise<'ok' | 'lost' | 'transient'> {
    if (!this.refreshing) {
      this.refreshing = (async (): Promise<'ok' | 'lost' | 'transient'> => {
        const t = this.storage.get();
        if (!t) return 'lost';
        try {
          const res = await this.f(this.url('/auth/refresh'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: t.refreshToken }),
          });
          // [FE PATCH] Only a definite "this refresh token is not valid" answer ends the session. A 5xx, 429 or a dropped
          // connection must NOT sign the user out: the refresh token is still good and the next attempt can succeed.
          if (!res.ok) return res.status === 400 || res.status === 401 || res.status === 403 ? 'lost' : 'transient';
          this.save((await res.json()).data as T.TokenResponse);
          return 'ok';
        } catch { return 'transient'; }
      })().finally(() => { this.refreshing = null; });
    }
    return this.refreshing;
  }

  async request<D = unknown>(method: string, path: string, r: Req = {}): Promise<{ data: D; meta: Record<string, unknown> | null; res: Response }> {
    const attempt = async () => {
      const headers: Record<string, string> = {};
      if (r.auth !== false && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
      if (r.idempotencyKey) headers['Idempotency-Key'] = r.idempotencyKey;
      let body: BodyInit | undefined;
      if (r.form) body = r.form; else if (r.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(r.body); }
      return this.f(this.url(path, r.query), { method, headers, body, signal: r.signal });
    };
    let res = await attempt();
    if (res.status === 401 && r.auth !== false && this.storage.get()) {
      const outcome = await this.refresh();
      if (outcome === 'ok') res = await attempt();
      else if (outcome === 'lost') { this.storage.set(null); this.opts.onAuthLost?.(); }
      else throw new ApiError(503, 'session_refresh_unavailable', 'Could not refresh your session right now. Please try again.', [], null, null); // [FE PATCH]
    }
    if (!res.ok) await this.raise(res);
    if (res.status === 204) return { data: undefined as D, meta: null, res };
    const json = await res.json();
    return { data: json.data as D, meta: json.meta ?? null, res };
  }
  private async d<D>(method: string, path: string, r?: Req) { return (await this.request<D>(method, path, r)).data; }

  // ───────────────────────────────────────────── auth
  auth = {
    register: async (b: T.RegisterRequest) => { const r = await this.d<T.TokenResponse>('POST', '/auth/register', { body: b, auth: false }); this.save(r); return r; },
    login: async (b: T.LoginRequest) => { const r = await this.d<T.TokenResponse>('POST', '/auth/login', { body: b, auth: false }); this.save(r); return r; },
    /** Step 1 of phone login. Show the code input and a countdown from `expiresIn`. */
    otpRequest: (phone: string) => this.d<T.OtpChallengeOut>('POST', '/auth/otp/request', { body: { phone }, auth: false }),
    /** Step 2. `role`/`fullName` are only used if this phone number creates a NEW account. */
    otpVerify: async (b: T.OtpVerifyRequest) => { const r = await this.d<T.TokenResponse>('POST', '/auth/otp/verify', { body: b, auth: false }); this.save(r); return r; },
    /** `credential` = the Google Identity Services ID token (JWT) from the One Tap / Sign-in button callback. */
    /** Supabase Auth -> app session. 409 `role_required` means: ask FARMER/BUYER, then call again with `role`. */
    bootstrap: async (accessToken: string, extra: { role?: 'FARMER' | 'BUYER'; fullName?: string } = {}) => {
      const r = await this.d<T.TokenResponse>('POST', '/auth/session/bootstrap', { body: { accessToken, ...extra }, auth: false }); this.save(r); return r;
    },
    config: () => this.d<{ authProvider: 'local' | 'supabase'; googleEnabled: boolean }>('GET', '/auth/config', { auth: false }),
    google: async (credential: string, role: 'FARMER' | 'BUYER' = 'BUYER') => {
      const r = await this.d<T.TokenResponse>('POST', '/auth/google', { body: { credential, role }, auth: false }); this.save(r); return r;
    },
    logout: async () => { const t = this.storage.get(); this.storage.set(null); if (t) await this.d('POST', '/auth/logout', { body: { refreshToken: t.refreshToken }, auth: false }).catch(() => undefined); },
    logoutAll: async () => { await this.d('POST', '/auth/logout-all'); this.storage.set(null); },
    me: () => this.d<T.UserOut>('GET', '/auth/me'),
    demoAccounts: () => this.d<T.DemoAccountOut[]>('GET', '/auth/demo', { auth: false }),
    demoLogin: async (kind: 'farmer' | 'buyer' | 'admin') => { const r = await this.d<T.TokenResponse>('POST', `/auth/demo/${kind}`, { auth: false }); this.save(r); return r; },
  };
  users = {
    me: () => this.d<T.UserOut>('GET', '/users/me'),
    updateProfile: (b: T.ProfileUpdate) => this.d<T.UserOut>('PATCH', '/users/me/profile', { body: b }),
  };

  // ───────────────────────────────────────────── uploads (shared two-step flow)
  /**
   * POST the file straight to S3 with the presigned fields. Fields MUST precede `file`; do NOT send our Authorization header to S3.
   * [FE PATCH] Implemented with XMLHttpRequest (not fetch) so callers get real upload progress. Same wire format as before.
   */
  uploadToS3(target: { url: string; fields: Record<string, string>; method?: string; headers?: Record<string, string> }, file: Blob, opts: UploadOptions = {}): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (opts.signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
      const xhr = this.opts.xhrFactory ? this.opts.xhrFactory() : new XMLHttpRequest();
      // Supabase Storage signed uploads are a raw PUT of the file with the given headers (no multipart fields).
      const isPut = (target.method ?? 'POST').toUpperCase() === 'PUT';
      const fd = new FormData();
      if (!isPut) {
        for (const [k, v] of Object.entries(target.fields)) fd.append(k, v);
        fd.append('file', file);
      }

      const onAbort = () => { xhr.abort(); reject(new DOMException('Aborted', 'AbortError')); };
      const cleanup = () => opts.signal?.removeEventListener('abort', onAbort);
      opts.signal?.addEventListener('abort', onAbort, { once: true });

      xhr.open(isPut ? 'PUT' : 'POST', target.url);          // no Authorization header, ever
      if (isPut) for (const [k, v] of Object.entries(target.headers ?? {})) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) opts.onProgress?.(Math.min(99, Math.round((e.loaded / e.total) * 100)));
      };
      xhr.onload = () => {
        cleanup();
        if (xhr.status >= 200 && xhr.status < 300) { opts.onProgress?.(100); resolve(); }
        else reject(new ApiError(xhr.status, 'upload_failed', 'Upload to storage failed'));
      };
      xhr.onerror = () => { cleanup(); reject(new ApiError(0, 'network_error', 'Upload failed. Check your connection and try again.')); };
      xhr.ontimeout = () => { cleanup(); reject(new ApiError(0, 'network_error', 'Upload timed out. Try again.')); };
      xhr.send(isPut ? file : fd);
    });
  }

  images = {
    /** init -> S3 -> confirm. Returns the confirmed image. */
    upload: async (listingId: string, file: File, opts: { replaceImageId?: string } & UploadOptions = {}) => {
      const init = await this.d<T.UploadInitResponse>('POST', '/images/init', { body: { listingId, filename: file.name, contentType: file.type, sizeBytes: file.size, replaceImageId: opts.replaceImageId } });
      await this.uploadToS3(init, file, { onProgress: opts.onProgress, signal: opts.signal });
      return this.d<T.ImageOut>('POST', '/images/confirm', { body: { uploadToken: init.uploadToken } });
    },
    list: (listingId: string) => this.d<T.ImageOut[]>('GET', `/images/listing/${listingId}`),
    setPrimary: (imageId: string) => this.d<T.ImageOut>('POST', `/images/${imageId}/primary`),
    remove: (imageId: string) => this.d<void>('DELETE', `/images/${imageId}`),
    uploadAvatar: async (file: File, opts: UploadOptions = {}) => {
      const init = await this.d<T.UploadInitResponse>('POST', '/images/profile/init', { body: { filename: file.name, contentType: file.type, sizeBytes: file.size } });
      await this.uploadToS3(init, file, opts);
      return this.d<T.AvatarOut>('POST', '/images/profile/confirm', { body: { uploadToken: init.uploadToken } });
    },
  };

  documents = {
    /** PDF quality certificates. Result is PENDING_REVIEW until an admin verifies it. */
    upload: async (listingId: string, file: File, meta: { docType?: T.DocumentType; title?: string } & UploadOptions = {}) => {
      const init = await this.d<T.UploadInitResponse>('POST', '/documents/init', {
        body: { listingId, filename: file.name, contentType: 'application/pdf', sizeBytes: file.size, docType: meta.docType ?? 'QUALITY_CERTIFICATE', title: meta.title ?? 'Quality certificate' } });
      await this.uploadToS3(init, file, { onProgress: meta.onProgress, signal: meta.signal });
      return this.d<T.DocumentOut>('POST', '/documents/confirm', { body: { uploadToken: init.uploadToken } });
    },
    list: (listingId: string) => this.d<T.DocumentOut[]>('GET', `/documents/listing/${listingId}`),
    remove: (id: string) => this.d<void>('DELETE', `/documents/${id}`),
    // admin
    queue: (q: { status?: T.DocumentStatus; cursor?: string; limit?: number } = {}) => this.d<T.DocumentPage>('GET', '/documents/admin/queue', { query: q }),
    verify: (id: string) => this.d<T.DocumentOut>('POST', `/documents/${id}/verify`),
    reject: (id: string, reason: string) => this.d<T.DocumentOut>('POST', `/documents/${id}/reject`, { body: { reason } }),
  };

  // ───────────────────────────────────────────── listings / grading / pricing
  listings = {
    create: (b: T.ListingCreate) => this.d<T.ListingOut>('POST', '/listings', { body: b }),
    browse: (q: { crop?: string; category?: T.CropCategory; location?: string; min_price?: number; max_price?: number; min_grade?: T.Grade; min_quantity_kg?: number; status?: T.ListingStatus; cursor?: string; limit?: number } = {}) =>
      this.d<T.ListingPage>('GET', '/listings', { query: q }),
    mine: (q: { status?: T.ListingStatus; cursor?: string; limit?: number } = {}) => this.d<T.ListingPage>('GET', '/listings/mine', { query: q }),
    get: (id: string) => this.d<T.ListingOut>('GET', `/listings/${id}`),
    update: (id: string, b: T.ListingUpdate) => this.d<T.ListingOut>('PATCH', `/listings/${id}`, { body: b }),
    archive: (id: string) => this.d<T.ListingOut>('POST', `/listings/${id}/archive`),
    /** PREFER grading.start(): it returns the jobId. (/listings/{id}/submit moves to ANALYZING but returns no job id.) */
    submit: (id: string) => this.d<T.ListingOut>('POST', `/listings/${id}/submit`),
    inventory: () => this.d<T.InventoryItemOut[]>('GET', '/inventory'),
    adjustQuantity: (id: string, b: T.InventoryAdjust) => this.d<T.InventoryItemOut>('PATCH', `/inventory/${id}`, { body: b }),
  };
  grading = {
    /** Moves the listing DRAFT/REVIEW_REQUIRED -> ANALYZING and returns { jobId } (202). Then poll job(). */
    start: (listingId: string) => this.d<T.JobAccepted>('POST', '/grading', { body: { listingId } }),
    job: (jobId: string) => this.d<T.GradingJobOut>('GET', `/grading/jobs/${jobId}`),
    latestResult: (listingId: string) => this.d<T.GradingResultOut>('GET', `/grading/listings/${listingId}`),
    /** Poll until a terminal status. Backoff 1.5s -> 5s. Terminal: COMPLETED | FAILED | REVIEW_REQUIRED. */
    waitForJob: async (jobId: string, o: { timeoutMs?: number; onUpdate?: (j: T.GradingJobOut) => void; signal?: AbortSignal } = {}) => {
      const t0 = Date.now(); let delay = 1500;
      for (;;) {
        const j = await this.grading.job(jobId); o.onUpdate?.(j);
        if (['COMPLETED', 'FAILED', 'REVIEW_REQUIRED'].includes(j.status)) return j;
        if (Date.now() - t0 > (o.timeoutMs ?? 120_000) || o.signal?.aborted) return j;
        await new Promise((r) => setTimeout(r, delay)); delay = Math.min(delay * 1.4, 5000);
      }
    },
    // admin
    reviewQueue: () => this.d<T.ReviewQueueItem[]>('GET', '/grading/reviews'),
    review: (listingId: string, b: T.ReviewRequest) => this.d<T.ListingOut>('POST', `/grading/listings/${listingId}/review`, { body: b }),
  };
  pricing = {
    forListing: (listingId: string) => this.d<T.PricingResultOut>('GET', `/pricing/listings/${listingId}`),
    refresh: (listingId: string) => this.d<T.JobAccepted>('POST', `/pricing/listings/${listingId}/refresh`),
    job: (jobId: string) => this.d<T.JobStatusOut>('GET', `/pricing/jobs/${jobId}`),
  };
  market = {
    prices: (q: { crop?: string; location?: string; days?: number; limit?: number } = {}) => this.d<T.MarketReportOut[]>('GET', '/market/prices', { query: q }),
    latest: (crop: string, location?: string) => this.d<T.MarketReportOut>('GET', '/market/latest', { query: { crop, location } }),
    search: (q: string, o: { k?: number; crop?: string; location?: string } = {}) => this.d<T.MarketSearchOut>('GET', '/market/search', { query: { q, ...o } }),
    priceRecommendation: (q: { crop: string; location?: string; grade?: T.Grade; quantity_kg?: number }) => this.d<T.PricingOut>('GET', '/market/price-recommendation', { query: q }),
  };

  // ───────────────────────────────────────────── buyer: requirements & matching
  requirements = {
    create: (b: T.RequirementCreate) => this.d<T.RequirementOut>('POST', '/requirements', { body: b }),
    list: () => this.d<T.RequirementOut[]>('GET', '/requirements'),
    get: (id: string) => this.d<T.RequirementOut>('GET', `/requirements/${id}`),
    rematch: (id: string) => this.d<T.RequirementOut>('POST', `/requirements/${id}/rematch`),
    cancel: (id: string) => this.d<T.RequirementOut>('POST', `/requirements/${id}/cancel`),
  };
  matching = {
    forRequirement: (requirementId: string) => this.d<T.MatchSetOut>('GET', `/matching/requirements/${requirementId}`),
    dismiss: (matchId: string) => this.d<void>('POST', `/matching/${matchId}/dismiss`),
    job: (jobId: string) => this.d<T.MatchingJobOut>('GET', `/matching/jobs/${jobId}`),
  };

  // ───────────────────────────────────────────── orders & payments
  orders = {
    /** Pass ONE idempotency key per checkout attempt and REUSE it on retries/double-clicks. Never send prices. */
    create: async (b: T.OrderCreate, idempotencyKey: string) => {
      const { data, res } = await this.request<T.OrderOut>('POST', '/orders', { body: b, idempotencyKey });
      return { order: data, replayed: res.headers.get('Idempotency-Replayed') === 'true' };
    },
    list: (q: { status?: T.OrderStatus; cursor?: string; limit?: number } = {}) => this.d<T.OrderPage>('GET', '/orders', { query: q }),
    get: (id: string) => this.d<T.OrderOut>('GET', `/orders/${id}`),
    cancel: (id: string, reason?: string) => this.d<T.OrderOut>('POST', `/orders/${id}/cancel`, { body: reason ? { reason } : undefined }),
    confirm: (id: string) => this.d<T.OrderOut>('POST', `/orders/${id}/confirm`),                    // farmer
    startFulfillment: (id: string) => this.d<T.OrderOut>('POST', `/orders/${id}/start-fulfillment`), // farmer
    complete: (id: string) => this.d<T.OrderOut>('POST', `/orders/${id}/complete`),                  // buyer
  };
  payments = {
    /** Buyer only. Idempotency-Key REQUIRED. Amount is server-computed. Returns `checkout` for opening the provider UI. */
    create: async (orderId: string, idempotencyKey: string) => {
      const { data, res } = await this.request<T.PaymentOut>('POST', '/payments', { body: { orderId }, idempotencyKey });
      return { payment: data, replayed: res.headers.get('Idempotency-Replayed') === 'true' };
    },
    get: (id: string) => this.d<T.PaymentOut>('GET', `/payments/${id}`),
    forOrder: (orderId: string) => this.d<T.PaymentOut[]>('GET', `/payments/order/${orderId}`),
    /** DEMO_MODE + mock provider only (404 otherwise). */
    simulate: (id: string, outcome: 'success' | 'failure') => this.d<T.PaymentOut>('POST', `/payments/${id}/simulate`, { body: { outcome } }),
    /** Poll until the webhook has landed (status leaves CREATED/PENDING). */
    waitForSettled: async (id: string, timeoutMs = 60_000) => {
      const t0 = Date.now();
      for (;;) {
        const p = await this.payments.get(id);
        if (!['CREATED', 'PENDING'].includes(p.status) || Date.now() - t0 > timeoutMs) return p;
        await new Promise((r) => setTimeout(r, 2000));
      }
    },
    refund: (id: string, b: T.RefundCreate) => this.d<T.PaymentOut>('POST', `/payments/${id}/refunds`, { body: b }), // admin
  };

  // ───────────────────────────────────────────── disputes
  disputes = {
    create: (b: T.DisputeCreate) => this.d<T.DisputeOut>('POST', '/disputes', { body: b }),
    list: (q: { status?: T.DisputeStatus; cursor?: string; limit?: number } = {}) => this.d<T.DisputePage>('GET', '/disputes', { query: q }),
    get: (id: string) => this.d<T.DisputeOut>('GET', `/disputes/${id}`),
    addEvidence: (id: string, note: string) => this.d<T.DisputeOut>('POST', `/disputes/${id}/evidence`, { body: { note } }),
    // admin
    review: (id: string) => this.d<T.DisputeOut>('POST', `/disputes/${id}/review`),
    requestEvidence: (id: string, b: T.EvidenceRequestIn) => this.d<T.DisputeOut>('POST', `/disputes/${id}/request-evidence`, { body: b }),
    resolve: (id: string, b: T.ResolveIn) => this.d<T.DisputeOut>('POST', `/disputes/${id}/resolve`, { body: b }),
    refund: (id: string, b: T.DisputeRefundIn = {}) => this.d<T.DisputeOut>('POST', `/disputes/${id}/refund`, { body: b }),
    close: (id: string) => this.d<T.DisputeOut>('POST', `/disputes/${id}/close`),
  };

  // ───────────────────────────────────────────── notifications (+ SSE)
  notifications = {
    list: (q: { unread_only?: boolean; cursor?: string; limit?: number } = {}) => this.d<T.NotificationPage>('GET', '/notifications', { query: q }),
    unreadCount: () => this.d<T.UnreadCount>('GET', '/notifications/unread-count'),
    markRead: (id: string) => this.d<void>('POST', `/notifications/${id}/read`),
    markAllRead: () => this.d<T.MarkedRead>('POST', '/notifications/read-all'),
    /**
     * Live stream. EventSource cannot send Authorization headers, so this uses fetch + a stream reader.
     * Reconnects automatically (the server closes every ~5 min) and resumes via Last-Event-ID.
     * Returns a `stop()` function. Call it on logout / unmount.
     */
    subscribe: (onNotification: (n: T.NotificationOut) => void, o: { onStatus?: (s: 'connecting' | 'open' | 'closed') => void } = {}) => {
      const ctl = new AbortController();
      let lastId: string | null = null; let retryMs = 3000; let stopped = false;
      const loop = async () => {
        while (!stopped) {
          try {
            o.onStatus?.('connecting');
            const headers: Record<string, string> = { Accept: 'text/event-stream' };
            if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
            if (lastId) headers['Last-Event-ID'] = lastId;
            const res = await this.f(this.url('/notifications/stream'), { headers, signal: ctl.signal });
            if (res.status === 401) { if (!(await this.refresh())) { this.opts.onAuthLost?.(); return; } continue; }
            if (res.status === 429) { await new Promise((r) => setTimeout(r, 10_000)); continue; } // too many open streams
            if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`);
            o.onStatus?.('open');
            const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
            let buf = '';
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += value;
              let i: number;
              while ((i = buf.indexOf('\n\n')) >= 0) {
                const block = buf.slice(0, i); buf = buf.slice(i + 2);
                let id: string | null = null; let ev = 'message'; const data: string[] = [];
                for (const line of block.split('\n')) {
                  if (line.startsWith('retry:')) retryMs = Number(line.slice(6).trim()) || retryMs;
                  else if (line.startsWith('id:')) id = line.slice(3).trim();
                  else if (line.startsWith('event:')) ev = line.slice(6).trim();
                  else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
                }
                if (ev === 'notification' && data.length) { if (id) lastId = id; onNotification(JSON.parse(data.join('\n')) as T.NotificationOut); }
              }
            }
          } catch (e) { if (stopped) return; }
          o.onStatus?.('closed');
          await new Promise((r) => setTimeout(r, retryMs));
        }
      };
      void loop();
      return () => { stopped = true; ctl.abort(); o.onStatus?.('closed'); };
    },
  };

  // ───────────────────────────────────────────── voice
  voice = {
    ask: (b: T.VoiceTextIn) => this.d<T.VoiceAnswerOut>('POST', '/voice/query', { body: b }),
    askAudio: (audio: Blob, o: { language?: 'en' | 'hi' | 'kn'; sessionId?: string; speak?: boolean } = {}) => {
      const fd = new FormData(); fd.append('audio', audio, 'question.webm');
      if (o.language) fd.append('language', o.language); if (o.sessionId) fd.append('session_id', o.sessionId); if (o.speak) fd.append('speak', 'true');
      return this.d<T.VoiceAnswerOut>('POST', '/voice/audio', { form: fd });
    },
    session: (id: string) => this.d<T.VoiceSessionOut>('GET', `/voice/sessions/${id}`),
    clear: (id: string) => this.d<void>('DELETE', `/voice/sessions/${id}`),
  };

  // ───────────────────────────────────────────── analytics (admin)
  analytics = {
    overview: (q: { days?: number; refresh?: boolean } = {}) => this.d<T.OverviewOut>('GET', '/analytics/overview', { query: q }),
    timeseries: (metric: string, days?: number) => this.d<T.TimeseriesOut>('GET', '/analytics/timeseries', { query: { metric, days } }),
    topCrops: (q: { days?: number; limit?: number } = {}) => this.d<T.TopCropsOut>('GET', '/analytics/top-crops', { query: q }),
  };
}
