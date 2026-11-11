from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import joinedload

from app.models.entities import Instrument, Price, PriceSource
from app.repositories.base import BaseRepository


class PriceRepository(BaseRepository):
    def list_all(
        self,
        *,
        limit: int | None = None,
        ticker: str | None = None,
        instrument_id: str | None = None,
    ) -> list[Price]:
        query = select(Price).options(joinedload(Price.instrument))
        if instrument_id:
            query = query.where(Price.instrument_id == instrument_id).order_by(Price.date.asc())
        elif ticker:
            query = (
                query.join(Instrument)
                .where(Instrument.ticker == ticker.upper())
                .order_by(Price.date.asc())
            )
        else:
            query = query.order_by(Price.date.desc())
        if limit is not None:
            query = query.limit(limit)
        return list(self.db.scalars(query).unique().all())

    def summarize_by_ticker(self) -> list[dict[str, object]]:
        """One row per instrument with price history: counts + latest close."""
        counts = {
            instrument_id: int(count)
            for instrument_id, count in self.db.execute(
                select(Price.instrument_id, func.count())
                .group_by(Price.instrument_id)
            ).all()
        }
        if not counts:
            return []

        latest_dates = dict(
            self.db.execute(
                select(Price.instrument_id, func.max(Price.date)).group_by(Price.instrument_id)
            ).all()
        )
        first_dates = dict(
            self.db.execute(
                select(Price.instrument_id, func.min(Price.date)).group_by(Price.instrument_id)
            ).all()
        )

        rows: list[dict[str, object]] = []
        for instrument_id, last_date in latest_dates.items():
            price_row = self.db.scalar(
                select(Price)
                .where(Price.instrument_id == instrument_id, Price.date == last_date)
                .options(joinedload(Price.instrument))
                .limit(1)
            )
            if price_row is None or price_row.instrument is None:
                continue
            rows.append(
                {
                    "instrument_id": instrument_id,
                    "ticker": price_row.instrument.ticker,
                    "name": price_row.instrument.short_name or price_row.instrument.name,
                    "points": counts.get(instrument_id, 0),
                    "first_date": first_dates.get(instrument_id, last_date),
                    "last_date": last_date,
                    "last_price": price_row.price,
                    "last_source": price_row.source,
                }
            )
        rows.sort(key=lambda item: str(item["ticker"]))
        return rows

    def get_by_id(self, price_id: str) -> Price | None:
        return self.db.get(Price, price_id)

    def get_by_id_with_instrument(self, price_id: str) -> Price | None:
        return self.db.scalar(
            select(Price).where(Price.id == price_id).options(joinedload(Price.instrument))
        )

    def get_by_instrument_date(self, instrument_id: str, price_date: date) -> Price | None:
        return self.db.scalar(
            select(Price).where(Price.instrument_id == instrument_id, Price.date == price_date)
        )

    def get_as_of(self, instrument_id: str, as_of: date) -> Price | None:
        return self.db.scalar(
            select(Price)
            .where(Price.instrument_id == instrument_id, Price.date <= as_of)
            .order_by(Price.date.desc())
            .limit(1)
        )

    def list_for_instrument_range(
        self,
        instrument_id: str,
        date_from: date,
        date_to: date,
    ) -> list[Price]:
        return list(
            self.db.scalars(
                select(Price).where(
                    Price.instrument_id == instrument_id,
                    Price.date >= date_from,
                    Price.date <= date_to,
                )
            ).all()
        )

    def count_for_instrument(self, instrument_id: str, source: PriceSource | None = None) -> int:
        query = select(func.count()).select_from(Price).where(Price.instrument_id == instrument_id)
        if source is not None:
            query = query.where(Price.source == source)
        return int(self.db.scalar(query) or 0)

    def upsert(
        self,
        *,
        instrument_id: str,
        price_date: date,
        price: Decimal,
        source: PriceSource = PriceSource.manual,
        commit: bool = True,
        protect_manual: bool = False,
    ) -> tuple[Price, str]:
        """Upsert a price. Returns (row, action) where action is inserted|updated|skipped."""
        existing = self.get_by_instrument_date(instrument_id, price_date)
        if existing:
            if protect_manual and existing.source == PriceSource.manual and source != PriceSource.manual:
                return existing, "skipped"
            existing.price = price
            existing.source = source
            if commit:
                self.commit()
                row = self.get_by_id_with_instrument(existing.id)
                assert row is not None
                return row, "updated"
            return existing, "updated"
        row = Price(
            id=str(uuid4()),
            instrument_id=instrument_id,
            date=price_date,
            price=price,
            source=source,
        )
        self.db.add(row)
        if commit:
            self.commit()
            loaded = self.get_by_id_with_instrument(row.id)
            assert loaded is not None
            return loaded, "inserted"
        return row, "inserted"

    def bulk_upsert_source(
        self,
        *,
        instrument_id: str,
        rows: list[tuple[date, Decimal]],
        source: PriceSource,
    ) -> tuple[int, int]:
        """Upsert many closes for a source. Protects manual rows. Returns (upserted, skipped)."""
        if not rows:
            return 0, 0
        date_from = min(item[0] for item in rows)
        date_to = max(item[0] for item in rows)
        existing_rows = self.list_for_instrument_range(instrument_id, date_from, date_to)
        by_date = {row.date: row for row in existing_rows}
        upserted = 0
        skipped = 0
        for trade_date, close in rows:
            existing = by_date.get(trade_date)
            if existing is not None:
                if existing.source == PriceSource.manual:
                    skipped += 1
                    continue
                existing.price = close
                existing.source = source
                upserted += 1
                continue
            row = Price(
                id=str(uuid4()),
                instrument_id=instrument_id,
                date=trade_date,
                price=close,
                source=source,
            )
            self.db.add(row)
            by_date[trade_date] = row
            upserted += 1
        self.commit()
        return upserted, skipped

    def bulk_upsert_moex(
        self,
        *,
        instrument_id: str,
        rows: list[tuple[date, Decimal]],
    ) -> tuple[int, int]:
        """Upsert many MOEX closes. Protects manual rows. Returns (upserted, skipped)."""
        return self.bulk_upsert_source(
            instrument_id=instrument_id,
            rows=rows,
            source=PriceSource.moex,
        )

    def bulk_upsert_okx(
        self,
        *,
        instrument_id: str,
        rows: list[tuple[date, Decimal]],
    ) -> tuple[int, int]:
        """Upsert many OKX closes. Protects manual rows. Returns (upserted, skipped)."""
        return self.bulk_upsert_source(
            instrument_id=instrument_id,
            rows=rows,
            source=PriceSource.okx,
        )

    def delete(self, price: Price) -> None:
        self.db.delete(price)
        self.commit()
