from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.deps import get_instrument_repo, get_operation_repo
from app.models.entities import Operation, OperationSource, OperationType
from app.repositories import InstrumentRepository, OperationRepository
from app.schemas.common import PaginatedMeta
from app.schemas.domain import OperationCreate, OperationListOut, OperationOut, OperationUpdate
from app.services.finam_import import normalize_ticker

router = APIRouter(prefix="/operations", tags=["operations"])


def _to_out(op: Operation) -> OperationOut:
    return OperationOut(
        id=op.id,
        account_id=op.account_id,
        op_date=op.op_date,
        op_time=op.op_time,
        seq=op.seq,
        type=op.type,
        instrument_id=op.instrument_id,
        ticker=op.instrument.ticker if op.instrument else None,
        quantity=op.quantity,
        price=op.price,
        amount=op.amount,
        currency=op.currency,
        dividend_gross=op.dividend_gross,
        tax=op.tax,
        comment=op.comment,
        source=op.source,
        source_hash=op.source_hash,
        import_batch_id=op.import_batch_id,
        import_filename=op.import_batch.filename if op.import_batch else None,
        created_at=op.created_at,
    )


@router.get("", response_model=OperationListOut)
def list_operations(
    account_id: str | None = None,
    op_type: OperationType | None = Query(default=None, alias="type"),
    ticker: str | None = None,
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=500),
    instruments: InstrumentRepository = Depends(get_instrument_repo),
    operations: OperationRepository = Depends(get_operation_repo),
) -> OperationListOut:
    instrument_id = None
    if ticker:
        instrument = instruments.get_by_ticker(ticker)
        if instrument is None:
            return OperationListOut(items=[], meta=PaginatedMeta(total=0, page=page, page_size=page_size))
        instrument_id = instrument.id

    rows, total = operations.list_filtered(
        account_id=account_id,
        op_type=op_type,
        instrument_id=instrument_id,
        date_from=date_from,
        date_to=date_to,
        page=page,
        page_size=page_size,
    )
    return OperationListOut(
        items=[_to_out(op) for op in rows],
        meta=PaginatedMeta(total=total, page=page, page_size=page_size),
    )


@router.post("", response_model=OperationOut, status_code=status.HTTP_201_CREATED)
def create_operation(
    payload: OperationCreate,
    instruments: InstrumentRepository = Depends(get_instrument_repo),
    operations: OperationRepository = Depends(get_operation_repo),
) -> OperationOut:
    instrument_id = payload.instrument_id
    if instrument_id is None and payload.ticker:
        ticker = normalize_ticker(payload.ticker)
        if ticker:
            instrument = instruments.get_or_create(ticker)
            instrument_id = instrument.id
            operations.commit()

    op = operations.create(
        account_id=payload.account_id,
        op_date=payload.op_date,
        op_time=payload.op_time,
        seq=payload.seq,
        type=payload.type,
        instrument_id=instrument_id,
        quantity=payload.quantity,
        price=payload.price,
        amount=abs(payload.amount),
        currency=payload.currency,
        dividend_gross=payload.dividend_gross,
        tax=payload.tax,
        comment=payload.comment,
        source=OperationSource.manual,
    )
    loaded = operations.get_by_id(op.id, with_instrument=True)
    assert loaded is not None
    return _to_out(loaded)


@router.patch("/{operation_id}", response_model=OperationOut)
def update_operation(
    operation_id: str,
    payload: OperationUpdate,
    instruments: InstrumentRepository = Depends(get_instrument_repo),
    operations: OperationRepository = Depends(get_operation_repo),
) -> OperationOut:
    op = operations.get_by_id(operation_id, with_instrument=True)
    if op is None:
        raise HTTPException(status_code=404, detail="Operation not found")
    data = payload.model_dump(exclude_unset=True)
    if "ticker" in data:
        raw_ticker = data.pop("ticker")
        ticker = normalize_ticker(raw_ticker) if raw_ticker else None
        if ticker:
            instrument = instruments.get_or_create(ticker)
            data["instrument_id"] = instrument.id
        else:
            data["instrument_id"] = None
    if "amount" in data and data["amount"] is not None:
        data["amount"] = abs(data["amount"])
    updated = operations.update(op, **data)
    return _to_out(updated)


@router.delete("/{operation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_operation(
    operation_id: str,
    operations: OperationRepository = Depends(get_operation_repo),
) -> None:
    op = operations.get_by_id(operation_id)
    if op is None:
        raise HTTPException(status_code=404, detail="Operation not found")
    operations.delete(op)
