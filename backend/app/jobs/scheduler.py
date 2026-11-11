from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import get_settings
from app.jobs.manager import job_manager, run_full_backfill_job

logger = logging.getLogger(__name__)


def _kick_full_backfill(reason: str) -> None:
    status = job_manager.get("full_backfill")
    if status.status in {"running", "stopping"}:
        logger.info("Skip %s backfill; job already running", reason)
        return
    logger.info("Starting %s market-data backfill", reason)
    job_manager.start(
        "full_backfill",
        run_full_backfill_job,
        message=f"{reason} CBR + MOEX + OKX backfill",
    )


async def _scheduler_loop() -> None:
    settings = get_settings()
    await asyncio.sleep(max(0.0, settings.backfill_startup_delay_seconds))

    if settings.backfill_on_startup:
        _kick_full_backfill("startup")

    while True:
        hours = max(1.0, float(settings.backfill_interval_hours))
        await asyncio.sleep(hours * 3600)
        _kick_full_backfill("scheduled")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    scheduler_task: asyncio.Task | None = None

    if settings.backfill_interval_hours > 0 or settings.backfill_on_startup:
        scheduler_task = asyncio.create_task(_scheduler_loop())

    yield

    if scheduler_task is not None:
        scheduler_task.cancel()
        try:
            await scheduler_task
        except asyncio.CancelledError:
            pass
