"""account parent nesting and cash kind

Revision ID: 0004_account_parent_and_cash
Revises: 0003_instrument_moex_details
Create Date: 2026-11-02

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0004_account_parent_and_cash"
down_revision: Union[str, None] = "0003_instrument_moex_details"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TYPE account_kind ADD VALUE IF NOT EXISTS 'cash'")
    op.add_column(
        "accounts",
        sa.Column("parent_id", sa.UUID(as_uuid=False), nullable=True),
    )
    op.create_foreign_key(
        "fk_accounts_parent_id",
        "accounts",
        "accounts",
        ["parent_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_accounts_parent_id", "accounts", ["parent_id"])


def downgrade() -> None:
    op.drop_index("ix_accounts_parent_id", table_name="accounts")
    op.drop_constraint("fk_accounts_parent_id", "accounts", type_="foreignkey")
    op.drop_column("accounts", "parent_id")
