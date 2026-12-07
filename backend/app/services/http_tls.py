from __future__ import annotations

import ssl
from functools import lru_cache
from pathlib import Path

import certifi

# MOEX / CBR chains often end at Russian Trusted (Ministry of Digital Development), not in certifi.
_BACKEND_ROOT = Path(__file__).resolve().parents[2]
_RUSSIAN_PEMS = (
    _BACKEND_ROOT / "certs" / "russian_trusted_root_ca_pem.crt",
    _BACKEND_ROOT / "certs" / "russian_trusted_sub_ca_pem.crt",
)


@lru_cache
def httpx_verify() -> ssl.SSLContext | str | bool:
    """
    TLS trust for outbound httpx clients.

    Uses certifi plus vendored Russian Trusted roots (see backend/certs/).
    Override with HTTP_CA_BUNDLE (path to a PEM bundle) when needed.
    """
    from app.config import get_settings

    override = get_settings().http_ca_bundle
    if override:
        path = Path(override)
        if path.is_file():
            return str(path.resolve())
        return override

    ctx = ssl.create_default_context(cafile=certifi.where())
    for pem in _RUSSIAN_PEMS:
        if pem.is_file():
            ctx.load_verify_locations(cafile=str(pem))
    return ctx
