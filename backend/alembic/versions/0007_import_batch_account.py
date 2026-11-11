"""link import batches to broker accounts and record reverts

Revision ID: 0007_import_batch_account
Revises: 0006_account_formula
Create Date: 2026-11-04

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0007_import_batch_account"
down_revision: Union[str, None] = "0006_account_formula"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "import_batches",
        sa.Column("account_id", postgresql.UUID(as_uuid=False), nullable=True),
    )
    op.add_column(
        "import_batches",
        sa.Column("reverted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_import_batches_account_id",
        "import_batches",
        "accounts",
        ["account_id"],
        ["id"],
    )
    op.create_index("ix_import_batches_account_id", "import_batches", ["account_id"])
    op.execute(
        """
        UPDATE import_batches AS batch
        SET account_id = linked.account_id
        FROM (
            SELECT import_batch_id, MIN(account_id::text)::uuid AS account_id
            FROM operations
            WHERE import_batch_id IS NOT NULL
            GROUP BY import_batch_id
            HAVING COUNT(DISTINCT account_id) = 1
        ) AS linked
        WHERE batch.id = linked.import_batch_id
        """
    )


def downgrade() -> None:
    op.drop_index("ix_import_batches_account_id", table_name="import_batches")
    op.drop_constraint("fk_import_batches_account_id", "import_batches", type_="foreignkey")
    op.drop_column("import_batches", "reverted_at")
    op.drop_column("import_batches", "account_id")
