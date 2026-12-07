from __future__ import annotations

import base64
import enum
import hashlib
import html
import logging
import secrets
import urllib.parse
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid5

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.deps import (
    get_account_repo,
    get_balance_repo,
    get_db,
    get_fx_repo,
    get_instrument_repo,
    get_operation_repo,
    get_price_repo,
)
from app.models.entities import (
    Account,
    BalanceSnapshot,
    FxRate,
    Instrument,
    Operation,
    Price,
    UserCredentials,
    UserCredentialsType,
)
from app.repositories import (
    AccountRepository,
    BalanceRepository,
    FxRepository,
    OperationRepository,
    PriceRepository,
)
from app.repositories import InstrumentRepository as InstrumentRepo

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/sync", tags=["sync"])


# ---------------------------------------------------------------------------
# Auth session store (in-memory for MVP; use DB in production)
# ---------------------------------------------------------------------------
class _AuthSession:
    """In-memory auth session store with TTL-based garbage collection."""

    MAX_AGE_SECONDS = 900  # 15 minutes

    def __init__(self):
        self._store: dict[str, dict] = {}

    def _purge_expired(self) -> None:
        """Remove sessions older than MAX_AGE_SECONDS."""
        now = datetime.now(UTC)
        expired = [
            token
            for token, sess in self._store.items()
            if (now - sess["_created_at"]).total_seconds() > self.MAX_AGE_SECONDS
        ]
        for token in expired:
            del self._store[token]

    def create(self, provider: str) -> tuple[str, dict]:
        self._purge_expired()
        token = secrets.token_urlsafe(32)
        self._store[token] = {
            "provider": provider,
            "code_verifier": None,
            "status": "pending",
            "_created_at": datetime.now(UTC),
        }
        return token, self._store[token]

    def consume(self, token: str) -> dict | None:
        self._purge_expired()
        return self._store.pop(token, None)


_auth_sessions = _AuthSession()


# ---------------------------------------------------------------------------
# Export / Import (existing endpoints)
# ---------------------------------------------------------------------------


class SyncExportPayload(BaseModel):
    """Full data export for Google Drive sync."""

    version: int = 1
    updated_at: str
    accounts: list[dict] = []
    instruments: list[dict] = []
    operations: list[dict] = []
    prices: list[dict] = []
    fx_rates: list[dict] = []
    balance_snapshots: list[dict] = []


class SyncImportPayload(BaseModel):
    """Full data import from Google Drive sync."""

    accounts: list[dict] = []
    instruments: list[dict] = []
    operations: list[dict] = []
    prices: list[dict] = []
    fx_rates: list[dict] = []
    balance_snapshots: list[dict] = []


class SyncImportResult(BaseModel):
    applied: int
    conflicts: int
    errors: list[str] = []


def _parse_uuid(value: str) -> UUID | None:
    try:
        return UUID(value)
    except (ValueError, TypeError):
        return None


# Namespace for deterministic UUID generation from invalid IDs
_ID_NAMESPACE = UUID("a3b2c1d0-e9f8-7654-3210-fedcba987654")


def _fallback_uuid(id_str: str) -> UUID:
    """Generate a deterministic UUID from an invalid ID string (uuid5)."""
    return uuid5(_ID_NAMESPACE, id_str)


def _entity_to_dict(obj) -> dict:
    data = {}
    for c in obj.__table__.columns:
        val = getattr(obj, c.name)
        if isinstance(val, enum.Enum):
            val = val.value
        data[c.name] = val
    data["id"] = str(data["id"])
    for key in ("created_at", "local_updated_at"):
        val = data.get(key)
        if isinstance(val, datetime):
            data[key] = val.isoformat() + "Z" if val.tzinfo else val.isoformat()
    return data


def _do_export(
    accounts, instruments, operations, prices, fx, balances
) -> SyncExportPayload:
    """Core export logic — used by both the API endpoint and run_sync."""
    now = datetime.now(UTC).isoformat() + "Z"
    return SyncExportPayload(
        updated_at=now,
        accounts=[_entity_to_dict(a) for a in accounts.list_all()],
        instruments=[_entity_to_dict(i) for i in instruments.list_all()],
        operations=[_entity_to_dict(o) for o in operations.list_all()],
        prices=[_entity_to_dict(p) for p in prices.list_all()],
        fx_rates=[_entity_to_dict(f) for f in fx.list_all()],
        balance_snapshots=[_entity_to_dict(b) for b in balances.list_all()],
    )


