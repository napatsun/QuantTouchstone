"""The Treasury has no file for a new year in its first days. All values are made up."""

from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx2 as httpx
import pytest
from sqlalchemy import Engine

from pipelines.cli import main
from pipelines.jobs import cli
from pipelines.jobs._runs import Run, one_at_a_time
from pipelines.jobs.official import ingest_rates
from pipelines.providers import usdthb
from pipelines.providers._http import Get, SourceError, make_get
from pipelines.providers.alpaca import SPLIT, Alpaca, StoppedError
from pipelines.tests.fake_alpaca import KEYS, Fake
from pipelines.tests.test_daily import fake as fake
from pipelines.tests.test_daily import net as net
from pipelines.tests.test_daily import ready as ready
from pipelines.tests.test_ingest import query, runs
from pipelines.tests.test_official_sources import ecb, fed, treasury
from pipelines.tests.test_press import ask
from pipelines.tests.test_schedule import Timer, at

# The day on which the rate of the first business day is expected, from 12:00 in Bangkok.
EXPECTED_ON = {2027: date(2027, 1, 5), 2028: date(2028, 1, 4), 2029: date(2029, 1, 3)}
NEW_YEAR = at(8, 11, date(2027, 1, 1))

type Content = bytes | int | Exception


class Treasury:
    """Its files, behind the real client. A year without one answers 404."""

    def __init__(self, files: dict[int, Content]) -> None:
        self.files = files
        self.asked: list[int] = []

    def answer(self, request: httpx.Request) -> httpx.Response:
        year = int(request.url.params["field_tdr_date_value"])
        self.asked.append(year)
        content = self.files.get(year, 404)
        if isinstance(content, Exception):
            raise content
        if isinstance(content, int):
            return httpx.Response(content, text="secret")
        return httpx.Response(200, content=content)

    @property
    def get(self) -> Get:
        return make_get(httpx.MockTransport(self.answer), lambda _: None)


def file(year: int, *days: str) -> bytes:
    return treasury(*((f"{year}-{day}", "4") for day in days or ("01-05", "12-30")))


def store(engine: Engine, *days: date) -> None:
    with engine.begin() as connection:
        for day in days:
            connection.exec_driver_sql(
                "INSERT INTO rates_daily VALUES ('UST13W', %s, 0.03, 'us_treasury')", (day,)
            )


def ingest(engine: Engine, source: Treasury, now: datetime) -> Run:
    source.asked.clear()
    with one_at_a_time(engine) as connection:
        return ingest_rates(connection, source.get, now)


def rates(engine: Engine) -> dict[str, float]:
    rows = query(engine, "SELECT date::text, value FROM rates_daily ORDER BY date")
    return {row[0]: row[1] for row in rows}


# --- when the file may be missing


@pytest.mark.parametrize("year", EXPECTED_ON)
def test_before_the_first_day_is_expected(database: Engine, year: int) -> None:
    store(database, date(year - 1, 12, 23))
    source = Treasury({year - 1: file(year - 1)})
    line = at(12, 0, EXPECTED_ON[year])
    first = date(year, 1, 1)
    for now in (at(8, 11, first), at(20, 11, first), line - timedelta(seconds=1)):
        for moment in (now, now.astimezone(UTC)):
            run = ingest(database, source, moment)
            assert (run.status, run.error, run.received) == ("succeeded", None, 2)
            assert run.data_through == date(year - 1, 12, 30)
            assert source.asked == [year - 1, year]  # every time, it may come early
    assert {row[2:] for row in runs(database)} == {("succeeded", None, 2, None)}


@pytest.mark.parametrize("year", EXPECTED_ON)
def test_from_then_on_it_is_a_problem_and_the_old_year_is_kept(database: Engine, year: int) -> None:
    store(database, date(year - 1, 12, 23))
    source = Treasury({year - 1: file(year - 1)})
    line = at(12, 0, EXPECTED_ON[year])
    for now in (line, line + timedelta(hours=8)):
        run = ingest(database, source, now)
        assert (run.status, run.error, run.received) == ("partial", f"{year}: status 404", 2)
        assert run.data_through == date(year - 1, 12, 30)
        assert runs(database)[-1][2:] == ("partial", None, 2, f"{year}: status 404")
    assert rates(database) == {
        f"{year - 1}-01-05": 0.04,
        f"{year - 1}-12-23": 0.03,
        f"{year - 1}-12-30": 0.04,
    }


