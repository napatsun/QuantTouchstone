import re
import subprocess
import sys
from pathlib import Path

import e2e
import pytest
from app.startup import check_environment
from dev import DevError
from sqlalchemy import Engine, text

REPO = Path(__file__).resolve().parents[2]
LOCAL = "postgresql+psycopg://user:not-shown@127.0.0.1:5432/x"


def test_the_ports_are_free_and_not_the_same() -> None:
    api, web = e2e.free_ports()

    assert api != web
    assert not {api, web} & {3000, 8000, 5432}


def test_no_key_of_the_shell_reaches_the_system(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("ALPACA_API_KEY", "FINNHUB_API_KEY", "ANTHROPIC_API_KEY", "GITHUB_TOKEN"):
        monkeypatch.setenv(name, "from-the-shell")
    monkeypatch.setenv("DATABASE_URL", "from-the-shell")
    monkeypatch.setenv("CI", "true")

    env = e2e.environments(LOCAL, 1111, 2222)

    assert "from-the-shell" not in {value for one in env.values() for value in one.values()}
    assert env["API"]["DATABASE_URL"] == LOCAL
    assert "DATABASE_URL" not in env["web"] | env["tests"]
    assert env["API"]["RUN_MODE"] == env["web"]["RUN_MODE"] == "local"
    assert env["API"]["WEB_ORIGIN"] == env["tests"]["E2E_WEB"] == "http://127.0.0.1:2222"
    assert env["web"]["NEXT_PUBLIC_API_URL"] == env["tests"]["E2E_API"] == "http://127.0.0.1:1111"
    assert env["tests"]["CI"] == "true"
    check_environment(env["API"])


def test_the_secrets_are_new_in_every_run() -> None:
    first, second = (e2e.environments(LOCAL, 1, 2)["web"] for _ in range(2))

    for name in ("AUTH_SECRET", "API_JWT_SECRET"):
        assert len(first[name]) >= 32
        assert first[name] != second[name]


def test_a_database_on_another_computer_is_refused() -> None:
    with pytest.raises(DevError):
        e2e.require_empty_database("postgresql+psycopg://user:not-shown@db.example.com/x")


def test_only_an_empty_database_is_filled(empty_database: Engine) -> None:
    url = empty_database.url.render_as_string(hide_password=False)
    e2e.require_empty_database(url)
    with empty_database.begin() as connection:
        connection.execute(text("CREATE TABLE somebodys (id int)"))

    with pytest.raises(DevError, match="not empty"):
        e2e.require_empty_database(url)


def test_missing_browsers_stop_the_run_with_the_command(monkeypatch: pytest.MonkeyPatch) -> None:
    called: list[list[str]] = []

    def run(command: list[str], **_: object) -> subprocess.CompletedProcess[str]:
        called.append(command)
        return subprocess.CompletedProcess(command, 1)

    monkeypatch.setattr(subprocess, "run", run)

    with pytest.raises(DevError, match=re.escape(e2e.INSTALL)):
        e2e.require_browsers()
    assert called == [["node", "e2e/browsers.mjs"]]  # and nothing that downloads


def test_a_step_that_fails_ends_the_run() -> None:
    step = e2e.start([sys.executable, "-c", "raise SystemExit(3)"], {})

    with pytest.raises(DevError, match="the step failed with exit code 3"):
        e2e.wait_for({"the step": step}, "the step")


def test_a_service_that_stops_is_not_waited_for() -> None:
    service = e2e.start([sys.executable, "-c", ""], {})
    service.wait()

    with pytest.raises(DevError, match="the API stopped"):
        e2e.wait_until_answers({"API": service}, "API", "http://127.0.0.1:9/healthz")


def test_make_test_runs_none_of_them() -> None:
    config = (REPO / "apps/web/vitest.config.ts").read_text()

    assert re.search(r'include: \["tests/', config)
    assert list((REPO / "apps/web/e2e").glob("*.spec.ts"))
