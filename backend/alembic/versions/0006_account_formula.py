"""account formula for receivable valuation

Revision ID: 0006_account_formula
Revises: 0005_price_source_okx
Create Date: 2026-11-02

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0006_account_formula"
down_revision: Union[str, None] = "0005_price_source_okx"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("accounts", sa.Column("formula", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("accounts", "formula")
