from fastapi import APIRouter, Depends, HTTPException, status

from app.deps import get_account_repo, get_balance_repo
from app.models.entities import AccountKind, BalanceSnapshot
from app.repositories import AccountRepository, BalanceRepository
from app.schemas.domain import BalanceCreate, BalanceOut, BalanceUpdate

router = APIRouter(prefix="/balances", tags=["balances"])


def _assert_balance_account(accounts: AccountRepository, account_id: str) -> None:
    account = accounts.get_by_id(account_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if account.kind == AccountKind.broker:
        raise HTTPException(
            status_code=400,
            detail="Broker accounts use operations, not balance snapshots",
        )
    if accounts.count_children(account_id) > 0:
        raise HTTPException(
            status_code=400,
            detail="Group accounts cannot hold balance snapshots; use a child account",
        )


@router.get("", response_model=list[BalanceOut])
def list_balances(
    account_id: str | None = None,
    repo: BalanceRepository = Depends(get_balance_repo),
) -> list[BalanceSnapshot]:
    return repo.list_all(account_id=account_id)


@router.post("", response_model=BalanceOut, status_code=status.HTTP_201_CREATED)
def create_balance(
    payload: BalanceCreate,
    accounts: AccountRepository = Depends(get_account_repo),
    repo: BalanceRepository = Depends(get_balance_repo),
) -> BalanceSnapshot:
    _assert_balance_account(accounts, payload.account_id)
    return repo.upsert(
        account_id=payload.account_id,
        balance_date=payload.date,
        amount=payload.amount,
    )


@router.patch("/{balance_id}", response_model=BalanceOut)
def update_balance(
    balance_id: str,
    payload: BalanceUpdate,
    accounts: AccountRepository = Depends(get_account_repo),
    repo: BalanceRepository = Depends(get_balance_repo),
) -> BalanceSnapshot:
    row = repo.get_by_id(balance_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Balance not found")

    fields = payload.model_dump(exclude_unset=True)
    if "account_id" in fields:
        _assert_balance_account(accounts, fields["account_id"])

    try:
        return repo.update(
            row,
            account_id=fields.get("account_id"),
            balance_date=fields.get("date"),
            amount=fields.get("amount"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{balance_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_balance(
    balance_id: str,
    repo: BalanceRepository = Depends(get_balance_repo),
) -> None:
    row = repo.get_by_id(balance_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Balance not found")
    repo.delete(row)
