"""add_local_updated_at_to_sync_entities

Revision ID: 8d97a135c5ae
Revises: 0008_balance_snapshots_import
Create Date: 2026-12-07 14:52:33.517368

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '8d97a135c5ae'
down_revision: str | None = '0008_balance_snapshots_import'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('accounts', sa.Column('local_updated_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('balance_snapshots', sa.Column('local_updated_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('fx_rates', sa.Column('local_updated_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('instruments', sa.Column('local_updated_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('operations', sa.Column('local_updated_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('prices', sa.Column('local_updated_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('prices', 'local_updated_at')
    op.drop_column('operations', 'local_updated_at')
    op.drop_column('instruments', 'local_updated_at')
    op.drop_column('fx_rates', 'local_updated_at')
    op.drop_column('balance_snapshots', 'local_updated_at')
    op.drop_column('accounts', 'local_updated_at')
