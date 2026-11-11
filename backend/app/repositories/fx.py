from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import func, select

from app.models.entities import FxRate, FxSource
from app.repositories.base import BaseRepository


class FxRepository(BaseRepository):
    def list_all(self, *, currency: str | None = None) -> list[FxRate]:
        query = select(FxRate)
        if currency:
            query = query.where(FxRate.currency == currency.upper()).order_by(FxRate.date.asc())
        else:
            query = query.order_by(FxRate.date.desc(), FxRate.currency)
        return list(self.db.scalars(query).all())

    def summarize_by_currency(self) -> list[dict[str, object]]:
        currencies = [
            str(code)
            for code in self.db.scalars(select(FxRate.currency).distinct()).all()
            if code
        ]
        rows: list[dict[str, object]] = []
        for code in sorted(currencies):
            points = int(
                self.db.scalar(
                    select(func.count()).select_from(FxRate).where(FxRate.currency == code)
                )
                or 0
            )
            first_date = self.db.scalar(
                select(func.min(FxRate.date)).where(FxRate.currency == code)
            )
            last_date = self.db.scalar(
                select(func.max(FxRate.date)).where(FxRate.currency == code)
            )
            if first_date is None or last_date is None:
                continue
            # Prefer manual latest on last_date, else any latest.
            last_row = self.get_exact(code, last_date, FxSource.manual) or self.db.scalar(
                select(FxRate)
                .where(FxRate.currency == code, FxRate.date == last_date)
                .limit(1)
            )
            if last_row is None:
                continue
            rows.append(
                {
                    "currency": code,
                    "points": points,
                    "first_date": first_date,
                    "last_date": last_date,
                    "last_rate": last_row.rub_per_unit,
                    "last_source": last_row.source,
                }
            )
        return rows

    def get_by_id(self, fx_id: str) -> FxRate | None:
        return self.db.get(FxRate, fx_id)

    def get_exact(self, currency: str, rate_date: date, source: FxSource) -> FxRate | None:
        return self.db.scalar(
            select(FxRate).where(
                FxRate.currency == currency.upper(),
                FxRate.date == rate_date,
                FxRate.source == source,
            )
        )

    def get_latest(self, currency: str, as_of: date, source: FxSource) -> FxRate | None:
        return self.db.scalar(
            select(FxRate)
            .where(
                FxRate.currency == currency.upper(),
                FxRate.date <= as_of,
                FxRate.source == source,
            )
            .order_by(FxRate.date.desc())
            .limit(1)
        )

    def upsert(
        self,
        *,
        currency: str,
        rate_date: date,
        rub_per_unit: Decimal,
        source: FxSource,
        commit: bool = True,
    ) -> FxRate:
        existing = self.get_exact(currency, rate_date, source)
        if existing:
            existing.rub_per_unit = rub_per_unit
            if commit:
                self.commit()
                self.refresh(existing)
            return existing
        row = FxRate(
            id=str(uuid4()),
            currency=currency.upper(),
            date=rate_date,
            rub_per_unit=rub_per_unit,
            source=source,
        )
        self.db.add(row)
        if commit:
            self.commit()
            self.refresh(row)
        return row

    def create_cbr(
        self,
        *,
        currency: str,
        rate_date: date,
        rub_per_unit: Decimal,
        commit: bool = True,
    ) -> FxRate:
        return self.upsert(
            currency=currency,
            rate_date=rate_date,
            rub_per_unit=rub_per_unit,
            source=FxSource.cbr,
            commit=commit,
        )

    def delete(self, rate: FxRate) -> None:
        self.db.delete(rate)
        self.commit()
