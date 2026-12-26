"""Supabase Auth access-token verification.

Asymmetric signing keys (ES256/RS256/EdDSA) are verified against the project's JWKS endpoint; legacy HS256 projects fall back to
SUPABASE_JWT_SECRET. The algorithm is chosen from an allow-list per key source, never trusted from the token alone.
"""
import time
import uuid
from dataclasses import dataclass
from typing import Any, Protocol

import httpx
import jwt

from app.core.config import Settings
from app.core.errors import AppError, ProviderError, UnauthorizedError
from app.core.logging import get_logger

log = get_logger(__name__)
_ASYMMETRIC = ["ES256", "RS256", "EdDSA"]


class SupabaseAuthNotConfigured(AppError):
    status_code, code, message = 503, "supabase_auth_not_configured", "Supabase login is not configured"


@dataclass(frozen=True)
class SupabaseIdentity:
    user_id: uuid.UUID
    email: str
    email_verified: bool
    name: str | None
    provider: str  # "email", "google", ...


class SupabaseIdentityVerifier(Protocol):
    async def verify(self, access_token: str) -> SupabaseIdentity: ...


class SupabaseTokenVerifier:
    def __init__(self, settings: Settings, *, jwks_ttl: int = 600, http: httpx.AsyncClient | None = None) -> None:
        self.base = settings.SUPABASE_URL.rstrip("/")
        self.audience = settings.SUPABASE_JWT_AUDIENCE
        self.secret = settings.SUPABASE_JWT_SECRET.get_secret_value()
        self.issuer = f"{self.base}/auth/v1"
        self.jwks_ttl, self._http = jwks_ttl, http
        self._keys: dict[str, dict[str, Any]] = {}
        self._fetched_at = 0.0

    async def _refresh_keys(self) -> None:
        try:
            client = self._http or httpx.AsyncClient(timeout=5.0)
            try:
                r = await client.get(f"{self.issuer}/.well-known/jwks.json")
                r.raise_for_status()
            finally:
                if self._http is None:
                    await client.aclose()
            self._keys = {k["kid"]: k for k in r.json()["keys"] if "kid" in k}
            self._fetched_at = time.monotonic()
        except (httpx.HTTPError, KeyError, ValueError) as exc:
            log.error("supabase_jwks_fetch_failed", error_type=type(exc).__name__)
            raise ProviderError("Could not verify the sign-in right now") from exc

    async def _key_for(self, kid: str) -> Any:
        if not self._keys or time.monotonic() - self._fetched_at > self.jwks_ttl:
            await self._refresh_keys()
        if kid not in self._keys:  # key rotation: one forced refresh
            await self._refresh_keys()
        if kid not in self._keys:
            raise UnauthorizedError("Invalid sign-in token")
        return jwt.PyJWK.from_dict(self._keys[kid]).key

    async def verify(self, access_token: str) -> SupabaseIdentity:
        if not self.base:
            raise SupabaseAuthNotConfigured()
        try:
            header = jwt.get_unverified_header(access_token)
            alg = header.get("alg")
            if alg == "HS256":
                if not self.secret:
                    raise UnauthorizedError("Invalid sign-in token")
                key: Any = self.secret
            elif alg in _ASYMMETRIC and header.get("kid"):
                key = await self._key_for(header["kid"])
            else:
                raise UnauthorizedError("Invalid sign-in token")
            claims = jwt.decode(access_token, key, algorithms=[alg], audience=self.audience, issuer=self.issuer,
                                options={"require": ["exp", "sub", "iss", "aud"]}, leeway=10)
            user_id = uuid.UUID(claims["sub"])
        except (jwt.PyJWTError, ValueError) as exc:
            raise UnauthorizedError("Invalid sign-in token") from exc
        email = (claims.get("email") or "").strip().lower()
        if claims.get("is_anonymous") or not email:
            raise UnauthorizedError("A verified email is required")
        meta, app = claims.get("user_metadata") or {}, claims.get("app_metadata") or {}
        provider = str(app.get("provider") or "email")
        # Supabase only issues a session for an email/password user once the email is confirmed (when confirmation is on);
        # OAuth providers report verification in user_metadata.
        verified = bool(meta.get("email_verified")) or provider != "email"
        return SupabaseIdentity(user_id, email, verified, meta.get("full_name") or meta.get("name"), provider)
