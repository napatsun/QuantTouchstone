"""The end-to-end tests on a system of their own (spec 12, section 7). Run them with `make e2e`.

    python scripts/with_test_database.py python scripts/e2e.py [arguments of playwright test]

It builds the web for production, fills the empty database of TEST_DATABASE_URL with the demo data,
starts the API and the web on free ports and runs Playwright. At the end, also after a failure or
Ctrl+C, nothing of it runs any more. It reads no .env and gives no key of the shell to anybody.
"""

import os
import secrets
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Mapping

from dev import (
    BUILD_DEMO,
    HOST,
    MIGRATE,
    ROOT,
    SYSTEM_VARIABLES,
    DevError,
    require_local_database,
    stop,
)
from sqlalchemy import create_engine, inspect

WEB = ROOT / "apps/web"
START_SECONDS = 60
STOP_SIGNALS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
INSTALL = "pnpm --dir apps/web run e2e:install"
# Only for Playwright: where its browsers are, and how it reports.
PLAYWRIGHT_VARIABLES = ("CI", "PLAYWRIGHT_BROWSERS_PATH", "GITHUB_STEP_SUMMARY")
Processes = dict[str, subprocess.Popen[bytes]]


class Interrupted(BaseException):
    """A signal asked this script to stop."""

    def __init__(self, number: int) -> None:
        self.number = number


def say(message: str) -> None:
    print(f"[e2e] {message}", flush=True)


def free_ports() -> tuple[int, int]:
    """Two that nobody uses now. Both are open at the same time, so they are not the same."""
    with socket.socket() as first, socket.socket() as second:
        first.bind((HOST, 0))
        second.bind((HOST, 0))
        return first.getsockname()[1], second.getsockname()[1]


def require_browsers() -> None:
    """It never downloads them by itself: they are large."""
    command = ["node", "e2e/browsers.mjs"]
    if subprocess.run(command, cwd=WEB, start_new_session=True).returncode != 0:
        raise DevError(f"the browsers of Playwright are missing. Install them with: {INSTALL}")


def require_empty_database(url: str) -> None:
    require_local_database(url)
    engine = create_engine(url)
    try:
        if inspect(engine).get_table_names():
            raise DevError("the database of TEST_DATABASE_URL is not empty, so it is not for tests")
    finally:
        engine.dispose()


def environments(url: str, api_port: int, web_port: int) -> dict[str, dict[str, str]]:
    """Like `make dev`, but every value is made here. The secrets last as long as this run."""
    system = {name: os.environ[name] for name in SYSTEM_VARIABLES if name in os.environ}
    origin = f"http://{HOST}:{web_port}"
    both = {
        "RUN_MODE": "local",
        "API_JWT_SECRET": secrets.token_hex(32),
        "WEB_ORIGIN": origin,
    }
    web = {
        "AUTH_SECRET": secrets.token_hex(32),
        "NEXT_PUBLIC_API_URL": f"http://{HOST}:{api_port}",
        "NEXT_TELEMETRY_DISABLED": "1",
    }
    own = {name: os.environ[name] for name in PLAYWRIGHT_VARIABLES if name in os.environ}
    return {
        "API": system | both | {"DATABASE_URL": url},
        "web": system | both | web,
        "tests": system | own | {"E2E_WEB": origin, "E2E_API": web["NEXT_PUBLIC_API_URL"]},
    }


def start(command: list[str], env: Mapping[str, str]) -> subprocess.Popen[bytes]:
    """In a process group of its own: Ctrl+C reaches only this script, which stops the others."""
    return subprocess.Popen(command, cwd=ROOT, env=env, start_new_session=True)


def wait_for(running: Processes, name: str) -> None:
    if (code := running[name].wait()) != 0:
        raise DevError(f"{name} failed with exit code {code}, see above")


def wait_until_answers(running: Processes, name: str, address: str) -> None:
    deadline = time.monotonic() + START_SECONDS
    while True:
        if running[name].poll() is not None:
            raise DevError(f"the {name} stopped, see above")
        try:
            with urllib.request.urlopen(address, timeout=5):
                return
        except urllib.error.URLError, TimeoutError, ConnectionError:
            if time.monotonic() > deadline:
                raise DevError(f"the {name} did not answer in {START_SECONDS} seconds") from None
            time.sleep(0.2)


def run(arguments: list[str]) -> int:
    url = os.environ.get("TEST_DATABASE_URL", "")
    require_browsers()
    require_empty_database(url)
    api_port, web_port = free_ports()
    env = environments(url, api_port, web_port)
    began = time.monotonic()
    running: Processes = {}
    try:
        # One after the other: the build takes the whole computer, and a connection to the database
        # has only 3 seconds.
        say("1/4 demo data")
        for name, command in (("the migration", MIGRATE), ("the demo data", BUILD_DEMO)):
            running[name] = start(command, env["API"])
            wait_for(running, name)
        say(f"2/4 production build of the web, after {time.monotonic() - began:.0f} s")
        running["the build"] = start(["pnpm", "--dir", "apps/web", "run", "build"], env["web"])
        wait_for(running, "the build")
        say(f"3/4 API and web, after {time.monotonic() - began:.0f} s")
        api = ["uvicorn", "app.main:create_app", "--factory", "--no-access-log"]
        running["API"] = start([*api, "--host", HOST, "--port", str(api_port)], env["API"])
        web = ["pnpm", "--dir", "apps/web", "exec", "next", "start"]
        running["web"] = start([*web, "--hostname", HOST, "--port", str(web_port)], env["web"])
        wait_until_answers(running, "API", f"{env['tests']['E2E_API']}/healthz")
        wait_until_answers(running, "web", f"{env['tests']['E2E_WEB']}/th")
        say(f"4/4 tests, after {time.monotonic() - began:.0f} s")
        tests = ["pnpm", "--dir", "apps/web", "exec", "playwright", "test", *arguments]
        running["tests"] = start(tests, env["tests"])
        while (code := running["tests"].poll()) is None:
            for name in ("API", "web"):
                if running[name].poll() is not None:
                    raise DevError(f"the {name} stopped during the tests, see above")
            time.sleep(0.2)
        say(f"done after {time.monotonic() - began:.0f} s")
        return code
    finally:
        for number in STOP_SIGNALS:
            signal.signal(number, signal.SIG_IGN)  # a second Ctrl+C must not stop the cleanup
        stop(running)


def main(arguments: list[str]) -> int:
    def interrupt(number: int, _frame: object) -> None:
        raise Interrupted(number)

    for number in STOP_SIGNALS:
        signal.signal(number, interrupt)
    try:
        return run(arguments)
    except (DevError, OSError) as error:
        print(f"[e2e] FAILED: {error}", file=sys.stderr, flush=True)
        return 1
    except Interrupted as stopped:
        return 128 + stopped.number


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
