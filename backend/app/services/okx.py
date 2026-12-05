from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import httpx

from app.config import Settings, get_settings
from app.jobs.cancel import raise_if_stopped
from app.models.entities import AccountKind, Instrument, PriceSource
from app.repositories import (
    AccountRepository,
    BalanceRepository,
    InstrumentRepository,
    PriceRepository,
)
from app.schemas.domain import OkxSyncResult
from app.services.http_tls import httpx_verify
from app.services.rate_limit import RateLimiter, request_with_retry

OKX_MIC = "OKX"
USDT = "USDT"

_okx_limiter: RateLimiter | None = None


def _shared_okx_limiter(min_interval_seconds: float) -> RateLimiter:
    global _okx_limiter
    if _okx_limiter is None:
        _okx_limiter = RateLimiter(min_interval_seconds)
    return _okx_limiter


def okx_pair(coin: str, quote: str = USDT) -> str:
    return f"{coin.upper()}-{quote.upper()}"


def is_stable_quote(coin: str, quote: str = USDT) -> bool:
    return coin.upper() == quote.upper()


@dataclass(frozen=True)
class OkxCandle:
    trade_date: date
    close: Decimal


class OkxClient:
    """HTTP client for OKX public market data (spot tickers + daily candles)."""

    def __init__(self, settings: Settings | None = None) -> None:
        cfg = settings or get_settings()
        self._base_url = cfg.okx_api_url.rstrip("/")
        self._enabled = cfg.okx_enabled
        self._quote = cfg.okx_quote.upper()
        self._timeout = cfg.okx_timeout_seconds
        self._limiter = _shared_okx_limiter(cfg.okx_min_interval_seconds)
        self._max_attempts = cfg.http_max_attempts
        self._http = httpx.Client(
            timeout=httpx.Timeout(self._timeout, connect=10.0),
            headers={"User-Agent": "capital-app/0.1 (personal finance)"},
            follow_redirects=True,
            verify=httpx_verify(),
        )

    @property
    def enabled(self) -> bool:
        return self._enabled

    @property
    def quote(self) -> str:
        return self._quote

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> OkxClient:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def _get_json(self, path: str, params: dict[str, str | int]) -> dict:
        url = f"{self._base_url}{path}"

        def _do_get() -> httpx.Response:
            response = self._http.get(url, params=params)
            response.raise_for_status()
            return response

        response = request_with_retry(
            _do_get,
            limiter=self._limiter,
            max_attempts=self._max_attempts,
        )
        payload = response.json()
        if str(payload.get("code")) != "0":
            raise RuntimeError(f"OKX error {payload.get('code')}: {payload.get('msg')}")
        return payload

    def fetch_ticker_last(self, inst_id: str) -> Decimal:
        payload = self._get_json("/v5/market/ticker", {"instId": inst_id.upper()})
        rows = payload.get("data") or []
        if not rows:
            raise RuntimeError(f"OKX ticker empty for {inst_id}")
        last = rows[0].get("last")
        if last is None:
            raise RuntimeError(f"OKX ticker missing last for {inst_id}")
        return Decimal(str(last))

    def fetch_daily_candles(
        self,
        inst_id: str,
        *,
        date_from: date,
        date_to: date,
    ) -> list[OkxCandle]:
        """Fetch confirmed daily closes for [date_from, date_to] (UTC days)."""
        if date_to < date_from:
            return []

        # OKX returns newest first. Walk older pages with `after` = oldest ts seen.
        start_ms = int(
            datetime(date_from.year, date_from.month, date_from.day, tzinfo=UTC).timestamp()
            * 1000
        )
        end_exclusive_ms = int(
            datetime(
                date_to.year,
                date_to.month,
                date_to.day,
                tzinfo=UTC,
            ).timestamp()
            * 1000
        ) + 24 * 60 * 60 * 1000

        by_date: dict[date, Decimal] = {}
        after: int | None = None
        safety = 0
        while safety < 200:
            raise_if_stopped()
            safety += 1
            params: dict[str, str | int] = {
                "instId": inst_id.upper(),
                "bar": "1Dutc",
                "limit": 100,
            }
            if after is not None:
                params["after"] = after
            payload = self._get_json("/v5/market/history-candles", params)
            rows = payload.get("data") or []
            if not rows:
                break

            oldest_ts = None
            for row in rows:
                ts_ms = int(row[0])
                close = Decimal(str(row[4]))
                trade_date = datetime.fromtimestamp(ts_ms / 1000, tz=UTC).date()
                if start_ms <= ts_ms < end_exclusive_ms:
                    by_date[trade_date] = close
                if oldest_ts is None or ts_ms < oldest_ts:
                    oldest_ts = ts_ms

            assert oldest_ts is not None
            if oldest_ts <= start_ms:
                break
            after = oldest_ts

        return [OkxCandle(trade_date=d, close=by_date[d]) for d in sorted(by_date)]


