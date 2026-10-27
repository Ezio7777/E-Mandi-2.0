# Live backend integration: architecture rules

Status: **Stage 0 complete**; **Stage 1 (Auth & JWT) in this drop**. Later stages migrate one API area at a time.

## The two worlds

| | Offline demo (recruiter showcase + guided tour) | Live backend |
|---|---|---|
| Entered by | a **demo build** (no `NEXT_PUBLIC_API_URL`, or `NEXT_PUBLIC_DEMO_MODE=true`), **or the user pressing any "Try demo" button**, even on a build that has a live backend configured | everything else |
| Data | `src/lib/demo/*`, answered inside the browser | backend via `src/lib/api/emandi/emandi-client.ts` |
| Network | **none, ever**: no probe, no health check, no sockets, live client never imported | all of it, through the one client |
| Tour | runs here only (launcher hidden outside a demo; safety net resets a stray tour) | never launchable over live data |

**Demo buttons are ALWAYS offline.** `authApi.demo` has no live branch; it switches the tab into an offline-demo session (a flag in
`sessionStorage`, set only by that click) and the in-browser handler answers. The backend's `/auth/demo/*` endpoints are never used.
The session is per tab: it survives reloads, ends on demo logout, when the user lands on `/login` or `/register`, or when the tab closes.
Starting a demo drops the tab's live tokens locally (no logout request: zero network).

`env.demoMode` is a getter: `isDemoBuild || offline-demo session`. The frozen tour files and legacy `uploads.ts` / `realtime-client.ts`
read it, so they behave correctly inside a demo session without edits. `env.isDemoBuild` is the build-time value only.

## How an API function is written (from Stage 1 on)

```ts
authApi.login = (email, password) => dual(
  () => api.post<AuthSessionDto>("/auth/login", { email, password }),   // demo branch: untouched demo contract
  async (c) => toUiSession(await c.auth.login({ email, password })),    // live branch: client + adapter
);
```
`dual()` (`src/lib/api/dual.ts`) runs only the demo branch when offline; otherwise it dynamically imports the live module, so offline builds never load it, and normalises every error to the app `ApiError`.

## Layout
- `lib/api/emandi/`: vendored backend client (+ `generated/` types & zod). One local patch: XHR upload progress, see `PATCHES.md`.
- `lib/api/emandi/token-storage.ts`: `SessionTokenStorage` (sessionStorage, per tab; never localStorage).
- `lib/api/live.ts`: constructs the one client; `toAppError`. Live-only; reachable only via `dual()`.
- `lib/api/adapters/`: pure backend-DTO to UI-DTO mappers. Lossy mappings keep the raw value under `live`.
- `lib/api/client.ts`: legacy demo request path. **Contains no fetch.** An un-migrated endpoint in a live build fails with `NOT_MIGRATED`.
- `lib/api/errors.ts`: the single `ApiError`.

## Mechanical guards (`src/architecture.test.ts`, `src/lib/api/offline-demo.isolation.test.ts`)
1. No raw `fetch`/XHR/WebSocket/EventSource outside the allowlist (the client, plus two legacy files retired in later stages).
2. `src/lib/demo/**` and `src/features/tour/**` never reference the live layer, API URL, or network.
3. The live module is only reachable through the dynamic import in `dual.ts`.
4. Tokens never use `localStorage`.
5. Protected demo/tour files match `tools/guard/protected.baseline.json`. Deliberate change: `UPDATE_PROTECTED=1 npx vitest run src/architecture.test.ts`.
6. Demo is always offline: backend demo endpoints are never referenced; `authApi.demo` has no `dual()`/live branch.
7. `TourLauncher` is only rendered behind `useOfflineDemo()`.
Behavioural proof: `src/lib/api/demo-entry.test.ts` (real `env`, spies on fetch/XHR/WebSocket/EventSource, live module sentinel).

## Known divergences still to resolve in their stages
- UI `Grade` is A|B|C; backend adds D. Adapter clamps D to C **and** records `live.rawGrade`; live components must show the raw grade.
- Backend pagination is cursor-based; the UI's `Paginated` (total/page) cannot be produced. Live lists use `LivePage` + infinite queries.
- `tools/mock-api` speaks the old contract and no longer exercises a live path. Replace with the real backend in `DEMO_MODE` (Stage 13).
