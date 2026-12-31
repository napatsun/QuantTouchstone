"""Our list of the S&P 500 against Wikipedia. Every company is made up, nothing uses the network."""

import re
import sys
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any

import httpx2 as httpx
import pytest
from sqlalchemy import Engine

from pipelines.cli import main
from pipelines.jobs import cli
from pipelines.jobs._runs import JobError, one_at_a_time
from pipelines.jobs.index_check import Check, check_index
from pipelines.providers import wikipedia
from pipelines.providers._http import Get, SourceError
from pipelines.schedule import run as timer
from pipelines.tests.fake_wikipedia import (
    COMPANIES,
    HEAD,
    REVISION,
    Row,
    answer,
    fake_get,
    page,
    row,
)
from pipelines.tests.test_ingest import HEADER, query, runs

TODAY = date(2026, 12, 25)
SYMBOLS = re.compile(r"\b(NEWCO|OLDCO|QQ\.A|QQ\.B|[QXZJKVWY]{3})\b")


def respond(content: bytes, status: int = 200) -> Get:
    return fake_get(lambda _: httpx.Response(status, content=content))


def problem(get: Get) -> str:
    with pytest.raises(SourceError) as error:
        wikipedia.read(get)
    assert not SYMBOLS.search(str(error.value))
    return str(error.value)


# --- the source


def test_one_request_that_says_who_we_are() -> None:
    asked: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        return httpx.Response(200, content=answer(page()))

    table = wikipedia.read(fake_get(handler))
    assert len(table.companies) == 503
    assert table.companies["QQ.B"] == wikipedia.Company("QQ.B", "Made-up QQ.B", "Energy")
    assert table.link == f"https://en.wikipedia.org/w/index.php?oldid={REVISION}"
    (request,) = asked
    assert (request.url.host, request.url.path) == ("en.wikipedia.org", "/w/api.php")
    assert request.url.params["page"] == "List_of_S&P_500_companies"
    agent = request.headers["User-Agent"]
    assert "QuantTouchstone" in agent
    assert "https://github.com/napatsun/QuantTouchstone" in agent
    assert "@" not in agent


