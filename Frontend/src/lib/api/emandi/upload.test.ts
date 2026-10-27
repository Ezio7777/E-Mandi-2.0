import { describe, expect, it, vi } from "vitest";
import { ApiError, EMandiClient, MemoryTokenStorage } from "./emandi-client";

/** Minimal controllable XMLHttpRequest. */
class FakeXHR {
  static last: FakeXHR;
  method = ""; url = ""; headers: Record<string, string> = {}; body: FormData | null = null; aborted = false; status = 0;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null; onerror: (() => void) | null = null; ontimeout: (() => void) | null = null;
  constructor() { FakeXHR.last = this; }
  open(m: string, u: string) { this.method = m; this.url = u; }
  setRequestHeader(k: string, v: string) { this.headers[k] = v; }
  send(b: FormData) { this.body = b; }
  abort() { this.aborted = true; }
  progress(loaded: number, total: number) { this.upload.onprogress?.({ lengthComputable: true, loaded, total }); }
  finish(status: number) { this.status = status; this.onload?.(); }
}
const make = (fetchImpl?: typeof fetch) =>
  new EMandiClient({ baseUrl: "https://api.test", storage: new MemoryTokenStorage(), xhrFactory: () => new FakeXHR() as unknown as XMLHttpRequest, fetchImpl });
const target = { url: "https://bucket.s3.amazonaws.com/", fields: { key: "k/1.jpg", policy: "P", "x-amz-signature": "S" } };
const file = new File([new Uint8Array(100)], "a.jpg", { type: "image/jpeg" });

describe("uploadToS3 (XHR)", () => {
  it("POSTs presigned fields first and the file last, with NO Authorization header", async () => {
    const c = make();
    const p = c.uploadToS3(target, file);
    const x = FakeXHR.last;
    x.finish(204);
    await p;
    expect(x.method).toBe("POST");
    expect(x.url).toBe(target.url);
    expect(Object.keys(x.headers)).toEqual([]);
    expect([...(x.body as FormData).keys()]).toEqual(["key", "policy", "x-amz-signature", "file"]);
  });

  it("reports real byte progress (capped at 99) and 100 only after storage accepts", async () => {
    const seen: number[] = [];
    const p = make().uploadToS3(target, file, { onProgress: (n) => seen.push(n) });
    const x = FakeXHR.last;
    x.progress(25, 100); x.progress(100, 100);
    expect(seen).toEqual([25, 99]);
    x.finish(201);
    await p;
    expect(seen).toEqual([25, 99, 100]);
  });

  it("rejects with ApiError(status, upload_failed) on a non-2xx and ApiError(0) on a network error", async () => {
    const p1 = make().uploadToS3(target, file); FakeXHR.last.finish(403);
    await expect(p1).rejects.toMatchObject({ status: 403, code: "upload_failed" });
    const p2 = make().uploadToS3(target, file); FakeXHR.last.onerror?.();
    await expect(p2).rejects.toBeInstanceOf(ApiError);
    await expect(p2).rejects.toMatchObject({ status: 0, code: "network_error" });
  });

  it("aborts via AbortSignal", async () => {
    const ctl = new AbortController();
    const p = make().uploadToS3(target, file, { signal: ctl.signal });
    ctl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeXHR.last.aborted).toBe(true);
    await expect(make().uploadToS3(target, file, { signal: ctl.signal })).rejects.toMatchObject({ name: "AbortError" }); // already aborted
  });
});

describe("images.upload", () => {
  it("init (authorised API call) -> XHR to S3 (no auth) -> confirm, forwarding progress", async () => {
    const calls: { url: string; body?: unknown; auth?: string }[] = [];
    const fetchImpl = vi.fn(async (u: RequestInfo | URL, init?: RequestInit) => {
      const url = String(u);
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
      const data = url.endsWith("/images/init")
        ? { uploadToken: "tok", url: target.url, fields: target.fields, objectKey: "k", expiresIn: 300, maxBytes: 5_000_000 }
        : { id: "img1", url: "https://cdn/x.jpg", contentType: "image/jpeg", sizeBytes: 100, width: 800, height: 600, isPrimary: true };
      return new Response(JSON.stringify({ data, meta: null }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    const storage = new MemoryTokenStorage(); storage.set({ accessToken: "AT", refreshToken: "RT", expiresAt: Date.now() + 1e6 });
    let inst: FakeXHR | undefined;
    const c = new EMandiClient({ baseUrl: "https://api.test", storage, fetchImpl, xhrFactory: () => (inst = new FakeXHR()) as unknown as XMLHttpRequest });
    const seen: number[] = [];
    const p = c.images.upload("L1", file, { onProgress: (n) => seen.push(n) });
    await vi.waitFor(() => expect(inst?.body).toBeTruthy());
    inst?.progress(50, 100); inst?.finish(204);
    await expect(p).resolves.toMatchObject({ id: "img1" });
    expect(calls.map((c) => c.url)).toEqual(["https://api.test/api/v1/images/init", "https://api.test/api/v1/images/confirm"]);
    expect(calls[0]).toMatchObject({ auth: "Bearer AT", body: { listingId: "L1", filename: "a.jpg", contentType: "image/jpeg", sizeBytes: 100 } });
    expect(calls[1]?.body).toEqual({ uploadToken: "tok" });
    expect(Object.keys(inst?.headers ?? { x: 1 })).toEqual([]);
    expect(seen).toEqual([50, 100]);
  });
});
