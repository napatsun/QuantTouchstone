import ast
import json
import os
import re
import secrets
import subprocess
import sys
import time
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

import dev
import jwt
import pytest
from app.startup import check_environment
from dev import (
    API_VARIABLES,
    SYSTEM_VARIABLES,
    WEB_VARIABLES,
    DevError,
    require_local_database,
    service_environments,
    warn_about_shell,
)
from dotenv import dotenv_values
from setup_env import setup_env
from sqlalchemy import Engine

REPO = Path(__file__).resolve().parents[2]
LOCAL = "postgresql+psycopg://user:not-shown@127.0.0.1:5432/x"
NOW_USED, LATER = "ใช้แล้วตอนนี้", "จะใช้เมื่อทำงานนั้น"


def spec_variables() -> dict[str, dict[str, str]]:
    """The table of spec 02, section 9: for each variable its row, by the title of the column."""
    spec = (REPO / "docs/specs/02-architecture.md").read_text()
    section = spec.split("\n## 9.")[1].split("\n## 10.")[0]
    rows = [
        [cell.strip() for cell in line.strip("|").split("|")]
        for line in section.splitlines()
        if line.startswith("|")
    ]
    titles, _, *rest = rows
    assert titles == ["ชื่อ", NOW_USED, LATER, "ความหมาย"]
    found = {}
    for row in rest:
        assert len(row) == len(titles), row
        for name in re.findall(r"`([A-Z_]+)`", row[0]):
            assert name not in found, name
            found[name] = dict(zip(titles, row, strict=True))
    return found


def used_now_by(service: str) -> set[str]:
    table = spec_variables()
    return {name for name, row in table.items() if service in row[NOW_USED].split(", ")}


KNOWN = {*spec_variables(), *dotenv_values(REPO / ".env.example")}
# What a library would read by itself, and it would change what the services do.
OF_LIBRARIES = {
    "PGHOSTADDR": "203.0.113.1",
    "PGSERVICE": "other",
    "UVICORN_HOST": "0.0.0.0",  # noqa: S104 - must not arrive
    "WEB_CONCURRENCY": "4",
    "FORWARDED_ALLOW_IPS": "*",
    "ALEMBIC_CONFIG": "other.ini",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://example.com",
}


def made_up(**changes: str) -> dict[str, str]:
    """Everything that the API needs to start, also in `hosted`."""
    return {
        "RUN_MODE": "local",
        "DATABASE_URL": LOCAL,
        "API_JWT_SECRET": secrets.token_hex(32),
        "OWNER_GITHUB_ID": "4242",
        "WEB_ORIGIN": "http://127.0.0.1:3000",
        "RF_THB_ANNUAL": "0.015",
        "VISITOR_TICKET_SECRET": secrets.token_hex(32),
        **changes,
    }


def write_env(folder: Path, values: Mapping[str, str]) -> Path:
    path = folder / ".env"
    path.write_text("".join(f"{name}={value}\n" for name, value in values.items()))
    return path


def names_seen_by_a_process(env: dict[str, str], value: str) -> tuple[set[str], bool]:
    """Start a real process and return its variable names, and whether it can see value."""
    code = (
        "import json, os, sys; value = sys.stdin.read(); "
        "print(json.dumps([list(os.environ), value in str(dict(os.environ))]))"
    )
    result = subprocess.run(
        [sys.executable, "-c", code], env=env, input=value, capture_output=True, text=True
    )
    names, visible = json.loads(result.stdout)
    return set(names), visible


def test_web_gets_only_its_own_variables(tmp_path: Path) -> None:
    # Random and never compared directly, so a failing test cannot print it.
    fake_key = secrets.token_hex(16)
    env_file = tmp_path / ".env"
    example = (REPO / ".env.example").read_text()
    env_file.write_text(example.replace("LLM_API_KEY=", f"LLM_API_KEY={fake_key}"))
    shell = {
        "PATH": "/usr/bin:/bin",
        "HOME": str(tmp_path),
        "LLM_API_KEY": fake_key,
        "SOME_EXPORTED_TOKEN": fake_key,
        "AUTH_SECRET": fake_key,  # a web variable, but it must come from .env
    }
    environments = service_environments(env_file, shell)

    names, visible = names_seen_by_a_process(environments["web"], fake_key)
    names -= {"__CF_USER_TEXT_ENCODING"}  # added by macOS to every process
    assert names >= {"PATH", "HOME", *WEB_VARIABLES}
    assert names <= {*SYSTEM_VARIABLES, *WEB_VARIABLES}
    assert not visible


