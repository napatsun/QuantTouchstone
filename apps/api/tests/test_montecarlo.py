"""The five simulations (spec 05, section 4.3; 07, section 6)."""

import json
from datetime import timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from app.db import research
from app.db.jobs import (
    MONTE_CARLO,
    OWNER_KEEPS,
    SESSION_KEEPS,
    CheckResult,
    DemoWriter,
    OwnerWriter,
)
from app.db.read import Reader
from app.services import montecarlo, requests
from app.services.requests import Limits
from fastapi.testclient import TestClient
from quanttouchstone.audit import simulated
from sqlalchemy import Engine, text

from apps.api.tests.lab import (
    OTHER,
    SESSION,
    ask,
    change,
    codes,
    drain,
    error,
    family,
    n_trials,
    name_source,
    number,
    request,
    run,
    sizes,
)
from pipelines.cli import main
from pipelines.jobs import cli

OF_A_RUN = ("bootstrap", "permutation", "cost_stress", "synthetic")
GRID = {"fast": [18, 20, 22], "slow": [90, 100, 110]}
QUICK = {"paths": 200}
SMALL = {"synthetic": {"paths": 100, "markets": 10}}
NOBODY = "00000000-0000-4000-8000-000000000009"


@pytest.fixture(params=["demo", "owner"])
def anyone(request: pytest.FixtureRequest, long_market: Engine) -> TestClient:
    client: TestClient = request.getfixturevalue("visitor" if request.param == "demo" else "owner")
    return client


def is_demo(client: TestClient) -> bool:
    return "X-Demo-Session" in client.headers


def item(client: TestClient) -> int:
    return number(client, "DM01" if is_demo(client) else "ZQLONG")


def simulate(client: TestClient, kind: str, body: dict[str, Any]) -> Any:
    sent = ask(client, "POST", f"/montecarlo/{kind}", 202, body)
    drain(client)
    job = ask(client, "GET", f"/jobs/{sent['data']['job_id']}")["data"]
    assert (job["status"], job["resource_id"]) == ("succeeded", job["id"]), job
    return ask(client, "GET", f"/montecarlo/{job['id']}")


def price(client: TestClient, **changes: Any) -> dict[str, Any]:
    return {"instrument_id": item(client), "paths": 200, "horizon_days": 5, **changes}


def last_close(engine: Engine, instrument_id: int) -> float:
    query = "SELECT close FROM prices_daily WHERE instrument_id = :id ORDER BY date DESC LIMIT 1"
    with engine.connect() as connection:
        return float(connection.execute(text(query), {"id": instrument_id}).scalar_one())


def test_every_kind_about_a_run(anyone: TestClient, long_market: Engine) -> None:
    one = family(anyone)
    done = run(anyone, request(one, item(anyone), grid=GRID))["data"]["id"]
    tried, before = n_trials(anyone, one), sizes(long_market)
    for kind in OF_A_RUN:
        found = simulate(anyone, kind, {"run_id": done, **QUICK, **SMALL.get(kind, {})})
        data, result = found["data"], found["data"]["result"]
        assert (data["kind"], data["run_id"], result["kind"]) == (kind, done, kind)
        assert (result["seed"], result["code_version"] != "") == (42, True)
        assert found["meta"]["is_demo"] is is_demo(anyone)
        assert found["meta"]["sources"] == (
            ["synthetic"] if is_demo(anyone) else ["alpaca", "us_treasury", "wikipedia"]
        )
        # The two that are about choosing say among how many configs.
        assert result.get("configs") == (9 if kind in ("permutation", "synthetic") else None)
        if kind == "synthetic":
            assert sum(result["verdicts"].values()) == pytest.approx(1)
            assert result["markets"] == 10
    after = sizes(long_market)
    assert n_trials(anyone, one) == tried  # none of them is a trial
    assert {name for name in after if after[name] != before[name]} == {"jobs"}


