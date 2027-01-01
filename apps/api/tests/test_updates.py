"""Update now: who may start the timer, when, and what the web is told.

launchd is never used. `start` is made up, and a guard in conftest.py stops the real one.
"""

import json
import subprocess
import sys
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from app.auth.access import current_time
from app.db import updates as files
from app.db.updates import LABEL, Answer, Paths
from app.limits import UPDATES_OWNER, Limiter
from app.services import updates
from app.services.updates import Timer
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from apps.api.tests.conftest import NOW
from apps.api.tests.lab import SESSION, V1, ask, bearer, change, error, token
from apps.api.tests.test_basics import lines
from pipelines.jobs._runs import one_at_a_time

URL, LATEST = "/data-updates", "/data-updates/latest"


class Mac:
    """The computer of the owner, with a timer that is installed and takes each request."""

    def __init__(self, app: FastAPI, engine: Engine) -> None:
        self.app, self.paths = app, Paths.of(Path.home())
        self.now = NOW
        self.starts = 0
        self.code = True
        self.on_start: Callable[[], object] = self.take
        self.slept = 0.0
        with engine.connect() as connection:
            database, system = files.identity(connection)
        self.main = {"container": "c", "volume": "v", "database": database, "system": system}
        for path in (self.paths.plist, self.paths.understands):
            path.parent.mkdir(parents=True)
            path.touch()
        self.confirm(self.main)
        (self.paths.root / "env.json").write_text("hidden")
        app.dependency_overrides[current_time] = lambda: self.now
        app.dependency_overrides[updates.timer] = lambda: Timer(self.paths, self.start, self.sleep)

    def confirm(self, main: dict[str, str]) -> None:
        self.paths.config.write_text(json.dumps({"branch": "main", "commit": "x", "main": main}))

    def start(self) -> bool:
        self.starts += 1
        self.on_start()
        return self.code

    def sleep(self, seconds: float) -> None:
        self.slept += seconds

    def take(self) -> None:
        files.take(self.paths, self.now)

    def finish(self, result: str, **more: Any) -> Answer:
        found = Answer(str(uuid4()), self.now, self.now, "finished", self.now, result, **more)
        files.write_answer(self.paths, found)
        return found

    def untouched(self) -> bool:
        return self.starts == 0 and not any(path.exists() for path in self.paths.own)


@pytest.fixture
def app(
    mixed_database: Engine, make_app: Callable[[str], FastAPI], monkeypatch: pytest.MonkeyPatch
) -> FastAPI:
    monkeypatch.setattr(sys, "platform", "darwin")
    return make_app(mixed_database.url.render_as_string(hide_password=False))


@pytest.fixture
def mac(app: FastAPI, mixed_database: Engine) -> Mac:
    return Mac(app, mixed_database)


@pytest.fixture
def owner(app: FastAPI) -> TestClient:
    return TestClient(app, headers=bearer(token()))


def press(client: TestClient) -> Any:
    return ask(client, "POST", URL, 202)["data"]


def latest(client: TestClient) -> Any:
    return ask(client, "GET", LATEST)["data"]


def refused(client: TestClient) -> Any:
    code, details = error(client, "POST", URL, 409)
    assert code == "CONFLICT"
    return details


# --- who


@pytest.mark.parametrize("mode", ["local", "hosted"])
@pytest.mark.parametrize(
    ("headers", "status"),
    [
        (dict, 401),
        (lambda: {"X-Demo-Session": SESSION}, 401),
        (lambda: bearer("x"), 401),
        # Made in the test: a token is valid for 10 minutes, and a long run takes more.
        (lambda: bearer(token(role="member")), 403),
        (lambda: bearer(token(sub="1")), 403),
    ],
)
def test_nobody_else(
    app: FastAPI,
    mac: Mac,
    monkeypatch: pytest.MonkeyPatch,
    mode: str,
    headers: Callable[[], dict[str, str]],
    status: int,
) -> None:
    monkeypatch.setenv("RUN_MODE", mode)
    client = TestClient(app, headers=headers())
    for sent in ({}, {"json": {"x": 1}}, {"content": "{"}, {"params": {"x": 1}}):
        assert client.post(V1 + URL, **sent).status_code == status  # type: ignore[arg-type]
    assert client.get(V1 + LATEST).status_code == status
    assert mac.untouched()


