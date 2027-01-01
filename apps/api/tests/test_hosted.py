"""`hosted` has no data of Alpaca or Finnhub, for the owner neither (spec 05, section 1).

The rows are made in `local`, as if somebody had copied that database to the server.
"""

from collections.abc import Callable, Iterator
from typing import Any
from uuid import UUID, uuid4

import pytest
from app.db import read, rights
from app.db.jobs import AuditResult, CheckResult, DemoWriter, OwnerWriter, RunResult
from app.db.read import FILTERS, Reader
from app.db.research import Family, ledger
from app.db.rights import ForbiddenSourceError
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from apps.api.tests.lab import (
    MANY,
    ONE,
    SESSION,
    V1,
    ask,
    change,
    drain,
    error,
    name_source,
    number,
    searchable,
    sizes,
)
from apps.api.tests.test_access import Ids, everything, lab, marks_in, new_run, send

FORBIDDEN = ("alpaca", "finnhub", "alternative_me", "mystery", "")
# In rows of a forbidden source. The names of the instruments are from Wikipedia.
VALUES = ("777007", "123450", "hiddenreal family", "hiddenreal idea", "hiddenreal 1")


@pytest.fixture
def his(long_market: Engine, owner: TestClient, monkeypatch: pytest.MonkeyPatch) -> Ids:
    """Everything that the owner made in `local`. From here on the same API is `hosted`."""
    found = lab(owner, number(owner, "ZQLONG"))
    change(
        long_market,
        "INSERT INTO ingest_runs (job, provider, status, data_through, error, finished_at) "
        "VALUES ('rates', 'us_treasury', 'partial', '2026-03-31', 'SHOWN', now())",
    )
    monkeypatch.setenv("RUN_MODE", "hosted")
    return found


def test_no_route_shows_a_forbidden_source(
    long_market: Engine, owner: TestClient, his: Ids
) -> None:
    others = [number(owner, name) for name in ("ZQA", "ZQFUND", "ZQCOIN")]
    everybody = [his, *(Ids(one, his.family_id, his.run_id) for one in others)]

    def answers() -> Iterator[tuple[str, Any]]:
        for name, suffix, body in everything():
            if name.endswith("/hide"):
                continue  # below: it would change the family
            for ids in everybody:
                yield name, send(owner, name, suffix, body, ids)

    kept = tuple(one for one in (*ONE, *MANY) if one != "instruments")
    for source in FORBIDDEN:
        name_source(long_market, source, kept)
        before = sizes(long_market)
        for name, answer in answers():
            shown = searchable(answer).lower()
            assert not [one for one in VALUES if one in shown], (source, name)
            assert not source or f'"{source}"' not in shown, (source, name)
            assert "unknown" not in shown and answer.status_code != 500, (source, name)
            if name == f"GET {V1}/audits" and answer.status_code == 200:
                # The list of every family names no run, so it is empty and not a 404.
                assert answer.json()["data"]["items"] == [], source
            elif (
                "/backtests" in name
                or "/audits" in name
                or "/jobs" in name
                or "/montecarlo/{" in name
            ):
                assert answer.status_code == 404, (source, name)
        after = sizes(long_market)
        after["strategy_families"] -= len(everybody)  # a new hypothesis has no data in it
        assert after == before

    # An allowed source is shown by the same requests, so the test above can fail.
    name_source(long_market, "sec_edgar", kept)
    seen = {
        name for name, answer in answers() if any(v in searchable(answer).lower() for v in VALUES)
    }
    assert {name.split(f"{V1}/")[1].split("/")[0] for name in seen} >= {
        *("markets", "instruments", "families"),
    }
    assert ask(owner, "GET", f"/backtests/{his.run_id}")["meta"]["sources"] == [
        "sec_edgar",
        "wikipedia",
    ]


def test_an_instrument_of_a_forbidden_source(
    long_market: Engine, owner: TestClient, his: Ids
) -> None:
    ids = [his.instrument_id, number(owner, "ZQA")]
    for source in FORBIDDEN:
        name_source(long_market, "sec_edgar")
        name_source(long_market, source, ("instruments",))
        assert ask(owner, "GET", "/instruments/search?q=zq")["data"]["items"] == []
        for one in ids:
            error(owner, "GET", f"/instruments/{one}", 404)
        error(owner, "GET", "/markets/heatmap", 404)
        error(owner, "GET", f"/backtests/{his.run_id}", 404)
        assert ask(owner, "GET", "/families")["data"]["items"] == []


@pytest.mark.parametrize("table", FILTERS)
def test_each_table_goes_by_its_source(long_market: Engine, his: Ids, table: str) -> None:
    def count() -> int:
        with long_market.connect() as connection:
            rows = Reader(connection, is_demo=False).all(f"SELECT count(*) AS n FROM {table}")
            return int(rows[0]["n"])

    name_source(long_market, "sec_edgar")
    assert count() > 0
    for source in FORBIDDEN:
        name_source(long_market, source)
        assert count() == 0, source


def test_every_table_has_a_rule() -> None:
    assert rights.RULES.keys() == FILTERS.keys()  # without one, nothing of it is shown


