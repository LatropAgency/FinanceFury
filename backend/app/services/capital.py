from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.entities import Account, AccountKind
from app.repositories import (
    AccountRepository,
    BalanceRepository,
    FxRepository,
    InstrumentRepository,
    OperationRepository,
    PriceRepository,
)
from app.schemas.domain import (
    AccountOut,
    CapitalComponentOut,
    CapitalHistoryPointOut,
    CapitalSummaryOut,
)
from app.services.cbr import CbrClient, CbrService
from app.services.formulas import FormulaError, evaluate_formula
from app.services.ledger import ZERO
from app.services.okx import OkxClient, OkxService, is_stable_quote
from app.services.portfolio import build_summary


def _iter_days(date_from: date, date_to: date) -> list[date]:
    if date_to < date_from:
        return []
    days: list[date] = []
    cursor = date_from
    while cursor <= date_to:
        days.append(cursor)
        cursor += timedelta(days=1)
    return days


def collect_capital_event_dates(db: Session) -> list[date]:
    """Dates when multi-account capital can change: balances + broker operations."""
    balances = BalanceRepository(db)
    accounts = AccountRepository(db).list_included_in_capital()
    ops = OperationRepository(db)
    event_dates: set[date] = set(balances.list_distinct_dates())
    child_counts = AccountRepository(db).child_counts_map()
    for account in accounts:
        if account.kind != AccountKind.broker:
            continue
        if child_counts.get(account.id, 0) > 0:
            continue
        event_dates.update(ops.list_distinct_dates(account.id))
    return sorted(event_dates)


def resolve_capital_history_dates(
    db: Session,
    *,
    date_from: date | None = None,
    date_to: date | None = None,
    dates: list[date] | None = None,
) -> list[date]:
    if dates:
        filtered = [
            d
            for d in dates
            if (date_from is None or d >= date_from) and (date_to is None or d <= date_to)
        ]
        return sorted(set(filtered))

    event_dates = collect_capital_event_dates(db)
    if not event_dates:
        return []

    start = date_from or min(event_dates)
    end = date_to or max(*event_dates, date.today())
    if end < start:
        return []
    return _iter_days(start, end)


def _convert_to_reporting(
    cbr: CbrService,
    *,
    amount: Decimal,
    currency: str,
    reporting: str,
    as_of: date,
) -> Decimal:
    currency = currency.upper()
    reporting = reporting.upper()
    if currency == reporting:
        return amount
    if currency == "RUB" and reporting != "RUB":
        rate = cbr.ensure_rate(reporting, as_of) or cbr.get_rate(reporting, as_of)
        if rate is None or rate == 0:
            return ZERO
        return amount / rate
    if reporting == "RUB" and currency != "RUB":
        rate = cbr.ensure_rate(currency, as_of) or cbr.get_rate(currency, as_of)
        if rate is None:
            return ZERO
        return amount * rate
    from_rate = cbr.ensure_rate(currency, as_of) or cbr.get_rate(currency, as_of)
    to_rate = cbr.ensure_rate(reporting, as_of) or cbr.get_rate(reporting, as_of)
    if from_rate is None or to_rate is None or to_rate == 0:
        return ZERO
    rub = amount * from_rate
    return rub / to_rate


def _crypto_to_usdt(
    okx: OkxService,
    *,
    amount: Decimal,
    coin: str,
    as_of: date,
) -> Decimal | None:
    coin = coin.upper()
    if is_stable_quote(coin):
        return amount
    price = okx.ensure_usdt_price(coin, as_of)
    if price is None:
        return None
    return amount * price


def _account_to_reporting(
    cbr: CbrService,
    okx: OkxService | None,
    *,
    account: Account,
    amount: Decimal,
    reporting: str,
    as_of: date,
) -> Decimal:
    if account.kind == AccountKind.crypto:
        if okx is None:
            return ZERO
        usdt_amount = _crypto_to_usdt(okx, amount=amount, coin=account.currency, as_of=as_of)
        if usdt_amount is None:
            return ZERO
        # Treat USDT as USD for fiat FX conversion.
        return _convert_to_reporting(
            cbr,
            amount=usdt_amount,
            currency="USD",
            reporting=reporting,
            as_of=as_of,
        )
    return _convert_to_reporting(
        cbr,
        amount=amount,
        currency=account.currency,
        reporting=reporting,
        as_of=as_of,
    )


def _latest_balance(balances: BalanceRepository, account_id: str, as_of: date) -> Decimal:
    row = balances.get_as_of(account_id, as_of)
    return Decimal(row.amount) if row else ZERO


