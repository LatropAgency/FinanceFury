from functools import lru_cache
from urllib.parse import urlparse

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://capital:capital@localhost:5432/capital"
    base_url: str = "http://localhost:8000"
    reporting_currency: str = "USD"
    cors_origins: str = "http://localhost:5173,http://localhost:3000"

    cbr_enabled: bool = True
    cbr_url: str = "https://www.cbr.ru/scripts/XML_daily.asp"
    cbr_min_interval_seconds: float = 0.75

    moex_enabled: bool = True
    moex_iss_url: str = "https://iss.moex.com/iss"
    moex_min_interval_seconds: float = 1.0
    moex_timeout_seconds: float = 60.0

    okx_enabled: bool = True
    okx_api_url: str = "https://www.okx.com/api"
    okx_min_interval_seconds: float = 0.2
    okx_timeout_seconds: float = 30.0
    okx_quote: str = "USDT"

    http_max_attempts: int = 5
    # Optional PEM bundle for httpx (e.g. corporate proxy CA). Default: certifi + Russian Trusted roots.
    http_ca_bundle: str | None = None

    backfill_on_startup: bool = True
    backfill_startup_delay_seconds: float = 15.0
    backfill_interval_hours: float = 24.0
    backfill_default_currencies: str = "USD,CNY"

    gdrive_client_id: str = ""
    gdrive_client_secret: str = ""
    sync_api_key: str = ""  # X-API-Key header value for sync endpoints (set to enable auth)

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]

    @property
    def backfill_currency_list(self) -> list[str]:
        return [c.strip().upper() for c in self.backfill_default_currencies.split(",") if c.strip()]

    @property
    def is_local(self) -> bool:
        """True when base_url points at a local host (development machine)."""
        host = urlparse(self.base_url or "").hostname or ""
        return host in ("localhost", "127.0.0.1", "0.0.0.0", "::1")

    @model_validator(mode="after")
    def _require_sync_api_key_for_non_local(self) -> "Settings":
        if not self.sync_api_key.strip() and not self.is_local:
            raise ValueError(
                "SYNC_API_KEY must be set for non-local deployments. "
                "Generate one with: openssl rand -hex 32"
            )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