FAMILY = f"{V1}/families"
# One row of a forbidden source. Everything else of the family is allowed.
CHANGES = {
    "run": "UPDATE backtest_runs SET sources = '{sec_edgar,alpaca}'",
    "audit": "UPDATE jobs SET sources = '{finnhub}' WHERE kind = 'audit'",
    "audit without a job": "DELETE FROM jobs WHERE kind = 'audit'",
    "sensitivity": "UPDATE jobs SET sources = '{}' WHERE kind = 'sensitivity'",
    "simulation": "UPDATE jobs SET sources = '{mystery}' WHERE kind = 'bootstrap'",
    "job that waits": "INSERT INTO jobs (kind, scope, status, request, sources) SELECT 'backtest', "
    "'owner', 'queued', jsonb_build_object('family_id', id::text), '{alpaca}' "
    "FROM strategy_families",
    "job of the run": "INSERT INTO jobs (kind, scope, status, request, sources) SELECT 'audit', "
    "'owner', 'failed', jsonb_build_object('run_id', id::text), '{alpaca}' FROM backtest_runs",
    "trial of another run": """
        WITH other AS (INSERT INTO strategy_families (name, hypothesis) VALUES ('o', 'o')
          RETURNING id),
        copy AS (INSERT INTO backtest_runs (family_id, strategy, instrument_ids, params, config,
            seed, code_version, data_hash, metrics, sources)
          SELECT other.id, strategy, instrument_ids, params, config, seed, code_version, data_hash,
            metrics, '{alpaca}' FROM backtest_runs, other RETURNING id)
        INSERT INTO trials (family_id, run_id, config, config_hash, data_hash, code_version, n_obs)
          SELECT t.family_id, copy.id, t.config, t.config_hash, 'x', 'x', 1
          FROM trials t, copy LIMIT 1""",
}


@pytest.mark.parametrize("case", CHANGES)
def test_one_forbidden_row_hides_the_family(
    long_market: Engine, owner: TestClient, his: Ids, case: str
) -> None:
    """Else its N would be smaller than it is."""
    name_source(long_market, "sec_edgar")
    listed = ask(owner, "GET", "/families")["data"]["items"]
    assert [one["id"] for one in listed] == [his.family_id] and listed[0]["n_trials"] == 1
    found = Family(UUID(his.family_id), "", "", 0, False, listed[0]["created_at"], None)
    with long_market.connect() as connection:
        reader = Reader(connection, is_demo=False)
        assert ledger(reader, found).configs()

    change(long_market, CHANGES[case].replace(":", "\\:"))
    before = sizes(long_market)
    assert ask(owner, "GET", "/families")["data"]["items"] == []
    with long_market.connect() as connection, pytest.raises(LookupError):
        ledger(Reader(connection, is_demo=False), found)
    for name, suffix, body in everything():
        about_it = any(part in name + suffix for part in ("family_id", "run_id", "{audit", "{job"))
        if about_it or body in (new_run,):
            assert send(owner, name, suffix, body, his).status_code == 404, name
    row = "SELECT external_trials, is_hidden FROM strategy_families WHERE id = :id"
    with long_market.connect() as connection:
        assert tuple(connection.execute(text(row), {"id": his.family_id}).one()) == (0, False)
    assert sizes(long_market) == before


def test_a_forbidden_job_is_not_cancelled(long_market: Engine, owner: TestClient, his: Ids) -> None:
    name_source(long_market, "sec_edgar")
    add = (
        "INSERT INTO jobs (id, kind, scope, status, request, sources) "
        "VALUES (:id, 'price', 'owner', 'queued', "
        "jsonb_build_object('instrument_id', CAST(:instrument AS integer)), :sources)"
    )
    for sources, status in ((["alpaca"], 404), ([], 404), (["sec_edgar"], 200)):
        job = uuid4()
        change(long_market, add, id=job, instrument=his.instrument_id, sources=sources)
        ask(owner, "DELETE", f"/jobs/{job}", status)
        with long_market.connect() as connection:
            query = text("SELECT status FROM jobs WHERE id = :id")
            now = connection.execute(query, {"id": job}).scalar_one()
        assert now == ("cancelled" if status == 200 else "queued")


def test_the_worker_stores_nothing_from_a_forbidden_source(
    long_market: Engine, owner: TestClient, his: Ids, caplog: pytest.LogCaptureFixture
) -> None:
    """A job that waited in `local`, for each kind."""
    change(
        long_market,
        "INSERT INTO jobs (kind, scope, status, request, sources) "
        "SELECT kind, scope, 'queued', request, sources FROM jobs",
    )
    before = sizes(long_market)
    drain(owner)
    assert sizes(long_market) == before
    with long_market.connect() as connection:
        query = "SELECT status, result FROM jobs WHERE status = 'failed'"
        rows = connection.execute(text(query)).all()
    assert len(rows) == 6 and not any(row.result for row in rows)
    assert marks_in(str([vars(one) for one in caplog.records])) == set()


# --- the second look


