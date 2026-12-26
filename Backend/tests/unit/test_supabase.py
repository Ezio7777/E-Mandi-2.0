"""Phase 1: Supabase connection options, production config rules, and the Supabase Storage driver (HTTP mocked)."""
import json as _json
import time
import uuid as _uuid

import httpx
import jwt
import pytest
import respx
from app.core.config import Settings
from app.core.db_url import build_connection, pooler_mode
from app.core.errors import ProviderError, UnauthorizedError
from app.integrations.aws.s3 import S3Storage
from app.integrations.storage import build_storage
from app.integrations.supabase.auth import SupabaseTokenVerifier
from app.integrations.supabase.storage import SupabaseStorage
from cryptography.hazmat.primitives.asymmetric import ec

REF = "abcdefgh"
TX = f"postgresql+asyncpg://postgres.{REF}:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"
SESSION = f"postgresql+asyncpg://postgres.{REF}:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"
DIRECT = f"postgresql+asyncpg://postgres:pw@db.{REF}.supabase.co:5432/postgres"
LOCAL = "postgresql+asyncpg://emandi:pw@localhost:5432/emandi"


def S(**kw) -> Settings:
    return Settings(ENVIRONMENT="test", JWT_SECRET="j" * 40, **kw)


# ----------------------------------------------------------------------------------------------- connection options
def test_plain_local_postgres_is_untouched():
    c = build_connection(S(DATABASE_URL=LOCAL))
    assert (c.mode, c.ssl, c.connect_args) == ("none", False, {})


def test_transaction_pooler_disables_prepared_statements_and_requires_ssl():
    c = build_connection(S(DATABASE_URL=TX))
    assert (c.mode, c.ssl) == ("transaction", True)
    a = c.connect_args
    assert a["ssl"] == "require" and a["statement_cache_size"] == 0 and a["prepared_statement_cache_size"] == 0
    assert a["prepared_statement_name_func"]() != a["prepared_statement_name_func"]()  # unique per statement


def test_session_pooler_and_direct_keep_normal_statement_handling():
    for url, mode in ((SESSION, "session"), (DIRECT, "none")):
        c = build_connection(S(DATABASE_URL=url))
        assert c.mode == mode and c.ssl is True and "statement_cache_size" not in c.connect_args


def test_migrations_prefer_the_direct_url_and_never_use_transaction_settings():
    s = S(DATABASE_URL=TX, DIRECT_DATABASE_URL=DIRECT)
    runtime, migrate = build_connection(s), build_connection(s, direct=True)
    assert runtime.mode == "transaction" and migrate.url == DIRECT and migrate.mode == "none"
    assert "statement_cache_size" not in migrate.connect_args
    assert build_connection(S(DATABASE_URL=TX), direct=True).url == TX  # no direct url configured: falls back


def test_explicit_overrides_win_over_auto_detection():
    assert pooler_mode(LOCAL, "transaction") == "transaction"
    assert build_connection(S(DATABASE_URL=DIRECT, DB_SSL="disable")).ssl is False
    assert build_connection(S(DATABASE_URL=LOCAL, DB_SSL="require")).connect_args["ssl"] == "require"


# ----------------------------------------------------------------------------------------------- production rules
PROD = {"ENVIRONMENT": "production", "JWT_SECRET": "j" * 40, "DATABASE_URL": TX, "DEMO_MODE": False, "FRONTEND_URL": "https://app.example.com",
        "CORS_ORIGINS": "https://app.example.com", "PAYMENT_PROVIDER": "razorpay", "PAYMENT_KEY_ID": "k", "PAYMENT_KEY_SECRET": "s",
        "PAYMENT_WEBHOOK_SECRET": "w", "SMS_PROVIDER": "sns"}