@pytest.mark.parametrize("mode", ["hosted", "typo"])
def test_not_in_hosted(
    mac: Mac, owner: TestClient, monkeypatch: pytest.MonkeyPatch, mode: str
) -> None:
    monkeypatch.setenv("RUN_MODE", mode)
    assert refused(owner) == {"reason": "not_supported"}
    assert latest(owner)["blocked_by"] == "not_supported"
    assert mac.untouched()


@pytest.mark.parametrize("system", ["linux", "win32"])
def test_only_on_a_mac(
    mac: Mac, owner: TestClient, monkeypatch: pytest.MonkeyPatch, system: str
) -> None:
    monkeypatch.setattr(sys, "platform", system)
    assert refused(owner) == {"reason": "not_supported"}
    assert latest(owner)["blocked_by"] == "not_supported"
    assert mac.untouched()


# --- what is there


def _no_plist(mac: Mac) -> None:
    mac.paths.plist.unlink()


def _no_config(mac: Mac) -> None:
    mac.paths.config.unlink()


def _broken_config(mac: Mac) -> None:
    mac.paths.config.write_text("{")


def _old_code(mac: Mac) -> None:
    mac.paths.understands.unlink()


def _other_name(mac: Mac) -> None:
    mac.confirm(mac.main | {"database": "another"})


def _other_server(mac: Mac) -> None:
    mac.confirm(mac.main | {"system": "1"})


@pytest.mark.parametrize(
    ("change_it", "reason"),
    [
        (_no_plist, "timer_not_installed"),
        (_no_config, "timer_not_installed"),
        (_broken_config, "timer_not_installed"),
        (_old_code, "timer_too_old"),
        (_other_name, "other_database"),
        (_other_server, "other_database"),
    ],
)
def test_nothing_is_touched(
    mac: Mac, owner: TestClient, change_it: Callable[[Mac], None], reason: str
) -> None:
    change_it(mac)
    assert refused(owner) == {"reason": reason}
    assert mac.untouched()
    assert latest(owner)["blocked_by"] == reason


def test_an_answer_about_another_database_is_not_shown(mac: Mac, owner: TestClient) -> None:
    mac.finish("updated")
    assert latest(owner)["update"]["result"] == "updated"
    _other_server(mac)
    assert latest(owner)["update"] is None


def test_the_database_is_closed(
    make_app: Callable[[str], FastAPI], monkeypatch: pytest.MonkeyPatch, mixed_database: Engine
) -> None:
    monkeypatch.setattr(sys, "platform", "darwin")
    closed = make_app("postgresql+psycopg://hidden-user:hidden@127.0.0.1:1/hidden-name")
    mac = Mac(closed, mixed_database)
    code, _ = error(TestClient(closed, headers=bearer(token())), "POST", URL, 503)
    assert code == "DATABASE_UNAVAILABLE"
    assert mac.untouched()


# --- starting it


def test_it_starts_once(mac: Mac, owner: TestClient) -> None:
    asked = press(owner)
    assert asked["is_new"] is True
    assert (mac.starts, mac.slept) == (1, 0)
    with files.round_lock(mac.paths):
        found = latest(owner)
        assert found["blocked_by"] == "update_running"
        assert (found["update"]["id"], found["update"]["state"]) == (asked["id"], "running")
        assert refused(owner) == {"reason": "update_running"}
    assert mac.starts == 1


def test_a_body_changes_nothing(mac: Mac, owner: TestClient) -> None:
    answer = owner.post(V1 + URL, json={"command": "x", "path": "/hidden"})
    assert answer.status_code == 202
    assert "hidden" not in mac.paths.answer.read_text()
    assert owner.post(f"{V1}{URL}?x=1").status_code == 422