def test_the_same_numbers_as_the_core(owner: TestClient, long_market: Engine) -> None:
    """And a second time, the same again."""
    done = run(owner, request(family(owner), item(owner)))["data"]
    body = {"run_id": done["id"], **QUICK, "seed": 7}
    first, second = (simulate(owner, "bootstrap", body)["data"]["result"] for _ in range(2))
    assert first == second
    assert first["data_hash"] == done["data_hash"]
    assert first["max_drawdown"]["p5"] <= first["max_drawdown"]["p95"] <= 0
    level = simulate(owner, "bootstrap", {**body, "drawdown_level": -0.01})["data"]["result"]
    assert level["drawdown_probability"] >= first["drawdown_probability"]
    assert level["drawdown_level"] == -0.01


def test_a_price(anyone: TestClient, long_market: Engine) -> None:
    start = last_close(long_market, item(anyone))
    found = simulate(anyone, "price", price(anyone, target_price=start * 1.02))
    data, result = found["data"], found["data"]["result"]
    assert (data["run_id"], data["instrument_id"]) == (None, item(anyone))
    assert (result["start_price"], result["note"]) == (start, "SIMULATION_NOT_FORECAST")
    assert result["target_price"] == start * 1.02
    for model in ("gbm", "bootstrap"):
        shown = result[model]
        assert all(len(line) == 6 and line[0] == start for line in shown["fan"].values())
        assert 0 <= shown["close_above_probability"] <= shown["touch_probability"] <= 1
    assert result["rf"] == ({"annual": 0.02} if is_demo(anyone) else {"series": "UST13W"})
    assert data["notes"] == {}
    # Without a target there is nothing to reach, and each empty value says so.
    plain = simulate(anyone, "price", price(anyone, mu={"mode": "custom", "annual": 0.1}))["data"]
    assert (plain["result"]["mu"], plain["result"]["rf"]) == (0.1, None)
    assert {name: note["empty"] for name, note in plain["notes"].items()} == {
        name: "NO_TARGET"
        for name in (
            "target_price",
            *(f"{m}.{n}" for m in ("gbm", "bootstrap") for n in empty_without_a_target()),
        )
    }
    with long_market.connect() as connection:
        rows = connection.execute(
            text("SELECT expires_at, created_at FROM jobs WHERE kind = 'price'")
        ).all()
    for row in rows:
        lives = row.expires_at and row.expires_at - row.created_at
        if is_demo(anyone):
            assert timedelta(hours=23, minutes=59) < lives <= timedelta(hours=24)
        else:
            assert lives is None


def empty_without_a_target() -> tuple[str, ...]:
    return ("close_above_probability", "touch_probability", "sample_paths.touched")


# --- the lines of a price


def lines_of(client: TestClient, job_id: str, model: str = "gbm") -> Any:
    return ask(client, "GET", f"/montecarlo/{job_id}/paths?model={model}")["data"]


def why(data: Any) -> dict[str, str]:
    return {name: note["empty"] for name, note in data["notes"].items()}


@pytest.mark.parametrize(("paths", "count"), [(200, 200), (1000, 1000), (1500, 1000)])
def test_the_lines(anyone: TestClient, long_market: Engine, paths: int, count: int) -> None:
    start = last_close(long_market, item(anyone))
    body = price(anyone, target_price=start * 1.02, paths=paths, horizon_days=64)
    main = simulate(anyone, "price", body)
    for model in ("gbm", "bootstrap"):
        shown = main["data"]["result"][model]
        found = ask(anyone, "GET", f"/montecarlo/{main['data']['id']}/paths?model={model}")
        data, sample = found["data"], shown["sample_paths"]
        assert found["meta"] == main["meta"]
        assert (data["model"], data["target_price"], data["notes"]) == (model, start * 1.02, {})
        lines = data["paths"]
        assert (lines["count"], lines["rounds"]) == (count, paths)
        assert len(lines["prices"]) == len(lines["touched"]) == count
        assert (lines["days"][0], lines["days"][-1], len(lines["days"])) == (0, 64, 64)
        assert all(len(line) == 64 for line in lines["prices"])
        # The sample is the first seven of the same lines.
        assert sample == {
            **lines,
            "count": 7,
            "prices": lines["prices"][:7],
            "touched": lines["touched"][:7],
        }
        if paths == count:
            assert sum(lines["touched"]) / count == shown["touch_probability"]
    again = simulate(anyone, "price", body)["data"]
    assert again["result"] == main["data"]["result"]
    assert lines_of(anyone, again["id"])["paths"] == lines_of(anyone, main["data"]["id"])["paths"]


