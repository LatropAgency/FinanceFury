from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_cbr_service, get_okx_service
from app.schemas.domain import CapitalHistoryPointOut, CapitalSummaryOut
from app.services.capital import (
    build_capital_history,
    build_capital_summary,
    resolve_capital_history_dates,
)
from app.services.cbr import CbrService
from app.services.okx import OkxService

router = APIRouter(prefix="/capital", tags=["capital"])


@router.get("/summary", response_model=CapitalSummaryOut)
def capital_summary(
    as_of: date = Query(...),
    currency: str | None = None,
    db: Session = Depends(get_db),
    cbr: CbrService = Depends(get_cbr_service),
    okx: OkxService = Depends(get_okx_service),
) -> CapitalSummaryOut:
    return build_capital_summary(db, as_of, currency=currency, cbr=cbr, okx=okx)


@router.get("/history", response_model=list[CapitalHistoryPointOut])
def capital_history(
    dates: str | None = Query(default=None, description="Comma-separated YYYY-MM-DD"),
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    currency: str | None = None,
    db: Session = Depends(get_db),
    cbr: CbrService = Depends(get_cbr_service),
    okx: OkxService = Depends(get_okx_service),
) -> list[CapitalHistoryPointOut]:
    parsed = None
    if dates:
        parsed = [date.fromisoformat(item.strip()) for item in dates.split(",") if item.strip()]
    history_dates = resolve_capital_history_dates(
        db,
        date_from=date_from,
        date_to=date_to,
        dates=parsed,
    )
    return build_capital_history(db, history_dates, currency=currency, cbr=cbr, okx=okx)
