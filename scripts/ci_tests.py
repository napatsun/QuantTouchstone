"""The Python tests of CI, split into groups that run at the same time (spec 12, section 8).

    python scripts/ci_tests.py run api-1   # one group: a job of the matrix in ci.yml
    python scripts/ci_tests.py check       # after all groups: is anything missing? Makes .coverage

`make test` does not use the groups. It runs everything at once.
"""

import json
import os
import re
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

import pytest
from coverage import Coverage, CoverageData
from coverage.exceptions import CoverageException

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "test-results"
SELECT = ("-m", "not slow")  # the same as in the Makefile

# The slow files. CI shows the time of every group: move files when one becomes much slower.
FILES = {
    "api-1": ("audits", "jobs", "market_answers", "database_trials", "basics"),
    "api-2": ("commands", "hosted", "schema", "searchable"),
    "pipelines-1": ("demo", "schedule"),
}
FOLDERS = {"api-1": "apps/api/tests", "api-2": "apps/api/tests", "pipelines-1": "pipelines/tests"}
# Every other file, also a new one. A new folder has no group until it is added here.
THE_REST = {
    "apps/api/tests": "api-3",
    "packages/quanttouchstone/tests": "core",
    "pipelines/tests": "pipelines-2",
    "scripts/tests": "pipelines-2",
}
BY_FILE = {f"{FOLDERS[g]}/test_{name}.py": g for g, names in FILES.items() for name in names}
GROUPS = tuple(sorted({*FILES, *THE_REST.values()}))

PYTHON_TEST = re.compile(r"(.*/)?(test_[^/]*|[^/]*_test)\.py")
ADDRESS = re.compile(r" at 0x[0-9a-fA-F]+")
WEB_TEST = re.compile(r"(.*/)?[^/]*\.(test|spec)\.[cm]?[jt]sx?")


def group_of(file: str) -> str | None:
    """The one group of a test file, or None."""
    if file in BY_FILE:
        return BY_FILE[file]
    return next((g for folder, g in THE_REST.items() if file.startswith(f"{folder}/")), None)


def repository_files(root: Path = ROOT) -> list[str]:
    """Every file that git knows or would add."""
    command = ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"]
    output = subprocess.run(command, cwd=root, capture_output=True, text=True, check=True).stdout
    return sorted(file for file in set(output.split("\0")) if file and (root / file).exists())


def files_of(group: str, files: list[str]) -> list[str]:
    return [file for file in files if PYTHON_TEST.fullmatch(file) and group_of(file) == group]


def without_group(files: list[str]) -> list[str]:
    """Test files that no job would run."""
    return [
        file
        for file in files
        if (PYTHON_TEST.fullmatch(file) and group_of(file) is None)
        or (WEB_TEST.fullmatch(file) and not file.startswith("apps/web/"))
    ]


class Recorder:
    """A pytest plugin: which tests really ran, and how long they took."""

    def __init__(self) -> None:
        self.started: list[str] = []
        self.seconds: Counter[str] = Counter()

    def pytest_runtest_logreport(self, report: pytest.TestReport) -> None:
        if report.when == "setup":
            self.started.append(report.nodeid)
        self.seconds[report.nodeid.split("::")[0]] += report.duration  # type: ignore[assignment]


class Collector:
    """A pytest plugin: the tests that `make test` would run."""

    def __init__(self) -> None:
        self.tests: list[str] = []

    def pytest_collection_finish(self, session: pytest.Session) -> None:
        self.tests = [item.nodeid for item in session.items]


def folder_of(group: str, results: Path) -> Path:
    return results / f"tests-{group}"  # the name of the artifact


def run(group: str) -> int:
    folder = folder_of(group, RESULTS)
    folder.mkdir(parents=True, exist_ok=True)
    os.environ["COVERAGE_FILE"] = str(folder / "coverage.data")  # no dot: see ci.yml
    recorder = Recorder()
    start = time.monotonic()
    files = files_of(group, repository_files())
    code = pytest.main([*SELECT, "--cov", "--cov-report=", *files], plugins=[recorder])
    record = {
        "seconds": time.monotonic() - start,
        "tests": recorder.started,
        "files": dict(recorder.seconds),
    }
    (folder / "tests.json").write_text(json.dumps(record), encoding="utf-8")
    show([row(group, record)])
    return int(code)