def test_lines_without_a_target(anyone: TestClient, long_market: Engine) -> None:
    done = simulate(anyone, "price", price(anyone))["data"]["id"]
    data = lines_of(anyone, done)
    assert (data["target_price"], data["paths"]["touched"]) == (None, None)
    assert why(data) == {"target_price": "NO_TARGET", "paths.touched": "NO_TARGET"}


def test_only_a_price_has_lines(
    visitor: TestClient, owner: TestClient, long_market: Engine
) -> None:
    run_id = run(visitor, request(family(visitor), item(visitor)))["data"]["id"]
    other = simulate(visitor, "bootstrap", {"run_id": run_id, **QUICK})["data"]["id"]
    own = simulate(visitor, "price", price(visitor))["data"]["id"]
    his = simulate(owner, "price", price(owner))["data"]["id"]
    waits = ask(visitor, "POST", "/montecarlo/price", 202, price(visitor))["data"]["job_id"]
    for client, job in (
        *((visitor, one) for one in (other, run_id, waits, his, NOBODY)),
        (owner, own),
    ):
        path = f"/montecarlo/{job}/paths?model=gbm"
        assert error(client, "GET", path, 404) == ("NOT_FOUND", {})
    for wrong in ("", "?model=x", "?model=gbm&more=1"):
        assert error(visitor, "GET", f"/montecarlo/{own}/paths{wrong}", 422)[0] == "VALIDATION"
    visitor.headers["X-Demo-Session"] = OTHER
    assert error(visitor, "GET", f"/montecarlo/{own}/paths?model=gbm", 404)


def test_no_other_answer_has_all_the_lines(anyone: TestClient, long_market: Engine) -> None:
    done = simulate(anyone, "price", price(anyone, paths=1000, horizon_days=63))["data"]["id"]
    for path in (f"/montecarlo/{done}", f"/jobs/{done}", "/families", "/audits"):
        answer = anyone.get(f"/api/v1{path}")
        assert answer.status_code == 200
        assert len(answer.text) < 30_000, path
        assert "all_paths" not in answer.text
    # The database does not even send them to the API.
    with long_market.connect() as connection:
        reader = Reader(connection, is_demo=is_demo(anyone), session=SESSION)
        stored = research.simulation(reader, UUID(done))
    assert stored is not None and stored.result is not None
    assert "all_paths" not in stored.result
    assert "sample_paths" in stored.result["gbm"]


def test_a_result_from_before_the_lines(anyone: TestClient, long_market: Engine) -> None:
    """It opens as before and says why. No lines are made for it."""
    before = simulate(anyone, "price", price(anyone, target_price=1.5))["data"]
    change(
        long_market,
        "UPDATE jobs SET result = result - 'all_paths' #- '{gbm,sample_paths}' "
        "#- '{bootstrap,sample_paths}' WHERE id = :id",
        id=before["id"],
    )
    found = ask(anyone, "GET", f"/montecarlo/{before['id']}")["data"]
    for model in ("gbm", "bootstrap"):
        assert found["result"][model].pop("sample_paths") is None
        del before["result"][model]["sample_paths"]
        data = lines_of(anyone, before["id"], model)
        assert (data["paths"], data["target_price"]) == (None, 1.5)
        assert why(data) == {"paths": "NOT_RECORDED"}
    assert found["result"] == before["result"]
    assert why(found) == {f"{m}.sample_paths": "NOT_RECORDED" for m in ("gbm", "bootstrap")}


# --- how many keep their lines