def _apply_haircut(account: Account, native: Decimal) -> Decimal:
    haircut = Decimal(account.haircut_pct or ZERO)
    after_haircut = native * (Decimal("1") - haircut)
    if account.kind == AccountKind.payable:
        return -abs(after_haircut)
    return after_haircut


def _native_amount(
    db: Session,
    balances: BalanceRepository,
    account: Account,
    as_of: date,
) -> Decimal:
    if account.kind == AccountKind.broker:
        return build_summary(db, account.id, as_of, currency=account.currency).equity
    if account.formula:
        try:
            return evaluate_formula(account.formula, as_of=as_of)
        except FormulaError:
            return ZERO
    return _latest_balance(balances, account.id, as_of)


def _formula_contributions(
    *,
    accounts: list[Account],
    as_of: date,
    reporting: str,
    cbr: CbrService,
    okx: OkxService | None,
) -> tuple[Decimal, dict[str, Decimal]]:
    """Daily valuation for formula accounts only (no broker ledger / balance scans)."""
    total = ZERO
    by_kind: dict[str, Decimal] = {}
    for account in accounts:
        try:
            native = evaluate_formula(account.formula or "", as_of=as_of)
        except FormulaError:
            native = ZERO
        after_haircut = _apply_haircut(account, native)
        reporting_amount = _account_to_reporting(
            cbr,
            okx,
            account=account,
            amount=after_haircut,
            reporting=reporting,
            as_of=as_of,
        )
        total += reporting_amount
        by_kind[account.kind.value] = by_kind.get(account.kind.value, ZERO) + reporting_amount
    return total, by_kind


def attach_component_amounts(
    accounts: list[AccountOut],
    components: list[CapitalComponentOut],
    *,
    as_of: date,
) -> list[AccountOut]:
    """Copy leaf valuations onto accounts and roll them up to parent groups."""
    by_account = {component.account_id: component for component in components}
    annotated: list[AccountOut] = []
    for account in accounts:
        component = by_account.get(account.id)
        if component is None:
            annotated.append(account.model_copy(update={"components_as_of": as_of}))
            continue
        annotated.append(
            account.model_copy(
                update={
                    "components_as_of": as_of,
                    "amount_native": component.amount_native,
                    "amount_reporting": component.amount_reporting,
                }
            )
        )

    children_by_parent: dict[str, list[AccountOut]] = {}
    for account in annotated:
        if account.parent_id:
            children_by_parent.setdefault(account.parent_id, []).append(account)

    rolled: list[AccountOut] = []
    for account in annotated:
        valued_children = [
            child
            for child in children_by_parent.get(account.id, [])
            if child.amount_reporting is not None
        ]
        if not account.is_group or not valued_children:
            rolled.append(account)
            continue
        currencies = {child.currency for child in valued_children}
        natives = [child.amount_native for child in valued_children if child.amount_native is not None]
        reportings = [
            child.amount_reporting for child in valued_children if child.amount_reporting is not None
        ]
        native: Decimal | None = None
        if len(currencies) == 1 and len(natives) == len(valued_children):
            native = sum(natives, ZERO)
        reporting = sum(reportings, ZERO)
        rolled.append(
            account.model_copy(
                update={
                    "amount_native": native,
                    "amount_reporting": reporting,
                }
            )
        )
    return rolled


def _merge_by_kind(
    left: dict[str, Decimal],
    right: dict[str, Decimal],
) -> dict[str, Decimal]:
    merged = dict(left)
    for key, value in right.items():
        merged[key] = merged.get(key, ZERO) + value
    return merged


