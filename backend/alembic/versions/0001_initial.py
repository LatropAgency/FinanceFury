"""initial schema

Revision ID: 0001_initial
Revises:
Create Date: 2026-11-02

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    account_kind = postgresql.ENUM(
        "broker",
        "bank",
        "crypto",
        "steam",
        "receivable",
        "payable",
        "other",
        name="account_kind",
        create_type=False,
    )
    operation_type = postgresql.ENUM(
        "buy",
        "sell",
        "deposit",
        "withdrawal",
        "dividend",
        "fee",
        "tax",
        name="operation_type",
        create_type=False,
    )
    operation_source = postgresql.ENUM("manual", "finam_csv", name="operation_source", create_type=False)
    fx_source = postgresql.ENUM("cbr", "manual", name="fx_source", create_type=False)
    price_source = postgresql.ENUM("manual", name="price_source", create_type=False)

    bind = op.get_bind()
    for enum in (account_kind, operation_type, operation_source, fx_source, price_source):
        enum.create(bind, checkfirst=True)

    op.create_table(
        "accounts",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("kind", account_kind, nullable=False),
        sa.Column("currency", sa.String(8), nullable=False, server_default="RUB"),
        sa.Column("include_in_capital", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("haircut_pct", sa.Numeric(8, 4), nullable=False, server_default="0"),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )

    op.create_table(
        "instruments",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("ticker", sa.String(32), nullable=False),
        sa.Column("name", sa.String(200), nullable=True),
        sa.Column("sector", sa.String(80), nullable=True),
        sa.Column("currency", sa.String(8), nullable=False, server_default="RUB"),
        sa.Column("aliases", postgresql.JSONB(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.UniqueConstraint("ticker"),
    )
    op.create_index("ix_instruments_ticker", "instruments", ["ticker"])

    op.create_table(
        "import_batches",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("rows_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rows_inserted", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rows_skipped", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rows_failed", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("errors", postgresql.JSONB(), nullable=True),
    )

    op.create_table(
        "operations",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("account_id", postgresql.UUID(as_uuid=False), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column("op_date", sa.Date(), nullable=False),
        sa.Column("op_time", sa.Time(), nullable=True),
        sa.Column("seq", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("type", operation_type, nullable=False),
        sa.Column("instrument_id", postgresql.UUID(as_uuid=False), sa.ForeignKey("instruments.id"), nullable=True),
        sa.Column("quantity", sa.Numeric(20, 8), nullable=True),
        sa.Column("price", sa.Numeric(20, 8), nullable=True),
        sa.Column("amount", sa.Numeric(20, 8), nullable=False),
        sa.Column("currency", sa.String(8), nullable=False, server_default="RUB"),
        sa.Column("dividend_gross", sa.Numeric(20, 8), nullable=True),
        sa.Column("tax", sa.Numeric(20, 8), nullable=True),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("source", operation_source, nullable=False, server_default="manual"),
        sa.Column("source_hash", sa.String(64), nullable=True),
        sa.Column(
            "import_batch_id",
            postgresql.UUID(as_uuid=False),
            sa.ForeignKey("import_batches.id"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.UniqueConstraint("source_hash", name="uq_operations_source_hash"),
    )
    op.create_index(
        "ix_operations_account_ts_seq",
        "operations",
        ["account_id", "op_date", "op_time", "seq"],
    )

    op.create_table(
        "prices",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("instrument_id", postgresql.UUID(as_uuid=False), sa.ForeignKey("instruments.id"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("price", sa.Numeric(20, 8), nullable=False),
        sa.Column("source", price_source, nullable=False, server_default="manual"),
        sa.UniqueConstraint("instrument_id", "date", name="uq_prices_instrument_date"),
    )

    op.create_table(
        "fx_rates",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("currency", sa.String(8), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("rub_per_unit", sa.Numeric(20, 8), nullable=False),
        sa.Column("source", fx_source, nullable=False),
        sa.UniqueConstraint("currency", "date", "source", name="uq_fx_currency_date_source"),
    )

    op.create_table(
        "balance_snapshots",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("account_id", postgresql.UUID(as_uuid=False), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("amount", sa.Numeric(20, 8), nullable=False),
        sa.UniqueConstraint("account_id", "date", name="uq_balance_account_date"),
    )


def downgrade() -> None:
    op.drop_table("balance_snapshots")
    op.drop_table("fx_rates")
    op.drop_table("prices")
    op.drop_index("ix_operations_account_ts_seq", table_name="operations")
    op.drop_table("operations")
    op.drop_table("import_batches")
    op.drop_index("ix_instruments_ticker", table_name="instruments")
    op.drop_table("instruments")
    op.drop_table("accounts")
    bind = op.get_bind()
    for name in ("price_source", "fx_source", "operation_source", "operation_type", "account_kind"):
        postgresql.ENUM(name=name).drop(bind, checkfirst=True)
