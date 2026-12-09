import pytest
from app.config import Settings
from pydantic import ValidationError


def _settings(base_url: str, **kwargs) -> Settings:
    # _env_file=None isolates from any .env; kwargs win over ambient env vars.
    return Settings(base_url=base_url, _env_file=None, **kwargs)


@pytest.mark.parametrize(
    "base_url",
    [
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        "http://[::1]:8000",
        "http://0.0.0.0:8000",
    ],
)
def test_is_local_true_for_local_hosts(base_url):
    assert _settings(base_url, sync_api_key="test").is_local is True


@pytest.mark.parametrize(
    "base_url",
    [
        # Substring trap: old code matched "localhost" inside this host.
        "https://cdn-localhost.example.com",
        "https://capital.example.com",
    ],
)
def test_is_local_false_for_remote_hosts(base_url):
    assert _settings(base_url, sync_api_key="test").is_local is False


@pytest.mark.parametrize("sync_api_key", ["", "   "])
def test_empty_sync_api_key_on_remote_host_rejected(sync_api_key):
    with pytest.raises(ValidationError):
        _settings("https://capital.example.com", sync_api_key=sync_api_key)


def test_empty_sync_api_key_allowed_on_local_host():
    settings = _settings("http://localhost:8000", sync_api_key="")
    assert settings.sync_api_key == ""
    assert settings.is_local is True


def test_sync_api_key_set_on_remote_host_ok():
    settings = _settings("https://capital.example.com", sync_api_key="test")
    assert settings.sync_api_key == "test"
    assert settings.is_local is False