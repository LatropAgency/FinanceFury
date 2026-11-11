from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import UTC, date, datetime

from sqlalchemy.orm import Session

from app.config import get_settings
from app.repositories import (
    AccountRepository,
    BalanceRepository,
    FxRepository,
    InstrumentRepository,
    OperationRepository,
    PriceRepository,
)
from app.schemas.domain import FxSyncResult, InstrumentSyncResult, MoexSyncResult, OkxSyncResult
from app.services.cbr import CbrClient, CbrService
from app.services.moex import MoexIssClient

logger = logging.getLogger(__name__)


def _today() -> date:
    return datetime.now(UTC).date()


def resolve_fx_backfill_range(
    operations: OperationRepository,
    accounts: AccountRepository,
) -> tuple[date | None, date, list[str]]:
    from app.models.entities import AccountKind

    settings = get_settings()
    oldest = operations.get_oldest_date()
    currencies = set(settings.backfill_currency_list)
    currencies.update(operations.list_distinct_currencies())
    crypto_coins: set[str] = set()
    for account in accounts.list_all():
        code = account.currency.upper()
        if account.kind == AccountKind.crypto:
            crypto_coins.add(code)
            continue
        currencies.add(code)
    currencies.discard("RUB")
    currencies.discard("USDT")
    currencies -= crypto_coins
    return oldest, _today(), sorted(currencies)


ProgressCallback = Callable[[int, int, str], None]


def backfill_fx_from_oldest_operation(
    db: Session,
    *,
    cbr: CbrService | None = None,
    on_progress: ProgressCallback | None = None,
) -> FxSyncResult:
    settings = get_settings()
    if not settings.cbr_enabled:
        return FxSyncResult(upserted=0, skipped=0, failed=0, errors=["CBR sync disabled"])

    operations = OperationRepository(db)
    accounts = AccountRepository(db)
    oldest, date_to, currencies = resolve_fx_backfill_range(operations, accounts)
    if oldest is None:
        return FxSyncResult(
            upserted=0,
            skipped=0,
            failed=0,
            errors=["No operations found; skip FX backfill"],
        )
    if not currencies:
        return FxSyncResult(
            upserted=0,
            skipped=0,
            failed=0,
            errors=["No non-RUB currencies found; skip FX backfill"],
        )

    owns_client = False
    client: CbrClient | None = None
    service = cbr
    if service is None:
        client = CbrClient()
        owns_client = True
        service = CbrService(fx_repo=FxRepository(db), client=client)

    logger.info("FX backfill %s → %s currencies=%s", oldest, date_to, currencies)
    try:
        return service.sync_rates(
            date_from=oldest,
            date_to=date_to,
            currencies=currencies,
            on_progress=on_progress,
        )
    finally:
        if owns_client and client is not None:
            client.close()


def backfill_instrument_details_from_moex(
    db: Session,
    *,
    moex: MoexIssClient | None = None,
    on_progress: ProgressCallback | None = None,
) -> InstrumentSyncResult:
    settings = get_settings()
    if not settings.moex_enabled:
        return InstrumentSyncResult(
            tickers=0,
            updated=0,
            skipped=0,
            failed=0,
            errors=["MOEX sync disabled"],
        )

    instruments_repo = InstrumentRepository(db)
    instruments = instruments_repo.list_all()
    if not instruments:
        return InstrumentSyncResult(
            tickers=0,
            updated=0,
            skipped=0,
            failed=0,
            errors=["No instruments found; skip details backfill"],
        )

    updated = 0
    skipped = 0
    failed = 0
    errors: list[str] = []

    owns_client = moex is None
    client = moex or MoexIssClient()
    total = len(instruments)
    try:
        for index, instrument in enumerate(instruments, start=1):
            if on_progress is not None:
                on_progress(
                    index - 1,
                    total,
                    f"MOEX details {instrument.ticker} ({index}/{total})",
                )
            try:
                if (instrument.mic or "").upper() == "OKX" or "-USDT" in instrument.ticker.upper():
                    skipped += 1
                    continue
                details = client.fetch_security_details(instrument.ticker)
                if details is None:
                    skipped += 1
                    errors.append(f"{instrument.ticker}: no MOEX security details")
                    continue
                instruments_repo.apply_moex_details(instrument, details, commit=True)
                updated += 1
                logger.info(
                    "MOEX details ticker=%s name=%s sector=%s isin=%s",
                    instrument.ticker,
                    details.short_name or details.name,
                    details.sector,
                    details.isin,
                )
            except Exception as exc:  # noqa: BLE001
                instruments_repo.rollback()
                failed += 1
                errors.append(f"{instrument.ticker}: {exc}")
                logger.exception("MOEX details failed for %s", instrument.ticker)
    finally:
        if owns_client:
            client.close()

    if on_progress is not None:
        on_progress(total, total, f"MOEX details done ({total})")
    return InstrumentSyncResult(
        tickers=len(instruments),
        updated=updated,
        skipped=skipped,
        failed=failed,
        errors=errors[:50],
    )