@pytest.mark.parametrize("place", ["file", "shell"])
def test_api_gets_only_its_own_variables(tmp_path: Path, place: str) -> None:
    fake_key = secrets.token_hex(16)  # never compared directly, as above
    others = {name: fake_key for name in (KNOWN | {"SOME_TOKEN"}) - set(API_VARIABLES)}
    assert {"ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY", "FINNHUB_API_KEY"} < set(others)
    assert {"LLM_API_KEY", "AUTH_SECRET", "AUTH_GITHUB_SECRET", "SEC_CONTACT_EMAIL"} < set(others)
    shell = {"PATH": "/usr/bin:/bin", "HOME": str(tmp_path), **OF_LIBRARIES}
    values = made_up()
    if place == "file":
        values |= others
    else:  # also the ones of the API: what is exported never replaces .env
        shell |= others | dict.fromkeys(API_VARIABLES, fake_key) | {"RUN_MODE": "local"}
    environment = service_environments(write_env(tmp_path, values), shell)["API"]

    names, visible = names_seen_by_a_process(environment, fake_key)
    names -= {"__CF_USER_TEXT_ENCODING", "LC_CTYPE"}  # added by macOS and by Python itself
    assert names == {"PATH", "HOME", *API_VARIABLES}
    assert not visible
    assert {name for name in API_VARIABLES if environment[name] != values[name]} == set()


def test_variables_match_the_spec() -> None:
    assert used_now_by("api") == set(API_VARIABLES)
    assert used_now_by("web") == set(WEB_VARIABLES)


# --- the keys of Alpaca and Finnhub in `hosted`, before they are filtered out


@pytest.mark.parametrize("name", ["ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY", "FINNHUB_API_KEY"])
@pytest.mark.parametrize("place", [".env", "the shell"])
@pytest.mark.parametrize("mode", ["hosted", "Hosted"])
def test_market_key_outside_of_local_is_refused(
    tmp_path: Path, name: str, place: str, mode: str
) -> None:
    fake_key = secrets.token_hex(16)
    values, shell = made_up(RUN_MODE=mode), {"RUN_MODE": "local"}
    (values if place == ".env" else shell)[name] = fake_key
    with pytest.raises(DevError) as error:
        service_environments(write_env(tmp_path, values), shell)
    message = str(error.value)
    assert message == f"{name} in {place} must not be set when RUN_MODE is not local"


@pytest.mark.parametrize("empty", ["", " "])
@pytest.mark.parametrize("mode", ["local", "hosted"])
def test_empty_market_key_is_no_key(tmp_path: Path, empty: str, mode: str) -> None:
    keys = dict.fromkeys(("ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY", "FINNHUB_API_KEY"), empty)
    env_file = write_env(tmp_path, made_up(RUN_MODE=mode) | keys)
    assert service_environments(env_file, keys)["API"]["RUN_MODE"] == mode


def test_example_file_starts(tmp_path: Path) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text((REPO / ".env.example").read_text())
    setup_env(tmp_path)
    check_environment(service_environments(env_file, {})["API"])


@pytest.mark.parametrize("line", ["", "RUN_MODE=\n"])
def test_run_mode_of_the_shell_is_not_lost(tmp_path: Path, line: str) -> None:
    """Otherwise `hosted` in the shell would quietly become `local`."""
    env_file = tmp_path / ".env"
    env_file.write_text(line)
    with pytest.raises(DevError, match="RUN_MODE is set in the shell but not"):
        service_environments(env_file, {"RUN_MODE": "hosted"})
    service_environments(env_file, {"RUN_MODE": "local"})


# --- a test that fails when the code of the API reads a variable that it does not get

ASK_THE_OWNER = (
    "the API reads a variable that `make dev` does not give it. Ask the owner first, then add it "
    "to API_VARIABLES in scripts/dev.py and to spec 02, section 9"
)
# Functions that may get the whole environment. test_start_asks_only_for_its_variables runs them.
CHECKS = {"check_environment", "owner_id", "thai_rate", "_is_local", "market_key"}
READERS = {"dotenv", "pydantic_settings", "starlette.config", "decouple", "environs"}


def code_of_the_api() -> dict[str, ast.Module]:
    """What runs in the API, the migration and `qts demo build`, without the other jobs of `qts`."""
    folders = ("apps/api/app", "packages/quanttouchstone/src", "db/migrations", "pipelines/demo")
    files = [file for folder in folders for file in (REPO / folder).rglob("*.py")]
    files.append(REPO / "pipelines/cli.py")
    return {str(file.relative_to(REPO)): ast.parse(file.read_text()) for file in files}


