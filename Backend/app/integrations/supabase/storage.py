"""Supabase Storage driver (private bucket, service-role key, REST API). Same ObjectStorage contract as S3Storage.

Differences from S3 that the API layer must know about:
  * uploads are a signed `PUT` of the raw file (not a multipart POST with policy fields) => PresignedPost.method = "PUT"
    and `headers` carries the Content-Type. Supabase signs upload URLs for a fixed 2 hours (not configurable per call).
  * size limits cannot be baked into the signature. Set `file_size_limit` / `allowed_mime_types` on the bucket itself;
    the confirm step re-checks size, magic bytes and dimensions regardless of driver.
  * listing is folder-based, so list_keys walks "directories" (used only by the nightly orphan sweeper).
"""
import json
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote

import httpx

from app.core.config import Settings
from app.core.errors import ProviderError
from app.core.logging import get_logger
from app.integrations.aws.s3 import ObjectHead, PresignedPost

log = get_logger(__name__)
_PAGE = 100


def _path(key: str) -> str:
    return quote(key, safe="/")


def _parse_ts(value: Any) -> datetime:
    if isinstance(value, str):
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
        except ValueError:
            pass
    return datetime.now(UTC)


class SupabaseStorage:
    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None) -> None:
        if not settings.SUPABASE_URL:
            raise ValueError("SUPABASE_URL is required for the supabase storage driver")
        self.bucket = settings.SUPABASE_STORAGE_BUCKET
        self.base = f"{settings.SUPABASE_URL.rstrip('/')}/storage/v1"
        key = settings.SUPABASE_SERVICE_ROLE_KEY.get_secret_value()
        self._headers = {"Authorization": f"Bearer {key}", "apikey": key}
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(settings.AI_PROVIDER_TIMEOUT_SECONDS))

    async def _send(self, method: str, path: str, *, ok_404: bool = False, **kw: Any) -> httpx.Response | None:
        try:
            r = await self._client.request(method, f"{self.base}{path}", headers=self._headers, **kw)
        except httpx.HTTPError as exc:
            log.error("supabase_storage_unreachable", op=path.split("/")[1] if "/" in path else path, error_type=type(exc).__name__)
            raise ProviderError("Storage service error") from exc
        if r.status_code == 404 and ok_404:
            return None
        if r.status_code >= 400:
            # Supabase answers 400 (not 404) with a JSON statusCode "404" for a missing object in several endpoints.
            if ok_404 and _body_status(r) == 404:
                return None
            log.error("supabase_storage_error", status=r.status_code, path=path.split("?")[0][:80])
            raise ProviderError("Storage service error")
        return r

    def _absolute(self, relative_or_absolute: str) -> str:
        return relative_or_absolute if relative_or_absolute.startswith("http") else f"{self.base}{relative_or_absolute}"

    # ------------------------------------------------------------------ ObjectStorage
    async def presign_post(self, key: str, content_type: str, max_bytes: int, expires: int) -> PresignedPost:
        r = await self._send("POST", f"/object/upload/sign/{self.bucket}/{_path(key)}")
        assert r is not None
        data = _json(r)
        rel = data.get("url") or (f"/object/upload/sign/{self.bucket}/{_path(key)}?token={data['token']}" if data.get("token") else None)
        if not rel:
            raise ProviderError("Storage service error")
        return PresignedPost(url=self._absolute(rel), fields={}, method="PUT", headers={"Content-Type": content_type})

    async def presign_get(self, key: str, expires: int) -> str:
        r = await self._send("POST", f"/object/sign/{self.bucket}/{_path(key)}", json={"expiresIn": expires})
        assert r is not None
        rel = _json(r).get("signedURL") or _json(r).get("signedUrl")
        if not rel:
            raise ProviderError("Storage service error")
        return self._absolute(rel)

    async def head(self, key: str) -> ObjectHead | None:
        r = await self._send("GET", f"/object/info/{self.bucket}/{_path(key)}", ok_404=True)
        if r is None:
            return None
        j = _json(r)
        meta = j.get("metadata") or {}
        size = j.get("size") if j.get("size") is not None else meta.get("size")
        return ObjectHead(size=int(size or 0), content_type=j.get("content_type") or j.get("contentType") or meta.get("mimetype"))

    async def get_bytes(self, key: str, max_bytes: int) -> bytes:
        try:
            async with self._client.stream("GET", f"{self.base}/object/authenticated/{self.bucket}/{_path(key)}", headers=self._headers) as r:
                if r.status_code == 404 or (r.status_code == 400 and _body_status(r) == 404):
                    raise FileNotFoundError(key)
                if r.status_code >= 400:
                    log.error("supabase_storage_error", status=r.status_code, op="get")
                    raise ProviderError("Storage service error")
                buf = bytearray()
                async for chunk in r.aiter_bytes():
                    buf.extend(chunk)
                    if len(buf) > max_bytes:  # never hold more than the cap
                        raise ProviderError("Object exceeds allowed size")
                return bytes(buf)
        except httpx.HTTPError as exc:
            raise ProviderError("Storage service error") from exc

    async def delete(self, key: str) -> None:
        try:
            await self._send("DELETE", f"/object/{self.bucket}/{_path(key)}", ok_404=True)
        except ProviderError:
            log.warning("supabase_delete_failed", key=key)  # best-effort; the orphan sweeper cleans up

    async def list_keys(self, prefix: str, limit: int) -> list[tuple[str, datetime]]:
        """(key, last_modified) for up to `limit` objects whose key starts with `prefix` (walks folders breadth-first)."""
        out: list[tuple[str, datetime]] = []
        folder, _, _ = prefix.rpartition("/")
        queue = [folder]
        while queue and len(out) < limit:
            current = queue.pop(0)
            offset = 0
            while len(out) < limit:
                r = await self._send("POST", f"/object/list/{self.bucket}", json={
                    "prefix": current, "limit": _PAGE, "offset": offset, "sortBy": {"column": "name", "order": "asc"}})
                assert r is not None
                items = _json(r)
                for it in items:
                    full = f"{current}/{it['name']}" if current else it["name"]
                    if it.get("id") is None:  # a "folder"
                        queue.append(full)
                    elif full.startswith(prefix):
                        out.append((full, _parse_ts(it.get("updated_at") or it.get("created_at"))))
                        if len(out) >= limit:
                            break
                if len(items) < _PAGE:
                    break
                offset += _PAGE
        return out


def _json(r: httpx.Response) -> Any:
    """Decode the body as sent (the test suite patches Response.json to snake_case keys)."""
    return json.loads(r.content)


def _body_status(r: httpx.Response) -> int | None:
    try:
        return int(_json(r).get("statusCode"))
    except (ValueError, TypeError, AttributeError):
        return None
