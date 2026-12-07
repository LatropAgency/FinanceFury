from fastapi import APIRouter

from app.api import (
    accounts,
    balances,
    broker,
    capital,
    fx,
    health,
    imports,
    instruments,
    jobs,
    operations,
    prices,
    sync,
)

api_router = APIRouter(prefix="/api")
api_router.include_router(health.router)
api_router.include_router(accounts.router)
api_router.include_router(instruments.router)
api_router.include_router(operations.router)
api_router.include_router(imports.router)
api_router.include_router(prices.router)
api_router.include_router(fx.router)
api_router.include_router(balances.router)
api_router.include_router(broker.router)
api_router.include_router(capital.router)
api_router.include_router(jobs.router)
api_router.include_router(sync.router)
