"""row level security: deny all for Supabase's public (anon / authenticated) roles

Supabase exposes every table in the `public` schema through PostgREST with the PUBLIC anon key. This backend never uses
PostgREST: all access goes through the API, which connects as the table owner (`postgres`, which bypasses RLS).
Enabling RLS with NO policies makes the tables invisible to everyone else, and the REVOKEs remove even the grants.

Rules for the future: every new table MUST enable RLS in its own migration (tests/integration/test_rls.py enforces it).
The runtime role must be the table owner or have BYPASSRLS (Supabase `postgres`); a plain role would see zero rows.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-22 17:00:00
"""
from collections.abc import Sequence

from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ENABLE = """
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
  -- Supabase roles only exist on Supabase; plain Postgres (tests, docker compose) skips this.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated';
  END IF;
END $$;
"""

_DISABLE = """
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
END $$;
"""


def upgrade() -> None:
    op.execute(_ENABLE)


def downgrade() -> None:
    # Grants are intentionally not restored: handing anon/authenticated access back is never the right default.
    op.execute(_DISABLE)