@pytest.mark.parametrize("code", [True, False])
def test_the_result_of_the_command_is_not_believed(mac: Mac, owner: TestClient, code: bool) -> None:
    """Whatever launchctl says: the timer took the request, so the update has started."""
    mac.code = code
    assert press(owner)["is_new"]
    assert mac.starts == 1


@pytest.mark.parametrize("code", [True, False])
def test_a_run_that_was_going_on_takes_it(mac: Mac, owner: TestClient, code: bool) -> None:
    """It began between the look and the request. It looks for requests again at its end."""
    mac.code = code
    held = files.round_lock(mac.paths)
    mac.on_start = lambda: held.__enter__() if mac.starts == 1 else None
    asked = press(owner)
    assert mac.starts == 1
    mac.now += timedelta(minutes=20)  # a long run
    found = latest(owner)["update"]
    assert (found["id"], found["state"]) == (asked["id"], "requested")
    assert press(owner) == {"id": asked["id"], "is_new": False}
    assert mac.starts == 1
    held.__exit__(None, None, None)


def test_a_run_that_was_just_ending_is_started_again(mac: Mac, owner: TestClient) -> None:
    """launchd did nothing, because the process was still there, but it looks no more."""
    mac.on_start = lambda: mac.take() if mac.starts == 2 else None
    assert press(owner)["is_new"]
    assert mac.starts == 2


def test_it_cannot_be_started(mac: Mac, owner: TestClient) -> None:
    """An error or a timeout. The request is taken back, so it starts nothing later."""
    mac.on_start, mac.code = lambda: None, False
    assert refused(owner) == {"reason": "start_failed"}
    assert not mac.paths.request.exists()
    assert latest(owner)["update"] is None


def test_it_never_starts(mac: Mac, owner: TestClient) -> None:
    mac.on_start = lambda: None  # launchctl says that all is well
    asked = press(owner)
    assert latest(owner)["update"]["state"] == "requested"
    assert press(owner) == {"id": asked["id"], "is_new": False}  # nothing new is started
    assert mac.starts == 2
    mac.now += timedelta(minutes=2, seconds=1)
    found = latest(owner)
    assert (found["update"]["id"], found["update"]["state"]) == (asked["id"], "not_started")
    assert found["blocked_by"] is None
    assert press(owner)["id"] != asked["id"]


def test_the_clock_was_set_back(mac: Mac, owner: TestClient) -> None:
    mac.on_start = lambda: None
    asked = press(owner)
    mac.now -= timedelta(hours=1)
    assert latest(owner)["update"]["state"] == "not_started"
    mac.on_start = mac.take
    assert press(owner)["id"] != asked["id"]
    mac.now += timedelta(hours=1)
    mac.finish("not_published", retry_at=mac.now + timedelta(minutes=10))
    mac.now -= timedelta(hours=5)
    assert latest(owner)["retry_at"] is None  # else it would be five hours
    assert press(owner)["is_new"]


def test_many_at_the_same_time(mac: Mac, owner: TestClient) -> None:
    mac.on_start = lambda: None
    with ThreadPoolExecutor(5) as pool:
        found = list(pool.map(lambda _: press(owner), range(5)))
    assert len({one["id"] for one in found}) == 1
    assert sorted(one["is_new"] for one in found) == [False] * 4 + [True]
    assert mac.starts == 2  # of the one that is new


def test_many_at_the_same_time_while_it_runs(mac: Mac, owner: TestClient) -> None:
    held = files.round_lock(mac.paths)

    def begin() -> None:
        mac.take()
        held.__enter__()

    mac.on_start = begin
    with ThreadPoolExecutor(5) as pool:
        found = list(pool.map(lambda _: owner.post(V1 + URL), range(5)))
    held.__exit__(None, None, None)
    assert sorted(one.status_code for one in found) == [202, 409, 409, 409, 409]
    assert mac.starts == 1


