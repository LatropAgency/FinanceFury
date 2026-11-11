"""add okx price source

Revision ID: 0005_price_source_okx
Revises: 0004_account_parent_and_cash
Create Date: 2026-11-02

"""

from typing import Sequence, Union

from alembic import op

revision: str = "0005_price_source_okx"
down_revision: Union[str, None] = "0004_account_parent_and_cash"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TYPE price_source ADD VALUE IF NOT EXISTS 'okx'")


def downgrade() -> None:
    pass
