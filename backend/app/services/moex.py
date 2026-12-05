from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal

import httpx

from app.config import Settings, get_settings
from app.jobs.cancel import raise_if_stopped
from app.services.http_tls import httpx_verify
from app.services.rate_limit import RateLimiter, request_with_retry

# Common share / ETF boards on MOEX stock market.
DEFAULT_STOCK_BOARDS = ("TQBR", "TQTF", "TQTY", "SMAL")
# FX / metals on MOEX currency SELT (e.g. GLDRUB_TOM on CETS).
DEFAULT_CURRENCY_BOARDS = ("CETS", "CNGD", "LICU")
MOEX_MIC = "MISX"

# Daily candle size for ISS candles `interval` query param (24 = 1 day).
DAILY_CANDLE_INTERVAL = 24
CANDLES_PAGE_SIZE = 500
# Wide candle ranges often time out on ISS — fetch in chunks with from/till + interval.
# One year fits a single ISS candles page for daily bars; fewer round-trips beats 90-day slices.
CANDLE_CHUNK_DAYS = 366

# Sector equity indices → display label used in portfolio UI.
SECTOR_INDEX_LABELS: dict[str, str] = {
    "MOEXOG": "Oil & Gas",
    "MOEXEU": "Electric Utilities",
    "MOEXTL": "Telecoms",
    "MOEXMM": "Metals & Mining",
    "MOEXFN": "Financials",
    "MOEXCN": "Consumer",
    "MOEXCH": "Chemicals",
    "MOEXTN": "Transport",
    "MOEXIT": "IT",
    "MOEXRE": "Real Estate",
    "MOEXSC": "Construction",
    "MOEXGH": "Healthcare",
}

_moex_limiter: RateLimiter | None = None


def _shared_moex_limiter() -> RateLimiter:
    global _moex_limiter
    if _moex_limiter is None:
        _moex_limiter = RateLimiter(get_settings().moex_min_interval_seconds)
    return _moex_limiter


@dataclass(frozen=True)
class MoexListing:
    """Resolved ISS path for a security (engine/market/board)."""

    engine: str
    market: str
    board: str

    @property
    def is_currency(self) -> bool:
        return self.engine == "currency"

    def securities_url(self, base_url: str, ticker: str) -> str:
        return (
            f"{base_url}/engines/{self.engine}/markets/{self.market}/"
            f"boards/{self.board}/securities/{ticker}.json"
        )

    def history_url(self, base_url: str, ticker: str) -> str:
        return (
            f"{base_url}/history/engines/{self.engine}/markets/{self.market}/"
            f"boards/{self.board}/securities/{ticker}.json"
        )

    def candles_url(self, base_url: str, ticker: str) -> str:
        return (
            f"{base_url}/engines/{self.engine}/markets/{self.market}/"
            f"boards/{self.board}/securities/{ticker}/candles.json"
        )


@dataclass(frozen=True)
class MoexHistoryRow:
    trade_date: date
    close: Decimal
    board: str


@dataclass(frozen=True)
class MoexSecurityDetails:
    ticker: str
    short_name: str | None = None
    name: str | None = None
    lat_name: str | None = None
    issue_name: str | None = None
    isin: str | None = None
    reg_number: str | None = None
    type_name: str | None = None
    sec_type: str | None = None
    face_value: Decimal | None = None
    list_level: int | None = None
    mic: str | None = MOEX_MIC
    sector: str | None = None
    currency: str | None = None
    board: str | None = None
    engine: str | None = None
    market: str | None = None


