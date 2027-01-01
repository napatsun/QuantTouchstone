"""A run that the owner asked for with "update now". All values are made up."""

import json
import os
import signal
import stat
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, replace
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from app.db import updates
from app.db.share_counts import unused
from app.db.updates import Answer, Paths
from sqlalchemy import Engine, text

from pipelines.jobs._runs import one_at_a_time
from pipelines.schedule import run
from pipelines.schedule.database import OFF, OTHER
from pipelines.schedule.place import Place
from pipelines.schedule.press import press
from pipelines.schedule.tick import State, World, tick
from pipelines.tests.test_schedule import (
    CHECK,
    FRIDAY,
    Timer,
    _newer_tables,
    _other_port,
    _other_server,
    at,
    on,
)
from pipelines.tests.test_schedule import timer as timer

PRICES, SEC = "prices (alpaca)", "sec (sec_edgar)"
REFUSED = "3 of 503 symbols not read; stopped: status 403 from the SEC. Wait 10 minutes"


def ask(timer: Timer, now: datetime | None = None) -> Answer:
    timer.now = now or timer.now
    asked = Answer(str(uuid4()), timer.now, timer.now)
    return press(timer.world, timer.state, asked)


def since_then(timer: Timer) -> list[str]:
    ran, timer.ran[:] = list(timer.ran), []
    return ran


# --- what it may skip


def test_a_day_that_is_done_is_told_and_not_read_again(timer: Timer) -> None:
    timer.tick()
    since_then(timer)
    found = ask(timer, at(9))
    assert (found.state, found.result, found.reports) == ("finished", "complete", "not_needed")
    assert (found.unused_decisions, found.missing_sources, found.retry_at) == (0, 0, None)
    assert timer.ran == []


def test_the_same_problem_twice_does_not_stop_the_owner(timer: Timer) -> None:
    timer.tick(on(-1))
    timer.results[PRICES] = ("failed", "timeout")
    timer.tick(at(8, 11))
    timer.tick(at(8, 41))
    assert timer.tick(at(9, 11)) == "waits"
    since_then(timer)
    found = ask(timer, at(9, 15))
    assert (found.result, found.missing_sources) == ("incomplete", 1)
    assert since_then(timer) == ["daily"]
    assert timer.tick(at(9, 41)) == "waits"  # the timer still waits for its next slot
    timer.results.clear()
    assert ask(timer, at(9, 45)).result == "updated"
    assert timer.tick(at(10, 11)) == "done"
    assert timer.told == [f"{PRICES}: ล้มเหลว", f"{PRICES}: กลับมาปกติ"]  # both by the timer


def test_weekly_again_on_the_same_day_but_not_at_once(timer: Timer) -> None:
    timer.results[SEC] = ("failed", "timeout")
    timer.tick()
    since_then(timer)
    found = ask(timer, at(8, 30))
    assert (found.result, found.reports) == ("incomplete", "too_soon")
    assert (found.retry_reason, found.retry_at) == ("weekly_failed", at(8, 41))
    assert since_then(timer) == []  # the prices are there
    timer.results.clear()
    found = ask(timer, at(8, 41))
    assert (found.result, found.reports, found.retry_at) == ("updated", "read", None)
    assert since_then(timer) == ["weekly", "daily"]


@pytest.mark.parametrize("status", ["403", "429"])
def test_the_sec_refused(timer: Timer, status: str) -> None:
    timer.results[SEC] = ("partial", REFUSED.replace("403", status))
    found = ask(timer, at(8, 15))
    assert (found.result, found.reports) == ("incomplete", "partial")
    assert (found.retry_reason, found.retry_at) == ("sec_refused", at(8, 45))
    assert since_then(timer) == ["weekly", "daily"]
    assert timer.tick(at(8, 41)) == "done"  # the timer does not ask the SEC on that day either
    found = ask(timer, at(8, 44))
    assert (found.reports, found.retry_reason) == ("too_soon", "sec_refused")
    assert since_then(timer) == []


