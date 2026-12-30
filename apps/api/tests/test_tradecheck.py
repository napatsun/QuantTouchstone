"""Trade Check over HTTP (spec 05, section 4.4). The core has its own tests."""

import json
import logging
import socket
import tempfile
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from threading import Thread
from typing import Any

import pytest
import uvicorn
from app.limits import Limiter
from app.logs import JsonLines
from app.services import tradecheck
from fastapi.testclient import TestClient
from quanttouchstone.tradecheck import band
from sqlalchemy import Engine, text

from apps.api.tests.lab import V1, sizes

SAMPLE = Path(__file__).parents[3] / "apps/web/public/samples/trades.csv"
URL = f"{V1}/tradecheck"
TRADES = {"format": "trades", "n_tried": 1, "initial_capital": 10_000}
EQUITY = {"format": "equity", "n_tried": 3}
DAYS = b"date,equity\n2026-01-01,100\n2026-01-02,101\n2026-01-03,100\n"
SECRET = "Zq8secret"
SYMBOL = "Sy7mbol"
UNUSED = "Un5used"


def send(client: TestClient, content: bytes, fields: Any, name: str = "x.csv") -> Any:
    client.app.state.limiter._used.clear()  # type: ignore[attr-defined]
    return client.post(URL, data=fields, files={"file": (name, content, "text/csv")})


def refused(client: TestClient, content: bytes, fields: Any, status: int) -> Any:
    answer = send(client, content, fields)
    assert answer.status_code == status, answer.text
    return answer.json()["error"]["code"], answer.json()["error"]["details"]


def problems(client: TestClient, fields: Any, content: bytes = DAYS) -> set[tuple[str, str]]:
    code, details = refused(client, content, fields, 422)
    assert code == "VALIDATION"
    return {(one["field"], one["problem"]) for one in details["fields"]}


def test_the_sample_of_the_web_app(visitor: TestClient, mixed_database: Engine) -> None:
    before = sizes(mixed_database)
    answer = send(visitor, SAMPLE.read_bytes(), TRADES)
    assert answer.status_code == 200, answer.text
    data = json.loads(answer.text, parse_constant=pytest.fail)["data"]
    assert (data["format"], data["n_trades"], data["n_tried"], data["seed"]) == (
        "trades",
        60,
        1,
        42,
    )
    assert data["verdict"] in ("INCONCLUSIVE", "NO_EVIDENCE", "EVIDENCE_FOUND")
    assert answer.json()["meta"] == {
        "sources": [],
        "as_of": None,
        "freshness": None,
        "is_demo": True,
        "warnings": [],
    }
    assert sizes(mixed_database) == before
    again = send(visitor, SAMPLE.read_bytes(), TRADES | {"seed": "42"}).json()["data"]
    assert again == data
    dearer = send(visitor, SAMPLE.read_bytes(), TRADES | {"extra_cost_bps": 50}).json()["data"]
    assert dearer["luck"]["mean"] < data["luck"]["mean"]


def test_trades_days_and_the_band(visitor: TestClient) -> None:
    data = send(visitor, SAMPLE.read_bytes(), TRADES | {"n_tried": 101}).json()["data"]
    trades, days, found = data["trades"], data["days"], data["luck"]["band"]
    assert set(trades) == {"number", "symbol", "closed_on", "profit", "best"}  # and nothing else
    assert {len(trades[name]) for name in set(trades) - {"best"}} == {60}
    assert len(trades["best"]) == data["concentration"]["removed"] == 3
    assert sum(trades["profit"]) == pytest.approx(data["concentration"]["total"])
    assert days["last_trade"][-1] == 60
    assert found["date"] == days["date"]
    assert found["notes"] == [
        {"key": "tradecheck.notes.band_tries", "args": {"n_tried": 101, "used": 100}}
    ]
    assert 0 < data["luck"]["share_as_good"] < 1
    account = send(visitor, DAYS, EQUITY).json()["data"]
    assert account["trades"] is account["luck"]["band"] is account["luck"]["share_as_good"] is None
    assert account["days"]["date"] == ["2026-01-02", "2026-01-03"]
    assert account["drawdown"]["worst_period"] == {
        "start_date": "2026-01-02",
        "start_trade": None,
        "end_date": "2026-01-03",
        "end_trade": None,
    }


def test_it_works_without_a_database(no_database: TestClient) -> None:
    no_database.headers["X-Demo-Session"] = "7b1f9f0e-0000-4000-8000-000000000001"
    assert send(no_database, DAYS, EQUITY).status_code == 200