def test_another_ingest_is_running(mac: Mac, owner: TestClient, mixed_database: Engine) -> None:
    with one_at_a_time(mixed_database):  # for example a command in a terminal
        assert refused(owner) == {"reason": "update_running"}
        assert latest(owner)["blocked_by"] == "update_running"
    assert mac.starts == 0
    assert latest(owner)["blocked_by"] is None
    assert press(owner)["is_new"]


def test_the_limit(mac: Mac, owner: TestClient) -> None:
    owner.app.state.limiter = Limiter(lambda: 0.0)  # type: ignore[attr-defined]
    for _ in range(UPDATES_OWNER):
        assert owner.post(V1 + URL).status_code == 202
    answer = owner.post(V1 + URL)
    assert answer.status_code == 429
    assert answer.json()["error"]["details"]["per_minute"] == UPDATES_OWNER
    assert mac.starts == UPDATES_OWNER
    assert owner.get(V1 + LATEST).status_code == 200  # to look is not counted with it


# --- how it went


@pytest.mark.parametrize("result", files.RESULTS)
def test_every_result_is_shown(mac: Mac, owner: TestClient, result: str) -> None:
    made = mac.finish(result, reports="read", unused_decisions=2, missing_sources=1)
    found = latest(owner)["update"]
    assert (found["id"], found["state"], found["result"]) == (made.id, "finished", result)
    assert (found["reports"], found["unused_decisions"]) == ("read", 2)
    assert press(owner)["is_new"]


@pytest.mark.parametrize("reports", files.REPORTS)
@pytest.mark.parametrize("reason", files.RETRY)
def test_every_reason_is_shown(mac: Mac, owner: TestClient, reports: str, reason: str) -> None:
    mac.finish("incomplete", reports=reports, retry_at=NOW, retry_reason=reason)
    found = latest(owner)["update"]
    assert (found["reports"], found["retry_reason"]) == (reports, reason)


def test_not_published_waits_ten_minutes(mac: Mac, owner: TestClient) -> None:
    again = NOW + timedelta(minutes=10)
    mac.finish("not_published", retry_at=again, retry_reason="not_published")
    mac.now = again - timedelta(seconds=1)
    found = refused(owner)
    assert found["reason"] == "too_soon"
    assert datetime.fromisoformat(found["retry_at"]) == again
    assert datetime.fromisoformat(latest(owner)["retry_at"]) == again
    assert mac.starts == 0
    mac.now = again
    assert latest(owner)["retry_at"] is None
    assert press(owner)["is_new"]


def test_the_reports_wait_but_the_button_works(mac: Mac, owner: TestClient) -> None:
    mac.finish("incomplete", retry_at=NOW + timedelta(minutes=30), retry_reason="sec_refused")
    assert latest(owner)["retry_at"] is None
    assert press(owner)["is_new"]


def test_a_run_that_was_killed(mac: Mac, owner: TestClient) -> None:
    files.write_answer(mac.paths, Answer(str(uuid4()), NOW, NOW))
    found = latest(owner)
    assert (found["update"]["state"], found["update"]["result"]) == ("finished", "failed")
    assert found["blocked_by"] is None


def test_before_the_first_time(mac: Mac, owner: TestClient, mixed_database: Engine) -> None:
    found = latest(owner)
    assert found == {
        "blocked_by": None,
        "retry_at": None,
        "unused_decisions": 0,
        "report_seconds": None,
        "update": None,
    }
    change(
        mixed_database,
        "INSERT INTO ingest_runs (job, provider, status, started_at, finished_at) VALUES "
        "('sec', 'sec_edgar', 'succeeded', '2026-03-28 01:00+00', '2026-03-28 01:05:30+00'), "
        "('sec', 'sec_edgar', 'failed', '2026-03-29 01:00+00', '2026-03-29 01:00:01+00')",
    )
    assert latest(owner)["report_seconds"] == 330


