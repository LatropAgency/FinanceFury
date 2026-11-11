from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status

from app.deps import get_account_repo
from app.models.entities import Account
from app.repositories import AccountRepository
from app.schemas.domain import (
    AccountCreate,
    AccountOut,
    AccountUpdate,
    FormulaPreviewIn,
    FormulaPreviewOut,
)
from app.services.capital import attach_component_amounts, build_capital_summary
from app.services.formulas import FormulaError, validate_formula

router = APIRouter(prefix="/accounts", tags=["accounts"])


def _normalize_formula(raw: str | None) -> str | None:
    if raw is None:
        return None
    text = raw.strip()
    return text or None


def _assert_formula(formula: str | None, *, as_of: date | None = None) -> None:
    if not formula:
        return
    try:
        validate_formula(formula, as_of=as_of)
    except FormulaError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid formula: {exc}") from exc


def _list_out(
    repo: AccountRepository,
    *,
    as_of: date | None = None,
    currency: str | None = None,
) -> list[AccountOut]:
    accounts = repo.list_all()
    child_counts = repo.child_counts_map()
    rows = [
        _to_out(repo, account, child_count=child_counts.get(account.id, 0)) for account in accounts
    ]
    if as_of is None:
        return rows
    summary = build_capital_summary(repo.db, as_of, currency)
    return attach_component_amounts(rows, summary.components, as_of=as_of)


def _to_out(
    repo: AccountRepository,
    account: Account,
    *,
    child_count: int | None = None,
) -> AccountOut:
    operation_count, balance_count = repo.usage_counts(account.id)
    children = child_count if child_count is not None else repo.count_children(account.id)
    parent_name = account.parent.name if account.parent is not None else None
    return AccountOut.model_validate(account).model_copy(
        update={
            "parent_id": account.parent_id,
            "parent_name": parent_name,
            "operation_count": operation_count,
            "balance_count": balance_count,
            "child_count": children,
            "is_group": children > 0,
            "can_delete": operation_count == 0 and balance_count == 0 and children == 0,
        }
    )


def _validate_parent(
    repo: AccountRepository,
    *,
    account_id: str | None,
    parent_id: str | None,
    kind,
) -> Account | None:
    if parent_id is None:
        return None
    if account_id is not None and parent_id == account_id:
        raise HTTPException(status_code=400, detail="Account cannot be its own parent")

    parent = repo.get_by_id(parent_id)
    if parent is None:
        raise HTTPException(status_code=404, detail="Parent account not found")
    if parent.parent_id is not None:
        raise HTTPException(status_code=400, detail="Nesting deeper than one level is not allowed")
    if parent.kind != kind:
        raise HTTPException(status_code=400, detail="Parent and child must share the same kind")
    return parent


@router.get("", response_model=list[AccountOut])
def list_accounts(
    as_of: date | None = None,
    currency: str | None = None,
    repo: AccountRepository = Depends(get_account_repo),
) -> list[AccountOut]:
    return _list_out(repo, as_of=as_of, currency=currency)


@router.post("/formula/preview", response_model=FormulaPreviewOut)
def preview_formula(payload: FormulaPreviewIn) -> FormulaPreviewOut:
    try:
        value = validate_formula(payload.formula, as_of=payload.as_of)
    except FormulaError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return FormulaPreviewOut(as_of=payload.as_of, value=value)


@router.post("", response_model=AccountOut, status_code=status.HTTP_201_CREATED)
def create_account(
    payload: AccountCreate,
    repo: AccountRepository = Depends(get_account_repo),
) -> AccountOut:
    _validate_parent(repo, account_id=None, parent_id=payload.parent_id, kind=payload.kind)
    fields = payload.model_dump()
    fields["currency"] = str(fields["currency"]).upper()
    fields["formula"] = _normalize_formula(fields.get("formula"))
    _assert_formula(fields["formula"])
    account = repo.create(**fields)
    return _to_out(repo, account)


@router.get("/{account_id}", response_model=AccountOut)
def get_account(
    account_id: str,
    as_of: date | None = None,
    currency: str | None = None,
    repo: AccountRepository = Depends(get_account_repo),
) -> AccountOut:
    rows = _list_out(repo, as_of=as_of, currency=currency)
    account = next((row for row in rows if row.id == account_id), None)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return account


@router.patch("/{account_id}", response_model=AccountOut)
def update_account(
    account_id: str,
    payload: AccountUpdate,
    repo: AccountRepository = Depends(get_account_repo),
) -> AccountOut:
    account = repo.get_by_id(account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")

    fields = payload.model_dump(exclude_unset=True)
    if "currency" in fields and fields["currency"] is not None:
        fields["currency"] = str(fields["currency"]).upper()
    if "formula" in fields:
        fields["formula"] = _normalize_formula(fields["formula"])
        _assert_formula(fields["formula"])
    operation_count, balance_count = repo.usage_counts(account_id)
    has_data = operation_count > 0 or balance_count > 0
    if has_data:
        blocked = [key for key in ("kind", "currency") if key in fields and fields[key] != getattr(account, key)]
        if blocked:
            raise HTTPException(
                status_code=409,
                detail=(
                    "Cannot change kind/coin while the account has "
                    "operations or balance snapshots"
                ),
            )

    next_kind = fields.get("kind", account.kind)
    child_count = repo.count_children(account_id)
    if "parent_id" in fields:
        if fields["parent_id"] is not None and child_count > 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot nest a group account under another parent",
            )
        _validate_parent(
            repo,
            account_id=account_id,
            parent_id=fields["parent_id"],
            kind=next_kind,
        )
    elif "kind" in fields and account.parent_id is not None:
        _validate_parent(
            repo,
            account_id=account_id,
            parent_id=account.parent_id,
            kind=next_kind,
        )

    if "kind" in fields and fields["kind"] != account.kind and child_count > 0:
        raise HTTPException(
            status_code=409,
            detail="Cannot change kind while the account has child accounts",
        )

    updated = repo.update(account, **fields)
    return _to_out(repo, updated)


@router.delete("/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    account_id: str,
    repo: AccountRepository = Depends(get_account_repo),
) -> None:
    account = repo.get_by_id(account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")

    operation_count, balance_count = repo.usage_counts(account_id)
    if operation_count or balance_count:
        raise HTTPException(
            status_code=409,
            detail="Cannot delete account with operations or balance snapshots",
        )
    if repo.count_children(account_id) > 0:
        raise HTTPException(
            status_code=409,
            detail="Cannot delete account with child accounts",
        )
    repo.delete(account)
