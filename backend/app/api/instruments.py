from fastapi import APIRouter, Depends, HTTPException, status

from app.deps import get_instrument_repo
from app.models.entities import Instrument
from app.repositories import InstrumentRepository
from app.schemas.domain import InstrumentCreate, InstrumentOut, InstrumentUpdate

router = APIRouter(prefix="/instruments", tags=["instruments"])


@router.get("", response_model=list[InstrumentOut])
def list_instruments(repo: InstrumentRepository = Depends(get_instrument_repo)) -> list[Instrument]:
    return repo.list_all()


@router.post("", response_model=InstrumentOut, status_code=status.HTTP_201_CREATED)
def create_instrument(
    payload: InstrumentCreate,
    repo: InstrumentRepository = Depends(get_instrument_repo),
) -> Instrument:
    ticker = payload.ticker.strip().upper()
    if repo.get_by_ticker(ticker):
        raise HTTPException(status_code=400, detail="Ticker already exists")
    return repo.create(
        ticker=ticker,
        name=payload.name,
        sector=payload.sector,
        currency=payload.currency,
        aliases=payload.aliases or [],
    )


@router.patch("/{instrument_id}", response_model=InstrumentOut)
def update_instrument(
    instrument_id: str,
    payload: InstrumentUpdate,
    repo: InstrumentRepository = Depends(get_instrument_repo),
) -> Instrument:
    instrument = repo.get_by_id(instrument_id)
    if instrument is None:
        raise HTTPException(status_code=404, detail="Instrument not found")
    return repo.update(instrument, **payload.model_dump(exclude_unset=True))


@router.delete("/{instrument_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_instrument(
    instrument_id: str,
    repo: InstrumentRepository = Depends(get_instrument_repo),
) -> None:
    instrument = repo.get_by_id(instrument_id)
    if instrument is None:
        raise HTTPException(status_code=404, detail="Instrument not found")
    repo.delete(instrument)