def test_links_are_not_followed(mac: Mac, owner: TestClient, tmp_path: Path) -> None:
    other = tmp_path / "other"
    other.write_text("hidden")
    for path in (mac.paths.request, mac.paths.answer):
        path.symlink_to(other)
    assert latest(owner)["update"] is None
    assert press(owner)["is_new"]
    assert other.read_text() == "hidden"
    mac.paths.press.unlink()
    mac.paths.press.symlink_to(tmp_path / "nowhere")
    assert refused(owner) == {"reason": "start_failed"}
    assert not (tmp_path / "nowhere").exists()


# --- nothing of the system in an answer or a log


@pytest.fixture
def opened(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[str]]:
    found: list[str] = []

    def hook(event: str, arguments: tuple[Any, ...]) -> None:
        if recording and event == "open":
            found.append(str(arguments[0]))

    recording = [True]
    sys.addaudithook(hook)  # it cannot be removed
    yield found
    recording.clear()


def test_the_keys_are_never_opened(mac: Mac, owner: TestClient, opened: list[str]) -> None:
    press(owner)
    latest(owner)
    mine = {Path(one).name for one in opened if str(mac.paths.root) in one}
    assert "schedule.json" in mine  # the hook works
    assert "env.json" not in mine


def test_answers_and_logs_have_nothing_of_the_computer(
    mac: Mac, owner: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    def broken() -> None:
        raise OSError(f"no such file: {mac.paths.root}")

    seen = []
    mac.on_start = broken
    seen.append(owner.post(V1 + URL).text)
    assert json.loads(seen[0])["error"]["details"] == {"reason": "start_failed"}
    mac.on_start = mac.take
    for change_it in (None, _old_code, _other_server, _no_plist):
        if change_it:
            change_it(mac)
        seen += [owner.post(V1 + URL).text, owner.get(V1 + LATEST).text]
    shown = "\n".join([*seen, *map(str, lines(caplog))])
    assert "/data-updates" in shown
    for word in (str(Path.home()), Path.home().name, "launchctl", "gui/", LABEL, "hidden"):
        assert word not in shown, word


# --- the command


@pytest.fixture
def commands(monkeypatch: pytest.MonkeyPatch) -> list[tuple[list[str], dict[str, Any]]]:
    found: list[tuple[list[str], dict[str, Any]]] = []

    def run(command: list[str], **named: Any) -> subprocess.CompletedProcess[bytes]:
        found.append((command, named))
        return subprocess.CompletedProcess(command, 37)

    monkeypatch.setattr(subprocess, "run", run)
    monkeypatch.setattr("os.getuid", lambda: 501)
    return found


def test_the_command_is_fixed(commands: list[tuple[list[str], dict[str, Any]]]) -> None:
    assert updates.start_job() is False  # the exit code is not 0
    ((command, named),) = commands
    assert command == ["/bin/launchctl", "kickstart", f"gui/501/{LABEL}"]
    assert "shell" not in named and named["env"] == {}
    assert named["timeout"] == updates.LAUNCHCTL_SECONDS
    assert {named[name] for name in ("stdin", "stdout", "stderr")} == {subprocess.DEVNULL}


@pytest.mark.parametrize("problem", [subprocess.TimeoutExpired("x", 1), FileNotFoundError("x")])
def test_the_command_hangs_or_is_not_there(
    monkeypatch: pytest.MonkeyPatch, problem: Exception
) -> None:
    def run(*_: Any, **__: Any) -> None:
        raise problem

    monkeypatch.setattr(subprocess, "run", run)
    assert updates.start_job() is False


def test_no_test_can_start_the_real_one(mac: Mac) -> None:
    """With everything set up wrong: the real command, on a Mac, with a timer that is installed."""
    with pytest.raises(pytest.fail.Exception, match="real launchctl"):
        updates.start_job()
    with pytest.raises(pytest.fail.Exception):
        subprocess.run(["launchctl", "print", "x"])  # noqa: S607
    real = updates.timer()
    assert real.start is updates.start_job
    assert real.paths == mac.paths  # of a home folder that is made for this test
    assert replace(real, start=mac.start).start()
