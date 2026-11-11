from __future__ import annotations

from datetime import date as Date
from datetime import datetime, time
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, Field, field_validator

from app.models.entities import AccountKind, FxSource, OperationSource, OperationType, PriceSource
from app.schemas.common import ORMModel, PaginatedMeta


class AccountCreate(BaseModel):
    name: str
    kind: AccountKind
    currency: str = "RUB"
    include_in_capital: bool = True
    haircut_pct: Decimal = Decimal("0")
    note: str | None = None
    formula: str | None = None
    parent_id: str | None = None


class AccountUpdate(BaseModel):
    name: str | None = None
    kind: AccountKind | None = None
    currency: str | None = None
    include_in_capital: bool | None = None
    haircut_pct: Decimal | None = None
    note: str | None = None
    formula: str | None = None
    parent_id: str | None = None


class AccountOut(ORMModel):
    id: str
    name: str
    kind: AccountKind
    currency: str
    include_in_capital: bool
    haircut_pct: Decimal
    note: str | None = None
    formula: str | None = None
    parent_id: str | None = None
    parent_name: str | None = None
    created_at: datetime
    operation_count: int = 0
    balance_count: int = 0
    child_count: int = 0
    is_group: bool = False
    can_delete: bool = True
    components_as_of: Date | None = None
    amount_native: Decimal | None = None
    amount_reporting: Decimal | None = None


class FormulaPreviewIn(BaseModel):
    formula: str
    as_of: Date


class FormulaPreviewOut(BaseModel):
    as_of: Date
    value: Decimal


class InstrumentCreate(BaseModel):
    ticker: str
    name: str | None = None
    short_name: str | None = None
    lat_name: str | None = None
    issue_name: str | None = None
    isin: str | None = None
    reg_number: str | None = None
    type_name: str | None = None
    sec_type: str | None = None
    face_value: Decimal | None = None
    list_level: int | None = None
    mic: str | None = None
    sector: str | None = None
    currency: str = "RUB"
    aliases: list[str] | None = None


class InstrumentUpdate(BaseModel):
    name: str | None = None
    short_name: str | None = None
    lat_name: str | None = None
    issue_name: str | None = None
    isin: str | None = None
    reg_number: str | None = None
    type_name: str | None = None
    sec_type: str | None = None
    face_value: Decimal | None = None
    list_level: int | None = None
    mic: str | None = None
    sector: str | None = None
    currency: str | None = None
    aliases: list[str] | None = None


class InstrumentOut(ORMModel):
    id: str
    ticker: str
    name: str | None = None
    short_name: str | None = None
    lat_name: str | None = None
    issue_name: str | None = None
    isin: str | None = None
    reg_number: str | None = None
    type_name: str | None = None
    sec_type: str | None = None
    face_value: Decimal | None = None
    list_level: int | None = None
    mic: str | None = None
    sector: str | None = None
    currency: str
    aliases: list[Any] | None = None
    moex_updated_at: datetime | None = None
    created_at: datetime


class OperationCreate(BaseModel):
    account_id: str
    op_date: Date
    op_time: time | None = None
    seq: int = 0
    type: OperationType
    instrument_id: str | None = None
    ticker: str | None = None
    quantity: Decimal | None = None
    price: Decimal | None = None
    amount: Decimal
    currency: str = "RUB"
    dividend_gross: Decimal | None = None
    tax: Decimal | None = None
    comment: str | None = None


class OperationUpdate(BaseModel):
    op_date: Date | None = None
    op_time: time | None = None
    seq: int | None = None
    instrument_id: str | None = None
    ticker: str | None = None
    quantity: Decimal | None = None
    price: Decimal | None = None
    amount: Decimal | None = None
    currency: str | None = None
    dividend_gross: Decimal | None = None
    tax: Decimal | None = None
    comment: str | None = None


class OperationOut(ORMModel):
    id: str
    account_id: str
    op_date: Date
    op_time: time | None = None
    seq: int
    type: OperationType
    instrument_id: str | None = None
    ticker: str | None = None
    quantity: Decimal | None = None
    price: Decimal | None = None
    amount: Decimal
    currency: str
    dividend_gross: Decimal | None = None
    tax: Decimal | None = None
    comment: str | None = None
    source: OperationSource
    source_hash: str | None = None
    import_batch_id: str | None = None
    import_filename: str | None = None
    created_at: datetime


class OperationListOut(BaseModel):
    items: list[OperationOut]
    meta: PaginatedMeta


class PriceCreate(BaseModel):
    instrument_id: str | None = None
    ticker: str | None = None
    date: Date
    price: Decimal
    source: PriceSource = PriceSource.manual


class PriceOut(ORMModel):
    id: str
    instrument_id: str
    ticker: str | None = None
    date: Date
    price: Decimal
    source: PriceSource


class PriceTickerSummaryOut(BaseModel):
    instrument_id: str
    ticker: str
    name: str | None = None
    points: int
    first_date: Date
    last_date: Date
    last_price: Decimal
    last_source: PriceSource


class FxRateCreate(BaseModel):
    currency: str
    date: Date
    rub_per_unit: Decimal
    source: FxSource = FxSource.manual


