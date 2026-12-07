from __future__ import annotations

from datetime import date
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import joinedload

from app.models.entities import Instrument, Operation, OperationType
from app.repositories.base import BaseRepository


class OperationRepository(BaseRepository):
    def list_all(self) -> list[Operation]:
        return list(self.db.scalars(select(Operation).order_by(Operation.seq)).all())

    def get_by_id(self, operation_id: str, *, with_instrument: bool = False) -> Operation | None:
        if not with_instrument:
            return self.db.get(Operation, operation_id)
        return self.db.scalar(
            select(Operation)
            .where(Operation.id == operation_id)
            .options(joinedload(Operation.instrument))
        )

    def list_for_account(self, account_id: str) -> list[Operation]:
        return list(
            self.db.scalars(
                select(Operation)
                .where(Operation.account_id == account_id)
                .options(joinedload(Operation.instrument))
            ).all()
        )

    def list_distinct_dates(self, account_id: str) -> list[date]:
        return list(
            self.db.scalars(
                select(Operation.op_date).where(Operation.account_id == account_id).distinct()
            ).all()
        )

    def get_oldest_date(self) -> date | None:
        return self.db.scalar(select(func.min(Operation.op_date)))

    def earliest_for_account(self, account_id: str) -> date | None:
        return self.db.scalar(
            select(func.min(Operation.op_date)).where(Operation.account_id == account_id)
        )

    def list_distinct_currencies(self) -> list[str]:
        rows = self.db.scalars(select(Operation.currency).distinct()).all()
        return sorted({str(code).upper() for code in rows if code})

    def list_traded_instruments(self) -> list[tuple[str, str, date]]:
        """Return (instrument_id, ticker, first_trade_date) for buy/sell ops."""
        rows = self.db.execute(
            select(
                Instrument.id,
                Instrument.ticker,
                func.min(Operation.op_date),
            )
            .join(Instrument, Instrument.id == Operation.instrument_id)
            .where(Operation.type.in_([OperationType.buy, OperationType.sell]))
            .group_by(Instrument.id, Instrument.ticker)
            .order_by(Instrument.ticker)
        ).all()
        result: list[tuple[str, str, date]] = []
        for instrument_id, ticker, first_date in rows:
            if first_date is None:
                continue
            result.append((instrument_id, ticker, first_date))
        return result

    def list_source_hashes(self, account_id: str) -> set[str]:
        rows = self.db.scalars(
            select(Operation.source_hash).where(
                Operation.account_id == account_id,
                Operation.source_hash.is_not(None),
            )
        ).all()
        return {row for row in rows if row is not None}

    def list_filtered(
        self,
        *,
        account_id: str | None = None,
        op_type: OperationType | None = None,
        instrument_id: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        page: int = 1,
        page_size: int = 50,
    ) -> tuple[list[Operation], int]:
        query = select(Operation).options(
            joinedload(Operation.instrument),
            joinedload(Operation.import_batch),
        )
        count_query = select(func.count()).select_from(Operation)
        if account_id:
            query = query.where(Operation.account_id == account_id)
            count_query = count_query.where(Operation.account_id == account_id)
        if op_type:
            query = query.where(Operation.type == op_type)
            count_query = count_query.where(Operation.type == op_type)
        if date_from:
            query = query.where(Operation.op_date >= date_from)
            count_query = count_query.where(Operation.op_date >= date_from)
        if date_to:
            query = query.where(Operation.op_date <= date_to)
            count_query = count_query.where(Operation.op_date <= date_to)
        if instrument_id:
            query = query.where(Operation.instrument_id == instrument_id)
            count_query = count_query.where(Operation.instrument_id == instrument_id)

        total = self.db.scalar(count_query) or 0
        rows = self.db.scalars(
            query.order_by(Operation.op_date.desc(), Operation.seq.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).unique().all()
        return list(rows), total

    def create(self, *, commit: bool = True, **fields: object) -> Operation:
        operation = Operation(id=str(uuid4()), **fields)
        self.db.add(operation)
        if commit:
            self.commit()
        return operation

    def update(self, operation: Operation, **fields: object) -> Operation:
        for key, value in fields.items():
            setattr(operation, key, value)
        self.commit()
        refreshed = self.get_by_id(operation.id, with_instrument=True)
        assert refreshed is not None
        return refreshed

    def delete(self, operation: Operation) -> None:
        self.db.delete(operation)
        self.commit()

    def add_pending(self, operation: Operation) -> None:
        self.db.add(operation)