def row(group: str, record: dict[str, Any]) -> str:
    slowest = sorted(record["files"].items(), key=lambda item: -item[1])[:3]
    names = ", ".join(f"{file.rpartition('/')[2]} {seconds:.0f}s" for file, seconds in slowest)
    return f"| {group} | {len(record['tests'])} | {record['seconds']:.0f} s | {names} |"


def show(rows: list[str]) -> None:
    """In the log and on the summary page of the run."""
    table = "\n".join(["| Group | Tests | Time | Slowest files |", "|---|---|---|---|", *rows])
    print(f"\n{table}", flush=True)
    if path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(path).open("a", encoding="utf-8") as summary:
            summary.write(f"{table}\n\n")


def collect() -> list[str]:
    """The full list, from the code as it is now."""
    collector = Collector()
    code = pytest.main([*SELECT, "--collect-only", "-qq", "--no-summary"], plugins=[collector])
    if code != 0 or not collector.tests:
        raise SystemExit("[ci] FAILED: pytest could not list the tests")
    return collector.tests


def coverage_problem(file: Path) -> str | None:
    """`coverage combine` only warns about a file it cannot use, so look first."""
    if not file.is_file():
        return "is missing"
    data = CoverageData(basename=str(file))
    try:
        data.read()
        return None if data.measured_files() else "is empty"
    except CoverageException as error:
        return f"cannot be read: {error}"
    finally:
        data.close()


def stable(test: str) -> str:
    """The name without the memory address that Python prints for some objects.

    The address is new in every process. Without it, tests of one file can share a name. Then only
    their number is checked, not which of them ran. They are always in the same group.
    """
    return ADDRESS.sub("", test)


def compare(expected: list[str], ran: list[str]) -> list[str]:
    """Every test exactly once: each name as often as in the full list."""
    wanted, got = Counter(map(stable, expected)), Counter(map(stable, ran))
    problems = []
    for test in sorted(wanted.keys() | got.keys()):
        count = f"{test} (in the code: {wanted[test]}, ran: {got[test]})"
        if got[test] < wanted[test]:
            problems.append(f"did not run: {count}")
        elif not wanted[test]:
            problems.append(f"ran but is not in the full list: {count}")
        elif got[test] > wanted[test]:
            problems.append(f"ran too often: {count}")
    return problems


def find_problems(results: Path, files: list[str], expected: list[str]) -> list[str]:
    problems = [f"no group runs this file: {file}" for file in without_group(files)]
    ran: list[str] = []
    rows = []
    for group in GROUPS:
        folder = folder_of(group, results)
        if problem := coverage_problem(folder / "coverage.data"):
            problems.append(f"the coverage of {group} {problem}")
        try:
            record = json.loads((folder / "tests.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            problems.append(f"the list of tests of {group} is missing")
            continue
        ran += record["tests"]
        rows.append(row(group, record))
    show(rows)
    print(f"\nTests in the code: {len(expected)}, tests that ran: {len(ran)}")
    return problems + compare(expected, ran)


def check() -> int:
    problems = find_problems(RESULTS, repository_files(), collect())
    for problem in problems:
        print(f"[ci] FAILED: {problem}", file=sys.stderr)
    if problems:
        return 1
    combined = Coverage(data_file=str(ROOT / ".coverage"))
    paths = [str(folder_of(group, RESULTS) / "coverage.data") for group in GROUPS]
    combined.combine(paths, strict=True, keep=True)
    combined.save()
    return 0


def main(arguments: list[str]) -> int:
    match arguments:
        case ["run", group] if group in GROUPS:
            return run(group)
        case ["check"]:
            return check()
    print(f"usage: ci_tests.py check | run {{{','.join(GROUPS)}}}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