def test_the_year_in_utc_and_in_new_york(database: Engine) -> None:
    """At 07:00 in Bangkok the new year begins in UTC. In New York it is still 31 December."""
    store(database, date(2026, 12, 23))
    source = Treasury({2026: file(2026)})
    midnight = at(7, 0, date(2027, 1, 1))
    assert ingest(database, source, midnight - timedelta(seconds=1)).status == "succeeded"
    assert source.asked == [2026]
    for now in (midnight, at(11, 59, date(2027, 1, 1)), at(12, 0, date(2027, 1, 1))):
        assert ingest(database, source, now).status == "succeeded"
        assert source.asked == [2026, 2027]


# --- what stays a problem


@pytest.mark.parametrize(
    ("content", "problem"),
    [
        (403, "status 403"),
        (410, "status 410"),
        (429, "status 429"),
        (500, "status 500"),
        (503, "status 503"),
        (b"<html>", "not the expected content"),
        (b"status 404", "not the expected content"),
        (httpx.ReadTimeout("x"), "timeout"),
        (httpx.ConnectError("404"), "no connection (ConnectError)"),
    ],
)
def test_other_problems_of_the_new_file(database: Engine, content: Content, problem: str) -> None:
    store(database, date(2026, 12, 23))
    run = ingest(database, Treasury({2026: file(2026), 2027: content}), NEW_YEAR)
    assert (run.status, run.error, run.received) == ("partial", f"2027: {problem}", 2)
    assert "2026-12-30" in rates(database)


def test_a_missing_file_of_another_year(database: Engine) -> None:
    files: dict[int, Content] = {year: file(year) for year in range(2002, 2027) if year != 2010}
    source = Treasury(files)
    run = ingest(database, source, NEW_YEAR)
    assert (run.status, run.received, run.error) == ("partial", 16, "2010: status 404")
    assert source.asked[-1] == 2010


@pytest.mark.parametrize(
    ("old", "problem"),
    [(404, "2026: status 404"), (500, "2026: status 500"), (treasury(), "2027: status 404")],
)
def test_the_year_before_was_not_read(database: Engine, old: Content, problem: str) -> None:
    """An answer without any day does not count as read."""
    store(database, date(2026, 12, 23))
    run = ingest(database, Treasury({2026: old}), NEW_YEAR)
    assert (run.status, run.error, run.data_through) == ("failed", problem, None)
    assert rates(database) == {"2026-12-23": 0.03}


def test_days_of_an_older_year_are_not_enough(database: Engine) -> None:
    files: dict[int, Content] = {year: file(year) for year in range(2002, 2026)}
    run = ingest(database, Treasury(files | {2026: treasury()}), NEW_YEAR)
    assert (run.status, run.received, run.error) == ("partial", 48, "2027: status 404")


def test_later_in_the_year(database: Engine) -> None:
    store(database, date(2027, 1, 15))
    source = Treasury({2026: file(2026)})
    run = ingest(database, source, at(8, 11, date(2027, 1, 20)))
    assert (run.status, run.error, source.asked) == ("failed", "2027: status 404", [2027])


# --- the first run, and the days after


def test_the_first_run_on_new_years_day(database: Engine) -> None:
    source = Treasury({year: file(year) for year in range(2002, 2027)})
    run = ingest(database, source, NEW_YEAR)
    assert (run.status, run.error, run.received) == ("succeeded", None, 50)
    assert run.data_through == date(2026, 12, 30)
    assert source.asked == list(range(2002, 2028))
    assert len(rates(database)) == 50


def test_the_new_file_is_there_without_a_day(database: Engine) -> None:
    store(database, date(2026, 12, 23))
    run = ingest(database, Treasury({2026: file(2026), 2027: treasury()}), NEW_YEAR)
    assert (run.status, run.error, run.data_through) == ("succeeded", None, date(2026, 12, 30))