class OkxService:
    """Sync / lookup crypto→USDT prices stored as instruments (e.g. BTC-USDT)."""

    def __init__(
        self,
        *,
        instruments: InstrumentRepository,
        prices: PriceRepository,
        client: OkxClient,
        accounts: AccountRepository | None = None,
        balances: BalanceRepository | None = None,
    ) -> None:
        self._instruments = instruments
        self._prices = prices
        self._client = client
        self._accounts = accounts
        self._balances = balances

    def list_crypto_coins(self) -> list[str]:
        if self._accounts is None:
            return []
        child_counts = self._accounts.child_counts_map()
        coins: set[str] = set()
        for account in self._accounts.list_all():
            if account.kind != AccountKind.crypto:
                continue
            if child_counts.get(account.id, 0) > 0:
                continue
            coin = account.currency.upper()
            if not coin or is_stable_quote(coin, self._client.quote):
                continue
            coins.add(coin)
        return sorted(coins)

    def ensure_instrument(self, coin: str) -> Instrument:
        pair = okx_pair(coin, self._client.quote)
        existing = self._instruments.get_by_ticker(pair)
        if existing is not None:
            if existing.mic != OKX_MIC:
                existing.mic = OKX_MIC
                existing.type_name = existing.type_name or "Crypto"
                existing.currency = self._client.quote
                self._instruments.commit()
                self._instruments.refresh(existing)
            return existing
        return self._instruments.create(
            ticker=pair,
            name=f"{coin.upper()}/{self._client.quote}",
            currency=self._client.quote,
            aliases=[],
            mic=OKX_MIC,
            type_name="Crypto",
            commit=True,
        )

    def get_usdt_price(self, coin: str, as_of: date) -> Decimal | None:
        coin = coin.upper()
        if is_stable_quote(coin, self._client.quote):
            return Decimal("1")
        instrument = self._instruments.get_by_ticker(okx_pair(coin, self._client.quote))
        if instrument is None:
            return None
        row = self._prices.get_as_of(instrument.id, as_of)
        return Decimal(row.price) if row else None

    def ensure_usdt_price(self, coin: str, as_of: date) -> Decimal | None:
        existing = self.get_usdt_price(coin, as_of)
        if existing is not None:
            return existing
        if not self._client.enabled:
            return None
        coin = coin.upper()
        if is_stable_quote(coin, self._client.quote):
            return Decimal("1")

        try:
            instrument = self.ensure_instrument(coin)
            pair = okx_pair(coin, self._client.quote)
            today = datetime.now(UTC).date()
            if as_of >= today:
                last = self._client.fetch_ticker_last(pair)
                self._prices.upsert(
                    instrument_id=instrument.id,
                    price_date=today,
                    price=last,
                    source=PriceSource.okx,
                    protect_manual=True,
                )
                return last

            candles = self._client.fetch_daily_candles(pair, date_from=as_of, date_to=as_of)
            if not candles:
                # Fall back to a short window ending on as_of.
                candles = self._client.fetch_daily_candles(
                    pair,
                    date_from=as_of - timedelta(days=7),
                    date_to=as_of,
                )
            if not candles:
                return None
            self._prices.bulk_upsert_okx(
                instrument_id=instrument.id,
                rows=[(c.trade_date, c.close) for c in candles],
            )
            return self.get_usdt_price(coin, as_of)
        except Exception:  # noqa: BLE001
            self._prices.rollback()
            return None

    def sync_coins(
        self,
        *,
        coins: list[str] | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        on_progress: Callable[[int, int, str], None] | None = None,
    ) -> OkxSyncResult:
        if not self._client.enabled:
            return OkxSyncResult(tickers=0, upserted=0, skipped=0, failed=0, errors=["OKX sync disabled"])

        targets = [c.upper() for c in (coins or self.list_crypto_coins())]
        targets = [c for c in targets if not is_stable_quote(c, self._client.quote)]
        if not targets:
            return OkxSyncResult(
                tickers=0,
                upserted=0,
                skipped=0,
                failed=0,
                errors=["No crypto coins to sync (USDT needs no pair price)"],
            )

        end = date_to or datetime.now(UTC).date()
        start = date_from
        if start is None and self._balances is not None and self._accounts is not None:
            dates = self._balances.list_distinct_dates()
            start = min(dates) if dates else end - timedelta(days=30)
        if start is None:
            start = end - timedelta(days=30)

        upserted = 0
        skipped = 0
        failed = 0
        errors: list[str] = []
        tickers_ok = 0
        total = len(targets)

        for index, coin in enumerate(targets, start=1):
            pair = okx_pair(coin, self._client.quote)
            if on_progress is not None:
                on_progress(index - 1, total, f"OKX {pair} ({index}/{total})")
            try:
                instrument = self.ensure_instrument(coin)
                candles = self._client.fetch_daily_candles(pair, date_from=start, date_to=end)
                if not candles and end >= datetime.now(UTC).date():
                    last = self._client.fetch_ticker_last(pair)
                    candles = [OkxCandle(trade_date=end, close=last)]
                if not candles:
                    failed += 1
                    errors.append(f"{pair}: no OKX candles from {start} to {end}")
                    continue
                pair_upserted, pair_skipped = self._prices.bulk_upsert_okx(
                    instrument_id=instrument.id,
                    rows=[(c.trade_date, c.close) for c in candles],
                )
                upserted += pair_upserted
                skipped += pair_skipped
                tickers_ok += 1
            except Exception as exc:  # noqa: BLE001
                self._prices.rollback()
                failed += 1
                errors.append(f"{pair}: {exc}")

        if on_progress is not None:
            on_progress(total, total, f"OKX done ({total} coins)")
        return OkxSyncResult(
            tickers=tickers_ok,
            upserted=upserted,
            skipped=skipped,
            failed=failed,
            errors=errors[:50],
        )