def test_too_soon_for_the_reports_still_reads_the_prices(timer: Timer) -> None:
    timer.results[SEC] = ("failed", "timeout")
    timer.results[PRICES] = ("failed", "timeout")
    timer.tick()
    since_then(timer)
    timer.results.clear()
    found = ask(timer, at(8, 20))
    assert (found.result, found.reports, found.missing_sources) == ("incomplete", "too_soon", 0)
    assert timer.ran == ["daily"]


def test_weekly_fails_and_daily_still_runs(timer: Timer) -> None:
    timer.results[SEC] = ("failed", "timeout")
    found = ask(timer)
    assert timer.ran == ["weekly", "daily"]
    assert (found.result, found.reports, found.missing_sources) == ("incomplete", "failed", 0)


def test_wikipedia_is_down(timer: Timer) -> None:
    """`qts weekly` is complete without that check, and its exit code says something else."""
    timer.results[CHECK] = ("failed", "status 503")
    assert (ask(timer).result, ask(timer, at(9)).result) == ("updated", "complete")


def test_a_failure_from_the_future_does_not_wait(timer: Timer) -> None:
    timer.results[SEC] = ("failed", "timeout")
    timer.tick(at(12, 11))
    timer.results.clear()
    assert ask(timer, at(9)).reports == "read"  # the clock was set back


def test_a_command_that_cannot_start(timer: Timer) -> None:
    timer.silent = ("weekly", "daily")
    found = ask(timer)
    assert (found.result, found.reports) == ("failed", "failed")


# --- what it may never skip


@pytest.mark.parametrize(
    ("change", "result"),
    [
        (_other_port, "other_database"),
        (_other_server, "other_database"),
        (_newer_tables, "other_version"),
    ],
)
@pytest.mark.parametrize("done", [False, True])
def test_a_database_that_is_not_ours(
    timer: Timer, change: Callable[[Timer], None], result: str, done: bool
) -> None:
    if done:
        timer.tick()
    since_then(timer)
    change(timer)
    assert ask(timer, at(9)).result == result
    assert timer.ran == timer.told == []


def test_the_database_is_closed_or_busy(timer: Timer) -> None:
    with one_at_a_time(timer.engine):
        assert ask(timer).result == "busy"
    timer.container = OFF
    assert ask(timer).result == "docker_off"
    timer.container, timer.closed = None, True
    assert ask(timer).result == "docker_off"
    assert timer.ran == []
    timer.closed, timer.container = False, OFF
    timer.tick()  # the one notification of the day is still there
    assert len(timer.told) == 1


@pytest.mark.parametrize(("problem", "result"), [(OTHER, "other_database"), (OFF, "docker_off")])
def test_the_database_is_checked_again_after_weekly(
    timer: Timer, problem: str, result: str
) -> None:
    inner = timer.run

    def change(name: str) -> int:
        timer.container = problem
        return inner(name)

    timer.world = replace(timer.world, run=change)
    assert ask(timer).result == result
    assert timer.ran == ["weekly"]


# --- a source that has nothing newer


class Late:
    """The Treasury has only the day before yesterday, and its run succeeds."""

    def __init__(self, timer: Timer) -> None:
        self.timer, self.inner, self.is_late = timer, timer.run, True
        timer.world = replace(timer.world, run=self)

    def __call__(self, name: str) -> int:
        code = self.inner(name)
        if self.is_late:
            with self.timer.engine.begin() as connection:
                connection.exec_driver_sql(
                    "UPDATE ingest_runs SET data_through = '2026-12-16' WHERE job = 'rates'"
                )
        return code


def remembered(state: State) -> dict[str, Any]:
    return {name: value for name, value in asdict(state).items() if name != "weekly_tried"}


