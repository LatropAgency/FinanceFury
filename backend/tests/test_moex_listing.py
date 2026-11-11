from datetime import date

from app.services.moex import _iter_date_chunks, _pick_listing


def test_pick_listing_prefers_currency_cets() -> None:
    boards = [
        {
            "boardid": "CNGD",
            "engine": "currency",
            "market": "selt",
            "is_traded": 1,
            "is_primary": 0,
        },
        {
            "boardid": "CETS",
            "engine": "currency",
            "market": "selt",
            "is_traded": 1,
            "is_primary": 1,
        },
    ]
    listing = _pick_listing(boards)
    assert listing is not None
    assert listing.engine == "currency"
    assert listing.market == "selt"
    assert listing.board == "CETS"


def test_pick_listing_prefers_tqbr_for_shares() -> None:
    boards = [
        {
            "boardid": "SMAL",
            "engine": "stock",
            "market": "shares",
            "is_traded": 1,
            "is_primary": 1,
        },
        {
            "boardid": "TQBR",
            "engine": "stock",
            "market": "shares",
            "is_traded": 1,
            "is_primary": 0,
        },
    ]
    listing = _pick_listing(boards)
    assert listing is not None
    assert listing.board == "TQBR"
    assert listing.engine == "stock"


def test_pick_listing_currency_beats_stock_when_both_present() -> None:
    boards = [
        {
            "boardid": "TQBR",
            "engine": "stock",
            "market": "shares",
            "is_traded": 1,
            "is_primary": 1,
        },
        {
            "boardid": "CETS",
            "engine": "currency",
            "market": "selt",
            "is_traded": 1,
            "is_primary": 1,
        },
    ]
    listing = _pick_listing(boards)
    assert listing is not None
    assert listing.board == "CETS"


def test_iter_date_chunks() -> None:
    chunks = _iter_date_chunks(date(2024, 1, 1), date(2024, 4, 15), 90)
    assert chunks == [
        (date(2024, 1, 1), date(2024, 3, 30)),
        (date(2024, 3, 31), date(2024, 4, 15)),
    ]
