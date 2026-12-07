from __future__ import annotations

import random
import threading
import time
from collections.abc import Callable

import httpx


class RateLimiter:
    """Simple token-bucket style min-interval limiter (thread-safe)."""

    def __init__(self, min_interval_seconds: float) -> None:
        self._min_interval = max(0.0, float(min_interval_seconds))
        self._lock = threading.Lock()
        self._next_allowed = 0.0

    def wait(self) -> None:
        if self._min_interval <= 0:
            return
        with self._lock:
            # Sleep can wake a few ms early on some platforms (e.g. Windows);
            # recheck until the deadline has actually passed so calls are never
            # issued sooner than the configured minimum interval.
            while True:
                now = time.monotonic()
                delay = self._next_allowed - now
                if delay <= 0:
                    break
                time.sleep(delay)
            self._next_allowed = time.monotonic() + self._min_interval


def request_with_retry(
    request_fn: Callable[[], httpx.Response],
    *,
    limiter: RateLimiter | None = None,
    max_attempts: int = 5,
    base_delay_seconds: float = 1.0,
    max_delay_seconds: float = 60.0,
    retry_statuses: frozenset[int] = frozenset({408, 425, 429, 500, 502, 503, 504}),
) -> httpx.Response:
    """Execute an HTTP call with rate limiting and exponential backoff retries."""
    attempt = 0
    last_exc: Exception | None = None
    while attempt < max_attempts:
        attempt += 1
        if limiter is not None:
            limiter.wait()
        try:
            response = request_fn()
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            if attempt >= max_attempts:
                raise
            _sleep_backoff(attempt, base_delay_seconds, max_delay_seconds)
            continue

        if response.status_code in retry_statuses:
            if attempt >= max_attempts:
                response.raise_for_status()
            retry_after = response.headers.get("Retry-After")
            if retry_after and retry_after.isdigit():
                time.sleep(min(float(retry_after), max_delay_seconds))
            else:
                _sleep_backoff(attempt, base_delay_seconds, max_delay_seconds)
            continue

        response.raise_for_status()
        return response

    if last_exc is not None:
        raise last_exc
    raise RuntimeError("request_with_retry exhausted attempts without response")


def _sleep_backoff(attempt: int, base_delay: float, max_delay: float) -> None:
    expo = min(max_delay, base_delay * (2 ** (attempt - 1)))
    jitter = random.uniform(0, expo * 0.25)
    time.sleep(expo + jitter)
