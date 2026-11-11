from __future__ import annotations

import contextvars
import threading


# BaseException so backfill loops that catch Exception do not swallow a stop.
class JobCancelled(BaseException):
    def __init__(self, name: str) -> None:
        super().__init__(name)
        self.name = name


_scope: contextvars.ContextVar[tuple[tuple[str, int], ...]] = contextvars.ContextVar(
    "job_cancel_scope",
    default=(),
)
_cancelled: dict[str, set[int]] = {}
_lock = threading.Lock()


def mark_cancelled(name: str, generation: int) -> None:
    with _lock:
        _cancelled.setdefault(name, set()).add(generation)


def push_scope(name: str, generation: int) -> contextvars.Token[tuple[tuple[str, int], ...]]:
    return _scope.set((*_scope.get(), (name, generation)))


def reset_scope(token: contextvars.Token[tuple[tuple[str, int], ...]]) -> None:
    _scope.reset(token)


def stop_requested() -> bool:
    scope = _scope.get()
    if not scope:
        return False
    with _lock:
        return any(generation in _cancelled.get(name, ()) for name, generation in scope)


def raise_if_stopped() -> None:
    if stop_requested():
        scope = _scope.get()
        name = scope[-1][0] if scope else ""
        raise JobCancelled(name)
