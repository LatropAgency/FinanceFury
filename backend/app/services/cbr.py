from __future__ import annotations

from collections.abc import Callable
from datetime import date, timedelta
from decimal import Decimal
from xml.etree import ElementTree as ET

import httpx

from app.config import Settings, get_settings
from app.models.entities import FxSource
from app.repositories import FxRepository
from app.schemas.domain import FxSyncResult
from app.services.http_tls import httpx_verify
from app.services.rate_limit import RateLimiter, request_with_retry

_cbr_limiter: RateLimiter | None = None


def _shared_cbr_limiter(min_interval_seconds: float) -> RateLimiter:
    global _cbr_limiter
    if _cbr_limiter is None:
        _cbr_limiter = RateLimiter(min_interval_seconds)
    return _cbr_limiter


def _parse_cbr_decimal(raw: str) -> Decimal:
    return Decimal(raw.strip().replace(",", "."))


class CbrClient:
    """HTTP client for the Central Bank of Russia daily FX XML feed."""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._url = self._settings.cbr_url
        self._enabled = self._settings.cbr_enabled
        self._limiter = _shared_cbr_limiter(self._settings.cbr_min_interval_seconds)
        self._max_attempts = self._settings.http_max_attempts
        self._http = httpx.Client(timeout=30.0, verify=httpx_verify())

    @property
    def enabled(self) -> bool:
        return self._enabled

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> CbrClient:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def fetch_rates(self, day: date, currencies: list[str]) -> dict[str, Decimal]:
        params = {"date_req": day.strftime("%d/%m/%Y")}
        response = request_with_retry(
            lambda: self._http.get(self._url, params=params),
            limiter=self._limiter,
            max_attempts=self._max_attempts,
        )
        text = response.content.decode("windows-1251", errors="replace")
        root = ET.fromstring(text)
        wanted = {c.upper() for c in currencies}
        result: dict[str, Decimal] = {}
        for valute in root.findall("Valute"):
            char_code = (valute.findtext("CharCode") or "").upper()
            if char_code not in wanted:
                continue
            nominal = Decimal(valute.findtext("Nominal") or "1")
            value = _parse_cbr_decimal(valute.findtext("Value") or "0")
            if nominal == 0:
                continue
            result[char_code] = value / nominal
        return result


class CbrService:
    """FX lookup/sync that combines CBR HTTP rates with the FX repository."""

    def __init__(self, fx_repo: FxRepository, client: CbrClient) -> None:
        self._fx = fx_repo
        self._client = client

    def get_rate(self, currency: str, as_of: date) -> Decimal | None:
        currency = currency.upper()
        if currency == "RUB":
            return Decimal("1")
        manual = self._fx.get_latest(currency, as_of, FxSource.manual)
        cbr = self._fx.get_latest(currency, as_of, FxSource.cbr)
        if manual and cbr:
            return Decimal(manual.rub_per_unit) if manual.date >= cbr.date else Decimal(cbr.rub_per_unit)
        if manual:
            return Decimal(manual.rub_per_unit)
        if cbr:
            return Decimal(cbr.rub_per_unit)
        return None

    def ensure_rate(self, currency: str, as_of: date) -> Decimal | None:
        existing = self.get_rate(currency, as_of)
        if existing is not None:
            return existing
        if not self._client.enabled or currency.upper() == "RUB":
            return existing
        try:
            rates = self._client.fetch_rates(as_of, [currency])
        except Exception:  # noqa: BLE001
            self._fx.rollback()
            return None
        value = rates.get(currency.upper())
        if value is None:
            return None
        self._fx.create_cbr(currency=currency, rate_date=as_of, rub_per_unit=value)
        return value

    def sync_rates(
        self,
        *,
        date_from: date,
        date_to: date,
        currencies: list[str],
        on_progress: Callable[[int, int, str], None] | None = None,
    ) -> FxSyncResult:
        upserted = 0
        skipped = 0
        failed = 0
        errors: list[str] = []
        codes = [c.upper() for c in currencies]
        total_days = max(1, (date_to - date_from).days + 1)
        day = date_from
        index = 0
        while day <= date_to:
            index += 1
            if on_progress is not None:
                on_progress(index - 1, total_days, f"CBR FX {day.isoformat()} ({index}/{total_days})")
            missing = [code for code in codes if self._fx.get_exact(code, day, FxSource.cbr) is None]
            if not missing:
                skipped += len(codes)
                day += timedelta(days=1)
                continue
            try:
                rates = self._client.fetch_rates(day, missing)
                for code in codes:
                    if code not in missing:
                        skipped += 1
                        continue
                    value = rates.get(code)
                    if value is None:
                        skipped += 1
                        continue
                    self._fx.create_cbr(currency=code, rate_date=day, rub_per_unit=value, commit=False)
                    upserted += 1
                self._fx.commit()
            except Exception as exc:  # noqa: BLE001
                self._fx.rollback()
                failed += 1
                errors.append(f"{day.isoformat()}: {exc}")
            day += timedelta(days=1)
        if on_progress is not None:
            on_progress(total_days, total_days, f"CBR FX done ({total_days} days)")
        return FxSyncResult(upserted=upserted, skipped=skipped, failed=failed, errors=errors)
