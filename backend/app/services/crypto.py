from __future__ import annotations

import base64
import logging
import os
import secrets

from cryptography.fernet import Fernet, InvalidToken

logger = logging.getLogger(__name__)


class TokenDecryptError(RuntimeError):
    """Raised when a stored token cannot be decrypted (e.g. ENCRYPTION_KEY changed)."""


def _get_fernet() -> Fernet:
    """Load or generate a Fernet key from env var.

    In production (non-localhost base_url), ENCRYPTION_KEY must be set.
    In local dev, a random key is generated per process and logged as a warning.
    """
    raw = os.environ.get("ENCRYPTION_KEY", "")
    if raw:
        try:
            # strip() tolerates trailing newline/whitespace from copy-paste.
            return Fernet(raw.strip().encode())
        except Exception as exc:
            raise ValueError(
                "ENCRYPTION_KEY must be a valid Fernet key "
                "(32 url-safe base64-encoded bytes). Generate one with: "
                "python -c 'from cryptography.fernet import Fernet; "
                "print(Fernet.generate_key().decode())'"
            ) from exc

    # No key configured — check if we're in local dev
    from app.config import get_settings
    settings = get_settings()
    is_local = settings.is_local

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
    """Decrypt a base64-encoded Fernet ciphertext back to plaintext.

    Raises:
        TokenDecryptError: if the ciphertext cannot be decrypted with the
            current key (e.g. ENCRYPTION_KEY changed or data is corrupted),
            so failures are loud instead of silently looking like "no token".
    """
    if ciphertext is None:
        return None
    try:
        return _fernet.decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        message = (
            "Stored token could not be decrypted; ENCRYPTION_KEY may have changed. "
            "Re-authenticate the integration to re-store the token."
        )
        logger.error(message)
        raise TokenDecryptError(message) from exc
