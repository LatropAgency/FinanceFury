from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.deps import get_instrument_repo, get_okx_service, get_price_repo
from app.models.entities import Price, PriceSource
from app.repositories import InstrumentRepository, PriceRepository
from app.schemas.domain import OkxSyncResult, PriceCreate, PriceOut, PriceTickerSummaryOut
from app.services.finam_import import normalize_ticker
from app.services.okx import OkxService

router = APIRouter(prefix="/prices", tags=["prices"])


def _to_out(row: Price) -> PriceOut:
    return PriceOut(
        id=row.id,
        instrument_id=row.instrument_id,
        ticker=row.instrument.ticker if row.instrument else None,
        date=row.date,
        price=row.price,
        source=row.source,
    )


@router.get("/summary", response_model=list[PriceTickerSummaryOut])
def prices_summary(prices: PriceRepository = Depends(get_price_repo)) -> list[PriceTickerSummaryOut]:
    return [PriceTickerSummaryOut.model_validate(row) for row in prices.summarize_by_ticker()]


@router.get("", response_model=list[PriceOut])
def list_prices(
    limit: int = 500,
    ticker: str | None = Query(default=None),
    instrument_id: str | None = Query(default=None),
    prices: PriceRepository = Depends(get_price_repo),
) -> list[PriceOut]:
    # Filtered series can be long (MOEX/OKX history); allow a higher cap.
    capped = max(1, min(limit, 20000 if ticker or instrument_id else 5000))
    return [
        _to_out(row)
        for row in prices.list_all(limit=capped, ticker=ticker, instrument_id=instrument_id)
    ]


@router.post("", response_model=PriceOut, status_code=status.HTTP_201_CREATED)
def create_price(
    payload: PriceCreate,
    instruments: InstrumentRepository = Depends(get_instrument_repo),
    prices: PriceRepository = Depends(get_price_repo),
) -> PriceOut:
    instrument_id = payload.instrument_id
    if instrument_id is None:
        if not payload.ticker:
            raise HTTPException(status_code=400, detail="instrument_id or ticker required")
        ticker = normalize_ticker(payload.ticker)
        if not ticker:
            raise HTTPException(status_code=400, detail="Invalid ticker")
        created = instruments.get_or_create(ticker)
        instruments.commit()
        instrument_id = created.id
    else:
        found = instruments.get_by_id(instrument_id)
        if found is None:
            raise HTTPException(status_code=404, detail="Instrument not found")

    row, _action = prices.upsert(
        instrument_id=instrument_id,
        price_date=payload.date,
        price=payload.price,
        source=payload.source,
    )
    return _to_out(row)


@router.post("/okx/sync", response_model=OkxSyncResult)
def sync_okx_prices(
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    coins: str | None = Query(default=None, description="Comma-separated coins, e.g. BTC,ETH"),
    okx: OkxService = Depends(get_okx_service),
) -> OkxSyncResult:
    coin_list = None
    if coins:
        coin_list = [item.strip().upper() for item in coins.split(",") if item.strip()]
    return okx.sync_coins(coins=coin_list, date_from=date_from, date_to=date_to)


@router.delete("/{price_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_price(
    price_id: str,
    prices: PriceRepository = Depends(get_price_repo),
) -> None:
    row = prices.get_by_id(price_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Price not found")
    if row.source != PriceSource.manual:
        raise HTTPException(status_code=400, detail="Only manual prices can be deleted")
    prices.delete(row)
