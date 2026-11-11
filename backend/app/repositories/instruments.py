from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import select

from app.models.entities import Instrument
from app.repositories.base import BaseRepository
from app.services.moex import MoexSecurityDetails


class InstrumentRepository(BaseRepository):
    def list_all(self) -> list[Instrument]:
        return list(self.db.scalars(select(Instrument).order_by(Instrument.ticker)).all())

    def get_by_id(self, instrument_id: str) -> Instrument | None:
        return self.db.get(Instrument, instrument_id)

    def get_by_ticker(self, ticker: str) -> Instrument | None:
        return self.db.scalar(select(Instrument).where(Instrument.ticker == ticker.upper()))

    def find_by_alias(self, ticker: str) -> Instrument | None:
        for instrument in self.list_all():
            aliases = instrument.aliases or []
            if ticker in aliases:
                return instrument
        return None

    def create(
        self,
        *,
        ticker: str,
        name: str | None = None,
        sector: str | None = None,
        currency: str = "RUB",
        aliases: list[str] | None = None,
        mic: str | None = None,
        type_name: str | None = None,
        commit: bool = True,
    ) -> Instrument:
        instrument = Instrument(
            id=str(uuid4()),
            ticker=ticker.upper(),
            name=name,
            sector=sector,
            currency=currency,
            aliases=aliases or [],
            mic=mic,
            type_name=type_name,
        )
        self.db.add(instrument)
        if commit:
            self.commit()
            self.refresh(instrument)
        else:
            self.flush()
        return instrument

    def get_or_create(
        self,
        ticker: str,
        cache: dict[str, Instrument] | None = None,
    ) -> Instrument:
        cache = cache if cache is not None else {}
        if ticker in cache:
            return cache[ticker]
        existing = self.get_by_ticker(ticker)
        if existing:
            cache[ticker] = existing
            return existing
        by_alias = self.find_by_alias(ticker)
        if by_alias:
            cache[ticker] = by_alias
            return by_alias
        instrument = self.create(ticker=ticker, currency="RUB", aliases=[], commit=False)
        cache[ticker] = instrument
        return instrument

    def apply_moex_details(
        self,
        instrument: Instrument,
        details: MoexSecurityDetails,
        *,
        commit: bool = True,
    ) -> Instrument:
        instrument.short_name = details.short_name or instrument.short_name
        instrument.name = details.name or details.short_name or instrument.name
        instrument.lat_name = details.lat_name or instrument.lat_name
        instrument.issue_name = details.issue_name or instrument.issue_name
        instrument.isin = details.isin or instrument.isin
        instrument.reg_number = details.reg_number or instrument.reg_number
        instrument.type_name = details.type_name or instrument.type_name
        instrument.sec_type = details.sec_type or instrument.sec_type
        if details.face_value is not None:
            instrument.face_value = details.face_value
        if details.list_level is not None:
            instrument.list_level = details.list_level
        instrument.mic = details.mic or instrument.mic or "MISX"
        instrument.sector = details.sector or instrument.sector
        if details.currency:
            instrument.currency = details.currency
        instrument.moex_updated_at = datetime.now(UTC)
        if commit:
            self.commit()
            self.refresh(instrument)
        return instrument

    def update(self, instrument: Instrument, **fields: object) -> Instrument:
        for key, value in fields.items():
            setattr(instrument, key, value)
        self.commit()
        self.refresh(instrument)
        return instrument

    def delete(self, instrument: Instrument) -> None:
        self.db.delete(instrument)
        self.commit()

    def ticker_map(self) -> dict[str, Instrument]:
        return {inst.ticker: inst for inst in self.list_all()}
