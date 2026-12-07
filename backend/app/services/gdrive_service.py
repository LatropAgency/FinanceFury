from __future__ import annotations

import json
import logging

from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaBytesIO

from app.config import get_settings

logger = logging.getLogger(__name__)

SYNC_FILE_NAME = "capital-sync.json"
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"


def get_drive_service(
    access_token: str | None,
    refresh_token: str | None,
):
    """Build a Google Drive service from stored OAuth tokens.

    Handles token refresh automatically if expired.
    """
    if not access_token and not refresh_token:
        raise ValueError("No OAuth tokens available")

    creds = Credentials(
        token=access_token or "",
        refresh_token=refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=get_settings().gdrive_client_id,
        client_secret=get_settings().gdrive_client_secret,
        scopes=[DRIVE_SCOPE],
    )

    if creds.expired:
        from google.auth.transport.requests import AuthorizedSession

        creds.refresh(AuthorizedSession())

    return build("drive", "v3", credentials=creds)


def save_to_drive(drive, payload: dict) -> None:
    """Save the sync payload to Google Drive as a single JSON file."""
    body = json.dumps(payload, default=str).encode("utf-8")

    # Try to find existing file
    files = drive.files().list(
        q=f"name='{SYNC_FILE_NAME}' and trashed=false",
        fields="files(id)",
        pageSize=1,
    ).execute()

    if files.get("files"):
        # Update existing file
        file_id = files["files"][0]["id"]
        drive.files().update(
            fileId=file_id,
            body=body,
            fields="modifiedTime",
        ).execute()
        logger.info("Updated sync file in Google Drive")
    else:
        # Create new file at root
        media = MediaBytesIO(body)
        drive.files().create(
            body={
                "name": SYNC_FILE_NAME,
                "mimeType": "application/json",
                "parents": ["root"],
            },
            media_body=media,
            fields="id",
        ).execute()
        logger.info("Created new sync file in Google Drive")


def load_from_drive(drive) -> dict | None:
    """Load the sync payload from Google Drive.

    Returns None if no sync file exists.
    """
    files = drive.files().list(
        q=f"name='{SYNC_FILE_NAME}' and trashed=false",
        fields="files(id)",
        pageSize=1,
    ).execute()

    if not files.get("files"):
        logger.info("No sync file found in Google Drive")
        return None

    file_id = files["files"][0]["id"]
    try:
        # Download the file content
        request = drive.files().get_media(fileId=file_id)
        download = request.download_as_bytes()
        return json.loads(download.decode("utf-8"))
    except Exception as e:
        logger.error(f"Failed to load from Google Drive: {e}")
        return None
