from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any
from uuid import uuid4

from sqlalchemy import select

from app.models.entities import BalanceSnapshot
from app.repositories.base import BaseRepository


class BalanceRepository(BaseRepository):
    def list_all(self, account_id: str | None = None) -> list[BalanceSnapshot]:
        query = select(BalanceSnapshot)
        if account_id:
            query = query.where(BalanceSnapshot.account_id == account_id)
        return list(self.db.scalars(query.order_by(BalanceSnapshot.date.desc())).all())

    def get_by_id(self, balance_id: str) -> BalanceSnapshot | None:
        return self.db.get(BalanceSnapshot, balance_id)

    def get_by_account_date(self, account_id: str, balance_date: date) -> BalanceSnapshot | None:
        return self.db.scalar(
            select(BalanceSnapshot).where(
                BalanceSnapshot.account_id == account_id,
                BalanceSnapshot.date == balance_date,
            )
        )

    def get_as_of(self, account_id: str, as_of: date) -> BalanceSnapshot | None:
        return self.db.scalar(
            select(BalanceSnapshot)
            .where(BalanceSnapshot.account_id == account_id, BalanceSnapshot.date <= as_of)
            .order_by(BalanceSnapshot.date.desc())
            .limit(1)
        )

    def list_distinct_dates(self) -> list[date]:
        return list(self.db.scalars(select(BalanceSnapshot.date).distinct()).all())

    def upsert(self, *, account_id: str, balance_date: date, amount: Decimal) -> BalanceSnapshot:
        existing = self.get_by_account_date(account_id, balance_date)
        if existing:
            existing.amount = amount
            self.commit()
            self.refresh(existing)
            return existing
        row = BalanceSnapshot(
            id=str(uuid4()),
            account_id=account_id,
            date=balance_date,
            amount=amount,
        )
        self.db.add(row)
        self.commit()
        self.refresh(row)
        return row

    def update(
        self,
        balance: BalanceSnapshot,
        *,
        account_id: str | None = None,
        balance_date: date | None = None,
        amount: Decimal | None = None,
    ) -> BalanceSnapshot:
        next_account_id = account_id or balance.account_id
        next_date = balance_date or balance.date
        conflict = self.get_by_account_date(next_account_id, next_date)
        if conflict is not None and conflict.id != balance.id:
            raise ValueError("Balance snapshot already exists for this account and date")
        if account_id is not None:
            balance.account_id = account_id
        if balance_date is not None:
            balance.date = balance_date
        if amount is not None:
            balance.amount = amount
        self.commit()
        self.refresh(balance)
        return balance

    def delete(self, balance: BalanceSnapshot) -> None:
        self.db.delete(balance)
        self.commit()

    def list_with_account_kind(
        self, account_id: str | None = None
    ) -> list[tuple[BalanceSnapshot, str | None, str | None, Any, str | None]]:
        """Return (balance_snapshot, name, parent_name, currency, kind, note)."""
        from app.models.entities import Account as Acc
        from sqlalchemy.orm import aliased

        ParentAcc = aliased(Acc)

        query = (
            select(
                BalanceSnapshot,
                Acc.name.label("name"),
                ParentAcc.name.label("parent_name"),
                Acc.currency,
                Acc.kind,
                Acc.note,
            )
            .join(Acc, BalanceSnapshot.account_id == Acc.id)
            .outerjoin(ParentAcc, Acc.parent_id == ParentAcc.id)
            .order_by(BalanceSnapshot.date.desc())
        )
        if account_id:
            query = query.where(BalanceSnapshot.account_id == account_id)
        return list(self.db.execute(query).all())