def constants(trees: Iterable[ast.Module]) -> dict[str, set[str]]:
    """NAME = "text" at the top of a file, for all files together."""
    found: dict[str, set[str]] = {}
    for tree in trees:
        for node in tree.body:
            if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant):
                for target in node.targets:
                    if isinstance(target, ast.Name) and isinstance(node.value.value, str):
                        found.setdefault(target.id, set()).add(node.value.value)
    return found


def reads(files: Mapping[str, ast.Module]) -> tuple[set[str], list[str]]:
    """The names of the variables in the code, and the places where a name cannot be found out."""
    texts = constants(files.values())
    names: set[str] = set()
    unclear: list[str] = []

    def add(node: ast.expr, place: str) -> None:
        values: set[str] = set()
        if isinstance(node, ast.Constant):
            values = {str(node.value)}
        elif isinstance(node, ast.Name):
            values = texts.get(node.id, set())
        if len(values) == 1:
            names.update(values)
        else:
            unclear.append(place)

    for file, tree in files.items():
        parents = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}
        for node in ast.walk(tree):
            place = f"{file}:{getattr(node, 'lineno', 0)}"
            match node:
                case ast.Constant(value=str(text)) if text in KNOWN:
                    names.add(text)  # also when it is read in a way that is not seen below
                case ast.Import(names=modules):
                    if any(m.name in READERS or (m.name == "os" and m.asname) for m in modules):
                        unclear.append(place)
                case ast.ImportFrom(module=module, names=parts):
                    of_os = {"environ", "environb", "getenv", "getenvb", "*"}
                    if module in READERS or (module == "os" and of_os & {p.name for p in parts}):
                        unclear.append(place)
                case ast.Attribute(value=ast.Name(id="os"), attr="environb" | "getenvb"):
                    unclear.append(place)
                case ast.Attribute(value=ast.Name(id="os"), attr="getenv"):
                    match parents[node]:
                        case ast.Call(func=func, args=[name, *_]) if func is node:
                            add(name, place)
                        case _:
                            unclear.append(place)
                case ast.Attribute(value=ast.Name(id="os"), attr="environ"):
                    match parents[node]:
                        case ast.Subscript(slice=name):
                            add(name, place)
                        case ast.Compare(left=name, ops=[ast.In() | ast.NotIn()]):
                            add(name, place)
                        case ast.Attribute(attr="get") as get:
                            match parents[get]:
                                case ast.Call(func=func, args=[name, *_]) if func is get:
                                    add(name, place)
                                case _:
                                    unclear.append(place)
                        case ast.Call(func=ast.Name(id=function)) if function in CHECKS:
                            pass
                        case _:
                            unclear.append(place)
    return names, unclear


def test_api_reads_only_its_variables() -> None:
    names, unclear = reads(code_of_the_api())
    assert unclear == [], f"cannot tell which variable is read. If {ASK_THE_OWNER}"
    assert names - set(API_VARIABLES) == set(), ASK_THE_OWNER
    assert set(API_VARIABLES) - names == set(), "no longer read: remove it, also from the spec"


@pytest.mark.parametrize(
    "code",
    [
        'os.environ["NEW_KEY"]',
        'os.environ.get("NEW_KEY", "")',
        'os.getenv("NEW_KEY")',
        '"NEW_KEY" in os.environ',
        'NAME = "NEW_KEY"\nos.environ[NAME]',
        'helper(env, "LLM_API_KEY")',
        'for name in ("RUN_MODE", "FINNHUB_API_KEY"): env.get(name)',
    ],
)
def test_new_variable_is_found(code: str) -> None:
    names, _ = reads({"new.py": ast.parse(code)})
    assert names - set(API_VARIABLES)


@pytest.mark.parametrize(
    "code",
    [
        "os.environ[name]",
        'os.environ[f"{provider}_KEY"]',
        "os.environ.get(name)",
        "get = os.environ.get",
        "os.getenv(name)",
        "read = os.getenv",
        "settings = os.environ",
        "new_check(os.environ)",
        "dict(os.environ)",
        "from os import environ",
        "from os import getenv as read",
        "import os as system",
        "os.environb",
        "from dotenv import load_dotenv",
        "import pydantic_settings",
        "from starlette.config import Config",
    ],
)
def test_unclear_read_is_found(code: str) -> None:
    _, unclear = reads({"new.py": ast.parse(code)})
    assert unclear == ["new.py:1"]