def test_a_forgotten_filter_does_not_reach_an_answer(
    long_market: Engine,
    owner: TestClient,
    his: Ids,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(read, "SCOPED_HOSTED", read.SCOPED)
    change(long_market, "UPDATE instruments SET sources = '{alpaca}' WHERE NOT is_demo")
    before = sizes(long_market)
    caplog.clear()
    stopped = set()
    for name, suffix, body in everything():
        if "/families" in name or name.startswith("DELETE"):
            continue  # they name no source, or are stopped by the writer: tested above
        answer = send(owner, name, suffix, body, his)
        if answer.status_code == 500:
            stopped.add(name)
            assert answer.json()["error"]["code"] == "INTERNAL"
            assert marks_in(searchable(answer)) == set()
        else:
            assert not [one for one in VALUES if one in searchable(answer).lower()], name
    assert {name.split(f"{V1}/")[1].split("/")[0] for name in stopped} >= {
        *("markets", "instruments", "backtests", "audits", "montecarlo", "jobs"),
    }
    assert sizes(long_market) == before
    assert marks_in(str([vars(one) for one in caplog.records])) == set()


def test_the_writers_look_before_they_write(
    long_market: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    his, visitor = OwnerWriter(long_market), DemoWriter(long_market, SESSION)
    monkeypatch.setenv("RUN_MODE", "hosted")
    before = sizes(long_market)
    some_id = uuid4()

    def results(sources: tuple[str, ...]) -> Iterator[Any]:
        yield RunResult({"family_id": some_id, "sources": list(sources)}, ())
        yield AuditResult(some_id, {"run_id": some_id}, (), sources)
        yield CheckResult({"value": 777007}, sources)

    commands: list[Callable[[], Any]] = []
    for writer, wrong in (
        (his, [("alpaca",), ("sec_edgar", "finnhub"), ("mystery",), ()]),
        (visitor, [("alpaca",), ("synthetic", "sec_edgar"), ()]),
    ):
        for sources in wrong:
            commands.append(lambda w=writer, s=sources: w.add_job(None, "price", {}, s))
            for result in results(sources):
                commands.append(lambda w=writer, r=result: w.save(some_id, r))
    commands.append(lambda: his.start_job(some_id, "backtest", {}, ("alpaca",)))
    for command in commands:
        with pytest.raises(ForbiddenSourceError) as stopped:
            command()
        assert "777007" not in str(stopped.value) and "alpaca" not in str(stopped.value)
    assert sizes(long_market) == before


# --- the state of the sources


def test_the_status_names_only_allowed_sources(
    owner: TestClient, visitor: TestClient, his: Ids
) -> None:
    answer = ask(owner, "GET", "/status/data")
    named = {one["provider"] for one in answer["data"]["sources"]}
    assert named == set(rights.ALLOWED)
    assert {one["job"] for one in answer["data"]["sources"]}.isdisjoint(
        {"prices", "btc", "valuations", "indicators"}
    )
    assert next(one["error"] for one in answer["data"]["sources"] if one["job"] == "rates")
    assert answer["data"]["dividend_gaps"] == []
    assert set(answer["meta"]["sources"]) == set(rights.ALLOWED)
    assert (answer["meta"]["as_of"], answer["meta"]["freshness"]) == (None, None)
    del visitor.headers["X-Demo-Session"]
    shown = ask(visitor, "GET", "/status/data")
    assert shown["meta"]["sources"] == ["synthetic"]


def test_the_heatmap_without_real_prices(
    owner: TestClient, long_market: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The names may be shown. A group or SPY with a number would be made from Alpaca."""
    with long_market.begin() as connection:
        connection.exec_driver_sql("UPDATE instruments SET symbol = 'SPY' WHERE symbol = 'ZQFUND'")
    monkeypatch.setenv("RUN_MODE", "hosted")
    body = ask(owner, "GET", "/markets/heatmap")
    data = body["data"]
    assert body["meta"]["sources"] == ["manual", "wikipedia"]
    assert (data["reference_day"], data["counts"]["other_day"]) == (None, 0)
    assert data["counts"]["without_change"] == data["counts"]["members"] > 0
    assert all(group["change"] is None and group["used"] == 0 for group in data["groups"])
    assert data["benchmark"]["change"] is None
    assert data["benchmark"]["notes"]["change"]["empty"] == "NO_PRICE"


def test_the_demo_is_the_same_in_hosted(visitor: TestClient, his: Ids) -> None:
    for path in ("/markets/heatmap", "/instruments/search?q=dm", "/status/data", "/strategies"):
        assert set(ask(visitor, "GET", path)["meta"]["sources"]) <= {"synthetic"}


@pytest.mark.parametrize("mode", ["hosted", "Hosted", "x", ""])
def test_only_local_is_local(monkeypatch: pytest.MonkeyPatch, mode: str) -> None:
    monkeypatch.setenv("RUN_MODE", mode)
    assert rights.is_hosted()
    assert not rights.may_show("alpaca") and rights.may_show("ecb")
    monkeypatch.setenv("RUN_MODE", " local ")
    assert not rights.is_hosted()
    monkeypatch.delenv("RUN_MODE")
    assert not rights.is_hosted()