def backfill_moex_prices_from_oldest_trades(
    db: Session,
    *,
    date_to: date | None = None,
    moex: MoexIssClient | None = None,
    on_progress: ProgressCallback | None = None,
) -> MoexSyncResult:
    settings = get_settings()
    if not settings.moex_enabled:
        return MoexSyncResult(
            tickers=0,
            upserted=0,
            skipped=0,
            failed=0,
            errors=["MOEX sync disabled"],
        )

    end = date_to or _today()
    traded = OperationRepository(db).list_traded_instruments()
    if not traded:
        return MoexSyncResult(
            tickers=0,
            upserted=0,
            skipped=0,
            failed=0,
            errors=["No traded instruments found; skip MOEX backfill"],
        )

    prices = PriceRepository(db)
    instruments = InstrumentRepository(db)
    upserted = 0
    skipped = 0
    failed = 0
    errors: list[str] = []
    tickers_ok = 0

    owns_client = moex is None
    client = moex or MoexIssClient()
    total = len(traded)
    try:
        for index, (instrument_id, ticker, first_date) in enumerate(traded, start=1):
            if on_progress is not None:
                on_progress(index - 1, total, f"MOEX prices {ticker} ({index}/{total})")
            try:
                instrument = instruments.get_by_id(instrument_id)
                if instrument is not None:
                    details = client.fetch_security_details(ticker)
                    if details is not None:
                        instruments.apply_moex_details(instrument, details, commit=True)
                logger.info("MOEX backfill ticker=%s from=%s to=%s", ticker, first_date, end)
                history = client.fetch_daily_history(ticker, first_date, end)
                if not history:
                    failed += 1
                    errors.append(f"{ticker}: no MOEX history from {first_date} to {end}")
                    continue
                ticker_upserted, ticker_skipped = prices.bulk_upsert_moex(
                    instrument_id=instrument_id,
                    rows=[(row.trade_date, row.close) for row in history],
                )
                upserted += ticker_upserted
                skipped += ticker_skipped
                tickers_ok += 1
                logger.info(
                    "MOEX backfill ticker=%s upserted=%s skipped=%s",
                    ticker,
                    ticker_upserted,
                    ticker_skipped,
                )
            except Exception as exc:  # noqa: BLE001
                prices.rollback()
                failed += 1
                errors.append(f"{ticker}: {exc}")
                logger.exception("MOEX backfill failed for %s", ticker)
    finally:
        if owns_client:
            client.close()

    if on_progress is not None:
        on_progress(total, total, f"MOEX prices done ({total})")
    return MoexSyncResult(
        tickers=tickers_ok,
        upserted=upserted,
        skipped=skipped,
        failed=failed,
        errors=errors[:50],
    )


def backfill_okx_prices_from_crypto_accounts(
    db: Session,
    *,
    date_from: date | None = None,
    date_to: date | None = None,
    on_progress: ProgressCallback | None = None,
) -> OkxSyncResult:
    from app.services.okx import OkxClient, OkxService

    settings = get_settings()
    if not settings.okx_enabled:
        return OkxSyncResult(tickers=0, upserted=0, skipped=0, failed=0, errors=["OKX sync disabled"])

    client = OkxClient()
    try:
        service = OkxService(
            instruments=InstrumentRepository(db),
            prices=PriceRepository(db),
            client=client,
            accounts=AccountRepository(db),
            balances=BalanceRepository(db),
        )
        return service.sync_coins(date_from=date_from, date_to=date_to, on_progress=on_progress)
    finally:
        client.close()