@pytest.mark.parametrize("status", [302, 403, 429, 500, 503])
def test_no_second_try(status: int, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("time.sleep", lambda _: pytest.fail("it waits for another try"))
    asked = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        return httpx.Response(status, headers={"Location": "https://example.invalid/"})

    assert problem(fake_get(handler)) == f"status {status}"
    assert len(asked) == 1


def test_timeout_and_no_connection() -> None:
    def slow(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("x")

    def closed(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("x")

    assert problem(fake_get(slow)) == "timeout"
    assert problem(fake_get(closed)) == "no connection (ConnectError)"


def test_an_answer_that_is_too_large() -> None:
    assert "more than 5,000,000 bytes" in problem(respond(b" " * 5_000_001))


@pytest.mark.parametrize(
    "content",
    [
        b"",
        b"<html>an error page</html>",
        answer(page())[:-20],
        b"\xff\xfe\x00",
        b"[]",
        b"null",
        b'{"error": {"code": "ratelimited"}}',
        b'{"parse": {"text": "x"}}',
        b'{"parse": []}',
        answer(page(), None),
        answer(page(), 0),
        answer(page(), revision=True),
        answer(""),
    ],
)
def test_other_content(content: bytes) -> None:
    assert problem(respond(content))


def _head(old: str, new: str) -> Row:
    return tuple(new if name == old else name for name in HEAD)


@pytest.mark.parametrize(
    ("html", "words"),
    [
        (page(head=_head("Symbol", "Ticker")), "other columns"),
        (page(head=_head("GICS Sector", "Sector")), "other columns"),
        (page(head=_head("CIK", "Symbol")), "other columns"),  # which one is it?
        (page(head=HEAD[:-1]), "another number of cells"),
        (page([*COMPANIES[1:], COMPANIES[0][:-1]]), "another number of cells"),
        (page().replace("<td>", '<td rowspan="2">', 9), "another number of cells"),
        (page().replace("Made-up QQ.A", "<table></table>"), "another number of cells"),
        (page().replace('id="constituents"', 'id="members"'), "not found"),
        (page() + page(), "not found"),
        (page(COMPANIES[:494]), "494 rows"),
        (page([*COMPANIES, *(row(f"N{chr(65 + n)}") for n in range(8))]), "511 rows"),
        (page([]), "0 rows"),
        (page([*COMPANIES[1:], row("")]), "empty or a wrong cell"),
        (page([*COMPANIES[1:], row("NOT A SYMBOL")]), "empty or a wrong cell"),
        (page([*COMPANIES[1:], row("NEWCO", " ")]), "empty or a wrong cell"),
        (page([*COMPANIES, COMPANIES[5]]), "same symbol twice"),
        (page([*COMPANIES, row("QQ-B")]), "same symbol twice"),  # only another spelling
    ],
)
def test_a_table_that_cannot_be_believed(html: str, words: str) -> None:
    assert words in problem(respond(answer(html)))


def test_what_may_change_in_the_table() -> None:
    """Columns that we do not use, their order, links and footnotes."""
    head = ("GICS Sector", "Founded", "Security", "Symbol")
    rows = [
        (one[2], "1999", f"<a href='/x'>{one[1]}</a> &amp;<br>Co<sup>[1]</sup>", one[0])
        for one in COMPANIES
    ]
    found = wikipedia.read(respond(answer(page(rows, head)))).companies
    assert found["QQ.A"] == wikipedia.Company("QQ.A", "Made-up QQ.A & Co", "Energy")


@pytest.mark.parametrize("symbol", ["BRK.B", "BRK-B", "BRK/B", " brk.b "])
def test_one_spelling_of_a_class(symbol: str) -> None:
    assert wikipedia.spell(symbol) == "BRK.B"


# --- the check


def ours(path: Path, *more: str, without: int = 0) -> Path:
    """A file of ours like the made-up page, with other rows at the end."""
    same = [f"{one[0]},{one[1]},{one[2]},2020-01-01,,x,2026-12-22" for one in COMPANIES[without:]]
    path.write_text("\n".join([HEADER, *same, *(f"{line},x,2026-12-22" for line in more)]) + "\n")
    return path


type Compare = Callable[..., Check]


@pytest.fixture
def compare(database: Engine, tmp_path: Path) -> Compare:
    def work(*more: str, rows: Any = COMPANIES, without: int = 0) -> Check:
        file = ours(tmp_path / "sp500.csv", *more, without=without)
        before = file.read_bytes()
        try:
            with one_at_a_time(database) as connection:
                return check_index(connection, respond(answer(page(rows))), file, TODAY)
        finally:
            assert file.read_bytes() == before
            assert query(database, "SELECT * FROM universe_members") == []
            assert query(database, "SELECT * FROM instruments") == []

    return work


def test_the_same_lists(compare: Compare, database: Engine) -> None:
    check = compare("OLDCO,Old,Energy,2019-01-01,2026-12-24")  # it left yesterday
    assert check.summary() == "the lists are the same, 503 symbols"
    assert runs(database) == [("index_check", "wikipedia", "succeeded", 503, 503, None)]


def test_a_member_on_its_last_and_on_its_first_day(compare: Compare) -> None:
    rows = [*COMPANIES, row("OLDCO"), row("NEWCO")]
    check = compare(
        "OLDCO,Old,Energy,2019-01-01,2026-12-25", "NEWCO,New,Energy,2026-12-25,", rows=rows
    )
    assert not check.only_there
    assert not check.only_here


def test_a_difference_is_not_a_failure(compare: Compare, database: Engine) -> None:
    check = compare("OLDCO,Old,Energy,2019-01-01,", rows=[*COMPANIES, row("NEWCO")])
    assert [one.symbol for one in check.only_there] == ["NEWCO"]
    assert [one.symbol for one in check.only_here] == ["OLDCO"]
    assert check.summary() == "the lists differ: 1 only in Wikipedia, 1 only in our file"
    # 505 symbols in one of the lists, 503 in both: they differ by 2
    assert runs(database) == [("index_check", "wikipedia", "succeeded", 505, 503, None)]


def test_classes_in_another_spelling_are_the_same(compare: Compare) -> None:
    rows = [row(one[0].replace(".", "-"), one[1]) for one in COMPANIES]
    assert compare(rows=rows).summary() == "the lists are the same, 503 symbols"


def test_one_class_that_left(compare: Compare) -> None:
    check = compare(rows=COMPANIES[1:])
    assert [one.symbol for one in check.only_here] == ["QQ.A"]


@pytest.mark.parametrize("side", ["there", "here"])
def test_too_many_differences(compare: Compare, database: Engine, side: str) -> None:
    def work(count: int) -> Check:
        if side == "there":
            return compare(without=count)
        more = [f"N{chr(65 + n)},New,Energy,2020-01-01," for n in range(count)]
        return compare(*more)

    assert work(20).run.status == "succeeded"
    with pytest.raises(SourceError, match="too many differences"):
        work(21)
    last = runs(database)[-1]
    assert last[:5] == ("index_check", "wikipedia", "failed", None, 0)
    assert not SYMBOLS.search(last[5])


@pytest.mark.parametrize(
    "line", ["OLDCO,,Energy,2020-01-01,", "QQ.A,A,Energy,2021-01-01,", "QQ-B,B,Energy,2020-01-01,"]
)
def test_a_wrong_file_of_ours_has_no_symbol_in_the_error(
    compare: Compare, database: Engine, line: str
) -> None:
    with pytest.raises(JobError, match=r"sp500\.csv"):
        compare(line)
    ((*_, status, _, _, error),) = runs(database)
    assert status == "failed"
    assert not SYMBOLS.search(error)
    assert "QQ-B" not in error


# --- the commands


class Site:
    """Wikipedia, as the commands see it."""

    def __init__(self) -> None:
        self.rows: list[Row] = [*COMPANIES, row("NEWCO", "New & Co")]
        self.status = 200

    def get(self) -> Get:
        html = page([(one[0], one[1].replace("&", "&amp;"), *one[2:]) for one in self.rows])
        return respond(answer(html), self.status)


@pytest.fixture
def site(database: Engine, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Site:
    """`qts` with files of ours that have OLDCO, and a Wikipedia that has NEWCO."""
    found = Site()
    ours(tmp_path / "sp500.csv", "OLDCO,Old,Energy,2019-01-01,")
    for name in ("assets.csv", "sec_share_approvals.csv"):
        (tmp_path / name).write_bytes((cli.REFERENCE / name).read_bytes())
    monkeypatch.setenv("DATABASE_URL", "postgresql://nobody@example.invalid/x")
    monkeypatch.delenv("SEC_CONTACT_EMAIL", raising=False)
    monkeypatch.setattr(cli, "REFERENCE", tmp_path)
    monkeypatch.setattr(cli, "get_engine", lambda: database)
    monkeypatch.setattr(cli, "_today", lambda: TODAY)
    monkeypatch.setattr(wikipedia, "make_get", found.get)
    return found


def test_the_command_shows_symbols_the_version_and_the_license(
    site: Site, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    before = (tmp_path / "sp500.csv").read_bytes()
    site.rows[0] = row("QQ.A", "Another name", "Utilities")
    assert main(["index", "check"]) == 0
    shown = capsys.readouterr().out
    assert "index check: SUCCEEDED: the lists differ: 1 only in Wikipedia, 1 only in our" in shown
    assert "only in Wikipedia:\n  NEWCO: New & Co (Energy)\n" in shown
    assert "only in data/reference/sp500.csv:\n  OLDCO: Old (Energy)\n" in shown
    assert "Either list can be the one that is updated later" in shown
    assert 'QQ.A: "Made-up QQ.A" in our file, "Another name" in Wikipedia' in shown
    assert 'QQ.A: "Energy" in our file, "Utilities" in Wikipedia' in shown
    assert f"https://en.wikipedia.org/w/index.php?oldid={REVISION}" in shown
    assert "CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)" in shown
    assert (tmp_path / "sp500.csv").read_bytes() == before


def test_a_member_that_our_file_has_from_a_later_day(
    site: Site, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    ours(tmp_path / "sp500.csv", "NEWCO,New,Energy,2026-12-28,")
    assert main(["index", "check"]) == 0
    assert "NEWCO: New & Co (Energy), in our file from 2026-12-28" in capsys.readouterr().out


def test_the_command_fails(site: Site, capsys: pytest.CaptureFixture[str]) -> None:
    site.status = 403
    assert main(["index", "check"]) == 1
    assert capsys.readouterr().out == "index check: FAILED: status 403\n"


@pytest.mark.parametrize("status", [200, 429])
def test_weekly_goes_on_and_the_log_has_no_symbol(
    site: Site,
    status: int,
    database: Engine,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    site.status = status
    before = (tmp_path / "sp500.csv").read_bytes()
    assert main(["weekly", "--scheduled"]) == (0 if status == 200 else 1)
    captured = capsys.readouterr()
    assert not SYMBOLS.search(captured.out + captured.err)
    assert [one[:3] for one in runs(database)] == [
        ("reference", "wikipedia", "succeeded"),
        ("index_check", "wikipedia", "succeeded" if status == 200 else "failed"),
        ("reference", "manual", "succeeded"),
        ("approvals", "manual", "succeeded"),
    ]
    assert "sec: SKIPPED" in captured.out  # the last step was reached
    assert not SYMBOLS.search(str(runs(database)))
    assert (tmp_path / "sp500.csv").read_bytes() == before

    # The timer writes exactly this output to its log.
    lines: list[str] = []
    command = [sys.executable, "-c", f"print({captured.out!r}, end='')"]
    timer.run_command(command, {}, tmp_path, 60, lines.append)
    assert lines == captured.out.splitlines()  # nothing is left out
    result = (
        "SUCCEEDED: the lists differ: 1 only in Wikipedia, 1 only in our file"
        if status == 200
        else "FAILED: status 429"
    )
    assert f"index check: {result}" in lines


def test_the_symbols_of_the_command_never_come_into_the_log(
    site: Site, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["index", "check"])
    shown = capsys.readouterr().out
    assert SYMBOLS.search(shown)
    lines: list[str] = []
    command = [sys.executable, "-c", f"print({shown!r}, end='')"]
    timer.run_command(command, {}, tmp_path, 60, lines.append)
    assert not SYMBOLS.search("\n".join(lines))
