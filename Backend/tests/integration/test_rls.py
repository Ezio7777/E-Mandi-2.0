"""Phase 1: every public table has row level security enabled (deny-all, no policies). Supabase exposes `public` over
PostgREST with the anon key, so a table without RLS would be world-readable. New tables must enable RLS in their migration."""
import uuid

import jwt
from sqlalchemy import text

from tests.integration.conftest import bearer, register
from tests.integration.test_images import I, farmer, mk_listing


async def test_every_public_table_has_rls_enabled_and_no_policies(db):
    rows = (await db.execute(text("""
        SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1"""))).scalars().all()
    assert rows == [], f"tables without RLS (enable it in their migration): {rows}"
    policies = (await db.execute(text("SELECT count(*) FROM pg_policies WHERE schemaname = 'public'"))).scalar_one()
    assert policies == 0  # deny-all: access is only through the API's owner connection


async def test_the_api_connection_still_reads_and_writes_with_rls_on(client):
    t = await register(client, email="rls@example.com")
    me = await client.get("/api/v1/users/me", headers=bearer(t))
    assert me.status_code == 200 and me.json()["data"]["email"] == "rls@example.com"


async def test_init_response_carries_method_and_headers_for_s3_and_supabase_style_targets(app_ctx, client, db):
    from app.integrations.aws.s3 import PresignedPost
    _, h, fid = await farmer(client)
    listing = await mk_listing(db, fid)
    body = {"listing_id": str(listing.id), "filename": "a.jpg", "content_type": "image/jpeg", "size_bytes": 1000}
    s3 = (await client.post(f"{I}/init", json=body, headers=h)).json()["data"]
    assert s3["method"] == "POST" and s3["headers"] == {}  # unchanged S3 behaviour (+ two additive fields)

    async def supabase_style(key, content_type, max_bytes, expires):
        return PresignedPost(url=f"https://x.supabase.co/storage/v1/object/upload/sign/b/{key}?token=T", fields={},
                             method="PUT", headers={"Content-Type": content_type})
    app_ctx.state.fake_storage.presign_post = supabase_style
    r = await client.post("/api/v1/uploads/init", json=body, headers=h)
    d = r.json()["data"]
    assert d["method"] == "PUT" and d["headers"] == {"Content-Type": "image/jpeg"} and d["fields"] == {} and "token=T" in d["upload_url"]
    key = jwt.decode(d["upload_token"], options={"verify_signature": False})["key"]
    assert key.startswith("e-mandi/listings/") and uuid.UUID(key.rsplit("/", 1)[-1].split(".")[0])  # server-generated key, unchanged format