def with_lines(engine: Engine) -> set[str]:
    query = "SELECT id FROM jobs WHERE jsonb_typeof(result->'all_paths') = 'object'"
    with engine.connect() as connection:
        return {str(one) for one in connection.execute(text(query)).scalars()}


def copies(
    engine: Engine, job_id: str, count: int, *, session: str | None = None, shared: bool = False
) -> list[str]:
    """The same finished job again, each older than the one before."""
    made = [str(uuid4()) for _ in range(count)]
    for age, new in enumerate(made, 1):
        change(
            engine,
            "INSERT INTO jobs (id, kind, scope, session_id, status, progress, request, result, "
            "sources, created_at, finished_at, expires_at) SELECT :new, kind, scope, "
            "CASE WHEN NOT :shared THEN coalesce(:session, session_id) END, status, progress, "
            "request, result, sources, created_at, finished_at - :age * interval '1 minute', "
            "CASE WHEN NOT :shared THEN expires_at END FROM jobs WHERE id = :id",
            id=job_id,
            new=new,
            age=age,
            session=session,
            shared=shared,
        )
    return made


def test_only_the_newest_keep_their_lines(anyone: TestClient, long_market: Engine) -> None:
    keep = SESSION_KEEPS if is_demo(anyone) else OWNER_KEEPS
    assert keep == (3 if is_demo(anyone) else 20)
    first = simulate(anyone, "price", price(anyone, target_price=1.5))["data"]
    older = copies(long_market, first["id"], keep + 1)
    before = ask(anyone, "GET", f"/montecarlo/{older[-1]}")
    # The other kinds do not count, and nothing of them is dropped.
    done = run(anyone, request(family(anyone), item(anyone)))["data"]["id"]
    simulate(anyone, "bootstrap", {"run_id": done, **QUICK})
    assert len(with_lines(long_market)) == keep + 2
    newest = simulate(anyone, "price", price(anyone))["data"]["id"]
    assert with_lines(long_market) == {newest, first["id"], *older[: keep - 2]}
    # The main result of one without them is the same, with its seven lines.
    assert ask(anyone, "GET", f"/montecarlo/{older[-1]}") == before
    assert before["data"]["result"]["gbm"]["sample_paths"]["count"] == 7
    data = lines_of(anyone, older[-1])
    assert (data["paths"], data["target_price"]) == (None, 1.5)
    assert why(data) == {"paths": "NOT_KEPT"}


def test_nobody_loses_the_lines_of_another(
    visitor: TestClient, owner: TestClient, long_market: Engine
) -> None:
    own = simulate(visitor, "price", price(visitor))["data"]["id"]
    his = simulate(owner, "price", price(owner))["data"]["id"]
    others = {
        his,
        *copies(long_market, his, OWNER_KEEPS + 2),
        *copies(long_market, own, SESSION_KEEPS + 2, session=OTHER),
        *copies(long_market, own, SESSION_KEEPS + 2, shared=True),
    }
    mine = copies(long_market, own, SESSION_KEEPS + 2)
    newest = simulate(visitor, "price", price(visitor))["data"]["id"]
    assert with_lines(long_market) == others | {newest, own, *mine[: SESSION_KEEPS - 2]}
    # And the owner drops only those of the owner.
    of_visitors = with_lines(long_market) - set(list_of(long_market, "owner"))
    simulate(owner, "price", price(owner))
    left = with_lines(long_market)
    assert left - set(list_of(long_market, "owner")) == of_visitors
    assert len(left & set(list_of(long_market, "owner"))) == OWNER_KEEPS


def list_of(engine: Engine, scope: str) -> list[str]:
    with engine.connect() as connection:
        query = text("SELECT id FROM jobs WHERE scope = :scope")
        return [str(one) for one in connection.execute(query, {"scope": scope}).scalars()]