def _do_import(
    db: Session, payload: SyncImportPayload, strategy: str
) -> SyncImportResult:
    """Core import logic — used by both the API endpoint and run_sync."""
    errors: list[str] = []
    applied = 0

    try:
        for count in [
            _import_accounts(db, payload.accounts, strategy, errors),
            _import_instruments(db, payload.instruments, strategy, errors),
            _import_operations(db, payload.operations, strategy, errors),
            _import_prices(db, payload.prices, strategy, errors),
            _import_fx_rates(db, payload.fx_rates, strategy, errors),
            _import_balances(db, payload.balance_snapshots, strategy, errors),
        ]:
            applied += count
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Import failed: {e}") from None

    return SyncImportResult(applied=applied, conflicts=0, errors=errors)


@router.get("/export", response_model=SyncExportPayload)
def sync_export(
    accounts: AccountRepository = Depends(get_account_repo),
    instruments: InstrumentRepo = Depends(get_instrument_repo),
    operations: OperationRepository = Depends(get_operation_repo),
    prices: PriceRepository = Depends(get_price_repo),
    fx: FxRepository = Depends(get_fx_repo),
    balances: BalanceRepository = Depends(get_balance_repo),
) -> SyncExportPayload:
    """Export all entities for Google Drive sync."""
    return _do_export(accounts, instruments, operations, prices, fx, balances)


@router.post("/import", response_model=SyncImportResult, status_code=201)
def sync_import(
    payload: SyncImportPayload,
    strategy: str = Query(default="merge", regex="^(merge|overwrite)$"),
    db: Session = Depends(get_db),
) -> SyncImportResult:
    """Import entities from Google Drive sync payload."""
    return _do_import(db, payload, strategy)


# --- Import helpers --------------------------------------------------------


def _find_by_id_str(db: Session, model_cls, id_str: str):
    uid = _parse_uuid(id_str)
    if uid is None:
        return None
    return db.get(model_cls, uid)


def _set_columns(obj, data: dict) -> None:
    """Set only actual table column attributes from a data dict."""
    for col in obj.__table__.columns:
        if col.name in data:
            setattr(obj, col.name, data[col.name])


def _import_accounts(
    db: Session, items: list[dict], strategy: str, errors: list[str]
) -> int:
    count = 0
    if strategy == "overwrite":
        for acc in db.scalars(select(Account)).all():
            db.delete(acc)
        db.commit()

    for item in items:
        existing = _find_by_id_str(db, Account, item["id"])
        if existing:
            _set_columns(existing, item)
        else:
            uid = _parse_uuid(item["id"]) or _fallback_uuid(item["id"])
            acc = Account(id=uid, **{k: v for k, v in item.items() if k != "id"})
            db.add(acc)
        count += 1
    db.commit()
    return count


def _import_instruments(
    db: Session, items: list[dict], strategy: str, errors: list[str]
) -> int:
    count = 0
    if strategy == "overwrite":
        for inst in db.scalars(select(Instrument)).all():
            db.delete(inst)
        db.commit()

    for item in items:
        existing = _find_by_id_str(db, Instrument, item["id"])
        if existing:
            _set_columns(existing, item)
        else:
            uid = _parse_uuid(item["id"]) or _fallback_uuid(item["id"])
            inst = Instrument(id=uid, **{k: v for k, v in item.items() if k != "id"})
            db.add(inst)
        count += 1
    db.commit()
    return count


def _import_operations(
    db: Session, items: list[dict], strategy: str, errors: list[str]
) -> int:
    count = 0
    if strategy == "overwrite":
        for op in db.scalars(select(Operation)).all():
            db.delete(op)
        db.commit()

    for item in items:
        existing = _find_by_id_str(db, Operation, item["id"])
        if existing:
            _set_columns(existing, item)
        else:
            uid = _parse_uuid(item["id"]) or _fallback_uuid(item["id"])
            op = Operation(id=uid, **{k: v for k, v in item.items() if k != "id"})
            db.add(op)
        count += 1
    db.commit()
    return count


def _import_prices(
    db: Session, items: list[dict], strategy: str, errors: list[str]
) -> int:
    count = 0
    if strategy == "overwrite":
        for p in db.scalars(select(Price)).all():
            db.delete(p)
        db.commit()

    for item in items:
        existing = _find_by_id_str(db, Price, item["id"])
        if existing:
            _set_columns(existing, item)
        else:
            uid = _parse_uuid(item["id"]) or _fallback_uuid(item["id"])
            p = Price(id=uid, **{k: v for k, v in item.items() if k != "id"})
            db.add(p)
        count += 1
    db.commit()
    return count


def _import_fx_rates(
    db: Session, items: list[dict], strategy: str, errors: list[str]
) -> int:
    count = 0
    if strategy == "overwrite":
        for f in db.scalars(select(FxRate)).all():
            db.delete(f)
        db.commit()

    for item in items:
        existing = _find_by_id_str(db, FxRate, item["id"])
        if existing:
            _set_columns(existing, item)
        else:
            uid = _parse_uuid(item["id"]) or _fallback_uuid(item["id"])
            f = FxRate(id=uid, **{k: v for k, v in item.items() if k != "id"})
            db.add(f)
        count += 1
    db.commit()
    return count


