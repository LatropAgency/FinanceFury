from __future__ import annotations

import base64
import logging
import os
import secrets

from cryptography.fernet import Fernet, InvalidToken

logger = logging.getLogger(__name__)


def _get_fernet() -> Fernet:
    """Load or generate a Fernet key from env var.

    In production (non-localhost base_url), ENCRYPTION_KEY must be set.
    In local dev, a random key is generated per process and logged as a warning.
    """
    raw = os.environ.get("ENCRYPTION_KEY", "")
    if raw:
        try:
            return Fernet(base64.urlsafe_b64decode(raw))
        except Exception:
            # Accept raw bytes (not base64) — pad/fix if needed
            key = raw.encode()
            if len(key) != 32:
                raise ValueError(
                    f"ENCRYPTION_KEY must be a valid Fernet key (32-byte base64), got {len(key)} bytes"
                ) from None
            return Fernet(key)

    # No key configured — check if we're in local dev
    from app.config import get_settings
    settings = get_settings()
    is_local = any(
        host in (settings.base_url or "").lower()
        for host in ("localhost", "127.0.0.1", "0.0.0.0")
    )

    if not is_local:
        raise RuntimeError(
            "ENCRYPTION_KEY environment variable must be set for non-local deployments. "
            "Generate one with: python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'"
        )

    # Local dev: generate a random key per process (not persisted to source)
    raw_key = secrets.token_bytes(32)
    key = base64.urlsafe_b64encode(raw_key)  # 43-char base64 string, valid Fernet key
    logger.warning(
        "ENCRYPTION_KEY not set — using randomly generated key for local dev. "
        "Set ENCRYPTION_KEY in .env for deterministic encryption across restarts."
    )
    return Fernet(key)


_fernet = _get_fernet()


def encrypt_token(value: str | None) -> str | None:
    """Encrypt a plaintext string and return base64-encoded ciphertext."""
    if value is None:
        return None
    return _fernet.encrypt(value.encode("utf-8")).decode("utf-8")


def decrypt_token(ciphertext: str | None) -> str | None:
    """Decrypt a base64-encoded Fernet ciphertext back to plaintext."""
    if ciphertext is None:
        return None
    try:
        return _fernet.decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        return None  # Graceful degradation on key change
