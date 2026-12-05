import ssl
from pathlib import Path

import httpx

from app.services.http_tls import _RUSSIAN_PEMS, httpx_verify


def test_russian_trusted_roots_are_vendored() -> None:
    for pem in _RUSSIAN_PEMS:
        assert pem.is_file(), f"missing {pem.name}"


def test_httpx_verify_is_ssl_context() -> None:
    assert isinstance(httpx_verify(), ssl.SSLContext)


def test_moex_iss_tls_with_bundle() -> None:
    url = "https://iss.moex.com/iss/securities/ALRS.json"
    params = {"iss.meta": "off", "iss.only": "description"}
    response = httpx.get(url, params=params, timeout=20.0, verify=httpx_verify())
    assert response.status_code == 200
    assert "description" in response.json()