def test_not_published_is_no_problem_of_the_timer(timer: Timer) -> None:
    """At noon in Bangkok the day is over in New York, so there could be a newer rate."""
    timer.tick()
    assert timer.state.done
    Late(timer)
    before = remembered(timer.state)
    for minute in (20, 31):
        found = ask(timer, at(13, minute))
        assert (found.result, found.missing_sources) == ("not_published", 1)
        assert found.retry_reason == "not_published"
        assert found.retry_at == at(13, minute + 10)
    assert remembered(timer.state) == before
    since_then(timer)
    assert timer.tick(at(13, 41)) == timer.tick(at(20, 11)) == "done"
    assert timer.ran == timer.told == []


def test_asked_before_the_source_is_ready_and_then_the_slot(timer: Timer) -> None:
    timer.tick(on(-1))
    late = Late(timer)
    timer.results.clear()
    since_then(timer)
    # 06:30: New York closed at 04:00, so there are new prices although it is before 08:11.
    found = ask(timer, at(6, 30))
    assert since_then(timer) == ["daily"]
    assert found.result == "updated"  # the rate of the 16th is the newest one at this time
    late.is_late = False
    assert timer.tick(at(8, 11)) == "ran"  # BTC and the cleanup of the new day
    assert timer.tick(at(8, 41)) == "done"
    assert timer.told == []


def test_a_failure_wins_over_not_published(timer: Timer) -> None:
    timer.tick()
    Late(timer)
    timer.results["btc (alpaca)"] = ("failed", "timeout")
    assert ask(timer, at(13)).result == "incomplete"


# --- decisions about share counts that no number uses yet

WAITS = {"warnings": [{"code": "SHARES_WAIT_FOR_APPROVAL", "args": {}}], "cover": 120}
HELD = {"empty": "FAR_FROM_AVERAGE", "cover": 120}


class Decisions:
    def __init__(self, timer: Timer) -> None:
        self.timer = timer
        self.do("INSERT INTO universes VALUES ('SP500', 'x', 'x')")

    def do(self, command: str, **values: Any) -> None:
        with self.timer.engine.begin() as connection:
            connection.execute(text(command), values)

    def add(self, symbol: str, note: dict[str, Any], *, left: str | None = None) -> None:
        self.do(
            "INSERT INTO instruments (symbol, name_en, asset_class, market, currency, calendar, "
            "periods_per_year) VALUES (:symbol, 'x', 'equity', 'US', 'USD', 'XNYS', 252)",
            symbol=symbol,
        )
        self.do(
            "INSERT INTO universe_members SELECT 'SP500', id, '2020-01-01', CAST(:left AS date) "
            "FROM instruments WHERE symbol = :symbol",
            symbol=symbol,
            left=left,
        )
        self.do(
            "INSERT INTO fundamentals (instrument_id, as_of, source, accession, notes) "
            "SELECT id, '2026-09-30', 'sec_edgar', 'A', CAST(:notes AS jsonb) "
            "FROM instruments WHERE symbol = :symbol",
            symbol=symbol,
            notes=json.dumps({"shares_outstanding": note}),
        )

    def decide(self, symbol: str, decision: str, when: datetime, by: str = "owner") -> None:
        self.do(
            "INSERT INTO share_approvals (instrument_id, decision, decided_by, decided_at, "
            "accession, cover_shares, cover_as_of, use_shares, method, url) "
            "SELECT id, :decision, :by, :when, 'A', 120, '2026-10-01', 100, 'x', 'x' "
            "FROM instruments WHERE symbol = :symbol",
            symbol=symbol,
            decision=decision,
            by=by,
            when=when,
        )

    def use(self, symbol: str, note: dict[str, Any]) -> None:
        """What `qts ingest sec` does with a decision."""
        self.do(
            "UPDATE fundamentals SET notes = CAST(:notes AS jsonb) WHERE instrument_id = "
            "(SELECT id FROM instruments WHERE symbol = :symbol)",
            symbol=symbol,
            notes=json.dumps({"shares_outstanding": note}),
        )

    def uses_when_read(self, symbol: str, note: dict[str, Any]) -> None:
        inner = self.timer.world.run

        def read(name: str) -> int:
            if name == "weekly":
                self.use(symbol, note)
            return inner(name)

        self.timer.world = replace(self.timer.world, run=read)


