"""add moex price source

Revision ID: 0002_price_source_moex
Revises: 0001_initial
Create Date: 2026-11-02

"""

from typing import Sequence, Union

from alembic import op

revision: str = "0002_price_source_moex"
down_revision: Union[str, None] = "0001_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TYPE price_source ADD VALUE IF NOT EXISTS 'moex'")


def downgrade() -> None:
    # PostgreSQL cannot easily remove enum values; leave as no-op.
    pass