class MoexIssClient:
    """Client for the free public MOEX Informational & Statistical Server (ISS)."""

    def __init__(self, settings: Settings | None = None) -> None:
        cfg = settings or get_settings()
        self._base_url = cfg.moex_iss_url.rstrip("/")
        self._timeout = cfg.moex_timeout_seconds
        self._enabled = cfg.moex_enabled
        self._limiter = _shared_moex_limiter()
        self._max_attempts = cfg.http_max_attempts
        self._client = httpx.Client(
            timeout=httpx.Timeout(self._timeout, connect=10.0),
            headers={"User-Agent": "capital-app/0.1 (personal finance; contact local)"},
            follow_redirects=True,
            verify=httpx_verify(),
        )

    @property
    def enabled(self) -> bool:
        return self._enabled

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> MoexIssClient:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def resolve_listing(self, ticker: str) -> MoexListing | None:
        """Pick the best traded board for ticker (stock shares or currency SELT)."""
        ticker = ticker.upper()
        url = f"{self._base_url}/securities/{ticker}.json"
        params = {
            "iss.meta": "off",
            "iss.only": "boards",
            "boards.columns": "secid,boardid,is_primary,market,engine,is_traded",
        }
        payload = self._get_json(url, params)
        boards = _rows_from_block(payload.get("boards"))
        listing = _pick_listing(boards)
        if listing is not None:
            return listing
        # Boards metadata present but no supported traded board.
        if boards:
            return None
        # Metadata empty — probe common stock then currency boards.
        for board in DEFAULT_STOCK_BOARDS:
            candidate = MoexListing(engine="stock", market="shares", board=board)
            if self._listing_has_history(ticker, candidate):
                return candidate
        for board in DEFAULT_CURRENCY_BOARDS:
            candidate = MoexListing(engine="currency", market="selt", board=board)
            if self._listing_has_history(ticker, candidate):
                return candidate
        return None

    def resolve_board(self, ticker: str) -> str | None:
        listing = self.resolve_listing(ticker)
        return listing.board if listing else None

    def fetch_security_details(self, ticker: str) -> MoexSecurityDetails | None:
        ticker = ticker.upper()
        description, listing = self._fetch_description_and_listing(ticker)
        board_row = self._fetch_board_security_row(ticker, listing) if listing else {}
        sector = (
            "FX / Commodities"
            if listing and listing.is_currency
            else self._resolve_sector(ticker)
        )

        short_name = _first_str(description.get("SHORTNAME"), board_row.get("SHORTNAME"))
        name = _first_str(description.get("NAME"), board_row.get("SECNAME"), short_name)
        issue_name = _first_str(description.get("ISSUENAME"))
        lat_name = _first_str(description.get("LATNAME"), board_row.get("LATNAME"))
        isin = _first_str(description.get("ISIN"), board_row.get("ISIN"))
        reg_number = _first_str(description.get("REGNUMBER"), board_row.get("REGNUMBER"))
        type_name = _first_str(
            description.get("TYPENAME"),
            description.get("GROUPNAME"),
            "Currency" if listing and listing.is_currency else None,
        )
        sec_type = _first_str(
            description.get("TYPE"),
            board_row.get("SECTYPE"),
            description.get("SECTYPE"),
            "currency" if listing and listing.is_currency else None,
        )
        face_value = _to_decimal(description.get("FACEVALUE") or board_row.get("FACEVALUE"))
        list_level = _to_int(description.get("LISTLEVEL") or board_row.get("LISTLEVEL"))
        currency = _normalize_currency(
            _first_str(description.get("FACEUNIT"), board_row.get("FACEUNIT"), board_row.get("CURRENCYID"))
        )
        # Currency pairs quote in RUB typically; FACEUNIT may be the base metal/coin.
        if listing and listing.is_currency:
            currency = _normalize_currency(_first_str(board_row.get("CURRENCYID"), "RUB")) or "RUB"

        if not any([short_name, name, isin, type_name, lat_name]):
            return None

        return MoexSecurityDetails(
            ticker=ticker,
            short_name=short_name,
            name=name,
            lat_name=lat_name,
            issue_name=issue_name,
            isin=isin,
            reg_number=reg_number,
            type_name=type_name,
            sec_type=sec_type,
            face_value=face_value,
            list_level=list_level,
            mic=MOEX_MIC,
            sector=sector,
            currency=currency,
            board=listing.board if listing else None,
            engine=listing.engine if listing else None,
            market=listing.market if listing else None,
        )

    def fetch_daily_history(
        self,
        ticker: str,
        date_from: date,
        date_to: date,
        board: str | None = None,
        listing: MoexListing | None = None,
    ) -> list[MoexHistoryRow]:
        """
        Daily closes for [date_from, date_to].

        Prefers ISS candles with interval=24 (one request covers a date range).
        Falls back to the history endpoint with from/till when candles are empty.
        """
        ticker = ticker.upper()
        resolved = listing or self._listing_from_board_hint(ticker, board) or self.resolve_listing(ticker)
        if resolved is None:
            return []

        # Currency SELT candles (e.g. GLDRUB_TOM) are frequently very slow on ISS;
        # prefer history for metals/FX, fall back to candles. Stocks keep candles-first.
        if resolved.is_currency:
            history_rows = self._fetch_history_daily(ticker, resolved, date_from, date_to)
            if history_rows:
                return history_rows
            return self._fetch_candles_daily(ticker, resolved, date_from, date_to)

        candle_rows = self._fetch_candles_daily(ticker, resolved, date_from, date_to)
        if candle_rows:
            return candle_rows
        return self._fetch_history_daily(ticker, resolved, date_from, date_to)

    def _listing_from_board_hint(self, ticker: str, board: str | None) -> MoexListing | None:
        if not board:
            return None
        board = board.upper()
        # Re-resolve so engine/market match the board; ignore mismatched hints.
        listing = self.resolve_listing(ticker)
        if listing and listing.board == board:
            return listing
        if board in DEFAULT_CURRENCY_BOARDS:
            return MoexListing(engine="currency", market="selt", board=board)
        if board in DEFAULT_STOCK_BOARDS:
            return MoexListing(engine="stock", market="shares", board=board)
        return listing

    def _fetch_candles_daily(
        self,
        ticker: str,
        listing: MoexListing,
        date_from: date,
        date_to: date,
    ) -> list[MoexHistoryRow]:
        """Prefer candles with interval=24 + from/till; chunk wide ranges for reliability."""
        if date_to < date_from:
            return []

        by_date: dict[date, MoexHistoryRow] = {}
        url = listing.candles_url(self._base_url, ticker)
        for chunk_from, chunk_to in _iter_date_chunks(date_from, date_to, CANDLE_CHUNK_DAYS):
            raise_if_stopped()
            start = 0
            for _page in range(50):
                raise_if_stopped()
                params: dict[str, str | int] = {
                    "from": chunk_from.isoformat(),
                    "till": chunk_to.isoformat(),
                    "interval": DAILY_CANDLE_INTERVAL,
                    "start": start,
                    "iss.meta": "off",
                    "iss.only": "candles",
                }
                try:
                    payload = self._get_json(url, params)
                except httpx.HTTPError:
                    # Keep rows already collected; caller may fall back to history.
                    break
                candle_rows = _rows_from_block(payload.get("candles"))
                if not candle_rows:
                    break
                for item in candle_rows:
                    trade_date = _parse_candle_date(item.get("begin") or item.get("BEGIN"))
                    close_raw = item.get("close") if "close" in item else item.get("CLOSE")
                    if trade_date is None or close_raw in (None, ""):
                        continue
                    if trade_date < date_from or trade_date > date_to:
                        continue
                    by_date[trade_date] = MoexHistoryRow(
                        trade_date=trade_date,
                        close=Decimal(str(close_raw)),
                        board=listing.board,
                    )
                next_start = start + len(candle_rows)
                if len(candle_rows) < CANDLES_PAGE_SIZE or next_start <= start:
                    break
                start = next_start
        return [by_date[key] for key in sorted(by_date)]

    def _fetch_history_daily(
        self,
        ticker: str,
        listing: MoexListing,
        date_from: date,
        date_to: date,
    ) -> list[MoexHistoryRow]:
        rows: list[MoexHistoryRow] = []
        start = 0
        max_pages = 500
        url = listing.history_url(self._base_url, ticker)
        for _page in range(max_pages):
            raise_if_stopped()
            params: dict[str, str | int] = {
                "from": date_from.isoformat(),
                "till": date_to.isoformat(),
                "start": start,
                "iss.meta": "off",
                "iss.only": "history,history.cursor",
                "history.columns": "TRADEDATE,CLOSE,LEGALCLOSEPRICE,BOARDID",
            }
            payload = self._get_json(url, params)
            history_rows = _rows_from_block(payload.get("history"))
            if not history_rows:
                break
            for item in history_rows:
                trade_date_raw = item.get("TRADEDATE") or item.get("tradedate")
                close_raw = item.get("LEGALCLOSEPRICE") or item.get("CLOSE") or item.get("close")
                if not trade_date_raw or close_raw in (None, ""):
                    continue
                rows.append(
                    MoexHistoryRow(
                        trade_date=date.fromisoformat(str(trade_date_raw)[:10]),
                        close=Decimal(str(close_raw)),
                        board=listing.board,
                    )
                )
            cursor = _rows_from_block(payload.get("history.cursor"))
            if not cursor:
                break
            index = int(str(cursor[0].get("INDEX") or cursor[0].get("index") or 0))
            total = int(str(cursor[0].get("TOTAL") or cursor[0].get("total") or 0))
            page_size = int(str(cursor[0].get("PAGESIZE") or cursor[0].get("pagesize") or len(history_rows)))
            next_start = index + max(page_size, len(history_rows))
            if next_start <= start or page_size <= 0 or next_start >= total:
                break
            start = next_start
        return rows

    def _fetch_description_and_listing(
        self, ticker: str
    ) -> tuple[dict[str, object], MoexListing | None]:
        url = f"{self._base_url}/securities/{ticker}.json"
        params = {
            "iss.meta": "off",
            "iss.only": "description,boards",
            "boards.columns": "secid,boardid,is_primary,market,engine,is_traded",
        }
        payload = self._get_json(url, params)
        rows = _rows_from_block(payload.get("description"))
        description: dict[str, object] = {}
        for row in rows:
            key = str(row.get("name") or row.get("NAME") or "").upper()
            if not key:
                continue
            description[key] = row.get("value") if "value" in row else row.get("VALUE")

        boards = _rows_from_block(payload.get("boards"))
        listing = _pick_listing(boards)
        if listing is None and not boards:
            listing = self.resolve_listing(ticker)
        return description, listing

    def _fetch_board_security_row(self, ticker: str, listing: MoexListing) -> dict[str, object]:
        url = listing.securities_url(self._base_url, ticker)
        params = {
            "iss.meta": "off",
            "iss.only": "securities",
            "securities.columns": (
                "SECID,BOARDID,SHORTNAME,SECNAME,ISIN,LATNAME,REGNUMBER,"
                "FACEVALUE,SECTYPE,LISTLEVEL,CURRENCYID,FACEUNIT,SECTORID"
            ),
        }
        payload = self._get_json(url, params)
        rows = _rows_from_block(payload.get("securities"))
        return rows[0] if rows else {}

    def _resolve_sector(self, ticker: str) -> str | None:
        url = f"{self._base_url}/securities/{ticker}/indices.json"
        params = {"iss.meta": "off", "iss.only": "indices", "indices.columns": "SECID,SHORTNAME"}
        try:
            payload = self._get_json(url, params)
        except httpx.HTTPError:
            return None
        rows = _rows_from_block(payload.get("indices"))
        for row in rows:
            code = str(row.get("SECID") or row.get("secid") or "").upper()
            if code in SECTOR_INDEX_LABELS:
                return SECTOR_INDEX_LABELS[code]
        return None

    def _listing_has_history(self, ticker: str, listing: MoexListing) -> bool:
        url = listing.history_url(self._base_url, ticker)
        params: dict[str, str | int] = {
            "start": 0,
            "iss.meta": "off",
            "iss.only": "history",
            "history.columns": "TRADEDATE,CLOSE",
        }
        try:
            payload = self._get_json(url, params)
        except httpx.HTTPError:
            return False
        return bool(_rows_from_block(payload.get("history")))

    def _get_json(self, url: str, params: Mapping[str, str | int]) -> dict:
        response = request_with_retry(
            lambda: self._client.get(url, params=params),
            limiter=self._limiter,
            max_attempts=self._max_attempts,
        )
        return response.json()