@pytest.fixture
def decisions(timer: Timer) -> Decisions:
    """The day is done, and the week has just begun."""
    found = Decisions(timer)
    timer.tick()
    since_then(timer)
    return found


@pytest.mark.parametrize(
    ("note", "decided", "after"),
    [
        (HELD, ("approved",), {}),
        (WAITS, ("approved",), {}),
        ({}, ("approved", "revoked"), HELD),
        (WAITS, ("approved", "revoked"), HELD),
    ],
)
def test_a_decision_is_used_once(
    timer: Timer,
    decisions: Decisions,
    note: dict[str, Any],
    decided: tuple[str, ...],
    after: dict[str, Any],
) -> None:
    decisions.add("ONE", note)
    for minute, decision in enumerate(decided):
        decisions.decide("ONE", decision, at(9, minute))
    decisions.uses_when_read("ONE", after)
    found = ask(timer, at(9, 30))
    assert since_then(timer) == ["weekly", "daily"]
    assert (found.result, found.reports, found.unused_decisions) == ("updated", "read", 0)
    assert ask(timer, at(9, 40)).result == "complete"
    assert timer.ran == []


def test_decisions_that_start_nothing(timer: Timer, decisions: Decisions) -> None:
    decisions.add("GONE", HELD, left="2026-06-30")  # nobody reads its reports again
    decisions.decide("GONE", "approved", at(9))
    decisions.add("GONETOO", {}, left="2026-06-30")
    decisions.decide("GONETOO", "revoked", at(9))
    decisions.add("SYSTEM", {})
    decisions.decide("SYSTEM", "approved", at(9), by="system")
    decisions.add("OPEN", HELD)  # not decided
    decisions.add("NOTHING", HELD)  # approved and taken back before it was used
    decisions.decide("NOTHING", "approved", at(9))
    decisions.decide("NOTHING", "revoked", at(9, 1))
    found = ask(timer, at(9, 30))
    assert (found.result, found.unused_decisions) == ("complete", 0)
    assert timer.ran == []


@pytest.mark.parametrize("is_read", [True, False])
def test_a_partial_read_is_not_repeated_for_ever(
    timer: Timer, decisions: Decisions, is_read: bool
) -> None:
    decisions.add("ONE", HELD)
    decisions.decide("ONE", "approved", at(9))
    if is_read:
        decisions.uses_when_read("ONE", {})
    timer.results[SEC] = ("partial", "1 of 503 symbols not read")
    found = ask(timer, at(9, 30))
    assert since_then(timer) == ["weekly", "daily"]
    assert (found.result, found.reports) == ("incomplete", "partial")
    assert found.unused_decisions == (0 if is_read else 1)
    for hour in (10, 11):
        found = ask(timer, at(hour, 30))
        assert found.result == ("complete" if is_read else "incomplete")
        assert found.unused_decisions == (0 if is_read else 1)  # it is still said
    assert timer.ran == []
    decisions.add("TWO", HELD)
    decisions.decide("TWO", "approved", at(11, 40))
    ask(timer, at(11, 45))
    assert timer.ran == ["weekly", "daily"]  # a new decision is a new reason


def test_weekly_fails_and_the_decision_is_not_used(timer: Timer, decisions: Decisions) -> None:
    decisions.add("ONE", HELD)
    decisions.decide("ONE", "approved", at(9))
    timer.results[SEC] = ("failed", "timeout")
    found = ask(timer, at(9, 30))
    assert since_then(timer) == ["weekly", "daily"]
    assert (found.result, found.reports, found.unused_decisions) == ("incomplete", "failed", 1)
    assert (found.retry_reason, found.retry_at) == ("weekly_failed", at(10))
    assert ask(timer, at(9, 45)).reports == "too_soon"
    assert since_then(timer) == []
    timer.results.clear()
    decisions.uses_when_read("ONE", {})
    assert ask(timer, at(10)).result == "updated"


