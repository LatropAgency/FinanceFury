from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import delete, func, select

from app.models.entities import ImportBatch, Operation
from app.repositories.base import BaseRepository


class ImportRepository(BaseRepository):
    def list_all(self, account_id: str | None = None) -> list[ImportBatch]:
        query = select(ImportBatch).order_by(ImportBatch.created_at.desc())
        if account_id:
            query = query.where(ImportBatch.account_id == account_id)
        return list(self.db.scalars(query).all())

    def get_by_id(self, batch_id: str) -> ImportBatch | None:
        return self.db.get(ImportBatch, batch_id)

    def create_batch(self, *, filename: str, account_id: str) -> ImportBatch:
        batch = ImportBatch(
            id=str(uuid4()),
            account_id=account_id,
            filename=filename,
            rows_total=0,
            rows_inserted=0,
            rows_skipped=0,
            rows_failed=0,
            errors=[],
        )
        self.db.add(batch)
        self.flush()
        return batch

    def count_operations(self, batch_id: str) -> int:
        return int(
            self.db.scalar(
                select(func.count()).select_from(Operation).where(Operation.import_batch_id == batch_id)
            )
            or 0
        )

    def revert_batch(self, batch: ImportBatch) -> ImportBatch:
        # Revert operations linked to this batch
        self.db.execute(delete(Operation).where(Operation.import_batch_id == batch.id))
        batch.reverted_at = datetime.now(UTC)
        self.commit()
        self.refresh(batch)
        return batch

    def finalize_batch(
        self,
        batch: ImportBatch,
        *,
        errors: list[dict[str, Any]] | None = None,
    ) -> ImportBatch:
        batch.errors = errors or []
        self.commit()
        self.refresh(batch)
        return batch