def test_production_supabase_storage_needs_https_url_and_service_key():
    ok = {**PROD, "STORAGE_DRIVER": "supabase", "SUPABASE_URL": f"https://{REF}.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "srv"}
    assert Settings(**ok).is_production
    for bad in ({"SUPABASE_URL": f"http://{REF}.supabase.co"}, {"SUPABASE_URL": ""}, {"SUPABASE_SERVICE_ROLE_KEY": ""}):
        with pytest.raises(ValueError):
            Settings(**{**ok, **bad})


def test_production_refuses_unencrypted_supabase_database():
    with pytest.raises(ValueError, match="DB_SSL"):
        Settings(**{**PROD, "DB_SSL": "disable"})
    assert Settings(**{**PROD, "DATABASE_URL": LOCAL.replace("localhost", "db.internal"), "DB_SSL": "disable"}).is_production


def test_factory_picks_the_driver():
    assert isinstance(build_storage(S(STORAGE_DRIVER="s3", AWS_S3_BUCKET="b", AWS_REGION="ap-south-1")), S3Storage)
    sb = build_storage(S(STORAGE_DRIVER="supabase", SUPABASE_URL=f"https://{REF}.supabase.co", SUPABASE_SERVICE_ROLE_KEY="srv"))
    assert isinstance(sb, SupabaseStorage)
    with pytest.raises(ValueError):
        SupabaseStorage(S(STORAGE_DRIVER="supabase"))


# ----------------------------------------------------------------------------------------------- storage driver
API = f"https://{REF}.supabase.co/storage/v1"


def store() -> SupabaseStorage:
    return SupabaseStorage(S(STORAGE_DRIVER="supabase", SUPABASE_URL=f"https://{REF}.supabase.co", SUPABASE_SERVICE_ROLE_KEY="srv-key",
                             SUPABASE_STORAGE_BUCKET="bkt"))


@respx.mock
async def test_presign_upload_is_a_signed_put_with_the_content_type():
    route = respx.post(f"{API}/object/upload/sign/bkt/images/a%20b.jpg").mock(
        return_value=httpx.Response(200, json={"url": "/object/upload/sign/bkt/images/a%20b.jpg?token=T1"}))
    p = await store().presign_post("images/a b.jpg", "image/jpeg", 5_000_000, 300)
    assert (p.method, p.fields, p.headers) == ("PUT", {}, {"Content-Type": "image/jpeg"})
    assert p.url == f"{API}/object/upload/sign/bkt/images/a%20b.jpg?token=T1"
    sent = route.calls.last.request
    assert sent.headers["authorization"] == "Bearer srv-key" and sent.headers["apikey"] == "srv-key"  # service key never leaves the server


@respx.mock
async def test_presign_upload_accepts_a_token_only_response():
    respx.post(f"{API}/object/upload/sign/bkt/k.jpg").mock(return_value=httpx.Response(200, json={"token": "T2"}))
    assert (await store().presign_post("k.jpg", "image/jpeg", 1, 1)).url.endswith("/object/upload/sign/bkt/k.jpg?token=T2")


@respx.mock
async def test_presign_get_returns_an_absolute_signed_url():
    route = respx.post(f"{API}/object/sign/bkt/images/x.jpg").mock(
        return_value=httpx.Response(200, json={"signedURL": "/object/sign/bkt/images/x.jpg?token=G"}))
    assert await store().presign_get("images/x.jpg", 900) == f"{API}/object/sign/bkt/images/x.jpg?token=G"
    assert route.calls.last.request.read() == b'{"expiresIn":900}'


@respx.mock
async def test_head_reads_size_and_type_and_maps_missing_to_none():
    respx.get(f"{API}/object/info/bkt/a.jpg").mock(return_value=httpx.Response(200, json={"size": 1234, "content_type": "image/jpeg"}))
    respx.get(f"{API}/object/info/bkt/m.jpg").mock(return_value=httpx.Response(200, json={"metadata": {"size": 7, "mimetype": "image/png"}}))
    respx.get(f"{API}/object/info/bkt/gone.jpg").mock(return_value=httpx.Response(404, json={"statusCode": "404"}))
    respx.get(f"{API}/object/info/bkt/gone2.jpg").mock(return_value=httpx.Response(400, json={"statusCode": "404", "error": "not_found"}))
    st = store()
    assert (await st.head("a.jpg")).size == 1234 and (await st.head("a.jpg")).content_type == "image/jpeg"
    m = await st.head("m.jpg")
    assert (m.size, m.content_type) == (7, "image/png")
    assert await st.head("gone.jpg") is None and await st.head("gone2.jpg") is None


@respx.mock
async def test_get_bytes_enforces_the_cap_and_maps_errors():
    respx.get(f"{API}/object/authenticated/bkt/ok.bin").mock(return_value=httpx.Response(200, content=b"x" * 10))
    respx.get(f"{API}/object/authenticated/bkt/big.bin").mock(return_value=httpx.Response(200, content=b"x" * 100))
    respx.get(f"{API}/object/authenticated/bkt/none.bin").mock(return_value=httpx.Response(404, json={"statusCode": "404"}))
    respx.get(f"{API}/object/authenticated/bkt/boom.bin").mock(return_value=httpx.Response(500))
    st = store()
    assert await st.get_bytes("ok.bin", 10) == b"x" * 10
    with pytest.raises(ProviderError):
        await st.get_bytes("big.bin", 50)
    with pytest.raises(FileNotFoundError):
        await st.get_bytes("none.bin", 50)
    with pytest.raises(ProviderError):
        await st.get_bytes("boom.bin", 50)


@respx.mock
async def test_delete_is_best_effort():
    respx.delete(f"{API}/object/bkt/a.jpg").mock(return_value=httpx.Response(200, json={}))
    respx.delete(f"{API}/object/bkt/gone.jpg").mock(return_value=httpx.Response(404, json={"statusCode": "404"}))
    respx.delete(f"{API}/object/bkt/boom.jpg").mock(return_value=httpx.Response(500))
    st = store()
    for k in ("a.jpg", "gone.jpg", "boom.jpg"):
        assert await st.delete(k) is None  # never raises: the orphan sweeper cleans up


@respx.mock
async def test_list_keys_walks_folders_and_filters_by_prefix():
    def page(items):
        return httpx.Response(200, json=items)
    route = respx.post(f"{API}/object/list/bkt")

    def handler(request):
        import json
        body = json.loads(request.read())
        tree = {
            "": [{"name": "images", "id": None}, {"name": "docs", "id": None}],
            "images": [{"name": "l1", "id": None}, {"name": "top.jpg", "id": "i1", "updated_at": "2026-12-01T10:00:00Z"}],
            "images/l1": [{"name": "a.jpg", "id": "i2", "updated_at": "2026-12-02T10:00:00Z"}],
            "docs": [{"name": "c.pdf", "id": "i3", "created_at": "2026-12-03T10:00:00Z"}],
        }
        return page(tree[body["prefix"]] if body["offset"] == 0 else [])
    route.mock(side_effect=handler)
    st = store()
    got = {k: ts for k, ts in await st.list_keys("images/", 10)}
    assert set(got) == {"images/top.jpg", "images/l1/a.jpg"} and got["images/top.jpg"].year == 2026
    assert [k for k, _ in await st.list_keys("", 2)].__len__() == 2  # honours the limit


@respx.mock
async def test_network_failure_is_a_provider_error():
    respx.post(f"{API}/object/sign/bkt/k").mock(side_effect=httpx.ConnectError("down"))
    with pytest.raises(ProviderError):
        await store().presign_get("k", 60)


# ----------------------------------------------------------------------------------------------- Phase 2: token verifier

SECRET = "s" * 48
ISS = f"https://{REF}.supabase.co/auth/v1"
_EC = ec.generate_private_key(ec.SECP256R1())


def _jwks() -> dict:
    jwk = _json.loads(jwt.algorithms.ECAlgorithm.to_jwk(_EC.public_key()))
    return {"keys": [{**jwk, "kid": "k1", "alg": "ES256", "use": "sig"}]}


def _claims(**over) -> dict:
    return {"sub": str(_uuid.uuid4()), "aud": "authenticated", "iss": ISS, "exp": int(time.time()) + 600,
            "email": "A@Example.com", "app_metadata": {"provider": "google"}, "user_metadata": {"full_name": "Asha"}, **over}


def _verifier(**kw) -> SupabaseTokenVerifier:
    return SupabaseTokenVerifier(S(SUPABASE_URL=f"https://{REF}.supabase.co", SUPABASE_JWT_SECRET=SECRET, **kw))


@respx.mock
async def test_verifier_accepts_es256_via_jwks_and_normalises_identity():
    respx.get(f"{ISS}/.well-known/jwks.json").mock(return_value=httpx.Response(200, json=_jwks()))
    tok = jwt.encode(_claims(), _EC, algorithm="ES256", headers={"kid": "k1"})
    i = await _verifier().verify(tok)
    assert (i.email, i.provider, i.email_verified, i.name) == ("a@example.com", "google", True, "Asha")


async def test_verifier_hs256_fallback_and_email_password_needs_confirmation_flag():
    tok = jwt.encode(_claims(app_metadata={"provider": "email"}), SECRET, algorithm="HS256")
    assert (await _verifier().verify(tok)).email_verified is False
    tok = jwt.encode(_claims(app_metadata={"provider": "email"}, user_metadata={"email_verified": True}), SECRET, algorithm="HS256")
    assert (await _verifier().verify(tok)).email_verified is True


@respx.mock
async def test_verifier_rejects_bad_tokens():
    respx.get(f"{ISS}/.well-known/jwks.json").mock(return_value=httpx.Response(200, json=_jwks()))
    v = _verifier()
    bad = [
        jwt.encode(_claims(), "w" * 48, algorithm="HS256"),                                   # wrong secret
        jwt.encode(_claims(aud="other"), SECRET, algorithm="HS256"),                          # wrong audience
        jwt.encode(_claims(iss="https://evil.example/auth/v1"), SECRET, algorithm="HS256"),   # wrong issuer
        jwt.encode(_claims(exp=int(time.time()) - 600), SECRET, algorithm="HS256"),           # expired
        jwt.encode(_claims(email=""), SECRET, algorithm="HS256"),                             # no email
        jwt.encode(_claims(is_anonymous=True), SECRET, algorithm="HS256"),                    # anonymous user
        jwt.encode(_claims(), _EC, algorithm="ES256", headers={"kid": "unknown"}),            # unknown kid
        jwt.encode(_claims(sub="not-a-uuid"), SECRET, algorithm="HS256"),
        jwt.encode(_claims(), key="", algorithm="none"),                                      # alg=none
        "not.a.jwt",
    ]
    for t in bad:
        with pytest.raises(UnauthorizedError):
            await v.verify(t)


async def test_verifier_without_secret_refuses_hs256_and_jwks_outage_is_provider_error():
    tok = jwt.encode(_claims(), SECRET, algorithm="HS256")
    with pytest.raises(UnauthorizedError):
        await SupabaseTokenVerifier(S(SUPABASE_URL=f"https://{REF}.supabase.co")).verify(tok)
    with respx.mock:
        respx.get(f"{ISS}/.well-known/jwks.json").mock(return_value=httpx.Response(503))
        with pytest.raises(ProviderError):
            await _verifier().verify(jwt.encode(_claims(), _EC, algorithm="ES256", headers={"kid": "k1"}))


def test_production_supabase_auth_needs_https_url():
    ok = {**PROD, "AUTH_PROVIDER": "supabase", "SUPABASE_URL": f"https://{REF}.supabase.co"}
    assert Settings(**ok).AUTH_PROVIDER == "supabase"
    with pytest.raises(ValueError):
        Settings(**{**ok, "SUPABASE_URL": ""})