def test_without_an_email_a_decision_cannot_be_used(timer: Timer, decisions: Decisions) -> None:
    decisions.add("ONE", HELD)
    decisions.decide("ONE", "approved", at(9))
    timer.world = replace(timer.world, with_sec=False)
    found = ask(timer, at(9, 30))
    assert (found.result, found.reports) == ("incomplete", "not_set_up")
    assert timer.ran == []


def test_the_timer_does_not_look_at_decisions(timer: Timer, decisions: Decisions) -> None:
    decisions.add("ONE", HELD)
    decisions.decide("ONE", "approved", at(9))
    with timer.engine.connect() as connection:
        assert unused(connection, FRIDAY).is_new
    for hour in (9, 12, 20):
        assert timer.tick(at(hour, 30)) == "done"
    assert timer.ran == []


# --- the files


@pytest.fixture
def paths(tmp_path: Path) -> Paths:
    found = Paths.of(tmp_path / "home")
    found.root.mkdir(parents=True)
    return found


def test_a_request_is_private_and_taken_once(paths: Paths) -> None:
    request = updates.ask(paths, at(9))
    assert stat.S_IMODE(paths.request.stat().st_mode) == 0o600
    assert set(json.loads(paths.request.read_text())) == {"id", "at"}
    answer = updates.take(paths, at(9, 1))
    assert answer == Answer(request.id, at(9), at(9, 1))
    assert updates.read_answer(paths) == answer
    assert stat.S_IMODE(paths.answer.stat().st_mode) == 0o600
    assert updates.take(paths, at(9, 1)) is None
    assert [one.name for one in paths.root.iterdir()] == ["answer.json"]  # nothing is left over


@pytest.mark.parametrize(
    ("now", "since", "is_taken"),
    [
        (at(9, 2), None, True),
        (at(9, 3), None, False),  # too old
        (at(9, 50), at(8, 59), True),  # it came during a long run
        (at(9, 50), at(9, 1), False),  # it was old when this run began
        (at(8, 59), None, False),  # the clock was set back
        (at(8, 59), at(8, 58), False),
    ],
)
def test_the_time_of_a_request(
    paths: Paths, now: datetime, since: datetime | None, is_taken: bool
) -> None:
    updates.ask(paths, at(9))
    assert (updates.take(paths, now, since) is not None) == is_taken
    assert not paths.request.exists() and not paths.taken.exists()


# The same in every process: CI compares the names of the tests, and this is in some of them.
GOOD = {"id": "0b6f0c52-6a0e-4c6e-9d53-3f6b8f3f1a10", "at": at(9).isoformat()}


@pytest.mark.parametrize(
    "content",
    [
        "",
        "{",
        "[]",
        "[" * 4000,
        json.dumps({"id": GOOD["id"]}),
        json.dumps({**GOOD, "id": "../../x"}),
        json.dumps({**GOOD, "id": 5}),
        json.dumps({**GOOD, "at": "2026-12-18T09:00:00"}),  # without a time zone
        json.dumps({**GOOD, "at": 5}),
        json.dumps(GOOD) + " " * 5000,
    ],
)
def test_a_broken_request_is_none(paths: Paths, content: str) -> None:
    paths.request.write_text(content)
    assert updates.waiting(paths, at(9)) is None
    assert updates.take(paths, at(9)) is None
    assert not paths.request.exists()
    assert not paths.answer.exists()


