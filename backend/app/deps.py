from __future__ import annotations

from collections.abc import Generator

from fastapi import Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.repositories import (
    AccountRepository,
    BalanceRepository,
    FxRepository,
    ImportRepository,
    InstrumentRepository,
    OperationRepository,
    PriceRepository,
)
from app.services.cbr import CbrClient, CbrService
from app.services.moex import MoexIssClient
from app.services.okx import OkxClient, OkxService


def get_account_repo(db: Session = Depends(get_db)) -> AccountRepository:
    return AccountRepository(db)


def get_balance_repo(db: Session = Depends(get_db)) -> BalanceRepository:
    return BalanceRepository(db)


def get_fx_repo(db: Session = Depends(get_db)) -> FxRepository:
    return FxRepository(db)


def get_import_repo(db: Session = Depends(get_db)) -> ImportRepository:
    return ImportRepository(db)


def get_instrument_repo(db: Session = Depends(get_db)) -> InstrumentRepository:
    return InstrumentRepository(db)


def get_operation_repo(db: Session = Depends(get_db)) -> OperationRepository:
    return OperationRepository(db)


def get_price_repo(db: Session = Depends(get_db)) -> PriceRepository:
    return PriceRepository(db)


def get_cbr_client() -> Generator[CbrClient, None, None]:
    client = CbrClient()
    try:
        yield client
    finally:
        client.close()


def get_moex_client() -> Generator[MoexIssClient, None, None]:
    client = MoexIssClient()
    try:
        yield client
    finally:
        client.close()


def get_cbr_service(
    fx_repo: FxRepository = Depends(get_fx_repo),
    cbr_client: CbrClient = Depends(get_cbr_client),
) -> CbrService:
    return CbrService(fx_repo=fx_repo, client=cbr_client)


def get_okx_client() -> Generator[OkxClient, None, None]:
    client = OkxClient()
    try:
        yield client
    finally:
        client.close()


def get_okx_service(
    instruments: InstrumentRepository = Depends(get_instrument_repo),
    prices: PriceRepository = Depends(get_price_repo),
    accounts: AccountRepository = Depends(get_account_repo),
    balances: BalanceRepository = Depends(get_balance_repo),
    okx_client: OkxClient = Depends(get_okx_client),
) -> OkxService:
    return OkxService(
        instruments=instruments,
        prices=prices,
        client=okx_client,
        accounts=accounts,
        balances=balances,
    )
