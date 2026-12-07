"""add kind to import_batches; add source_hash and import_batch_id to balance_snapshots

Revision ID: 0008_balance_snapshots_import
Revises: 0007_import_batch_account
Create Date: 2026-12-07

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0008_balance_snapshots_import"
down_revision: Union[str, None] = "0007_import_batch_account"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Add kind column to import_batches for distinguishing batch types
    op.add_column(
        "import_batches",
        sa.Column("kind", sa.String(32), nullable=True),
    )
    op.execute("UPDATE import_batches SET kind = 'finam_operations' WHERE kind IS NULL")

    # Add source_hash and import_batch_id to balance_snapshots (for potential future use)
    op.add_column(
        "balance_snapshots",
        sa.Column("source_hash", sa.String(64), nullable=True),
    )
    op.add_column(
        "balance_snapshots",
        sa.Column("import_batch_id", postgresql.UUID(as_uuid=False), nullable=True),
    )
    op.create_foreign_key(
        "fk_balance_snapshots_import_batch_id",
        "balance_snapshots",
        "import_batches",
        ["import_batch_id"],
        ["id"],
    )
    op.create_unique_constraint("uq_balance_snapshots_source_hash", "balance_snapshots", ["source_hash"])
    op.create_index(
        "ix_balance_snapshots_import_batch_id",
        "balance_snapshots",
        ["import_batch_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_balance_snapshots_import_batch_id", table_name="balance_snapshots")
    op.drop_constraint("uq_balance_snapshots_source_hash", "balance_snapshots", type_="unique")
    op.drop_constraint("fk_balance_snapshots_import_batch_id", "balance_snapshots", type_="foreignkey")
    op.drop_column("balance_snapshots", "import_batch_id")
    op.drop_column("balance_snapshots", "source_hash")
    op.drop_column("import_batches", "kind")