def test_links_and_pipes_are_not_followed(paths: Paths, tmp_path: Path) -> None:
    other = tmp_path / "other.json"
    other.write_text(json.dumps(GOOD))
    paths.request.symlink_to(other)
    paths.answer.symlink_to(other)
    assert updates.waiting(paths, at(9)) is None
    assert updates.read_answer(paths) is None
    assert updates.take(paths, at(9)) is None
    assert not paths.request.is_symlink()
    paths.request.symlink_to(other)
    updates.ask(paths, at(9))  # it replaces the link
    assert updates.take(paths, at(9)) is not None
    assert not paths.answer.is_symlink()
    assert other.read_text() == json.dumps(GOOD)
    os.mkfifo(paths.request)
    assert updates.take(paths, at(9)) is None  # and it does not wait for a writer


@pytest.mark.parametrize(
    "change",
    [
        {"result": "AAPL"},
        {"reports": "/Users/x"},
        {"unused_decisions": "1"},
        {"missing_sources": -1},
        {"retry_reason": "x"},
        {"state": "running"},
        {"finished_at": None},
    ],
)
def test_an_answer_with_something_else_is_not_shown(paths: Paths, change: dict[str, Any]) -> None:
    good = Answer(GOOD["id"], at(9), at(9), "finished", at(9), "updated", "read", 0, 0)
    updates.write_answer(paths, good)
    assert updates.read_answer(paths) == good
    content = json.loads(paths.answer.read_text())
    paths.answer.write_text(json.dumps(content | change))
    assert updates.read_answer(paths) is None


# --- `qts schedule run`


class Round:
    """`run_once` with a made-up world."""

    def __init__(self, timer: Timer, place: Place, monkeypatch: pytest.MonkeyPatch) -> None:
        self.timer, self.place, self.paths = timer, place, place.updates
        monkeypatch.setattr(run, "make_world", lambda *_: self.world())

    def world(self) -> World:
        return self.timer.world

    def __call__(self, now: datetime) -> int:
        self.timer.now = now
        return run.run_once(self.place, lambda: self.timer.now)

    def answer(self) -> Answer:
        found = updates.read_answer(self.paths)
        assert found is not None
        return found

    def log(self) -> str:
        return "".join(one.read_text() for one in self.place.logs.glob("*.log"))


@pytest.fixture
def a_round(timer: Timer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Round]:
    place = Place.of(tmp_path / "home")
    place.root.mkdir(parents=True)
    before = signal.getsignal(signal.SIGTERM)
    yield Round(timer, place, monkeypatch)
    signal.signal(signal.SIGTERM, before)


def test_without_a_request_nothing_is_answered(a_round: Round) -> None:
    for moment in (at(8, 11), at(8, 41)):
        assert a_round(moment) == 0
    assert a_round.timer.ran == ["weekly", "daily"]
    assert not a_round.paths.answer.exists()


def test_a_request_is_answered(a_round: Round) -> None:
    request = updates.ask(a_round.paths, at(9))
    assert a_round(at(9, 1)) == 0
    found = a_round.answer()
    assert (found.id, found.result, found.asked_at) == (request.id, "updated", at(9))
    assert a_round.timer.ran == ["weekly", "daily"]  # one run, and not one for each of the two
    assert "update now: updated" in a_round.log()
    assert request.id not in a_round.log()
    since_then(a_round.timer)
    a_round(at(9, 31))
    assert a_round.answer() == found
    assert a_round.timer.ran == []


def test_a_request_during_a_long_run_is_not_lost(a_round: Round) -> None:
    inner = a_round.timer.run

    def slow(name: str) -> int:
        code = inner(name)
        if name == "daily" and not a_round.paths.answer.exists():
            updates.ask(a_round.paths, a_round.timer.now)
            a_round.timer.now += timedelta(minutes=20)
        return code

    a_round.timer.world = replace(a_round.timer.world, run=slow)
    a_round(at(8, 11))
    assert a_round.timer.ran == ["weekly", "daily"]
    assert a_round.answer().result == "complete"  # what it waited for brought everything