def test_names_of_columns(visitor: TestClient) -> None:
    renamed = DAYS.replace(b"equity", b"Balance")
    fields = EQUITY | {"columns": json.dumps({"equity": "Balance"})}
    assert send(visitor, renamed, fields).status_code == 200
    for columns, problem in (
        ("{", "json_invalid"),
        ("[" * 100_000, None),  # too long for a field
        ("[1]", "dict_type"),
        ('{"other": "Balance"}', "unknown_column"),
        ('{"equity": "date"}', "same_column_twice"),
        ('{"equity": 1}', "string_type"),
    ):
        found = problems(visitor, EQUITY | {"columns": columns}, renamed)
        if problem is None:
            assert found == {("body", "multipart_invalid")}
        else:
            assert {what for _, what in found} == {problem}


@pytest.mark.parametrize(
    ("fields", "problem"),
    [
        ({"n_tried": 1}, ("body.format", "missing")),
        ({"format": "equity"}, ("body.n_tried", "missing")),
        ({"format": "trades", "n_tried": 1}, ("body", "initial_capital_missing")),
        (EQUITY | {"initial_capital": 5}, ("body", "only_for_trades")),
        (EQUITY | {"extra_cost_bps": 5}, ("body", "only_for_trades")),
        (TRADES | {"extra_cost_bps": 501}, ("body.extra_cost_bps", "less_than_equal")),
        (TRADES | {"initial_capital": 0}, ("body.initial_capital", "greater_than")),
        (TRADES | {"initial_capital": "nan"}, ("body.initial_capital", "finite_number")),
        (EQUITY | {"n_tried": 0}, ("body.n_tried", "greater_than_equal")),
        (EQUITY | {"n_tried": 2**53}, ("body.n_tried", "less_than_equal")),
        (EQUITY | {"drawdown_level": -1}, ("body.drawdown_level", "greater_than_equal")),
        (EQUITY | {SECRET: 1}, ("body", "extra_forbidden")),
    ],
)
def test_wrong_fields(
    visitor: TestClient, fields: dict[str, Any], problem: tuple[str, str]
) -> None:
    assert problem in problems(visitor, fields)


def test_the_form(visitor: TestClient) -> None:
    def fields_of(**sent: Any) -> list[dict[str, str]]:
        visitor.app.state.limiter._used.clear()  # type: ignore[attr-defined]
        answer = visitor.post(URL, **sent)
        assert answer.status_code == 422, answer.text
        found: list[dict[str, str]] = answer.json()["error"]["details"]["fields"]
        return found

    many = {"file": ("x.csv", DAYS)}
    needed = [{"field": "body", "problem": "multipart_required"}]
    wrong = [{"field": "body", "problem": "multipart_invalid"}]
    assert fields_of(json=EQUITY) == fields_of() == needed
    assert fields_of(data=EQUITY, files={"other": b"1"})[0]["problem"] == "missing"
    assert fields_of(files=[(name, (None, "1")) for name in ("file", "format")]) == [
        {"field": "body.file", "problem": "not_a_file"}
    ]
    assert fields_of(files=[("file", ("a", b"1")), ("file", ("b", b"1"))]) == wrong
    assert fields_of(files=[(f"n{i}", (None, "1")) for i in range(8)]) == wrong
    assert fields_of(files=[("format", (None, "1"))] * 2 + list(many.items())) == [
        {"field": "body", "problem": "field_repeated"}
    ]
    assert fields_of(data=EQUITY | {"columns": "x" * 5000}, files=many) == wrong
    for content in (b"", b"nonsense", b"--b\r\nContent-Disposition: form-data\r\n\r\n1\r\n--b--"):
        head = {"Content-Type": "multipart/form-data; boundary=b"}
        assert fields_of(content=content, headers=head)
    assert fields_of(content=b"1", headers={"Content-Type": "multipart/form-data"}) == wrong


