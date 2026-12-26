"""Phase 2: Supabase Auth bootstrap -> the app's own session. Identity verification is faked (unit-tested separately)."""
import uuid

import pytest
from app.core.config import get_settings
from app.core.dependencies import get_supabase_verifier
from app.core.errors import UnauthorizedError
from app.integrations.supabase.auth import SupabaseIdentity
from app.models.user import User
from sqlalchemy import select

from tests.integration.conftest import bearer, register

A = "/api/v1/auth"
BODY = {"accessToken": "t" * 40}


class FakeSupabase:
    def __init__(self) -> None:
        self.identity: SupabaseIdentity | None = None

    async def verify(self, access_token: str) -> SupabaseIdentity:
        if self.identity is None or access_token.startswith("bad"):
            raise UnauthorizedError("Invalid sign-in token")
        return self.identity


@pytest.fixture
def sb(app_ctx, monkeypatch):
    monkeypatch.setattr(get_settings(), "AUTH_PROVIDER", "supabase")
    fake = FakeSupabase()
    app_ctx.dependency_overrides[get_supabase_verifier] = lambda: fake
    return fake


def ident(email="sb@example.com", uid=None, verified=True, provider="email", name="Sb User") -> SupabaseIdentity:
    return SupabaseIdentity(uid or uuid.uuid4(), email, verified, name, provider)


async def test_disabled_unless_auth_provider_is_supabase(app_ctx, client):
    assert (await client.post(f"{A}/session/bootstrap", json=BODY)).status_code == 404
    assert (await client.get(f"{A}/config")).json()["data"]["auth_provider"] == "local"


async def test_new_identity_needs_a_role_then_gets_an_app_session(sb, client, db):
    sb.identity = ident()
    r = await client.post(f"{A}/session/bootstrap", json=BODY)
    assert r.status_code == 409 and r.json()["error"]["code"] == "role_required"
    assert (await db.scalars(select(User))).first() is None  # nothing persisted before the role is chosen
    r = await client.post(f"{A}/session/bootstrap", json={**BODY, "role": "FARMER"})
    d = r.json()["data"]
    assert r.status_code == 200 and d["user"]["role"] == "FARMER" and d["refresh_token"]
    me = await client.get(f"{A}/me", headers={"Authorization": f"Bearer {d['access_token']}"})
    assert me.json()["data"]["email"] == "sb@example.com"
    u = (await db.scalars(select(User))).one()
    assert u.auth_user_id == sb.identity.user_id and u.email_verified and u.password_hash is None
    rf = await client.post(f"{A}/refresh", json={"refreshToken": d["refresh_token"]})  # normal rotation keeps working
    assert rf.status_code == 200


async def test_existing_identity_ignores_requested_role_and_admin_is_rejected(sb, client):
    sb.identity = ident()
    await client.post(f"{A}/session/bootstrap", json={**BODY, "role": "FARMER"})
    r = await client.post(f"{A}/session/bootstrap", json={**BODY, "role": "BUYER"})
    assert r.json()["data"]["user"]["role"] == "FARMER"
    assert (await client.post(f"{A}/session/bootstrap", json={**BODY, "role": "ADMIN"})).status_code == 422


async def test_bad_token_rejected(sb, client):
    sb.identity = ident()
    assert (await client.post(f"{A}/session/bootstrap", json={"accessToken": "bad" + "x" * 40})).status_code == 401


async def test_links_existing_local_account_by_verified_email_and_defeats_prehijack(sb, client, db):
    await register(client, email="victim@example.com", password="AttackerPass1")
    sb.identity = ident("victim@example.com")
    assert (await client.post(f"{A}/session/bootstrap", json=BODY)).status_code == 200
    u = (await db.scalars(select(User).where(User.email == "victim@example.com"))).one()
    await db.refresh(u)
    assert u.auth_user_id == sb.identity.user_id and u.password_hash is None and u.email_verified
    r = await client.post(f"{A}/login", json={"email": "victim@example.com", "password": "AttackerPass1"})
    assert r.status_code == 401


async def test_unverified_email_never_creates_or_links(sb, client):
    sb.identity = ident("x@example.com", verified=False)
    r = await client.post(f"{A}/session/bootstrap", json={**BODY, "role": "BUYER"})
    assert r.status_code == 401


async def test_email_linked_to_another_supabase_identity_conflicts(sb, client):
    sb.identity = ident("dup@example.com")
    await client.post(f"{A}/session/bootstrap", json={**BODY, "role": "BUYER"})
    sb.identity = ident("dup@example.com")  # a different Supabase user id, same email
    assert (await client.post(f"{A}/session/bootstrap", json=BODY)).status_code == 409


async def test_disabled_account_cannot_bootstrap(sb, client, db):
    sb.identity = ident()
    await client.post(f"{A}/session/bootstrap", json={**BODY, "role": "BUYER"})
    u = (await db.scalars(select(User))).one()
    u.is_active = False
    await db.commit()
    assert (await client.post(f"{A}/session/bootstrap", json=BODY)).status_code == 403


async def test_local_login_still_works_in_supabase_mode(sb, client):
    t = await register(client, email="local@example.com")
    assert (await client.get(f"{A}/me", headers=bearer(t))).status_code == 200
