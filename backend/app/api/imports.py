from __future__ import annotations

import decimal
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.exc import IntegrityError

from app.deps import get_account_repo, get_balance_repo, get_import_repo
from app.models.entities import AccountKind, ImportBatch
from app.repositories import AccountRepository, BalanceRepository, ImportRepository
from app.schemas.domain import ImportBatchOut
from app.services.finam_import import import_finam_csv

router = APIRouter(prefix="/imports", tags=["imports"])


def _to_out(repo: ImportRepository, batch: ImportBatch) -> ImportBatchOut:
    payload = ImportBatchOut.model_validate(batch)
    return payload.model_copy(update={"linked_operations": repo.count_operations(batch.id)})


@router.get("", response_model=list[ImportBatchOut])
def list_imports(
    account_id: str | None = Query(default=None),
    repo: ImportRepository = Depends(get_import_repo),
) -> list[ImportBatchOut]:
    return [_to_out(repo, batch) for batch in repo.list_all(account_id)]


@router.get("/balances/template")
def download_balance_template() -> FileResponse:
    """Download a sample CSV template for balance import."""
    template_path = Path(__file__).resolve().parent.parent / "static" / "import_balances_template.csv"
    return FileResponse(
        path=template_path,
        media_type="text/csv",
        filename="balance_import_template.csv",
    )


@router.post("/finam", response_model=ImportBatchOut)
async def import_finam(
    account_id: str = Form(...),
    file: UploadFile = File(...),
    accounts: AccountRepository = Depends(get_account_repo),
) -> ImportBatchOut:
    account = accounts.get_by_id(account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if account.kind != AccountKind.broker:
        raise HTTPException(status_code=400, detail="Finam import requires a broker account")
    if accounts.count_children(account_id) > 0:
        raise HTTPException(
            status_code=400,
            detail="Import into a leaf broker account, not a group",
        )
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")
    try:
        batch = import_finam_csv(
            accounts.db,
            account_id=account_id,
            filename=file.filename or "finam.csv",
            content=content,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    imports = ImportRepository(accounts.db)
    return _to_out(imports, batch)


@router.post("/{batch_id}/revert", response_model=ImportBatchOut)
def revert_import(
    batch_id: str,
    repo: ImportRepository = Depends(get_import_repo),
) -> ImportBatchOut:
    batch = repo.get_by_id(batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="Import batch not found")
    if batch.reverted_at is not None:
        raise HTTPException(status_code=409, detail="Import batch already reverted")
    reverted = repo.revert_batch(batch)
    return _to_out(repo, reverted)


@router.post("/balances", response_model=ImportBatchOut)
async def import_balances(
    account_id: str = Form(...),
    file: UploadFile = File(...),
    balance_repo: BalanceRepository = Depends(get_balance_repo),
    import_repo: ImportRepository = Depends(get_import_repo),
) -> ImportBatchOut:
    """Import balance snapshots from a semicolon-delimited CSV (date;amount)."""
    account_repo = AccountRepository(import_repo.db)
    account = account_repo.get_by_id(account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")

    # Decode UTF-8 BOM if present (utf-8-sig strips it automatically)
    text = content.decode("utf-8-sig")
    lines = [line.strip() for line in text.splitlines() if line.strip()]

    if len(lines) < 2:
        raise HTTPException(status_code=400, detail="CSV must have a header row and at least one data row")

    # Parse header — expect date;amount
    headers = [h.strip().lower() for h in lines[0].split(";")]
    try:
        date_idx = headers.index("date")
        amount_idx = headers.index("amount")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"CSV must include 'date' and 'amount' columns: {e}") from e

    batch = import_repo.create_batch(filename=file.filename or "balances.csv", account_id=account_id)
    errors: list[dict[str, Any]] = []
    inserted = 0

    for row_num, line in enumerate(lines[1:], start=2):
        cols = [c.strip() for c in line.split(";")]
        if len(cols) < max(date_idx + 1, amount_idx + 1):
            errors.append({"row": row_num, "error": f"Expected at least {max(date_idx, amount_idx) + 1} columns"})
            continue
        try:
            balance_date = date.fromisoformat(cols[date_idx])
            amount = Decimal(cols[amount_idx])
        except (decimal.InvalidOperation, ValueError) as exc:
            errors.append({"row": row_num, "error": str(exc)})
            continue

        try:
            balance_repo.upsert(account_id=account_id, balance_date=balance_date, amount=amount)
            inserted += 1
        except (ValueError, IntegrityError) as exc:
            errors.append({"row": row_num, "error": str(exc)})
            continue

    batch.rows_total = len(lines) - 1
    batch.rows_inserted = inserted
    batch.rows_skipped = 0
    batch.rows_failed = len(errors)
    batch.errors = errors
    import_repo.commit()
    import_repo.refresh(batch)

    return _to_out(import_repo, batch)
