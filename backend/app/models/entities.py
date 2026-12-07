from __future__ import annotations

import enum
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any
from uuid import uuid4

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class UserCredentialsType(str, enum.Enum):
    google_drive = "google_drive"


class UserCredentials(Base):
    """Stores OAuth2 tokens for a user's Google account."""

    __tablename__ = "user_credentials"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[UserCredentialsType] = mapped_column(
        Enum(UserCredentialsType, name="user_credentials_type"), nullable=False, unique=True, default=UserCredentialsType.google_drive
    )
    user_id: Mapped[str | None] = mapped_column(String(255), nullable=True)  # Google user ID
    access_token_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    refresh_token_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    scope: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Property wrappers for encrypted token access
    @property
    def access_token(self) -> str | None:
        from app.services.crypto import decrypt_token
        return decrypt_token(self.access_token_enc)

    @access_token.setter
    def access_token(self, value: str | None) -> None:
        from app.services.crypto import encrypt_token
        self.access_token_enc = encrypt_token(value)

    @property
    def refresh_token(self) -> str | None:
        from app.services.crypto import decrypt_token
        return decrypt_token(self.refresh_token_enc)

    @refresh_token.setter
    def refresh_token(self, value: str | None) -> None:
        from app.services.crypto import encrypt_token
        self.refresh_token_enc = encrypt_token(value)


class AccountKind(str, enum.Enum):
    broker = "broker"
    bank = "bank"
    cash = "cash"
    crypto = "crypto"
    steam = "steam"
    receivable = "receivable"
    payable = "payable"
    other = "other"


class OperationType(str, enum.Enum):
    buy = "buy"
    sell = "sell"
    deposit = "deposit"
    withdrawal = "withdrawal"
    dividend = "dividend"
    fee = "fee"
    tax = "tax"


class OperationSource(str, enum.Enum):
    manual = "manual"
    finam_csv = "finam_csv"


class FxSource(str, enum.Enum):
    cbr = "cbr"
    manual = "manual"


class PriceSource(str, enum.Enum):
    manual = "manual"
    moex = "moex"
    okx = "okx"


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[AccountKind] = mapped_column(Enum(AccountKind, name="account_kind"), nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")
    include_in_capital: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    haircut_pct: Mapped[Decimal] = mapped_column(Numeric(8, 4), nullable=False, default=Decimal("0"))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    formula: Mapped[str | None] = mapped_column(Text, nullable=True)
    parent_id: Mapped[str | None] = mapped_column(
        UUID(as_uuid=False), ForeignKey("accounts.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    local_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    parent: Mapped[Account | None] = relationship(
        remote_side="Account.id",
        back_populates="children",
    )
    children: Mapped[list[Account]] = relationship(back_populates="parent")
    operations: Mapped[list[Operation]] = relationship(back_populates="account")
    balances: Mapped[list[BalanceSnapshot]] = relationship(back_populates="account")


class Instrument(Base):
    __tablename__ = "instruments"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    ticker: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    short_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    lat_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    issue_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    isin: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    reg_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    type_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sec_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    face_value: Mapped[Decimal | None] = mapped_column(Numeric(20, 8), nullable=True)
    list_level: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mic: Mapped[str | None] = mapped_column(String(16), nullable=True)
    sector: Mapped[str | None] = mapped_column(String(80), nullable=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")
    aliases: Mapped[list[Any] | None] = mapped_column(JSONB, nullable=True, default=list)
    moex_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    local_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    operations: Mapped[list[Operation]] = relationship(back_populates="instrument")
    prices: Mapped[list[Price]] = relationship(back_populates="instrument")


class ImportBatch(Base):
    __tablename__ = "import_batches"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    account_id: Mapped[str | None] = mapped_column(
        UUID(as_uuid=False), ForeignKey("accounts.id"), nullable=True, index=True
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    rows_total: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rows_inserted: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rows_skipped: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rows_failed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    errors: Mapped[list[Any] | None] = mapped_column(JSONB, nullable=True, default=list)
    reverted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    account: Mapped[Account | None] = relationship()
    operations: Mapped[list[Operation]] = relationship(back_populates="import_batch")


class Operation(Base):
    __tablename__ = "operations"
    __table_args__ = (
        UniqueConstraint("source_hash", name="uq_operations_source_hash"),
        Index("ix_operations_account_ts_seq", "account_id", "op_date", "op_time", "seq"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    account_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("accounts.id"), nullable=False)
    op_date: Mapped[date] = mapped_column(Date, nullable=False)
    op_time: Mapped[time | None] = mapped_column(Time, nullable=True)
    seq: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    type: Mapped[OperationType] = mapped_column(Enum(OperationType, name="operation_type"), nullable=False)
    instrument_id: Mapped[str | None] = mapped_column(
        UUID(as_uuid=False), ForeignKey("instruments.id"), nullable=True
    )
    quantity: Mapped[Decimal | None] = mapped_column(Numeric(20, 8), nullable=True)
    price: Mapped[Decimal | None] = mapped_column(Numeric(20, 8), nullable=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(20, 8), nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")
    dividend_gross: Mapped[Decimal | None] = mapped_column(Numeric(20, 8), nullable=True)
    tax: Mapped[Decimal | None] = mapped_column(Numeric(20, 8), nullable=True)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    source: Mapped[OperationSource] = mapped_column(
        Enum(OperationSource, name="operation_source"), nullable=False, default=OperationSource.manual
    )
    source_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    import_batch_id: Mapped[str | None] = mapped_column(
        UUID(as_uuid=False), ForeignKey("import_batches.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    local_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    account: Mapped[Account] = relationship(back_populates="operations")
    instrument: Mapped[Instrument | None] = relationship(back_populates="operations")
    import_batch: Mapped[ImportBatch | None] = relationship(back_populates="operations")


class Price(Base):
    __tablename__ = "prices"
    __table_args__ = (UniqueConstraint("instrument_id", "date", name="uq_prices_instrument_date"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    instrument_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("instruments.id"), nullable=False)
    date: Mapped[date] = mapped_column(Date, nullable=False)
    price: Mapped[Decimal] = mapped_column(Numeric(20, 8), nullable=False)
    source: Mapped[PriceSource] = mapped_column(
        Enum(PriceSource, name="price_source"), nullable=False, default=PriceSource.manual
    )
    local_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    instrument: Mapped[Instrument] = relationship(back_populates="prices")


class FxRate(Base):
    __tablename__ = "fx_rates"
    __table_args__ = (UniqueConstraint("currency", "date", "source", name="uq_fx_currency_date_source"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    currency: Mapped[str] = mapped_column(String(8), nullable=False)
    date: Mapped[date] = mapped_column(Date, nullable=False)
    rub_per_unit: Mapped[Decimal] = mapped_column(Numeric(20, 8), nullable=False)
    source: Mapped[FxSource] = mapped_column(Enum(FxSource, name="fx_source"), nullable=False)
    local_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class BalanceSnapshot(Base):
    __tablename__ = "balance_snapshots"
    __table_args__ = (UniqueConstraint("account_id", "date", name="uq_balance_account_date"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    account_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("accounts.id"), nullable=False)
    date: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(20, 8), nullable=False)
    local_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    account: Mapped[Account] = relationship(back_populates="balances")



