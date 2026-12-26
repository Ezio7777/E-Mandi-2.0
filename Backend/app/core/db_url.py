"""How to connect to Postgres: plain / Supabase session pooler / Supabase transaction pooler.

Supabase puts a pooler (Supavisor) in front of Postgres:
  * transaction mode (port 6543): a server connection is shared between transactions. Prepared statements and session
    state do not survive, so asyncpg's statement cache MUST be off and prepared-statement names must be unique.
    This is the right mode for the API and the worker (many short transactions, serverless-friendly).
  * session mode (port 5432 on the pooler host) and the direct host (db.<ref>.supabase.co:5432): behave like a normal
    connection. Use one of these for Alembic (set DIRECT_DATABASE_URL).
SSL is mandatory on Supabase.
"""
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.engine import make_url

from app.core.config import Settings

_SUPABASE_SUFFIXES = (".supabase.com", ".supabase.co")


@dataclass(frozen=True)
class DbConnection:
    url: str
    mode: str  # none | session | transaction
    ssl: bool
    connect_args: dict[str, Any] = field(default_factory=dict)


def _host(url: str) -> str:
    return (make_url(url).host or "").lower()


def is_supabase(url: str) -> bool:
    return _host(url).endswith(_SUPABASE_SUFFIXES)


def pooler_mode(url: str, setting: str = "auto") -> str:
    if setting != "auto":
        return setting
    u = make_url(url)
    if u.port == 6543:
        return "transaction"
    if (u.host or "").lower().endswith("pooler.supabase.com"):
        return "session"
    return "none"


def _unique_statement_name() -> str:
    return f"__asyncpg_{uuid.uuid4()}__"


def build_connection(settings: Settings, *, direct: bool = False) -> DbConnection:
    """`direct=True` is for migrations: prefers DIRECT_DATABASE_URL and never uses transaction-pooler settings."""
    url = (settings.DIRECT_DATABASE_URL if direct and settings.DIRECT_DATABASE_URL else settings.DATABASE_URL)
    mode = pooler_mode(url, settings.DB_POOLER)
    ssl = is_supabase(url) if settings.DB_SSL == "auto" else settings.DB_SSL == "require"
    args: dict[str, Any] = {}
    if ssl:
        args["ssl"] = "require"
    if mode == "transaction":
        # PgBouncer/Supavisor transaction mode: no server-side prepared statements may be reused across transactions.
        args["statement_cache_size"] = 0
        args["prepared_statement_cache_size"] = 0
        args["prepared_statement_name_func"] = _unique_statement_name
    return DbConnection(url=url, mode=mode, ssl=ssl, connect_args=args)