def test_the_size(visitor: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """It stops at the limit, also if nobody said how long the body is, or if that was not true."""
    limit = ("FILE_TOO_LARGE", {"max_bytes": 2_000_000})
    just_right = DAYS + b" " * (2_000_000 - len(DAYS))
    assert refused(visitor, just_right, EQUITY, 400)[0] == "CSV_INVALID"  # it was read
    assert refused(visitor, just_right + b" ", EQUITY, 413) == limit
    head = b'--b\r\nContent-Disposition: form-data; name="file"; filename="x"\r\n\r\n'
    taken = 0

    def endless() -> Iterator[bytes]:
        nonlocal taken
        yield head
        while taken < 50_000_000:
            taken += 100_000
            yield b"1" * 100_000

    visitor.app.state.limiter._used.clear()  # type: ignore[attr-defined]
    monkeypatch.setattr(tradecheck, "MAX_BODY", 300_000)
    kind = {"Content-Type": "multipart/form-data; boundary=b"}
    answer = visitor.post(URL, content=endless(), headers=kind)
    assert "content-length" not in answer.request.headers
    assert (answer.status_code, answer.json()["error"]["code"]) == (413, "FILE_TOO_LARGE")
    lies = visitor.post(URL, content=b"1", headers=kind | {"Content-Length": "900000"})
    assert lies.status_code == 413


def test_the_user_leaves_during_the_upload(
    visitor: TestClient, caplog: pytest.LogCaptureFixture, capfd: pytest.CaptureFixture[str]
) -> None:
    """With a real server and a real connection. It is not a mistake of the system."""
    caplog.set_level(logging.DEBUG)
    config = uvicorn.Config(visitor.app, port=0, lifespan="off", log_config=None)
    server = uvicorn.Server(config)
    thread = Thread(target=server.run)
    thread.start()

    def wait_for(done: Callable[[], object]) -> None:
        end = time.monotonic() + 10
        while not done():
            assert time.monotonic() < end
            time.sleep(0.02)

    def lines() -> list[logging.LogRecord]:
        return [record for record in caplog.records if record.name == "app.request"]

    try:
        wait_for(lambda: server.started)
        address = server.servers[0].sockets[0].getsockname()
        head = (
            f"POST {URL} HTTP/1.1\r\nHost: x\r\nX-Demo-Session: "
            f"{visitor.headers['X-Demo-Session']}\r\nContent-Length: 100000\r\n"
            "Content-Type: multipart/form-data; boundary=b\r\n\r\n--b\r\nContent-Disposition: "
            f'form-data; name="file"; filename="{SECRET}.csv"\r\n\r\n{SECRET},{SECRET}\n'
        )
        with socket.create_connection(address) as connection:
            connection.sendall(head.encode())
            time.sleep(0.3)  # the server is in the middle of the file
            assert not lines()
        wait_for(lines)
    finally:
        server.should_exit = True
        thread.join(10)
    (record,) = lines()
    line = json.loads(JsonLines().format(record))
    assert (line["level"], line["route"], line["status"]) == ("info", URL, 499)
    assert "error" not in line
    assert not [one for one in caplog.records if one.levelno >= logging.WARNING]
    shown = capfd.readouterr()
    logged = [f"{one.getMessage()} {one.exc_text}" for one in caplog.records]
    for place in (json.dumps(line), *logged, shown.out, shown.err):
        assert SECRET not in place


def test_the_problems_of_a_file(visitor: TestClient) -> None:
    rows = b"date,equity\n2026-01-01,100\nsoon,-5\n2026-01-01,1\n"
    code, details = refused(visitor, rows, EQUITY, 400)
    assert code == "CSV_INVALID"
    assert details == {
        "count": 3,
        "problems": [
            {"code": "INVALID_DATE", "row": 3, "column": "date"},
            {"code": "NOT_POSITIVE", "row": 3, "column": "equity"},
            {"code": "DATE_REPEATED", "row": 4, "column": "date"},
        ],
    }
    many = b"date,equity\n" + b"x,y\n" * 5000
    details = refused(visitor, many, EQUITY, 400)[1]
    assert (details["count"], len(details["problems"])) == (10_000, 100)
    too_many = refused(visitor, many + b"x,y\n", EQUITY, 400)[1]
    assert too_many["problems"] == [{"code": "TOO_MANY_ROWS", "row": None, "column": None}]


def test_who_may_and_how_often(
    visitor: TestClient, owner: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    for client, limit in ((visitor, 5), (owner, 30)):
        client.app.state.limiter = Limiter(lambda: 100.0)  # type: ignore[attr-defined]
        for _ in range(limit):
            answer = client.post(URL, data=EQUITY, files={"file": DAYS})
            assert answer.status_code == 200
        answer = client.post(URL, data=EQUITY, files={"file": DAYS})
        assert answer.json()["error"]["details"]["per_minute"] == limit
        assert answer.status_code == 429
    monkeypatch.setenv("RUN_MODE", "hosted")
    assert refused(visitor, DAYS, EQUITY, 401) == ("UNAUTHENTICATED", {})
    monkeypatch.setenv("RUN_MODE", "local")
    del visitor.headers["X-Demo-Session"]
    assert refused(visitor, DAYS, EQUITY, 400)[0] == "BAD_REQUEST"


def test_nothing_of_the_file_is_kept(
    visitor: TestClient,
    mixed_database: Engine,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    capfd: pytest.CaptureFixture[str],
    tmp_path: Path,
) -> None:
    """A secret in a cell, in the header, in the name of the file and in `columns`.

    Only the symbols come back, to the person who sent them, and only in their own list.
    """
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    real = tempfile.SpooledTemporaryFile.rollover
    written = []
    monkeypatch.setattr(
        tempfile.SpooledTemporaryFile,
        "rollover",
        lambda self: (written.append(1), real(self)),
    )
    for name in ("python_multipart", "python_multipart.multipart"):
        logging.getLogger(name).disabled = False
    caplog.set_level(logging.DEBUG)
    rows = "".join(
        f"{SYMBOL}{n},long,2026-01-{1 + n % 28:02},2026-0{2 + n % 56 // 28}-{1 + n % 28:02},"
        f"1,10,{11 if n % 56 % 3 else 9},0,{UNUSED}\n"
        for n in range(4000)
    ).encode()
    names = b"symbol,side,entry_time,exit_time,quantity,entry_price,exit_price,fees"
    good = names + b"," + SECRET.encode() + b"\n" + rows
    padded = good + b"\n" * 1_500_000  # more than the usual parser keeps in memory
    mapped = json.dumps({"symbol": SECRET})
    answers = [
        send(visitor, content, fields, f"{SECRET}.csv")
        for content, fields in (
            (good, TRADES),
            (padded, TRADES),
            (good.replace(b",long,", f",{SECRET},".encode()), TRADES),
            (good.replace(b",10,", f",{SECRET},".encode()), TRADES),
            (names[7:] + b"\n" + rows, TRADES),
            (f'"{SECRET}'.encode(), TRADES),
            (SECRET.encode() + b"\xff", TRADES),
            (good, TRADES | {"columns": mapped}),
            (good, TRADES | {"columns": json.dumps({SECRET: SECRET})}),
            (good, TRADES | {"columns": json.dumps({"symbol": {SECRET: 1}})}),
            (good, TRADES | {"columns": SECRET}),
            (good, TRADES | {"format": SECRET, "n_tried": SECRET, SECRET: SECRET}),
            (good * 20, TRADES),
        )
    ]
    broken = f'--b\r\nContent-Disposition: form-data; name="{SECRET}\r\n{SECRET}'.encode()
    head = {"Content-Type": f"multipart/form-data; boundary=b; x={SECRET}"}
    answers.append(visitor.post(URL, content=broken, headers=head))

    def in_a_thread(*_: Any, **__: Any) -> Any:
        raise ValueError(SYMBOL)

    with monkeypatch.context() as patch:
        patch.setattr(band, "stationary_bootstrap", in_a_thread)
        answers.append(send(visitor, good, TRADES, f"{SECRET}.csv"))
    monkeypatch.setattr(tradecheck, "_check", lambda *_: 1 / int(SECRET))  # a mistake of ours
    answers.append(send(visitor, good, TRADES, f"{SECRET}.csv"))

    statuses = [answer.status_code for answer in answers]
    assert statuses == [200, 200, 400, 400, 400, 400, 400, 200, *[422] * 4, 413, 422, 500, 500]
    logged = [JsonLines().format(record) for record in caplog.records if "app" in record.name]
    logged += [record.getMessage() for record in caplog.records if "httpx" not in record.name]
    shown = capfd.readouterr()
    with mixed_database.connect() as connection:
        tables = connection.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
        ).scalars()
        stored = [
            row
            for table in tables.all()
            for row in connection.execute(text(f"SELECT t::text FROM {table} t")).scalars()
        ]
    texts = []
    for answer in answers:
        assert answer.headers["Cache-Control"] == "no-store"
        body = answer.json()
        if answer.status_code == 200:
            symbols = body["data"]["trades"].pop("symbol")
            mark = UNUSED if len(texts) == 7 else SYMBOL  # there `columns` chose the other column
            assert len(symbols) == 4000 and all(one.startswith(mark) for one in symbols)
            assert body["data"]["luck"]["band"] is not None
            assert SECRET not in answer.text
        texts.append(json.dumps(body))
    for place in (*texts, *logged, shown.out, shown.err, *stored):
        assert not any(mark in place for mark in (SECRET, SYMBOL, UNUSED))
    assert written == [] and list(tmp_path.rglob("*")) == []
