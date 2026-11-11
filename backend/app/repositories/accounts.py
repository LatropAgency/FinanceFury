from __future__ import annotations

from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import joinedload

from app.models.entities import Account, BalanceSnapshot, Operation
from app.repositories.base import BaseRepository


class AccountRepository(BaseRepository):
    def list_all(self) -> list[Account]:
        return list(
            self.db.scalars(
                select(Account).options(joinedload(Account.parent)).order_by(Account.name)
            ).unique().all()
        )

    def list_included_in_capital(self) -> list[Account]:
        return list(
            self.db.scalars(
                select(Account)
                .options(joinedload(Account.parent))
                .where(Account.include_in_capital.is_(True))
            )
            .unique()
            .all()
        )

    def get_by_id(self, account_id: str) -> Account | None:
        return self.db.get(Account, account_id)

    def count_operations(self, account_id: str) -> int:
        return int(
            self.db.scalar(
                select(func.count()).select_from(Operation).where(Operation.account_id == account_id)
            )
            or 0
        )

    def count_balances(self, account_id: str) -> int:
        return int(
            self.db.scalar(
                select(func.count())
                .select_from(BalanceSnapshot)
                .where(BalanceSnapshot.account_id == account_id)
            )
            or 0
        )

    def count_children(self, account_id: str) -> int:
        return int(
            self.db.scalar(
                select(func.count()).select_from(Account).where(Account.parent_id == account_id)
            )
            or 0
        )

    def child_counts_map(self) -> dict[str, int]:
        rows = self.db.execute(
            select(Account.parent_id, func.count())
            .where(Account.parent_id.is_not(None))
            .group_by(Account.parent_id)
        ).all()
        return {str(parent_id): int(count) for parent_id, count in rows}

    def usage_counts(self, account_id: str) -> tuple[int, int]:
        return self.count_operations(account_id), self.count_balances(account_id)

    def create(self, **fields: object) -> Account:
        account = Account(id=str(uuid4()), **fields)
        self.db.add(account)
        self.commit()
        self.refresh(account)
        return account

    def update(self, account: Account, **fields: object) -> Account:
        for key, value in fields.items():
            setattr(account, key, value)
        self.commit()
        self.refresh(account)
        return account

    def delete(self, account: Account) -> None:
        self.db.delete(account)
        self.commit()
