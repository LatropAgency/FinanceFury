
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile

from app.deps import get_account_repo, get_import_repo
from app.models.entities import AccountKind, ImportBatch
from app.repositories import AccountRepository, ImportRepository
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
