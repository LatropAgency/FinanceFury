from __future__ import annotations

import threading
import traceback
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from app.db import SessionLocal
from app.jobs.cancel import (
    JobCancelled,
    mark_cancelled,
    push_scope,
    raise_if_stopped,
    reset_scope,
    stop_requested,
)
from app.repositories import (
    AccountRepository,
    FxRepository,
    OperationRepository,
)
from app.schemas.domain import JobStatusOut
from app.services.cbr import CbrClient, CbrService
from app.services.moex import MoexIssClient

ProgressCallback = Callable[[int, int, str], None]
JobRunner = Callable[[], dict[str, Any]]


@dataclass
class JobRecord:
    name: str
    status: str = "idle"
    started_at: datetime | None = None
    finished_at: datetime | None = None
    message: str | None = None
    result: dict[str, Any] | None = None
    error: str | None = None
    progress_current: int | None = None
    progress_total: int | None = None
    generation: int = 0


@dataclass
class JobManager:
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _jobs: dict[str, JobRecord] = field(default_factory=dict)
    _running: set[str] = field(default_factory=set)
    _restart_pending: dict[str, tuple[JobRunner, str]] = field(default_factory=dict)

    def get(self, name: str) -> JobStatusOut:
        with self._lock:
            record = self._jobs.get(name) or JobRecord(name=name)
            return self._to_out(record)

    def list_all(self) -> list[JobStatusOut]:
        with self._lock:
            names = sorted(
                set(self._jobs)
                | {
                    "fx_backfill",
                    "moex_backfill",
                    "okx_backfill",
                    "instrument_details",
                    "full_backfill",
                }
            )
            return [self._to_out(self._jobs.get(name) or JobRecord(name=name)) for name in names]

    def start(self, name: str, runner: JobRunner, *, message: str = "") -> JobStatusOut:
        with self._lock:
            if name in self._running:
                record = self._jobs.get(name) or JobRecord(name=name)
                return self._to_out(record)
            previous = self._jobs.get(name)
            generation = (previous.generation if previous else 0) + 1
            record = JobRecord(
                name=name,
                status="running",
                started_at=datetime.now(UTC),
                finished_at=None,
                message=message or f"{name} started",
                result=None,
                error=None,
                progress_current=0,
                progress_total=None,
                generation=generation,
            )
            self._jobs[name] = record
            self._running.add(name)

        thread = threading.Thread(
            target=self._wrap,
            args=(name, runner, generation),
            daemon=True,
            name=f"job-{name}-{generation}",
        )
        thread.start()
        return self.get(name)

    def stop(self, name: str) -> JobStatusOut:
        with self._lock:
            record = self._jobs.get(name)
            if record is None or name not in self._running:
                return self._to_out(record or JobRecord(name=name))
            mark_cancelled(name, record.generation)
            self._restart_pending.pop(name, None)
            record.status = "stopping"
            record.message = "Stopping…"
            return self._to_out(record)

    def restart(self, name: str, runner: JobRunner, *, message: str = "") -> JobStatusOut:
        with self._lock:
            if name not in self._running:
                should_start = True
                snapshot: JobStatusOut | None = None
            else:
                record = self._jobs[name]
                mark_cancelled(name, record.generation)
                self._restart_pending[name] = (runner, message)
                record.status = "stopping"
                record.message = "Restarting…"
                should_start = False
                snapshot = self._to_out(record)
        if should_start:
            return self.start(name, runner, message=message)
        return snapshot or self.get(name)

    def update_progress(
        self,
        name: str,
        *,
        current: int,
        total: int,
        message: str | None = None,
    ) -> None:
        with self._lock:
            record = self._jobs.get(name)
            if record is None or record.status != "running":
                return
            record.progress_current = max(0, int(current))
            record.progress_total = max(0, int(total))
            if message:
                record.message = message

    def make_progress_callback(self, name: str) -> ProgressCallback:
        def _callback(current: int, total: int, message: str) -> None:
            raise_if_stopped()
            self.update_progress(name, current=current, total=total, message=message)

        return _callback

    def _wrap(self, name: str, runner: JobRunner, generation: int) -> None:
        token = push_scope(name, generation)
        try:
            try:
                result = runner()
            except JobCancelled:
                self._finish_cancelled(name, generation)
                return
            except Exception as exc:  # noqa: BLE001
                if stop_requested():
                    self._finish_cancelled(name, generation)
                    return
                self._finish_failed(name, generation, exc)
                return
            self._finish_success(name, generation, result)
        finally:
            reset_scope(token)

    def _owns(self, name: str, generation: int) -> bool:
        record = self._jobs.get(name)
        return record is not None and record.generation == generation

    def _finish_success(self, name: str, generation: int, result: dict[str, Any]) -> None:
        with self._lock:
            if not self._owns(name, generation):
                return
            record = self._jobs[name]
            record.status = "succeeded"
            record.finished_at = datetime.now(UTC)
            record.result = result
            record.message = f"{name} completed"
            record.error = None
            if record.progress_total and record.progress_total > 0:
                record.progress_current = record.progress_total
            elif record.progress_current is None:
                record.progress_current = 1
                record.progress_total = 1
            self._running.discard(name)

    def _finish_failed(self, name: str, generation: int, exc: Exception) -> None:
        with self._lock:
            if not self._owns(name, generation):
                return
            record = self._jobs[name]
            record.status = "failed"
            record.finished_at = datetime.now(UTC)
            record.error = str(exc)
            record.message = f"{name} failed"
            record.result = {"traceback": traceback.format_exc()[-2000:]}
            self._running.discard(name)

    def _finish_cancelled(self, name: str, generation: int) -> None:
        pending: tuple[JobRunner, str] | None = None
        with self._lock:
            if not self._owns(name, generation):
                return
            record = self._jobs[name]
            pending = self._restart_pending.pop(name, None)
            self._running.discard(name)
            if pending is None:
                record.status = "stopped"
                record.finished_at = datetime.now(UTC)
                record.message = f"{name} stopped"
                record.error = None
        if pending is not None:
            runner, message = pending
            self.start(name, runner, message=message)

    @staticmethod
    def _to_out(record: JobRecord) -> JobStatusOut:
        pct: float | None = None
        if record.progress_total and record.progress_total > 0 and record.progress_current is not None:
            pct = round(100.0 * min(record.progress_current, record.progress_total) / record.progress_total, 1)
        elif record.status == "succeeded":
            pct = 100.0
        elif record.status == "idle":
            pct = None
        return JobStatusOut(
            name=record.name,
            status=record.status,
            started_at=record.started_at,
            finished_at=record.finished_at,
            message=record.message,
            result=record.result,
            error=record.error,
            progress_current=record.progress_current,
            progress_total=record.progress_total,
            progress_pct=pct,
        )


