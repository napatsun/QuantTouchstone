"""Do what the README tells a newcomer, on a computer that has never seen this project.

    python3 scripts/try_demo.py

Only for the workflow `fresh-clone`: it starts and stops Postgres, the API and the web with the
commands of the README, so it refuses to run on any other computer. It starts twice, and each time
goes through the demo over the API. It needs nothing but the standard library, because `make dev`
has to install everything else by itself.
"""

import hashlib
import json
import os
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
# A test compares these with the README.
START = ["make", "dev"]
STOP = ["docker", "compose", "stop"]
WEB, API = "http://127.0.0.1:3000", "http://127.0.0.1:8000"
PAGES = (
    "/en",
    "/en/lab/backtest",
    "/en/lab/audit",
    "/en/check",
    "/en/lab/monte-carlo",
    "/en/markets",
)

SAMPLE = ROOT / "apps/web/public/samples/trades.csv"
COMPANIES = 60
# What the README says that a newcomer sees.
VERDICTS_BY_TRIES = {5: "NO_EVIDENCE", 1: "EVIDENCE_FOUND"}
SETTINGS = ({"fast": 20, "slow": 100}, {"fast": 50, "slow": 200})
NEEDED = ("0.73", "0.88")
"""The Sharpe ratio that each of them needs, as the page shows it."""
FIRST_VERDICT = "NO_EVIDENCE"

START_SECONDS, STOP_SECONDS, JOB_SECONDS = 600, 60, 120
DEMO_LINE = re.compile(r"demo data (built|already complete, skipped): ([\d,]+) rows")


class DemoFailed(Exception):
    """The message is shown in the log of the workflow."""


def check(is_true: bool, message: str) -> None:
    if not is_true:
        raise DemoFailed(message)


def fetch(url: str, **options: Any) -> bytes:
    """The body of a 2xx answer."""
    request = urllib.request.Request(url, **options)  # noqa: S310 - only our own addresses
    try:
        with urllib.request.urlopen(request, timeout=90) as answer:  # noqa: S310
            body: bytes = answer.read()
            return body
    except urllib.error.HTTPError as error:
        text = error.read(500).decode(errors="replace")
        raise DemoFailed(f"{url} answered {error.code}: {text}") from None


class Visitor:
    """Somebody without a login, as in a new browser."""

    def __init__(self) -> None:
        self.headers = {"X-Demo-Session": str(uuid.uuid4())}

    def ask(self, method: str, path: str, body: Any = None) -> Any:
        """The `data` of the answer. It has to come from the simulated data."""
        sent = None if body is None else json.dumps(body).encode()
        return self._send(method, path, sent, "application/json")

    def check_trades(self, tries: int) -> Any:
        """The sample file, as the page of Trade Check sends it."""
        line = uuid.uuid4().hex
        fields = {"format": "trades", "initial_capital": "10000", "n_tried": str(tries)}
        parts = [
            f'--{line}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'
            for name, value in fields.items()
        ]
        parts.append(
            f'--{line}\r\nContent-Disposition: form-data; name="file"; filename="trades.csv"\r\n'
            "Content-Type: text/csv\r\n\r\n"
        )
        body = "".join(parts).encode() + SAMPLE.read_bytes() + f"\r\n--{line}--\r\n".encode()
        return self._send("POST", "/tradecheck", body, f"multipart/form-data; boundary={line}")

    def _send(self, method: str, path: str, body: bytes | None, kind: str) -> Any:
        headers = self.headers if body is None else {**self.headers, "Content-Type": kind}
        url = f"{API}/api/v1{path}"
        answer = json.loads(fetch(url, data=body, method=method, headers=headers))
        check(answer["meta"]["is_demo"] is True, f"{path} is not from the demo")
        return answer["data"]

    def finish(self, job: str) -> str:
        """Wait for a job and return the id of its result."""
        deadline = time.monotonic() + JOB_SECONDS
        while time.monotonic() < deadline:
            found = self.ask("GET", f"/jobs/{job}")
            if found["status"] not in ("queued", "running"):
                check(found["status"] == "succeeded", f"the job ended as {found}")
                return str(found["resource_id"])
            time.sleep(2)
        raise DemoFailed(f"a job took more than {JOB_SECONDS} seconds")


def try_trades(visitor: Visitor) -> list[float]:
    """Seconds of each check. The first one of a new server also loads the libraries."""
    times = []
    for tries, verdict in VERDICTS_BY_TRIES.items():
        start = time.monotonic()
        found = visitor.check_trades(tries)
        times.append(time.monotonic() - start)
        got = found["verdict"]
        check(got == verdict, f"the sample file with {tries} tries is {got}, not {verdict}")
    return times