class FxRateOut(ORMModel):
    id: str
    currency: str
    date: Date
    rub_per_unit: Decimal
    source: FxSource


class FxCurrencySummaryOut(BaseModel):
    currency: str
    points: int
    first_date: Date
    last_date: Date
    last_rate: Decimal
    last_source: FxSource


class FxSyncRequest(BaseModel):
    date_from: Date = Field(alias="from")
    date_to: Date = Field(alias="to")
    currencies: list[str] = Field(default_factory=lambda: ["USD", "CNY"])

    model_config = {"populate_by_name": True}


class FxSyncResult(BaseModel):
    upserted: int
    skipped: int
    failed: int
    errors: list[str] = Field(default_factory=list)


class MoexSyncResult(BaseModel):
    tickers: int
    upserted: int
    skipped: int
    failed: int
    errors: list[str] = Field(default_factory=list)


class OkxSyncResult(BaseModel):
    tickers: int
    upserted: int
    skipped: int
    failed: int
    errors: list[str] = Field(default_factory=list)


class InstrumentSyncResult(BaseModel):
    tickers: int
    updated: int
    skipped: int
    failed: int
    errors: list[str] = Field(default_factory=list)


class JobStatusOut(BaseModel):
    name: str
    status: str
    started_at: datetime | None = None
    finished_at: datetime | None = None
    message: str | None = None
    result: dict[str, Any] | None = None
    error: str | None = None
    progress_current: int | None = None
    progress_total: int | None = None
    progress_pct: float | None = None


class JobsStatusOut(BaseModel):
    jobs: list[JobStatusOut]
    scheduler_enabled: bool
    backfill_on_startup: bool
    backfill_interval_hours: float


class FxAsOfOut(BaseModel):
    date: Date
    rates: dict[str, Decimal]
    sources: dict[str, str]


def _parse_decimal_input(value: object) -> object:
    if isinstance(value, str):
        return value.strip().replace(" ", "").replace(",", ".")
    return value


class BalanceCreate(BaseModel):
    account_id: str
    date: Date
    amount: Decimal

    @field_validator("amount", mode="before")
    @classmethod
    def normalize_amount(cls, value: object) -> object:
        return _parse_decimal_input(value)


class BalanceUpdate(BaseModel):
    account_id: str | None = None
    date: Date | None = None
    amount: Decimal | None = None

    @field_validator("amount", mode="before")
    @classmethod
    def normalize_amount(cls, value: object) -> object:
        return _parse_decimal_input(value)


class BalanceOut(ORMModel):
    id: str
    account_id: str
    date: Date
    amount: Decimal


class ImportBatchOut(ORMModel):
    id: str
    account_id: str | None = None
    filename: str
    created_at: datetime
    rows_total: int
    rows_inserted: int
    rows_skipped: int
    rows_failed: int
    errors: list[Any] | None = None
    reverted_at: datetime | None = None
    linked_operations: int = 0


class PositionOut(BaseModel):
    ticker: str
    name: str | None = None
    short_name: str | None = None
    lat_name: str | None = None
    type_name: str | None = None
    isin: str | None = None
    sector: str | None = None
    quantity: Decimal
    average_price: Decimal
    cost: Decimal
    price: Decimal | None = None
    price_date: Date | None = None
    market_value: Decimal | None = None
    unrealized: Decimal | None = None
    weight: Decimal | None = None
    realized: Decimal
    dividends: Decimal
    missing_price: bool = False


class BrokerSummaryOut(BaseModel):
    account_id: str
    as_of: Date
    currency: str
    cash: Decimal
    market_value: Decimal
    equity: Decimal
    deposits: Decimal
    withdrawals: Decimal
    dividends: Decimal
    fees: Decimal
    taxes: Decimal = Decimal("0")
    realized: Decimal
    unrealized: Decimal
    remaining_cost: Decimal
    identity: Decimal
    xirr: float | None = None
    missing_prices: list[str] = Field(default_factory=list)


class IncomeItemOut(BaseModel):
    key: str
    dividends: Decimal
    fees: Decimal
    realized: Decimal


class RealizedTradeOut(BaseModel):
    op_date: Date
    ticker: str
    quantity: Decimal
    price: Decimal
    amount: Decimal
    avg_cost: Decimal
    realized: Decimal


class HistoryPointOut(BaseModel):
    date: Date
    cash: Decimal
    market_value: Decimal
    equity: Decimal
    remaining_cost: Decimal
    deposits: Decimal
    withdrawals: Decimal
    net_deposits: Decimal
    dividends: Decimal
    fees: Decimal
    realized: Decimal
    unrealized: Decimal


class CapitalComponentOut(BaseModel):
    account_id: str
    name: str
    kind: AccountKind
    currency: str
    amount_native: Decimal
    amount_reporting: Decimal
    haircut_pct: Decimal
    parent_id: str | None = None
    parent_name: str | None = None


class CapitalSummaryOut(BaseModel):
    as_of: Date
    currency: str
    total: Decimal
    components: list[CapitalComponentOut]
    by_kind: dict[str, Decimal]


class CapitalHistoryPointOut(BaseModel):
    date: Date
    total: Decimal
    by_kind: dict[str, Decimal]