job_manager = JobManager()


def run_fx_backfill_job() -> dict[str, Any]:
    from app.services.backfill import backfill_fx_from_oldest_operation, resolve_fx_backfill_range

    db = SessionLocal()
    client = CbrClient()
    try:
        operations = OperationRepository(db)
        accounts = AccountRepository(db)
        oldest, date_to, currencies = resolve_fx_backfill_range(operations, accounts)
        cbr = CbrService(fx_repo=FxRepository(db), client=client)
        result = backfill_fx_from_oldest_operation(
            db,
            cbr=cbr,
            on_progress=job_manager.make_progress_callback("fx_backfill"),
        )
        return {
            "from": oldest.isoformat() if oldest else None,
            "to": date_to.isoformat(),
            "currencies": currencies,
            **result.model_dump(),
        }
    finally:
        client.close()
        db.close()


def run_moex_backfill_job() -> dict[str, Any]:
    from app.services.backfill import backfill_moex_prices_from_oldest_trades

    db = SessionLocal()
    client = MoexIssClient()
    try:
        result = backfill_moex_prices_from_oldest_trades(
            db,
            moex=client,
            on_progress=job_manager.make_progress_callback("moex_backfill"),
        )
        return result.model_dump()
    finally:
        client.close()
        db.close()


def run_instrument_details_job() -> dict[str, Any]:
    from app.services.backfill import backfill_instrument_details_from_moex

    db = SessionLocal()
    client = MoexIssClient()
    try:
        result = backfill_instrument_details_from_moex(
            db,
            moex=client,
            on_progress=job_manager.make_progress_callback("instrument_details"),
        )
        return result.model_dump()
    finally:
        client.close()
        db.close()


def run_okx_backfill_job() -> dict[str, Any]:
    from app.services.backfill import backfill_okx_prices_from_crypto_accounts

    db = SessionLocal()
    try:
        result = backfill_okx_prices_from_crypto_accounts(
            db,
            on_progress=job_manager.make_progress_callback("okx_backfill"),
        )
        return result.model_dump()
    finally:
        db.close()


def run_full_backfill_job() -> dict[str, Any]:
    progress = job_manager.make_progress_callback("full_backfill")
    stages = [
        ("instruments", "MOEX instrument details", run_instrument_details_job),
        ("moex", "MOEX price history", run_moex_backfill_job),
        ("okx", "OKX crypto prices", run_okx_backfill_job),
        ("fx", "CBR FX rates", run_fx_backfill_job),
    ]
    results: dict[str, Any] = {}
    total = len(stages)
    for index, (key, label, runner) in enumerate(stages, start=1):
        progress(index - 1, total, f"Full backfill: {label} ({index}/{total})")
        results[key] = runner()
        progress(index, total, f"Full backfill: finished {label} ({index}/{total})")
    return results