def try_strategy(visitor: Visitor) -> None:
    """A group, then two settings with an audit of each."""
    found = visitor.ask("GET", "/instruments/search?q=DM01")["items"]
    asset = next(item["id"] for item in found if item["symbol"] == "DM01")
    group = visitor.ask("POST", "/families", {"name": "Trend of DM01", "hypothesis": "A test"})
    needed: list[str] = []
    for number, params in enumerate(SETTINGS, start=1):
        body = {
            "family_id": group["id"],
            "strategy": "sma_cross",
            "instrument_id": asset,
            "params": params,
        }
        run = visitor.finish(visitor.ask("POST", "/backtests", body)["job_id"])
        audit = visitor.finish(visitor.ask("POST", f"/backtests/{run}/audit", {})["job_id"])
        report = visitor.ask("GET", f"/audits/{audit}")
        print(f"audit {number}: {report['verdict']}, N = {report['n_trials']}", flush=True)
        check(
            report["n_trials"] == number, f"{number} settings are counted as {report['n_trials']}"
        )
        check(number > 1 or report["verdict"] == FIRST_VERDICT, f"not {FIRST_VERDICT}")
        needed.append(f"{report['dsr']['sharpe_required']:.2f}")
    check(tuple(needed) == NEEDED, f"the README says {NEEDED} are needed, not {needed}")


def try_demo() -> list[float]:
    for page in PAGES:
        check(b"QuantTouchstone" in fetch(WEB + page), f"{page} is not our page")
    visitor = Visitor()
    times = try_trades(visitor)
    try_strategy(visitor)
    companies = len(visitor.ask("GET", "/markets/heatmap")["items"])
    check(companies == COMPANIES, f"the market has {companies} companies")
    return times


def is_up(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=60) as answer:  # noqa: S310
            return bool(answer.status == 200)
    except OSError:  # also an answer that is not 2xx
        return False


def start(log: Path) -> tuple[subprocess.Popen[bytes], float]:
    """Run the command until the web and the API answer."""
    began = time.monotonic()
    with log.open("wb") as output:
        # Its own group: the signal of Ctrl+C reaches all of it, as in a terminal.
        process = subprocess.Popen(  # noqa: S603 - a constant
            START, cwd=ROOT, stdout=output, stderr=subprocess.STDOUT, start_new_session=True
        )
    try:
        while not (is_up(f"{API}/healthz") and is_up(WEB)):
            check(process.poll() is None, f"{' '.join(START)} ended with {process.returncode}")
            check(time.monotonic() - began < START_SECONDS, f"not ready in {START_SECONDS} seconds")
            time.sleep(0.5)
    except BaseException:
        end(process)
        raise
    return process, time.monotonic() - began


def end(process: subprocess.Popen[bytes]) -> None:
    """Ctrl+C."""
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGINT)
        process.wait(timeout=STOP_SECONDS)


def is_open(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(1)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def stop(process: subprocess.Popen[bytes]) -> None:
    end(process)
    check(not is_open(3000) and not is_open(8000), "the web or the API still runs after Ctrl+C")
    check(is_open(5432), "Postgres is gone after Ctrl+C")
    subprocess.run(STOP, cwd=ROOT, check=True)  # noqa: S603 - a constant
    check(not is_open(5432), "Postgres still runs")


def demo_rows(log: Path) -> tuple[str, str]:
    found = DEMO_LINE.search(log.read_text(errors="replace"))
    if found is None:
        raise DemoFailed("the log does not say anything about the demo data")
    return found[1], found[2]


def one_round(log: Path) -> list[float]:
    """Seconds to start, of the first Trade Check and of the second."""
    process, seconds = start(log)
    print(f"ready after {seconds:.0f} s", flush=True)
    try:
        checks = try_demo()
    finally:
        end(process)
    stop(process)
    return [seconds, *checks]


def show(rounds: list[list[float]]) -> None:
    """In the log and on the summary page of the run."""
    names = ("Ready", "First Trade Check", "Second Trade Check")
    lines = ["| | First start | Second start |", "|---|---|---|"]
    for name, first, second in zip(names, *rounds, strict=True):
        lines.append(f"| {name} | {first:.1f} s | {second:.1f} s |")
    table = "\n".join(lines)
    print(table, flush=True)
    if path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(path).open("a", encoding="utf-8") as summary:
            summary.write(f"{table}\n")


def main() -> int:
    env = ROOT / ".env"
    if os.environ.get("GITHUB_ACTIONS") != "true":
        print("FAILED: only for GitHub Actions. It would use your database", file=sys.stderr)
        return 1
    if env.exists():
        print("FAILED: there is a .env, so this is not a fresh clone", file=sys.stderr)
        return 1
    folder = Path(tempfile.mkdtemp())
    logs = [folder / f"make-dev-{n}.log" for n in (1, 2)]
    try:
        first = one_round(logs[0])
        made, rows = demo_rows(logs[0])
        check(made == "built", "the demo data was there before the first start")
        before = hashlib.sha256(env.read_bytes()).digest()

        second = one_round(logs[1])
        again = demo_rows(logs[1])
        check(again == ("already complete, skipped", rows), f"{rows} rows became {again}")
        check(hashlib.sha256(env.read_bytes()).digest() == before, "the second start changed .env")
    except (DemoFailed, OSError, subprocess.SubprocessError) as error:
        for log in logs:
            if log.exists():
                print(f"--- {log.name}\n{log.read_text(errors='replace')[-15_000:]}")
        print(f"FAILED: {error}", file=sys.stderr)
        return 1
    show([first, second])
    return 0


if __name__ == "__main__":
    sys.exit(main())
