"""instrument moex details

Revision ID: 0003_instrument_moex_details
Revises: 0002_price_source_moex
Create Date: 2026-11-02

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003_instrument_moex_details"
down_revision: Union[str, None] = "0002_price_source_moex"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column(
        "instruments",
        "name",
        existing_type=sa.String(length=200),
        type_=sa.String(length=255),
        existing_nullable=True,
    )
    op.add_column("instruments", sa.Column("short_name", sa.String(length=120), nullable=True))
    op.add_column("instruments", sa.Column("lat_name", sa.String(length=255), nullable=True))
    op.add_column("instruments", sa.Column("issue_name", sa.String(length=255), nullable=True))
    op.add_column("instruments", sa.Column("isin", sa.String(length=32), nullable=True))
    op.add_column("instruments", sa.Column("reg_number", sa.String(length=64), nullable=True))
    op.add_column("instruments", sa.Column("type_name", sa.String(length=120), nullable=True))
    op.add_column("instruments", sa.Column("sec_type", sa.String(length=64), nullable=True))
    op.add_column("instruments", sa.Column("face_value", sa.Numeric(20, 8), nullable=True))
    op.add_column("instruments", sa.Column("list_level", sa.Integer(), nullable=True))
    op.add_column("instruments", sa.Column("mic", sa.String(length=16), nullable=True))
    op.add_column("instruments", sa.Column("moex_updated_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_instruments_isin", "instruments", ["isin"])


def downgrade() -> None:
    op.drop_index("ix_instruments_isin", table_name="instruments")
    op.drop_column("instruments", "moex_updated_at")
    op.drop_column("instruments", "mic")
    op.drop_column("instruments", "list_level")
    op.drop_column("instruments", "face_value")
    op.drop_column("instruments", "sec_type")
    op.drop_column("instruments", "type_name")
    op.drop_column("instruments", "reg_number")
    op.drop_column("instruments", "isin")
    op.drop_column("instruments", "issue_name")
    op.drop_column("instruments", "lat_name")
    op.drop_column("instruments", "short_name")
    op.alter_column(
        "instruments",
        "name",
        existing_type=sa.String(length=255),
        type_=sa.String(length=200),
        existing_nullable=True,
    )