class Asked(dict[str, str]):
    """An environment that remembers what was asked for."""

    def __init__(self, values: Mapping[str, str]) -> None:
        super().__init__(values)
        self.names: set[str] = set()

    def __getitem__(self, name: str) -> str:
        self.names.add(name)
        return super().__getitem__(name)

    def __contains__(self, name: object) -> bool:
        self.names.add(str(name))
        return super().__contains__(name)

    def get(self, name: str, default: Any = None) -> Any:
        self.names.add(name)
        return super().get(name, default)


@pytest.mark.parametrize("mode", ["local", "hosted"])
def test_start_asks_only_for_its_variables(mode: str) -> None:
    env = Asked(made_up(RUN_MODE=mode))
    check_environment(env)
    assert env.names - set(API_VARIABLES) == set(), ASK_THE_OWNER
    assert {"RUN_MODE", "API_JWT_SECRET", "OWNER_GITHUB_ID", "RF_THB_ANNUAL"} <= env.names


def test_import_of_the_rule_brings_nothing_else() -> None:
    """`market_key` comes from the API, but without its settings and its database."""
    code = "import sys, dev; print(*sorted(m for m in sys.modules if m.split('.')[0] == 'app'))"
    result = subprocess.run(
        [sys.executable, "-c", code],
        env={"PYTHONPATH": str(REPO / "scripts")},
        capture_output=True,
        text=True,
    )
    assert result.stdout.split() == ["app", "app.db", "app.db.rights"], result.stderr


# --- the steps with the filtered environment

ASK_THE_API = """
import json, sys
from app.main import create_app
from fastapi.testclient import TestClient
token = sys.stdin.read()
client = TestClient(create_app())
ask = lambda path, **headers: client.get("/api/v1" + path, headers=headers)
owner = {"Authorization": f"Bearer {token}"}
print(json.dumps({
    "demo": [i["symbol"] for i in ask("/instruments/search?q=DM01").json()["data"]["items"]],
    "owner": ask("/share-approvals", **owner).status_code,
    "visitor": ask("/share-approvals").status_code,
    "wrong": ask("/share-approvals", Authorization="Bearer x").status_code,
}))
"""


