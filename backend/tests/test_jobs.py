import threading
import time

from app.jobs.manager import JobManager


def _wait_until(predicate, timeout: float = 2.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return
        time.sleep(0.01)
    raise AssertionError("timed out waiting for job state")


def test_stop_running_job():
    manager = JobManager()
    entered = threading.Event()

    def runner() -> dict:
        callback = manager.make_progress_callback("stop-me")
        entered.set()
        while True:
            callback(1, 10, "working")
            time.sleep(0.01)
        return {"ok": True}

    manager.start("stop-me", runner, message="start")
    assert entered.wait(1)
    status = manager.stop("stop-me")
    assert status.status == "stopping"
    _wait_until(lambda: manager.get("stop-me").status == "stopped")
    assert manager.get("stop-me").message == "stop-me stopped"


def test_restart_running_job_starts_a_new_run():
    manager = JobManager()
    runs: list[int] = []
    first_entered = threading.Event()

    def runner() -> dict:
        run_index = len(runs) + 1
        runs.append(run_index)
        callback = manager.make_progress_callback("restart-me")
        if run_index == 1:
            first_entered.set()
            while True:
                callback(0, 1, "first")
                time.sleep(0.01)
        callback(1, 1, "second")
        return {"run": run_index}

    manager.start("restart-me", runner, message="first start")
    assert first_entered.wait(1)
    status = manager.restart("restart-me", runner, message="restarted")
    assert status.status == "stopping"
    _wait_until(lambda: manager.get("restart-me").status == "succeeded")
    assert runs == [1, 2]
    assert manager.get("restart-me").result == {"run": 2}
