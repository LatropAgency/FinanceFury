from __future__ import annotations

import base64
import os

from cryptography.fernet import Fernet, InvalidToken


# Load or generate a Fernet key from env var; fall back to a deterministic
# default so the app starts without explicit config (local single-user).
# In production, set ENCRYPTION_KEY to a valid 32-byte base64-encoded key.
def _get_fernet() -> Fernet:
    raw = os.environ.get("ENCRYPTION_KEY", "")
    if raw:
        # Accept either raw bytes or base64-encoded
        try:
            key = base64.urlsafe_b64decode(raw)
        except Exception:
            key = raw.encode()
    else:
        # Deterministic default for local dev — NOT secure for production use
        key = b"LatropAgency/FinanceFury!LocalDevKey32B!"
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
