from decimal import Decimal

from app.models.entities import OperationType
from app.services.finam_import import (
    map_operation_type,
    normalize_ticker,
    parse_dividend_comment,
    row_source_hash,
)


def test_map_operation_types():
    assert map_operation_type("Покупка актива", "") == OperationType.buy
    assert map_operation_type("Покупка валюты", "") == OperationType.buy
    assert map_operation_type("Продажа актива", "") == OperationType.sell
    assert map_operation_type("Ввод денежных средств", "") == OperationType.deposit
    assert map_operation_type("Вывод денежных средств", "") == OperationType.withdrawal
    assert map_operation_type("Дивиденды", "") == OperationType.dividend
    assert map_operation_type("Комиссия брокера", "") == OperationType.fee


def test_normalize_gold_alias():
    assert normalize_ticker("GOLDRUB_TOM") == "GLDRUB_TOM"
    assert normalize_ticker("gldrub_tom") == "GLDRUB_TOM"


def test_dividend_comment_prefers_longer_issuer():
    ticker, gross, tax = parse_dividend_comment(
        "Дивиденды Газпром нефть сумма 1000,50 налог 130,00"
    )
    assert ticker == "SIBN"
    assert gross == Decimal("1000.50")
    assert tax == Decimal("130.00")


def test_dividend_sber_pref():
    ticker, _, _ = parse_dividend_comment("Дивиденды Сбербанк АП начислено 200.00 налог 26.00")
    assert ticker == "SBERP"


def test_source_hash_occurrence():
    parts = ["2024-01-01", "", "fee", "fee", "", "10", "", "", "x"]
    h1 = row_source_hash(parts, 1)
    h2 = row_source_hash(parts, 2)
    assert h1 != h2
    assert len(h1) == 64
