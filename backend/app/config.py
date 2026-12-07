from functools import lru_cache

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


@lru_cache
def get_settings() -> Settings:
    return Settings()