def _import_balances(
    db: Session, items: list[dict], strategy: str, errors: list[str]
) -> int:
    count = 0
    if strategy == "overwrite":
        for b in db.scalars(select(BalanceSnapshot)).all():
            db.delete(b)
        db.commit()

    for item in items:
        existing = _find_by_id_str(db, BalanceSnapshot, item["id"])
        if existing:
            _set_columns(existing, item)
        else:
            uid = _parse_uuid(item["id"]) or _fallback_uuid(item["id"])
            b = BalanceSnapshot(
                id=uid, **{k: v for k, v in item.items() if k != "id"}
            )
            db.add(b)
        count += 1
    db.commit()
    return count


# ---------------------------------------------------------------------------
# OAuth2 / Google Drive auth endpoints
# ---------------------------------------------------------------------------

SYNC_FILE_NAME = "capital-sync.json"
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"


class AuthStateRequest(BaseModel):
    """Response from GET /api/sync/auth/state."""

    auth_url: str
    state_token: str


class SyncStatus(BaseModel):
    connected: bool
    user_id: str | None = None
    last_sync_at: str | None = None
    expires_at: str | None = None


class SyncRunResult(BaseModel):
    success: bool
    exported_count: int = 0
    imported_count: int = 0
    errors: list[str] = []
    message: str = ""


@router.get("/auth/state", response_model=AuthStateRequest)
async def get_auth_state(
    provider: str = Query(default="google_drive"),
) -> AuthStateRequest:
    """Generate OAuth2 authorization URL with PKCE.

    Creates a session token that the frontend uses to track auth progress.
    Returns the Google auth URL and a state token for polling.
    """
    if not get_settings().gdrive_client_id:
        raise HTTPException(400, "Google Drive sync is not configured (missing GDRIVE_CLIENT_ID)")

    # Generate PKCE challenge
    code_verifier = secrets.token_urlsafe(64)[:128]
    digest = hashlib.sha256(code_verifier.encode()).digest()
    code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()

    # Create auth session with PKCE verifier embedded
    token = secrets.token_urlsafe(32)
    _auth_sessions._store[token] = {
        "provider": provider,
        "code_verifier": code_verifier,
        "status": "pending",
    }

    params = {
        "client_id": get_settings().gdrive_client_id,
        "redirect_uri": f"{get_settings().base_url}/api/sync/auth/callback",
        "response_type": "code",
        "scope": DRIVE_SCOPE,
        "access_type": "offline",
        "state": token,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "prompt": "consent",
    }
    auth_url = (
        "https://accounts.google.com/o/oauth2/v2/auth?"
        + urllib.parse.urlencode(params)
    )

    return AuthStateRequest(auth_url=auth_url, state_token=token)


@router.get("/auth/callback")
async def auth_callback(
    code: str = Query(default=None),
    state: str = Query(default=None),
    error: str | None = Query(default=None),
):
    """Handle Google OAuth2 callback.

    Exchanges the authorization code for tokens and stores them in the DB.
    Returns HTML that closes the popup and notifies the opener window.
    """
    if error:
        desc = error or "Authorization denied"
        return _auth_error_response(error, desc)

    if not code or not state:
        raise HTTPException(400, "Missing code or state parameter")

    # Retrieve and consume the auth session (prevents TOCTOU race)
    session = _auth_sessions.consume(state)
    if not session:
        raise HTTPException(400, "Invalid or expired auth session")

    code_verifier = session.get("code_verifier")
    if not code_verifier:
        raise HTTPException(500, "No code verifier in auth session")

    # Exchange code for tokens via PKCE
    try:
        resp = httpx.post(
            "https://oauth2.googleapis.com/token",
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": f"{get_settings().base_url}/api/sync/auth/callback",
                "client_id": get_settings().gdrive_client_id,
                "client_secret": get_settings().gdrive_client_secret,
                "code_verifier": code_verifier,
            },
            timeout=30,
        )
        resp.raise_for_status()
        token_data = resp.json()
    except httpx.HTTPError as e:
        return _auth_error_response("token_exchange_failed", str(e))

    # Store tokens in DB
    db = next(get_db())
    try:
        creds = db.execute(
            select(UserCredentials).where(
                UserCredentials.provider == UserCredentialsType.google_drive
            )
        ).scalar_one_or_none()

        expires_at = datetime.now(UTC) + timedelta(seconds=token_data.get("expires_in", 3600))

        if creds:
            creds.access_token = token_data["access_token"]
            creds.refresh_token = token_data.get("refresh_token")
            creds.expires_at = expires_at
            creds.updated_at = datetime.now(UTC)
        else:
            creds = UserCredentials(
                provider=UserCredentialsType.google_drive,
                access_token=token_data["access_token"],
                refresh_token=token_data.get("refresh_token"),
                expires_at=expires_at,
                scope=token_data.get("scope", ""),
            )
            db.add(creds)

        db.commit()
    except Exception as e:
        db.rollback()
        return _auth_error_response("storage_failed", str(e))
    finally:
        db.close()

    return Response(
        content=_get_popup_close_html(),
        media_type="text/html",
    )