def test_a_new_result_is_safe_if_the_old_lines_cannot_be_dropped(
    anyone: TestClient, long_market: Engine, caplog: pytest.LogCaptureFixture
) -> None:
    """The database refuses the second of the rows, so the first must not be changed either."""
    first = simulate(anyone, "price", price(anyone))["data"]["id"]
    keep = SESSION_KEEPS if is_demo(anyone) else OWNER_KEEPS
    older = copies(long_market, first, keep + 2)
    change(
        long_market,
        """CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
             IF OLD.status = 'succeeded' AND OLD.id = CAST(TG_ARGV[0] AS uuid)
             THEN RAISE EXCEPTION 'secret 777007'; END IF; RETURN NEW; END $$""",
    )
    change(
        long_market,
        "CREATE TRIGGER refuse BEFORE UPDATE ON jobs FOR EACH ROW "
        f"EXECUTE FUNCTION refuse('{older[-1]}')",
    )
    newest = simulate(anyone, "price", price(anyone))["data"]["id"]  # it says `succeeded`
    assert lines_of(anyone, newest)["paths"]["count"] == 200
    assert with_lines(long_market) == {newest, first, *older}
    assert "old lines stay" in caplog.text
    assert "777007" not in str([vars(record) for record in caplog.records])
    # The next one does what this one could not.
    change(long_market, "DROP TRIGGER refuse ON jobs")
    last = simulate(anyone, "price", price(anyone))["data"]["id"]
    assert with_lines(long_market) == {last, newest, first, *older[: keep - 3]}


def test_a_cancelled_simulation_drops_nothing(visitor: TestClient, long_market: Engine) -> None:
    first = simulate(visitor, "price", price(visitor))["data"]["id"]
    older = copies(long_market, first, SESSION_KEEPS + 1)
    sent = ask(visitor, "POST", "/montecarlo/price", 202, price(visitor))["data"]["job_id"]
    ask(visitor, "DELETE", f"/jobs/{sent}")
    result = CheckResult({"all_paths": {}}, ("synthetic",))
    assert not DemoWriter(long_market, SESSION).save(UUID(sent), result)
    assert not OwnerWriter(long_market).save(UUID(NOBODY), CheckResult({"all_paths": {}}, ("ecb",)))
    assert with_lines(long_market) == {first, *older}


