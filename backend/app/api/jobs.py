from fastapi import APIRouter, HTTPException

from app.config import get_settings
from app.jobs.manager import (
    job_manager,
    run_full_backfill_job,
    run_fx_backfill_job,
    run_instrument_details_job,
    run_moex_backfill_job,
    run_okx_backfill_job,
)
from app.schemas.domain import JobsStatusOut, JobStatusOut

router = APIRouter(prefix="/jobs", tags=["jobs"])

_JOBS: dict[str, tuple] = {
    "fx_backfill": (run_fx_backfill_job, "Manual CBR FX backfill from oldest operation"),
    "moex_backfill": (run_moex_backfill_job, "Manual MOEX ISS price history backfill from oldest trades"),
    "okx_backfill": (run_okx_backfill_job, "Manual OKX crypto→USDT price backfill"),
    "instrument_details": (run_instrument_details_job, "Manual MOEX instrument details sync"),
    "full_backfill": (run_full_backfill_job, "Manual CBR + MOEX + OKX market-data backfill"),
}


def _require_job(name: str) -> tuple:
    job = _JOBS.get(name)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Unknown job: {name}")
    return job


@router.get("/status", response_model=JobsStatusOut)
def jobs_status() -> JobsStatusOut:
    settings = get_settings()
    return JobsStatusOut(
        jobs=job_manager.list_all(),
        scheduler_enabled=settings.backfill_interval_hours > 0 or settings.backfill_on_startup,
        backfill_on_startup=settings.backfill_on_startup,
        backfill_interval_hours=settings.backfill_interval_hours,
    )


@router.post("/backfill/fx", response_model=JobStatusOut)
def trigger_fx_backfill() -> JobStatusOut:
    runner, message = _require_job("fx_backfill")
    return job_manager.start("fx_backfill", runner, message=message)


@router.post("/backfill/prices", response_model=JobStatusOut)
def trigger_moex_backfill() -> JobStatusOut:
    runner, message = _require_job("moex_backfill")
    return job_manager.start("moex_backfill", runner, message=message)


@router.post("/backfill/okx", response_model=JobStatusOut)
def trigger_okx_backfill() -> JobStatusOut:
    runner, message = _require_job("okx_backfill")
    return job_manager.start("okx_backfill", runner, message=message)


@router.post("/backfill/instruments", response_model=JobStatusOut)
def trigger_instrument_details() -> JobStatusOut:
    runner, message = _require_job("instrument_details")
    return job_manager.start("instrument_details", runner, message=message)


@router.post("/backfill/all", response_model=JobStatusOut)
def trigger_full_backfill() -> JobStatusOut:
    runner, message = _require_job("full_backfill")
    return job_manager.start("full_backfill", runner, message=message)


@router.post("/{name}/stop", response_model=JobStatusOut)
def stop_job(name: str) -> JobStatusOut:
    _require_job(name)
    return job_manager.stop(name)


@router.post("/{name}/restart", response_model=JobStatusOut)
def restart_job(name: str) -> JobStatusOut:
    runner, message = _require_job(name)
    return job_manager.restart(name, runner, message=message)