@pytest.mark.parametrize("late", [False, True])
def test_the_file_comes_and_the_next_run_goes_on(database: Engine, late: bool) -> None:
    store(database, date(2026, 12, 23))
    source = Treasury({2026: file(2026, "12-23", "12-30", "12-31")})
    assert ingest(database, source, NEW_YEAR).status == "succeeded"
    old = rates(database)
    assert list(old) == ["2026-12-23", "2026-12-30", "2026-12-31"]
    if late:
        assert ingest(database, source, at(12, 11, date(2027, 1, 5))).status == "partial"
        assert rates(database) == old

    source.files[2027] = file(2027, "01-04")
    for _ in range(2):  # the same again changes nothing
        run = ingest(database, source, at(20, 11, date(2027, 1, 5)))
        assert source.asked == [2026, 2027]
        assert (run.status, run.error, run.data_through) == ("succeeded", None, date(2027, 1, 4))
        assert rates(database) == old | {"2027-01-04": 0.04}


# --- the number in the error


def _public(answer: Callable[[httpx.Request], httpx.Response]) -> None:
    make_get(httpx.MockTransport(answer), lambda _: None)("https://example.invalid/")


def _alpaca(answer: Callable[[httpx.Request], httpx.Response]) -> None:
    source = Alpaca(KEYS, transport=httpx.MockTransport(answer), sleep=lambda _: None)
    source.stock_bars(["AA"], date(2026, 12, 1), date(2026, 12, 2), SPLIT)


@pytest.mark.parametrize("ask_source", [_public, _alpaca])
@pytest.mark.parametrize("status", [302, 401, 403, 404, 429, 500])
def test_an_error_has_the_status_as_a_number(ask_source: Callable[..., None], status: int) -> None:
    with pytest.raises(SourceError) as error:
        ask_source(lambda _: httpx.Response(status))
    assert (error.value.status, str(error.value)) == (status, f"status {status}")
    stops = ask_source is _alpaca and status in (401, 403, 429)
    assert type(error.value) is (StoppedError if stops else SourceError)


@pytest.mark.parametrize("ask_source", [_public, _alpaca])
def test_an_error_without_an_answer_has_no_status(ask_source: Callable[..., None]) -> None:
    def answer(_: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("404")

    with pytest.raises(SourceError) as error:
        ask_source(answer)
    assert (error.value.status, str(error.value)) == (None, "timeout")


# --- update now


@pytest.mark.parametrize("hour", [8, 20])
def test_update_now_on_new_years_day(
    ready: Engine, fake: Fake, monkeypatch: pytest.MonkeyPatch, hour: int
) -> None:
    """The real `qts daily` with made-up sources, and what the owner is told."""
    now = at(hour, 30, date(2027, 1, 1))
    fake.now = now.astimezone(UTC)
    source = Treasury({year: file(year, "12-30", "12-31") for year in range(2002, 2027)})
    others = {
        usdthb.ECB_URL: ecb(("2026-12-31", "1.25", "40")),
        usdthb.FED_URL: fed(("24-DEC-26", "31")),
    }

    def get(url: str) -> bytes:
        return others[url] if url in others else source.get(url)

    monkeypatch.setattr(cli, "make_get", lambda: get)
    timer = Timer(ready)
    timer.now = now
    timer.run("weekly")  # was done today, so only `qts daily` has to run
    timer.ran.clear()

    def run(name: str) -> int:
        timer.ran.append(name)
        code = main([name, "--scheduled"])
        with ready.begin() as connection:  # the database has the real clock
            connection.exec_driver_sql("UPDATE ingest_runs SET finished_at = %s", (now,))
        return code

    timer.world = replace(timer.world, run=run)
    found = ask(timer)
    status: list[Any] = [row[2:] for row in runs(ready) if row[0] == "rates"]
    assert status == [("succeeded", None, 50, None)]
    assert source.asked[-1] == 2027
    assert (found.result, found.missing_sources, found.retry_at) == ("updated", 0, None)
    assert ask(timer).result == "complete"
    assert timer.ran == ["daily"]
