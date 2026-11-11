from datetime import date as date_cls
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.deps import get_cbr_service, get_fx_repo
from app.models.entities import FxRate, FxSource
from app.repositories import FxRepository
from app.schemas.domain import (
    FxAsOfOut,
    FxCurrencySummaryOut,
    FxRateCreate,
    FxRateOut,
    FxSyncResult,
)
from app.services.cbr import CbrService

router = APIRouter(prefix="/fx", tags=["fx"])


@router.get("/summary", response_model=list[FxCurrencySummaryOut])
def fx_summary(repo: FxRepository = Depends(get_fx_repo)) -> list[FxCurrencySummaryOut]:
    return [FxCurrencySummaryOut.model_validate(row) for row in repo.summarize_by_currency()]


@router.get("", response_model=list[FxRateOut])
def list_fx(
    currency: str | None = Query(default=None),
    repo: FxRepository = Depends(get_fx_repo),
) -> list[FxRate]:
    return repo.list_all(currency=currency)


@router.get("/as-of", response_model=FxAsOfOut)
def fx_as_of(
    date: str = Query(..., description="YYYY-MM-DD"),
    currencies: str = Query(default="USD,CNY"),
    repo: FxRepository = Depends(get_fx_repo),
    cbr: CbrService = Depends(get_cbr_service),
) -> FxAsOfOut:
    try:
        as_of = date_cls.fromisoformat(date)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid date format, use YYYY-MM-DD") from exc

    codes = [c.strip().upper() for c in currencies.split(",") if c.strip()]
    rates: dict[str, Decimal] = {"RUB": Decimal("1")}
    sources: dict[str, str] = {"RUB": "identity"}

    for code in codes:
        if code == "RUB":
            continue
        cbr.ensure_rate(code, as_of)
        value = cbr.get_rate(code, as_of)
        if value is None:
            sources[code] = "missing"
            continue
        rates[code] = value
        manual = repo.get_latest(code, as_of, FxSource.manual)
        cbr_row = repo.get_latest(code, as_of, FxSource.cbr)
        if manual and cbr_row:
            sources[code] = "manual" if manual.date >= cbr_row.date else "cbr"
        elif manual:
            sources[code] = "manual"
        elif cbr_row:
            sources[code] = "cbr"
        else:
            sources[code] = "missing"

    return FxAsOfOut(date=as_of, rates=rates, sources=sources)


@router.post("", response_model=FxRateOut, status_code=status.HTTP_201_CREATED)
def create_fx(
    payload: FxRateCreate,
    repo: FxRepository = Depends(get_fx_repo),
) -> FxRate:
    return repo.upsert(
        currency=payload.currency,
        rate_date=payload.date,
        rub_per_unit=payload.rub_per_unit,
        source=payload.source,
    )


@router.post("/sync", response_model=FxSyncResult)
def sync_fx(
    date_from: str = Query(alias="from"),
    date_to: str = Query(alias="to"),
    currencies: str = Query(default="USD,CNY"),
    cbr: CbrService = Depends(get_cbr_service),
) -> FxSyncResult:
    try:
        start = date_cls.fromisoformat(date_from)
        end = date_cls.fromisoformat(date_to)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid date format, use YYYY-MM-DD") from exc
    codes = [c.strip().upper() for c in currencies.split(",") if c.strip()]
    return cbr.sync_rates(date_from=start, date_to=end, currencies=codes)


@router.delete("/{fx_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_fx(
    fx_id: str,
    repo: FxRepository = Depends(get_fx_repo),
) -> None:
    row = repo.get_by_id(fx_id)
    if row is None:
        raise HTTPException(status_code=404, detail="FX rate not found")
    if row.source != FxSource.manual:
        raise HTTPException(status_code=400, detail="Only manual FX rates can be deleted")
    repo.delete(row)