def test_migration_demo_and_login_work(
    tmp_path: Path, empty_database: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    url = empty_database.url.render_as_string(hide_password=False)
    values = made_up(DATABASE_URL=url)
    shell = {**os.environ, **OF_LIBRARIES, "LLM_API_KEY": "made-up", "RUN_MODE": "local"}
    environment = service_environments(write_env(tmp_path, values), shell)["API"]
    monkeypatch.chdir(REPO)
    dev.run_step(dev.MIGRATE, environment, "migration")
    dev.run_step(dev.BUILD_DEMO, environment, "demo")

    claims = {
        "sub": values["OWNER_GITHUB_ID"],
        "role": "owner",
        "iss": "quanttouchstone-web",
        "aud": "quanttouchstone-api",
        "exp": int(time.time()) + 600,
    }
    result = subprocess.run(
        [sys.executable, "-c", ASK_THE_API],
        env=environment,
        input=jwt.encode(claims, values["API_JWT_SECRET"], "HS256"),
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, "the API did not answer"
    answers = json.loads(result.stdout.splitlines()[-1])
    assert answers == {"demo": ["DM01"], "owner": 200, "visitor": 401, "wrong": 401}


def test_docker_keeps_the_whole_shell(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A made-up `docker` that writes down what it sees. The real one is not started."""
    seen = tmp_path / "seen"
    docker = tmp_path / "docker"
    docker.write_text(f'#!/bin/sh\necho "$1 $DOCKER_HOST $DOCKER_CONTEXT" >> "{seen}"\necho id\n')
    docker.chmod(0o700)
    monkeypatch.setenv("PATH", str(tmp_path), prepend=os.pathsep)
    monkeypatch.setenv("DOCKER_HOST", "unix:///made-up.sock")
    monkeypatch.setenv("DOCKER_CONTEXT", "made-up")
    dev.start_database()
    lines = seen.read_text().splitlines()
    assert [line.split()[0] for line in lines] == ["info", "compose", "compose"]
    assert all(line.endswith(" unix:///made-up.sock made-up") for line in lines)


@pytest.mark.parametrize("host", ["127.0.0.1:5432", "localhost", "[::1]:5432"])
def test_database_on_this_machine(host: str) -> None:
    require_local_database(LOCAL.replace("127.0.0.1:5432", host))


def test_example_file_is_accepted() -> None:
    require_local_database(dotenv_values(REPO / ".env.example")["DATABASE_URL"] or "")


@pytest.mark.parametrize(
    "url",
    [
        LOCAL.replace("127.0.0.1", "db.example.com"),
        LOCAL.replace("127.0.0.1", "127.0.0.1.example.com"),
        LOCAL.replace("127.0.0.1:5432", ""),
        LOCAL + "?host=db.example.com",
        LOCAL + "?hostaddr=203.0.113.1",
        LOCAL + "?service=other",
        "not-shown",
        "postgresql://user:not-shown@127.0.0.1:port/x",
        "",
    ],
)
def test_database_elsewhere_is_refused(url: str) -> None:
    with pytest.raises(DevError) as error:
        require_local_database(url)
    assert "DATABASE_URL in .env" in str(error.value)
    assert "not-shown" not in str(error.value)


@pytest.fixture
def steps(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> list[str]:
    """What `make dev` starts, without starting it."""
    started: list[str] = []
    (tmp_path / ".env").write_text(f"DATABASE_URL={LOCAL}\n")
    monkeypatch.setattr(dev, "ROOT", tmp_path)
    monkeypatch.setattr(dev, "require_free_port", lambda *_: None)
    monkeypatch.setattr(dev, "setup_env", lambda _: None)
    monkeypatch.setattr(dev, "start_database", lambda: started.append("database"))
    monkeypatch.setattr(dev, "run_services", lambda _: started.append("services"))

    def run(command: list[str], env: dict[str, str]) -> subprocess.CompletedProcess[bytes]:
        assert env["DATABASE_URL"] == LOCAL
        started.append(command[0])
        return subprocess.CompletedProcess(command, int(command[0] in failing))

    failing: set[str] = set()
    monkeypatch.setattr("dev.subprocess.run", run)
    monkeypatch.setattr(dev, "failing", failing, raising=False)
    monkeypatch.chdir(tmp_path)
    return started


def test_steps_in_order(steps: list[str]) -> None:
    assert dev.main() == 0
    assert steps == ["database", "alembic", "qts", "services"]


@pytest.mark.parametrize(("step", "reason"), [("alembic", "migration"), ("qts", "demo data")])
def test_failed_step_does_not_open_the_web(
    steps: list[str], capsys: pytest.CaptureFixture[str], step: str, reason: str
) -> None:
    dev.failing.add(step)  # type: ignore[attr-defined]
    assert dev.main() == 1
    assert steps[-1] == step
    assert reason in capsys.readouterr().err


def test_other_database_is_never_reached(steps: list[str], tmp_path: Path) -> None:
    (tmp_path / ".env").write_text(f"DATABASE_URL={LOCAL.replace('127.0.0.1', 'example.com')}\n")
    assert dev.main() == 1
    assert steps == []


def test_exported_variable_is_not_lost_quietly(
    steps: list[str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    for name in KNOWN:
        monkeypatch.delenv(name, raising=False)
    write_env(tmp_path, {"RUN_MODE": "local", "DATABASE_URL": LOCAL, "OWNER_GITHUB_ID": ""})
    for name in ("DATABASE_URL", "OWNER_GITHUB_ID", "RF_THB_ANNUAL", "LLM_API_KEY"):
        monkeypatch.setenv(name, "from-the-shell")
    monkeypatch.setenv("WEB_ORIGIN", " ")
    assert dev.main() == 0
    output = "".join(capsys.readouterr())
    (line,) = [line for line in output.splitlines() if "WARNING" in line]
    assert line.endswith("Move to .env: OWNER_GITHUB_ID, RF_THB_ANNUAL")
    assert "from-the-shell" not in output


def test_no_warning_without_a_reason(capsys: pytest.CaptureFixture[str]) -> None:
    warn_about_shell(made_up(), made_up())
    warn_about_shell({}, {"API_JWT_SECRET": "", "LLM_API_KEY": "made-up"})
    assert capsys.readouterr().out == ""


def test_market_key_stops_before_anything_starts(
    steps: list[str], tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    fake_key = secrets.token_hex(16)
    write_env(tmp_path, made_up(RUN_MODE="hosted", FINNHUB_API_KEY=fake_key))
    assert dev.main() == 1
    assert steps == []
    output = "".join(capsys.readouterr())
    assert "FINNHUB_API_KEY" in output
    assert (fake_key in output) is False
