import pytest
from app.main import app
from app.models.entities import UserCredentials, UserCredentialsType
from fastapi.testclient import TestClient

API_KEY = "test-sync-key"  # must match SYNC_API_KEY set in conftest


@pytest.fixture()
def client(db_session):
    # db_session overrides get_db against the Postgres testcontainer; isolation
    # comes from the per-test transaction rollback.
    with TestClient(app) as client:
        yield client


def test_health_returns_ok(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "up"}


def test_account_create_list_get_flow(client):
    created = client.post(
        "/api/accounts",
        json={"name": "Main broker", "kind": "broker", "currency": "rub"},
    )
    assert created.status_code == 201
    account = created.json()
    account_id = account["id"]
    assert account["name"] == "Main broker"
    assert account["currency"] == "RUB"  # normalized to uppercase

    listing = client.get("/api/accounts")
    assert listing.status_code == 200
    assert account_id in [row["id"] for row in listing.json()]

    fetched = client.get(f"/api/accounts/{account_id}")
    assert fetched.status_code == 200
    assert fetched.json()["id"] == account_id


def test_account_create_invalid_kind_rejected(client):
    response = client.post("/api/accounts", json={"name": "Bad", "kind": "not-a-kind"})
    assert response.status_code == 422


def test_account_not_found(client):
    response = client.get("/api/accounts/missing-account")
    assert response.status_code == 404


def test_sync_run_without_api_key_rejected(client):
    response = client.post("/api/sync/sync/run")
    assert response.status_code == 401


def test_sync_export_without_api_key_rejected(client):
    response = client.get("/api/sync/export")
    assert response.status_code == 401


def test_sync_run_with_key_but_no_credentials_returns_401(client):
    response = client.post("/api/sync/sync/run", headers={"x-api-key": API_KEY})
    assert response.status_code == 401
    assert "Not connected to Google Drive" in response.json()["detail"]


def test_sync_run_with_undecryptable_token_returns_401(client, db_session):
    # Garbage ciphertext exercises the TokenDecryptError -> 401 branch in run_sync.
    db_session.add(
        UserCredentials(
            provider=UserCredentialsType.google_drive,
            refresh_token_enc="garbage-not-a-valid-token",
        )
    )
    db_session.flush()

    response = client.post("/api/sync/sync/run", headers={"x-api-key": API_KEY})
    assert response.status_code == 401
    assert "re-authenticate" in response.json()["detail"]