def build_capital_summary(
    db: Session,
    as_of: date,
    currency: str | None = None,
    *,
    cbr: CbrService | None = None,
    okx: OkxService | None = None,
    skip_formulas: bool = False,
) -> CapitalSummaryOut:
    settings = get_settings()
    reporting = (currency or settings.reporting_currency).upper()
    account_repo = AccountRepository(db)
    accounts = account_repo.list_included_in_capital()
    balances = BalanceRepository(db)

    owns_cbr = False
    owns_okx = False
    cbr_client: CbrClient | None = None
    okx_client: OkxClient | None = None
    service = cbr
    if service is None:
        cbr_client = CbrClient()
        owns_cbr = True
        service = CbrService(fx_repo=FxRepository(db), client=cbr_client)

    okx_service = okx
    if okx_service is None:
        okx_client = OkxClient()
        owns_okx = True
        okx_service = OkxService(
            instruments=InstrumentRepository(db),
            prices=PriceRepository(db),
            client=okx_client,
            accounts=account_repo,
            balances=balances,
        )

    try:
        components: list[CapitalComponentOut] = []
        by_kind: dict[str, Decimal] = {}
        child_counts = account_repo.child_counts_map()
        # Groups are containers only — capital values leaf accounts.
        leaf_accounts = [account for account in accounts if child_counts.get(account.id, 0) == 0]

        for account in leaf_accounts:
            if skip_formulas and account.formula:
                continue

            native = _native_amount(db, balances, account, as_of)
            after_haircut = _apply_haircut(account, native)
            reporting_amount = _account_to_reporting(
                service,
                okx_service,
                account=account,
                amount=after_haircut,
                reporting=reporting,
                as_of=as_of,
            )
            parent_name = account.parent.name if account.parent is not None else None
            components.append(
                CapitalComponentOut(
                    account_id=account.id,
                    name=account.name,
                    kind=account.kind,
                    currency=account.currency,
                    amount_native=after_haircut,
                    amount_reporting=reporting_amount,
                    haircut_pct=Decimal(account.haircut_pct or ZERO),
                    parent_id=account.parent_id,
                    parent_name=parent_name,
                )
            )
            by_kind[account.kind.value] = by_kind.get(account.kind.value, ZERO) + reporting_amount

        total = sum((c.amount_reporting for c in components), ZERO)
        return CapitalSummaryOut(
            as_of=as_of,
            currency=reporting,
            total=total,
            components=components,
            by_kind=by_kind,
        )
    finally:
        if owns_cbr and cbr_client is not None:
            cbr_client.close()
        if owns_okx and okx_client is not None:
            okx_client.close()


def build_capital_history(
    db: Session,
    dates: list[date],
    currency: str | None = None,
    *,
    cbr: CbrService | None = None,
    okx: OkxService | None = None,
) -> list[CapitalHistoryPointOut]:
    if not dates:
        return []

    settings = get_settings()
    reporting = (currency or settings.reporting_currency).upper()
    account_repo = AccountRepository(db)
    accounts = account_repo.list_included_in_capital()
    child_counts = account_repo.child_counts_map()
    leaf_accounts = [account for account in accounts if child_counts.get(account.id, 0) == 0]
    formula_accounts = [account for account in leaf_accounts if account.formula]

    event_dates = set(collect_capital_event_dates(db))
    # Non-formula capital is stepwise; only recompute on balance/broker event days.
    change_days = {dates[0], dates[-1]} | {d for d in dates if d in event_dates}

    owns_cbr = False
    owns_okx = False
    cbr_client: CbrClient | None = None
    okx_client: OkxClient | None = None
    service = cbr
    if service is None:
        cbr_client = CbrClient()
        owns_cbr = True
        service = CbrService(fx_repo=FxRepository(db), client=cbr_client)

    okx_service = okx
    if okx_service is None and (
        formula_accounts or any(account.kind == AccountKind.crypto for account in leaf_accounts)
    ):
        okx_client = OkxClient()
        owns_okx = True
        okx_service = OkxService(
            instruments=InstrumentRepository(db),
            prices=PriceRepository(db),
            client=okx_client,
            accounts=account_repo,
            balances=BalanceRepository(db),
        )

    try:
        static_cached: dict[date, tuple[Decimal, dict[str, Decimal]]] = {}
        for d in sorted(change_days):
            summary = build_capital_summary(
                db,
                d,
                currency=reporting,
                cbr=service,
                okx=okx_service,
                skip_formulas=True,
            )
            static_cached[d] = (summary.total, summary.by_kind)

        points: list[CapitalHistoryPointOut] = []
        last_total, last_by_kind = static_cached[dates[0]]
        for d in dates:
            if d in static_cached:
                last_total, last_by_kind = static_cached[d]

            if formula_accounts:
                formula_total, formula_by_kind = _formula_contributions(
                    accounts=formula_accounts,
                    as_of=d,
                    reporting=reporting,
                    cbr=service,
                    okx=okx_service,
                )
                point_total = last_total + formula_total
                point_by_kind = _merge_by_kind(last_by_kind, formula_by_kind)
            else:
                point_total = last_total
                point_by_kind = last_by_kind

            points.append(
                CapitalHistoryPointOut(
                    date=d,
                    total=point_total,
                    by_kind=point_by_kind,
                )
            )
        return points
    finally:
        if owns_cbr and cbr_client is not None:
            cbr_client.close()
        if owns_okx and okx_client is not None:
            okx_client.close()


def collect_history_dates(balances: BalanceRepository) -> list[date]:
    return sorted(set(balances.list_distinct_dates()))
