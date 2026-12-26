# Local patches to the backend-supplied client

`emandi-client.ts` and `generated/*` are copied from `frontend-handoff/client/`. Do not hand-edit `generated/*` (regenerate it).

Only deviation from upstream (search for `[FE PATCH]`):

1. `uploadToS3` uses `XMLHttpRequest` instead of `fetch` so uploads report real byte-level progress.
   - New `UploadOptions { onProgress?, signal? }`; threaded through `images.upload`, `images.uploadAvatar`, `documents.upload`.
   - New `ClientOptions.xhrFactory` (tests only).
   - Wire format is unchanged: presigned `fields` first, `file` last, no `Authorization` header.

2. Token refresh (`refresh()` / `request()`): only a 400/401/403 answer from `/auth/refresh` signs the user out. A 5xx, 429 or network error keeps the tokens and throws `session_refresh_unavailable` (503). Upstream cleared the session on any failure.
3. `market.latest` returns a single `MarketReportOut` (the backend returns one report, 404 when none), not an array.

When the backend team ships a new client, re-apply this patch (it is self-contained).

## uploadToS3: PUT targets (Supabase Storage)
`uploadToS3` accepts optional `method` / `headers` on the init response. `PUT` sends the raw file with the given headers
(Supabase signed upload URLs); the default (`POST`) is the unchanged S3 multipart form. Generated types are not edited:
the backend adds `method` and `headers` as additive fields.