def test_what_a_price_refuses(
    owner: TestClient, long_market: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refused(**changes: Any) -> Any:
        return error(owner, "POST", "/montecarlo/price", 422, price(owner, **changes))

    monkeypatch.delenv("RF_THB_ANNUAL", raising=False)
    thai = number(owner, "ZQTHAI")
    assert refused(instrument_id=thai) == ("RF_REQUIRED", {"currency": "THB"})
    assert refused(instrument_id=number(owner, "ZQA")) == (
        "INSUFFICIENT_DATA",
        {"days": 4, "days_required": 252},
    )
    now = {"fields": [{"field": "body.target_price", "problem": "same_as_the_price_now"}]}
    assert refused(target_price=last_close(long_market, item(owner))) == ("VALIDATION", now)
    for wrong in (
        {"rf": {"annual": 0.01}, "mu": {"mode": "historical"}},
        {"mu": {"mode": "custom"}},
        {"mu": {"mode": "rf", "annual": 0.1}},
        {"horizon_days": 253},
        {"horizon_days": 4},
        {"lookback_days": 251},
        {"lookback_days": 2521},
        {"target_price": 0},
        {"paths": 99},
    ):
        assert refused(**wrong)[0] == "VALIDATION", wrong
    # A rate that is too old is not used in silence.
    change(long_market, "DELETE FROM rates_daily WHERE date > '2025-06-01'")
    assert refused() == ("INSUFFICIENT_DATA", {"series": "UST13W"})
    assert ask(owner, "POST", "/montecarlo/price", 202, price(owner, mu={"mode": "historical"}))


def test_a_target_that_the_price_reached_while_the_job_waited(
    owner: TestClient, long_market: Engine
) -> None:
    sent = ask(owner, "POST", "/montecarlo/price", 202, price(owner, target_price=1234.5))
    change(
        long_market,
        "INSERT INTO prices_daily VALUES (:id, '2026-12-21', 1234.5, 1234.5, 1234.5, 1234.5, "
        "1234.5, 1, 'alpaca')",
        id=item(owner),
    )
    drain(owner)
    job = ask(owner, "GET", f"/jobs/{sent['data']['job_id']}")["data"]
    assert (job["status"], job["error_code"]) == ("failed", "VALIDATION")


def test_who_may_see_it(visitor: TestClient, owner: TestClient, long_market: Engine) -> None:
    done = run(visitor, request(family(visitor), item(visitor)))["data"]["id"]
    ids = [
        simulate(visitor, "bootstrap", {"run_id": done, **QUICK})["data"]["id"],
        simulate(visitor, "price", price(visitor))["data"]["id"],
    ]
    his = simulate(owner, "price", price(owner))["data"]["id"]
    not_ready = ask(visitor, "POST", "/montecarlo/bootstrap", 202, {"run_id": done, **QUICK})
    for client, missing in ((visitor, his), (owner, ids[0]), (owner, ids[1]), (visitor, done)):
        assert error(client, "GET", f"/montecarlo/{missing}", 404) == ("NOT_FOUND", {})
    waiting = f"/montecarlo/{not_ready['data']['job_id']}"
    assert error(visitor, "GET", waiting, 404) == ("NOT_FOUND", {})
    visitor.headers["X-Demo-Session"] = OTHER
    for one in ids:
        assert error(visitor, "GET", f"/montecarlo/{one}", 404) == ("NOT_FOUND", {})
    assert error(visitor, "POST", "/montecarlo/bootstrap", 404, {"run_id": done})
    del visitor.headers["X-Demo-Session"]
    assert error(visitor, "POST", "/montecarlo/price", 400, price(owner))[0] == "BAD_REQUEST"


def test_a_visitor_of_hosted_needs_a_ticket(
    visitor: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("RUN_MODE", "hosted")
    for kind in OF_A_RUN:
        assert error(visitor, "POST", f"/montecarlo/{kind}", 401, {"run_id": NOBODY})
    assert error(visitor, "POST", "/montecarlo/price", 401, price(visitor))


def test_a_short_run_has_reasons(owner: TestClient, long_market: Engine) -> None:
    """A few days are enough for a run. No kind breaks on them, and nothing is just empty."""
    body = request(family(owner), item(owner), start="2026-03-23", end="2026-03-31")
    done = run(owner, body)["data"]["id"]
    for kind in OF_A_RUN:
        sent = {"run_id": done, "paths": 100, **SMALL.get(kind, {})}
        found = simulate(owner, kind, sent)["data"]
        empty = {name for name, value in found["result"].items() if value is None}
        assert empty == set(found["notes"]), kind
        reasons = {note["empty"] for note in found["notes"].values()}
        assert reasons <= {"TOO_FEW_DAYS", "NOT_DEFINED", "TOO_FEW_SHIFTS", "NO_TRADES"}


# --- limits


def test_the_limits_of_the_paths(
    owner: TestClient, long_market: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    done = run(owner, request(family(owner), item(owner)))["data"]["id"]
    # The owner of `hosted` sees no run from Alpaca.
    name_source(long_market, "sec_edgar", ("prices_daily", "backtest_runs", "jobs"))
    for mode, limit in (("local", 10_000), ("hosted", 2000)):
        monkeypatch.setenv("RUN_MODE", mode)
        for kind in MONTE_CARLO:
            body = {"run_id": done} if kind in OF_A_RUN else price(owner)
            code, details = error(
                owner, "POST", f"/montecarlo/{kind}", 422, {**body, "paths": limit + 1}
            )
            assert (code, details["max_paths"]) == ("LIMIT_EXCEEDED", limit)
            assert f"qts mc run --kind {kind} --json" in details["command"]
            assert "--demo" not in details["command"]
    # Without a number, `hosted` takes its own one.
    ask(owner, "POST", "/montecarlo/bootstrap", 202, {"run_id": done})
    ask(owner, "POST", "/montecarlo/synthetic", 202, {"run_id": done})
    with long_market.connect() as connection:
        query = "SELECT request->>'paths', request->>'markets' FROM jobs WHERE status = 'queued'"
        assert set(map(tuple, connection.execute(text(query)))) == {("2000", None), ("1000", "20")}


def test_the_limit_of_the_time(
    owner: TestClient, long_market: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The answer says how many markets fit into the time, for this run."""
    done = run(owner, request(family(owner), item(owner), grid=GRID))["data"]
    path, body = "/montecarlo/synthetic", {"run_id": done["id"], "markets": 200}
    one = montecarlo.seconds_for_a_market(9, done["metrics"]["n_obs"] + 1, 1000)
    limits = Limits(2000, 2520, 10_000, 200, one * 30.5)
    monkeypatch.setattr(requests, "LOCAL", limits)
    code, details = error(owner, "POST", path, 422, body)
    assert code == "LIMIT_EXCEEDED"
    command = details.pop("command")
    assert "qts mc run --kind synthetic" in command and '"markets":200' in command
    assert details == {
        "max_seconds": round(one * 30.5),
        "estimated_seconds": pytest.approx(200 * one, abs=1),
        "max_markets": 30,
    }
    ask(owner, "POST", path, 202, {**body, "markets": 30})
    assert error(owner, "POST", path, 422, {**body, "markets": 31})[1]["max_markets"] == 30
    # The default is not made smaller in silence either.
    assert error(owner, "POST", path, 422, {"run_id": done["id"]})[1]["max_markets"] == 30
    # Not even the smallest number fits.
    monkeypatch.setattr(requests, "LOCAL", Limits(2000, 2520, 10_000, 200, one * 9.9))
    details = error(owner, "POST", path, 422, {**body, "markets": 10})[1]
    assert (details["reason"], details["min_markets"]) == ("only_in_cli", 10)
    assert "max_markets" not in details and "qts mc run" in details["command"]
    # And never more than the number of the spec, however fast it is.
    monkeypatch.setattr(requests, "LOCAL", Limits(2000, 2520, 10_000, 200, 1e9))
    assert error(owner, "POST", path, 422, {**body, "markets": 201})[1]["max_markets"] == 200


# --- cancel


def test_a_cancel_works_inside_of_a_market(
    visitor: TestClient, mixed_database: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    done = run(visitor, request(family(visitor), item(visitor)))["data"]["id"]
    sent = ask(visitor, "POST", "/montecarlo/synthetic", 202, {"run_id": done, "markets": 50})
    job = sent["data"]["job_id"]
    started, ended = [], []
    real = simulated.audit_best

    def audit(*arguments: Any, **named: Any) -> Any:
        started.append(1)
        if len(started) == 2:
            ask(visitor, "DELETE", f"/jobs/{job}")
        report = real(*arguments, **named)
        ended.append(1)
        return report

    monkeypatch.setattr(simulated, "audit_best", audit)
    drain(visitor)
    assert (len(started), len(ended)) == (2, 1)  # not to the end of the second one
    assert ask(visitor, "GET", f"/jobs/{job}")["data"]["status"] == "cancelled"
    with mixed_database.connect() as connection:
        query = text("SELECT result FROM jobs WHERE id = :id")
        assert connection.execute(query, {"id": job}).scalar_one() is None


# --- purge


@pytest.fixture
def purge(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Any:
    monkeypatch.setattr(cli, "ROOT", tmp_path)
    return lambda *more: main(["purge", "--source", "alpaca", *more])


def test_what_a_purge_leaves(
    owner: TestClient, long_market: Engine, purge: Any, capsys: pytest.CaptureFixture[str]
) -> None:
    done = run(owner, request(family(owner), item(owner)))["data"]["id"]
    kept = {
        kind: simulate(owner, kind, {"run_id": done, "paths": 100, **SMALL.get(kind, {})})["data"]
        for kind in OF_A_RUN
    }
    secret = 987.654321
    kept["price"] = simulate(owner, "price", price(owner, target_price=secret))["data"]
    # One whose lines were dropped before. It has seven of them, and its result, until the purge.
    dropped = simulate(owner, "price", price(owner))["data"]["id"]
    change(
        long_market,
        "UPDATE jobs SET result = jsonb_set(result, '{all_paths}', 'null') WHERE id = :id",
        id=dropped,
    )
    assert why(lines_of(owner, dropped))["paths"] == "NOT_KEPT"
    # One that waits: its target goes too, so it must not run without it.
    waits = ask(owner, "POST", "/montecarlo/price", 202, price(owner, target_price=secret))
    capsys.readouterr()
    assert purge("--dry-run") == 0
    assert "jobs: 7 (emptied" in capsys.readouterr().out
    assert purge("--yes") == 0
    for kind, before in kept.items():
        found = ask(owner, "GET", f"/montecarlo/{before['id']}")["data"]
        assert found == {
            **before,
            "result": None,
            "notes": {"result": {"empty": "PURGED", "warnings": []}},
        }, kind
    for job, target in ((kept["price"]["id"], "PURGED"), (dropped, "NO_TARGET")):
        data = lines_of(owner, job)
        assert (data["paths"], data["target_price"]) == (None, None)
        assert why(data) == {"paths": "PURGED", "target_price": target}
    with long_market.connect() as connection:
        left = "SELECT count(*) FROM jobs WHERE scope = 'owner' AND result IS NOT NULL"
        assert connection.execute(text(left)).scalar_one() == 0
        lines = connection.execute(text("SELECT string_agg(t::text, '') FROM jobs t")).scalar_one()
    assert "_paths" not in lines and '"touched"' not in lines
    # Also if there are prices again.
    change(
        long_market,
        "INSERT INTO prices_daily SELECT n.id, p.date, p.open, p.high, p.low, p.close, "
        "p.adj_close, p.volume, 'alpaca' FROM prices_daily p JOIN instruments d "
        "ON d.id = p.instrument_id AND d.symbol = 'DM01', instruments n WHERE n.symbol = 'ZQLONG'",
    )
    drain(owner)
    job = ask(owner, "GET", f"/jobs/{waits['data']['job_id']}")["data"]
    assert (job["status"], job["error_code"]) == ("failed", "INSUFFICIENT_DATA")
    with long_market.connect() as connection:
        rows = connection.execute(text("SELECT t::text FROM jobs t")).scalars()
        assert "987.65" not in " ".join(rows)


def test_nothing_of_a_real_price_is_in_the_request(owner: TestClient, long_market: Engine) -> None:
    """`qts purge` keeps the request, without the target."""
    ask(owner, "POST", "/montecarlo/price", 202, price(owner, target_price=1.5))
    with long_market.connect() as connection:
        sent = connection.execute(text("SELECT request FROM jobs")).scalar_one()
    assert set(sent) == {
        *("instrument_id", "horizon_days", "lookback_days", "with_target", "target_price", "mu"),
        *("rf", "paths", "seed", "seconds", "warnings"),
    }
    assert str(last_close(long_market, item(owner))) not in json.dumps(sent)


def test_warnings_of_the_family(owner: TestClient, long_market: Engine) -> None:
    """Runs that wait would change what the two about choosing compare."""
    one = family(owner)
    done = run(owner, request(one, item(owner)))["data"]["id"]
    ask(owner, "POST", "/backtests", 202, request(one, item(owner), grid=GRID))
    for kind, expected in (("permutation", ["JOBS_PENDING"]), ("bootstrap", [])):
        sent = ask(owner, "POST", f"/montecarlo/{kind}", 202, {"run_id": done, **QUICK})
        assert codes(sent) == expected


def test_a_hidden_family(owner: TestClient, long_market: Engine) -> None:
    one = family(owner)
    done = run(owner, request(one, item(owner)))["data"]["id"]
    ask(owner, "POST", f"/families/{one}/hide")
    for kind in OF_A_RUN:
        found = error(owner, "POST", f"/montecarlo/{kind}", 409, {"run_id": done})
        assert found == ("CONFLICT", {"reason": "family_is_hidden"})
