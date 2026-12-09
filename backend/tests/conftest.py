import os
import sys
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# Environment must be configured BEFORE the first app import: app.services.crypto
# builds its Fernet instance at module import time and app.config snapshots
# settings via the lru_cached get_settings(). pytest imports conftest.py before
# any test module, so module-level assignment here is safe (none of the imports
# above touch app.*).
os.environ["SYNC_API_KEY"] = "test-sync-key"
# Keep the TestClient lifespan from starting the market-data scheduler
# (app.jobs.scheduler checks both fields; names match app/config.py).
os.environ["BACKFILL_ON_STARTUP"] = "false"
os.environ["BACKFILL_INTERVAL_HOURS"] = "0"
# Random per-session Fernet key so tests exercise the real ENCRYPTION_KEY path
# (app.services.crypto builds its Fernet instance at import time).
os.environ["ENCRYPTION_KEY"] = Fernet.generate_key().decode()


def _docker_available() -> bool:
    try:
        import docker  # type: ignore[import-untyped]  # no type stubs published

        docker.from_env().ping()
        return True
    except Exception:
        return False


DOCKER_AVAILABLE = _docker_available()

POSTGRES_IMAGE = "postgres:16-alpine"  # matches root docker-compose.yml


@pytest.fixture(scope="session")
def pg_container():
    """Session-scoped Postgres testcontainer; skips if Docker is unavailable."""
    if not DOCKER_AVAILABLE:
        pytest.skip("Docker unavailable; Postgres testcontainer required")
    try:
        from testcontainers.community.postgres import PostgresContainer

        container = PostgresContainer(POSTGRES_IMAGE, driver="psycopg")
        container.start()
    except Exception as exc:
        pytest.skip(f"Could not start Postgres testcontainer ({POSTGRES_IMAGE}): {exc}")
    yield container
    container.stop()


@pytest.fixture(scope="session")
def pg_engine(pg_container):
    """Engine bound to the testcontainer with all tables created once."""
    import app.models.entities  # noqa: F401 - registers all tables on Base.metadata
    from app.db import Base

    engine = create_engine(pg_container.get_connection_url(), pool_pre_ping=True)
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture()
def db_session(pg_engine):
    """Per-test session rolled back after the test; overrides get_db."""
    from app.db import get_db
    from app.main import app

    connection = pg_engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")

    def override_get_db():
        yield session

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield session
    finally:
        app.dependency_overrides.clear()
        session.close()
        transaction.rollback()
        connection.close()