def test_two_runs_at_the_same_time(a_round: Round) -> None:
    with a_round.place.lock():
        updates.ask(a_round.paths, at(9))
        assert a_round(at(9)) == 0
    assert a_round.timer.ran == []
    assert a_round.paths.request.exists()  # the other one takes it


@pytest.mark.parametrize("error", [RuntimeError("/Users/hidden"), SystemExit(143)])
def test_a_run_that_breaks_is_answered(a_round: Round, error: BaseException) -> None:
    def broken(_: str) -> int:
        assert updates.is_round(a_round.paths)
        found = updates.last_answer(a_round.paths)
        assert found and found.state == "running"
        raise error

    a_round.timer.world = replace(a_round.timer.world, run=broken)
    updates.ask(a_round.paths, at(9))
    with pytest.raises(type(error)):
        a_round(at(9))
    assert (a_round.answer().state, a_round.answer().result) == ("finished", "failed")
    assert "hidden" not in a_round.paths.answer.read_text()
    assert not updates.is_round(a_round.paths)


def test_a_run_that_was_killed(a_round: Round) -> None:
    """Nobody could write the end. The next look sees that no run is going on."""
    running = Answer(str(uuid4()), at(9), at(9))
    updates.write_answer(a_round.paths, running)
    a_round.paths.taken.write_text(json.dumps(GOOD))
    with updates.round_lock(a_round.paths):
        assert updates.last_answer(a_round.paths) == running
    found = updates.last_answer(a_round.paths)
    assert found and (found.state, found.result) == ("finished", "failed")
    a_round(at(9, 30))
    assert a_round.answer().result == "failed"
    assert a_round.answer().finished_at == at(9, 30)
    assert not a_round.paths.taken.exists()


def test_the_keys_are_missing(
    timer: Timer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    place = Place.of(tmp_path / "home")
    place.root.mkdir(parents=True)
    updates.ask(place.updates, at(9))
    before = signal.getsignal(signal.SIGTERM)
    try:
        assert run.run_once(place, lambda: at(9)) == 1
    finally:
        signal.signal(signal.SIGTERM, before)
    found = updates.read_answer(place.updates)
    assert found and found.result == "failed"


def test_broken_files_never_stop_the_timer(a_round: Round, tmp_path: Path) -> None:
    a_round.paths.round.symlink_to(tmp_path / "nowhere")
    a_round.paths.request.mkdir()
    a_round.paths.answer.mkdir()
    assert a_round(at(8, 11)) == 0
    assert a_round.timer.ran == ["weekly", "daily"]
    assert not (tmp_path / "nowhere").exists()


def test_the_timer_is_the_same_with_and_without_presses(timer: Timer) -> None:
    """Presses that find nothing to do leave no trace in what the timer remembers."""
    for day in range(3):
        for hour in (8, 12, 20):
            timer.tick(on(day, hour, 15))
            before = timer.state.save()
            if hour == 8:
                assert ask(timer, on(day, 9)).result == "complete"
            assert timer.state.save() == before
    assert timer.told == []


def test_only_one_side_gets_a_request(paths: Paths) -> None:
    for _ in range(50):
        updates.ask(paths, at(9))
        with ThreadPoolExecutor(2) as pool:
            taken = pool.submit(updates.take, paths, at(9))
            withdrawn = pool.submit(updates.withdraw, paths)
        got = (taken.result() is not None, withdrawn.result())
        assert sorted(got) == [False, True]


def test_the_state_of_the_timer_has_no_new_field() -> None:
    """Older code can read it after the owner goes back to an older commit."""
    assert set(State().save()) == {
        *("done", "weekly_done", "weekly_tried", "slot", "tried_in", "cause", "hold"),
        *("off_told", "jobs", "waiting", "differences", "checked_at"),
    }


def test_engine_is_free_after_a_press(timer: Timer) -> None:
    ask(timer)
    engine: Engine = timer.engine
    with one_at_a_time(engine):
        assert tick(timer.world, timer.state) in ("busy", "done")
