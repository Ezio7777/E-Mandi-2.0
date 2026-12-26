"""one pricing result per grading result

Retried / recovered jobs could price the same grading result twice (check-then-insert race). Enforce it in the database.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-22 15:30:00
"""
from collections.abc import Sequence

from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # keep the earliest result per grading result; NULL grading_result_id (manual refreshes) is never a duplicate
    op.execute("""
        DELETE FROM pricing_results a USING pricing_results b
        WHERE a.grading_result_id IS NOT NULL AND a.grading_result_id = b.grading_result_id
          AND (a.created_at, a.id) > (b.created_at, b.id)
    """)
    op.create_unique_constraint(op.f("uq_pricing_results_grading_result_id"), "pricing_results", ["grading_result_id"])


def downgrade() -> None:
    op.drop_constraint(op.f("uq_pricing_results_grading_result_id"), "pricing_results", type_="unique")
