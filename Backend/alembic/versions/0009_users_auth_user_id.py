"""users.auth_user_id (Supabase Auth identity link)

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-22 18:00:00
"""
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("auth_user_id", sa.Uuid(), nullable=True))
    op.create_unique_constraint("uq_users_auth_user_id", "users", ["auth_user_id"])


def downgrade() -> None:
    op.drop_constraint("uq_users_auth_user_id", "users", type_="unique")
    op.drop_column("users", "auth_user_id")