def _pick_listing(boards: list[dict[str, object]]) -> MoexListing | None:
    """
    Rank traded boards.

    Currency SELT (CETS) and stock shares (TQBR) are both first-class.
    Within a family, preferred board beats primary flag.
    """
    ranked: list[tuple[tuple[int, int, int, str], MoexListing]] = []
    for row in boards:
        board_id = str(row.get("boardid") or row.get("BOARDID") or "").upper()
        engine = str(row.get("engine") or row.get("ENGINE") or "").lower()
        market = str(row.get("market") or row.get("MARKET") or "").lower()
        is_traded = str(row.get("is_traded") or row.get("IS_TRADED") or "0")
        is_primary = str(row.get("is_primary") or row.get("IS_PRIMARY") or "0")
        if not board_id or is_traded not in {"1", "true", "True"}:
            continue

        if engine == "currency" and market == "selt":
            # Prefer currency listings when present (GLDRUB_TOM etc. are not on stock).
            family = 3
            board_pref = 2 if board_id == "CETS" else 1 if board_id in DEFAULT_CURRENCY_BOARDS else 0
        elif engine == "stock" and market in {"shares", "foreignshares"}:
            family = 2
            board_pref = 2 if board_id == "TQBR" else 1 if board_id in DEFAULT_STOCK_BOARDS else 0
        else:
            continue

        primary = 1 if is_primary in {"1", "true", "True"} else 0
        listing = MoexListing(engine=engine, market=market, board=board_id)
        # Sort key must stay fully comparable (do not put MoexListing in the key).
        ranked.append(((family, board_pref, primary, board_id), listing))

    if not ranked:
        return None
    ranked.sort(key=lambda item: item[0], reverse=True)
    return ranked[0][1]


