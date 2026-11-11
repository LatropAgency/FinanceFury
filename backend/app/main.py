from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import api_router
from app.config import get_settings
from app.jobs.scheduler import lifespan

settings = get_settings()

app = FastAPI(
    title="Capital API",
    description=(
        "Single-user broker and capital tracking API. "
        "Import Finam CSV operations, compute positions and P&L, "
        "and aggregate bank/crypto/Steam and other balances into total capital. "
        "Background jobs sync CBR FX and MOEX ISS prices from the oldest operation."
    ),
    version="0.1.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)