@router.get("/auth/status", response_model=SyncStatus)
def get_auth_status(db: Session = Depends(get_db)) -> SyncStatus:
    """Check current auth status."""
    creds = db.execute(
        select(UserCredentials).where(
            UserCredentials.provider == UserCredentialsType.google_drive
        )
    ).scalar_one_or_none()

    if not creds:
        return SyncStatus(connected=False)

    return SyncStatus(
        connected=True,
        user_id=creds.user_id or None,
        expires_at=creds.expires_at.isoformat() if creds.expires_at else None,
    )


@router.post("/sync/run", response_model=SyncRunResult, status_code=201)
async def run_sync(
    strategy: str = Query(default="merge", regex="^(merge|overwrite)$"),
    db: Session = Depends(get_db),
) -> SyncRunResult:
    """Trigger a full sync with Google Drive.

    1. Export local data
    2. Upload to Google Drive
    3. (Optional) Download latest and merge
    """
    # Check credentials
    creds = db.execute(
        select(UserCredentials).where(
            UserCredentials.provider == UserCredentialsType.google_drive
        )
    ).scalar_one_or_none()

    if not creds or not creds.refresh_token:
        raise HTTPException(401, "Not connected to Google Drive. Authenticate first.")

    errors: list[str] = []
    result = SyncRunResult(success=False, errors=errors)

    try:
        from app.services.gdrive_service import (
            get_drive_service,
            load_from_drive,
            save_to_drive,
        )

        # Step 1: Get drive service
        drive = get_drive_service(creds.access_token, creds.refresh_token)

        # Step 2: Export local data using dependency repos
        account_repo = AccountRepository(db)
        instrument_repo = InstrumentRepo(db)
        operation_repo = OperationRepository(db)
        price_repo = PriceRepository(db)
        fx_repo = FxRepository(db)
        balance_repo = BalanceRepository(db)

        export_result = _do_export(
            account_repo,
            instrument_repo,
            operation_repo,
            price_repo,
            fx_repo,
            balance_repo,
        )
        result.exported_count = sum(
            len(v)
            for v in [
                export_result.accounts,
                export_result.instruments,
                export_result.operations,
                export_result.prices,
                export_result.fx_rates,
                export_result.balance_snapshots,
            ]
        )

        # Step 3: Upload to Google Drive
        save_to_drive(drive, export_result.model_dump())

        # Step 4: Download latest from Google Drive (for merge)
        if strategy == "merge":
            remote_data = load_from_drive(drive)
            if remote_data:
                import_result = _do_import(
                    db=db,
                    payload=SyncImportPayload(**remote_data),
                    strategy=strategy,
                )
                result.imported_count = import_result.applied
                errors.extend(import_result.errors)

        result.success = not errors
        result.message = "Sync completed successfully" if not errors else f"Sync completed with {len(errors)} error(s)"

    except HTTPException:
        raise
    except Exception as e:
        errors.append(str(e))
        result.message = f"Sync failed: {e}"

    return result


# ---------------------------------------------------------------------------
# HTML helpers for popup auth flow
# ---------------------------------------------------------------------------


def _get_popup_close_html() -> str:
    return """<!DOCTYPE html>
<html><head><title>Google Drive Connected</title></head>
<body>
<script>
if (window.opener) {
  window.opener.postMessage({type:'sync_auth_complete',success:true},'*');
}
setTimeout(function(){ window.close(); }, 500);
</script>
<p>Connected! You can close this window.</p>
</body></html>"""


def _auth_error_response(error_code: str, error_desc: str) -> Response:
    import json as _json
    safe_msg = _json.dumps(error_desc.replace("\n", " "))
    safe_code = _json.dumps(error_code)
    return Response(
        content=f"""\
<!DOCTYPE html>
<html><head><title>Auth Failed</title></head>
<body>
<script>
if (window.opener) {{
  window.opener.postMessage({{type:'sync_auth_error',error:{safe_code},message:{safe_msg}}},'*');
}}
setTimeout(function(){{ window.close(); }}, 2000);
</script>
<p>Authentication failed: {html.escape(error_desc)}</p>
</body></html>""",
        media_type="text/html",
    )