def _iter_date_chunks(date_from: date, date_to: date, chunk_days: int) -> list[tuple[date, date]]:
    if date_to < date_from:
        return []
    chunks: list[tuple[date, date]] = []
    cursor = date_from
    step = max(1, chunk_days)
    while cursor <= date_to:
        end = min(cursor + timedelta(days=step - 1), date_to)
        chunks.append((cursor, end))
        cursor = end + timedelta(days=1)
    return chunks


def _parse_candle_date(raw: object) -> date | None:
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        try:
            return datetime.fromisoformat(text.replace("Z", "+00:00")).date()
        except ValueError:
            return None


def _rows_from_block(block: object) -> list[dict[str, object]]:
    if not isinstance(block, dict):
        return []
    columns = block.get("columns") or []
    data = block.get("data") or []
    if not isinstance(columns, list) or not isinstance(data, list):
        return []
    result: list[dict[str, object]] = []
    for row in data:
        if not isinstance(row, list):
            continue
        result.append({str(columns[i]): row[i] for i in range(min(len(columns), len(row)))})
    return result


def _first_str(*values: object) -> str | None:
    for value in values:
        if value is None:
            continue
        text = str(value).strip()
        if text and text.lower() not in {"none", "null"}:
            return text
    return None


def _to_decimal(value: object) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except Exception:  # noqa: BLE001
        return None


def _to_int(value: object) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(Decimal(str(value)))
    except Exception:  # noqa: BLE001
        return None


def _normalize_currency(value: str | None) -> str | None:
    if not value:
        return None
    code = value.upper()
    if code in {"SUR", "RUR"}:
        return "RUB"
    return code
