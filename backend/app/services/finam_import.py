from __future__ import annotations

import csv
import hashlib
import io
import re
from collections import Counter
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation
from uuid import uuid4

from sqlalchemy.orm import Session

from app.models.entities import ImportBatch, Instrument, Operation, OperationSource, OperationType
from app.repositories import ImportRepository, InstrumentRepository, OperationRepository

EXPECTED_HEADERS = [
    "Дата",
    "Время",
    "Операция",
    "Полное наименование операции",
    "Тикер",
    "Объем транзакции",
    "Валюта",
    "Количество",
    "Цена за штуку",
    "Комментарий",
]

# Optional Finam columns (name varies by export version)
OPTIONAL_NAME_HEADERS = (
    "Краткое наименование ценной бумаги",
    "Краткое наименование",
)

TICKER_ALIASES = {
    "GOLDRUB_TOM": "GLDRUB_TOM",
}

# Longer names first for ambiguous matching.
ISSUER_TICKER_MAP: list[tuple[str, str]] = [
    ("Сбербанк АП", "SBERP"),
    ("Сбербанк АО", "SBER"),
    ("Газпром нефть", "SIBN"),
    ("Газпром", "GAZP"),
    ("ФосАгро", "PHOR"),
    ("Лукойл", "LKOH"),
    ("Новатэк", "NVTK"),
    ("Роснефть", "ROSN"),
    ("АЛРОСА", "ALRS"),
    ("Белуга", "BELU"),
    ("Полюс", "PLZL"),
]


def _parse_decimal(raw: str | None) -> Decimal | None:
    if raw is None:
        return None
    text = str(raw).strip().replace(" ", "").replace(",", ".")
    if text == "":
        return None
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def _parse_date(raw: str) -> date:
    text = raw.strip()
    for fmt in ("%d.%m.%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Unsupported date: {raw}")


def _parse_time(raw: str | None) -> time | None:
    if not raw:
        return None
    text = raw.strip()
    if not text:
        return None
    for fmt in ("%H:%M:%S", "%H:%M"):
        try:
            return datetime.strptime(text, fmt).time()
        except ValueError:
            continue
    return None


def map_operation_type(operation: str, full_name: str) -> OperationType:
    blob = f"{operation} {full_name}".lower()
    if "комисс" in blob:
        return OperationType.fee
    if "дивиденд" in blob:
        return OperationType.dividend
    if "вывод" in blob:
        return OperationType.withdrawal
    if "ввод" in blob:
        return OperationType.deposit
    if "продажа" in blob:
        return OperationType.sell
    if "покупка" in blob:
        return OperationType.buy
    raise ValueError(f"Unknown operation type: {operation} / {full_name}")


def normalize_ticker(ticker: str | None) -> str | None:
    if not ticker:
        return None
    value = ticker.strip().upper()
    if not value:
        return None
    return TICKER_ALIASES.get(value, value)


def parse_dividend_comment(comment: str | None) -> tuple[str | None, Decimal | None, Decimal | None]:
    if not comment:
        return None, None, None
    ticker: str | None = None
    for issuer, mapped in ISSUER_TICKER_MAP:
        if issuer.lower() in comment.lower():
            ticker = mapped
            break
    gross = None
    tax = None
    gross_match = re.search(r"(?:сумма|gross|начислено)[^\d\-]*([\d\s]+[.,]\d+)", comment, re.IGNORECASE)
    if not gross_match:
        gross_match = re.search(r"([\d\s]+[.,]\d+)\s*RUB", comment, re.IGNORECASE)
    tax_match = re.search(r"(?:налог|tax)[^\d\-]*([\d\s]+[.,]\d+)", comment, re.IGNORECASE)
    if gross_match:
        gross = _parse_decimal(gross_match.group(1))
    if tax_match:
        tax = _parse_decimal(tax_match.group(1))
    return ticker, gross, tax


def row_source_hash(parts: list[str], occurrence: int) -> str:
    payload = "|".join(parts) + f"|#{occurrence}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def get_or_create_instrument(db: Session, ticker: str, cache: dict[str, Instrument]) -> Instrument:
    return InstrumentRepository(db).get_or_create(ticker, cache)


def import_finam_csv(
    db: Session,
    *,
    account_id: str,
    filename: str,
    content: bytes,
) -> ImportBatch:
    text = content.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text), delimiter=";")
    if reader.fieldnames is None:
        raise ValueError("CSV has no header")
    headers = [h.strip() for h in reader.fieldnames]
    missing = [h for h in EXPECTED_HEADERS if h not in headers]
    if missing:
        raise ValueError(f"Missing CSV columns: {', '.join(missing)}")

    import_repo = ImportRepository(db)
    operation_repo = OperationRepository(db)
    instrument_repo = InstrumentRepository(db)

    batch = import_repo.create_batch(filename=filename, account_id=account_id)
    existing_hashes = operation_repo.list_source_hashes(account_id)
    instrument_cache: dict[str, Instrument] = {}
    occurrence: Counter[str] = Counter()
    seq = 0
    errors: list[dict] = []

    for row_num, row in enumerate(reader, start=2):
        batch.rows_total += 1
        try:
            op_name = (row.get("Операция") or "").strip()
            full_name = (row.get("Полное наименование операции") or "").strip()
            op_type = map_operation_type(op_name, full_name)
            op_date = _parse_date(row.get("Дата") or "")
            op_time = _parse_time(row.get("Время"))
            raw_ticker = normalize_ticker(row.get("Тикер"))
            amount = _parse_decimal(row.get("Объем транзакции"))
            qty = _parse_decimal(row.get("Количество"))
            price = _parse_decimal(row.get("Цена за штуку"))
            currency = (row.get("Валюта") or "RUB").strip() or "RUB"
            comment = (row.get("Комментарий") or "").strip() or None

            if amount is None:
                raise ValueError("Missing amount")
            amount = abs(amount)

            dividend_gross = None
            tax = None
            ticker = raw_ticker
            if op_type == OperationType.dividend:
                parsed_ticker, dividend_gross, tax = parse_dividend_comment(comment)
                if ticker is None:
                    ticker = parsed_ticker

            hash_parts = [
                op_date.isoformat(),
                op_time.strftime("%H:%M:%S") if op_time else "",
                op_name,
                full_name,
                ticker or "",
                str(amount),
                str(qty or ""),
                str(price or ""),
                comment or "",
            ]
            base_key = "|".join(hash_parts)
            occurrence[base_key] += 1
            source_hash = row_source_hash(hash_parts, occurrence[base_key])

            if source_hash in existing_hashes:
                batch.rows_skipped += 1
                continue

            instrument_id = None
            if ticker:
                instrument = instrument_repo.get_or_create(ticker, instrument_cache)
                instrument_id = instrument.id

            operation = Operation(
                id=str(uuid4()),
                account_id=account_id,
                op_date=op_date,
                op_time=op_time,
                seq=seq,
                type=op_type,
                instrument_id=instrument_id,
                quantity=qty,
                price=price,
                amount=amount,
                currency=currency,
                dividend_gross=dividend_gross,
                tax=tax,
                comment=comment,
                source=OperationSource.finam_csv,
                source_hash=source_hash,
                import_batch_id=batch.id,
            )
            operation_repo.add_pending(operation)
            existing_hashes.add(source_hash)
            batch.rows_inserted += 1
            seq += 1
        except Exception as exc:  # noqa: BLE001 - collect row errors for batch summary
            batch.rows_failed += 1
            errors.append({"row": row_num, "error": str(exc)})

    return import_repo.finalize_batch(batch, errors=errors)
