from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from app.deps import get_account_repo
from app.models.entities import Account, AccountKind
from app.repositories import AccountRepository
from app.schemas.domain import (
    BrokerSummaryOut,
    HistoryPointOut,
    IncomeItemOut,
    PositionOut,
    RealizedTradeOut,
)
from app.services.portfolio import (
    build_history,
    build_income,
    build_positions,
    build_realized,
    build_summary,
    operation_years,
    resolve_history_dates,
)

router = APIRouter(prefix="/broker", tags=["broker"])


def _broker_account(accounts: AccountRepository, account_id: str) -> Account:
    account = accounts.get_by_id(account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if account.kind != AccountKind.broker:
        raise HTTPException(status_code=400, detail="Account is not a broker account")
    if accounts.count_children(account_id) > 0:
        raise HTTPException(
            status_code=400,
            detail="Group broker accounts have no portfolio; use a child account",
        )
    return account


@router.get("/{account_id}/summary", response_model=BrokerSummaryOut)
def broker_summary(
    account_id: str,
    as_of: date = Query(...),
    currency: str | None = Query(default=None, description="Reporting currency (defaults to account currency)"),
    accounts: AccountRepository = Depends(get_account_repo),
) -> BrokerSummaryOut:
    account = _broker_account(accounts, account_id)
    reporting = (currency or account.currency).upper()
    return build_summary(accounts.db, account.id, as_of, currency=reporting)


@router.get("/{account_id}/positions", response_model=list[PositionOut])
def broker_positions(
    account_id: str,
    as_of: date = Query(...),
    currency: str | None = Query(default=None, description="Reporting currency (defaults to account currency)"),
    accounts: AccountRepository = Depends(get_account_repo),
) -> list[PositionOut]:
    account = _broker_account(accounts, account_id)
    reporting = (currency or account.currency).upper()
    return build_positions(accounts.db, account_id, as_of, currency=reporting)


@router.get("/{account_id}/operation-years", response_model=list[int])
def broker_operation_years(
    account_id: str,
    as_of: date = Query(...),
    accounts: AccountRepository = Depends(get_account_repo),
) -> list[int]:
    _broker_account(accounts, account_id)
    return operation_years(accounts.db, account_id, as_of)


@router.get("/{account_id}/income", response_model=list[IncomeItemOut])
def broker_income(
    account_id: str,
    as_of: date = Query(...),
    group: str = Query(default="ticker", pattern="^(month|year|ticker)$"),
    year: int | None = Query(default=None, ge=1900, le=2100),
    currency: str | None = Query(default=None, description="Reporting currency (defaults to account currency)"),
    accounts: AccountRepository = Depends(get_account_repo),
) -> list[IncomeItemOut]:
    account = _broker_account(accounts, account_id)
    reporting = (currency or account.currency).upper()
    return build_income(accounts.db, account_id, as_of, group=group, year=year, currency=reporting)


@router.get("/{account_id}/realized", response_model=list[RealizedTradeOut])
def broker_realized(
    account_id: str,
    as_of: date = Query(...),
    year: int | None = Query(default=None, ge=1900, le=2100),
    currency: str | None = Query(default=None, description="Reporting currency (defaults to account currency)"),
    accounts: AccountRepository = Depends(get_account_repo),
) -> list[RealizedTradeOut]:
    account = _broker_account(accounts, account_id)
    reporting = (currency or account.currency).upper()
    return build_realized(accounts.db, account_id, as_of, year=year, currency=reporting)


@router.get("/{account_id}/history", response_model=list[HistoryPointOut])
def broker_history(
    account_id: str,
    dates: str | None = Query(default=None, description="Comma-separated YYYY-MM-DD"),
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    currency: str | None = Query(default=None, description="Reporting currency (defaults to account currency)"),
    accounts: AccountRepository = Depends(get_account_repo),
) -> list[HistoryPointOut]:
    account = _broker_account(accounts, account_id)
    reporting = (currency or account.currency).upper()
    parsed = None
    if dates:
        parsed = [date.fromisoformat(item.strip()) for item in dates.split(",") if item.strip()]
    history_dates = resolve_history_dates(
        accounts.db,
        account_id,
        date_from=date_from,
        date_to=date_to,
        dates=parsed,
    )
    return build_history(accounts.db, account_id, history_dates, currency=reporting)
