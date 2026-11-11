import time

import httpx
from app.services.rate_limit import RateLimiter, request_with_retry


def test_rate_limiter_enforces_interval() -> None:
    limiter = RateLimiter(0.05)
    started = time.monotonic()
    limiter.wait()
    limiter.wait()
    elapsed = time.monotonic() - started
    assert elapsed >= 0.05


def test_request_with_retry_retries_then_succeeds() -> None:
    calls = {"n": 0}

    def flaky() -> httpx.Response:
        calls["n"] += 1
        if calls["n"] < 3:
            return httpx.Response(503, request=httpx.Request("GET", "https://example.test"))
        return httpx.Response(200, json={"ok": True}, request=httpx.Request("GET", "https://example.test"))

    response = request_with_retry(
        flaky,
        max_attempts=5,
        base_delay_seconds=0.01,
        max_delay_seconds=0.05,
    )
    assert response.status_code == 200
    assert calls["n"] == 3
