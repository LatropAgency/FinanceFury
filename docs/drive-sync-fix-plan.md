# Google Drive sync — fix plan

> **Historical document.** This plan targeted the legacy backend OAuth/Fernet sync
> (`backend/app/api/sync.py`). The shipped feature is the client-side encrypted
> Drive backup described in [sync-architecture.md](sync-architecture.md) § 2.
> Kept for reference only.

Detailed, step-by-step plan for hardening the existing Google Drive sync feature.
Related docs: `docs/sync-architecture.md`, `backend/app/api/sync.py`, `backend/app/services/gdrive_service.py`.

## Current state

Drive sync is already implemented:

- `backend/app/api/sync.py` (~760 lines): `/api/sync` router with OAuth2 PKCE auth
  (`/auth/state`, `/auth/callback`, `/auth/status`), export/import endpoints, and
  `POST /sync/run` (`run_sync`, line 631).
- `backend/app/services/gdrive_service.py`: Drive v3 client, single file
  `capital-sync.json`, scope `drive.file`.
- `backend/app/services/crypto.py`: Fernet encryption for stored OAuth tokens
  (`ENCRYPTION_KEY` env var; random dev key when unset).
- Config: `backend/app/config.py:38-40` — `gdrive_client_id`, `gdrive_client_secret`,
  `sync_api_key`.
- Frontend: `frontend/src/pages/SyncSettingsPage.tsx`, `frontend/src/store/syncSlice.ts`,
  `frontend/src/api/sync.ts`.
- Strategies: `merge` (default) and `overwrite` (`sync.py:634`, regex `^(merge|overwrite)$`).

## Problems found

### P1 (critical): upload-before-merge data loss

`run_sync` (sync.py:694-707) currently does:

1. Export local data
2. **Upload** local export to Drive (`save_to_drive`, line 695) — overwrites the remote file
3. Download from Drive (`load_from_drive`, line 699) — now returns the just-uploaded local data
4. Merge into local DB

Consequence: the remote file's previous state is destroyed at step 2, *before* the merge at
step 4 ever reads it. If the remote had newer data (edited from another device) or the merge
fails, that data is unrecoverable. The merge is effectively a no-op against fresh local data.

### P2 (minor): in-memory OAuth session store

`_AuthSession` (sync.py:75-99) keeps PKCE state in a process-local dict with 15-min TTL.
State is lost on restart and is not shared across workers. Acceptable for a single-user
local MVP, but the popup auth flow breaks if the server restarts mid-flow.

### P3 (minor): missing env documentation

`.env.example` (repo root) documents DB/CBR/MOEX/OKX/backfill vars but omits:
`GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET`, `SYNC_API_KEY`, `ENCRYPTION_KEY`.
A fresh setup will not know Drive sync requires these.

## Plan

### Step 1 — Reorder `run_sync` so upload happens last (P1)

File: `backend/app/api/sync.py`, `run_sync` (lines ~663-710).

New order for `strategy == "merge"`:

1. Get drive service (unchanged)
2. Export local data (unchanged, `_do_export`)
3. **Download remote first**: `remote_data = load_from_drive(drive)`
4. **Merge remote into local DB**: `_do_import(db, SyncImportPayload(**remote_data), "merge")`
   — commit the merge before touching Drive
5. **Re-export** the now-merged local state (`_do_export` again)
6. **Upload last**: `save_to_drive(drive, merged_export.model_dump())`

For `strategy == "overwrite"`: keep upload-first semantics (it is intentionally
destructive), but skip the download/merge step entirely and log that remote state was
replaced. Update the docstring at lines 637-642 to describe the new order.

Edge cases to handle:

- `load_from_drive` returns `None` (first sync / empty file): skip merge, export, upload.
- Merge raises: propagate to `errors`, do **not** call `save_to_drive`, return
  `success=False` with the error message.
- `result.imported_count` / `result.exported_count` semantics: exported_count should
  reflect the final uploaded snapshot; document the change.

### Step 2 — Regression tests (P1)

New file: `backend/tests/test_sync_run_order.py` (follow existing test conventions in
`backend/tests/`).

Mock `get_drive_service`, `load_from_drive`, `save_to_drive` (patch where they are
imported in `run_sync`, i.e. `app.services.gdrive_service.*`).

Cases:

1. `strategy="merge"` with remote data present: assert `save_to_drive` is called
   **after** `_do_import` (use `unittest.mock.Mock` call ordering or a shared call log).
2. `strategy="merge"` with `_do_import` raising: assert `save_to_drive` is **not** called
   and result is `success=False`.
3. `strategy="merge"` with `load_from_drive` returning `None`: assert upload still happens
   with the local export.
4. `strategy="overwrite"`: assert no download/merge occurs and upload happens.

Run only this test file: `pytest backend/tests/test_sync_run_order.py`.

### Step 3 — Document env vars (P3)

File: `.env.example` (repo root). Append:

```
# Google Drive sync (optional)
GDRIVE_CLIENT_ID=
GDRIVE_CLIENT_SECRET=
# X-API-Key header value protecting /api/sync/* endpoints; empty = no auth (local MVP)
SYNC_API_KEY=
# Fernet key (32-byte base64) for encrypting stored OAuth tokens.
# Required for non-localhost deployments; random dev key generated when unset.
ENCRYPTION_KEY=
```

No code change needed — `config.py` and `crypto.py` already read these.

### Step 4 — (Optional) Persist OAuth auth state (P2)

File: `backend/app/api/sync.py`, `_AuthSession` (lines 75-99).

Replace the in-memory dict with a signed state token:

- Encode `{provider, code_verifier, created_at}` as base64url JSON.
- Sign with HMAC-SHA256 using a key derived from `ENCRYPTION_KEY` (or `sync_api_key`).
- Validate signature + age (≤ 900 s) in `/auth/callback`.

Stateless, survives restarts, works across workers. Only do this if the restart/multi-worker
scenario actually matters; otherwise leave as-is and keep the MVP comment.

### Step 5 — Review and verify

1. `@reviewer` audit of the final `git diff` (focus: ordering, error paths, overwrite strategy).
2. Run the new test file only.
3. Manual smoke test (optional): connect Drive, run sync twice, confirm
   `capital-sync.json` reflects merged data and no remote data is lost.

## Suggested commit split

1. `fix(sync): merge remote data before uploading to Drive` — Step 1 + Step 2
2. `docs: document Google Drive sync env vars` — Step 3
3. (optional) `refactor(sync): stateless OAuth state token` — Step 4

## Out of scope

- Conflict resolution beyond the existing merge logic (no per-record timestamps/versions).
- Drive file versioning/history.
- Multi-user support (app is single-user by design).