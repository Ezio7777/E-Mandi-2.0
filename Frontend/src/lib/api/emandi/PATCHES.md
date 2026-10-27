# Local patches to the backend-supplied client

`emandi-client.ts` and `generated/*` are copied from `frontend-handoff/client/`. Do not hand-edit `generated/*` (regenerate it).

Only deviation from upstream (search for `[FE PATCH]`):

1. `uploadToS3` uses `XMLHttpRequest` instead of `fetch` so uploads report real byte-level progress.
   - New `UploadOptions { onProgress?, signal? }`; threaded through `images.upload`, `images.uploadAvatar`, `documents.upload`.
   - New `ClientOptions.xhrFactory` (tests only).
   - Wire format is unchanged: presigned `fields` first, `file` last, no `Authorization` header.

When the backend team ships a new client, re-apply this patch (it is self-contained).
