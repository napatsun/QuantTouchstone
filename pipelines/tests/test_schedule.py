"""The timer: when it runs, what it says, and which database it accepts. All values are made up."""

import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from app.db import sources
from sqlalchemy import Connection, Engine
from sqlalchemy.exc import OperationalError

from pipelines.jobs._runs import one_at_a_time
from pipelines.schedule import due, status
from pipelines.schedule.database import (
    OFF,
    OTHER,
    SCHEMA,
    Container,
    Main,
    check_container,
    identity,
    local_address,
    on_port,
)
from pipelines.schedule.place import ScheduleError
from pipelines.schedule.tick import OFF_TEXT, State, World, latest_slot, tick

BANGKOK = ZoneInfo("Asia/Bangkok")
FRIDAY = date(2026, 12, 18)


def at(hour: int, minute: int = 0, day: date = FRIDAY) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=BANGKOK)


# --- which day is expected


def test_the_slots() -> None:
    assert latest_slot(at(8, 10)) == at(20, 11, FRIDAY - timedelta(days=1))
    assert latest_slot(at(8, 11)) == at(8, 11)
    assert latest_slot(at(20, 10)) == at(12, 11)
    assert latest_slot(at(23, 59)) == at(20, 11)


@pytest.mark.parametrize(
    ("moment", "days"),
    [
        # Friday morning in Bangkok
        (at(8, 11), ("2026-12-17", "2026-12-17", "2026-12-16", "2026-12-17", "2026-12-11")),
        # The Saturday after Christmas, which is a holiday of all of them
        (
            at(8, 11, date(2026, 12, 26)),
            ("2026-12-24", "2026-12-25", "2026-12-24", "2026-12-24", "2026-12-18"),
        ),
        # The Tuesday after Easter: the stock market was open on Monday, the ECB was not
        (
            at(8, 11, date(2026, 4, 7)),
            ("2026-04-06", "2026-04-06", "2026-04-02", "2026-04-02", "2026-03-27"),
        ),
        # Veterans Day: the stock market is open, the Treasury is closed
        (
            at(8, 11, date(2026, 11, 13)),
            ("2026-11-12", "2026-11-12", "2026-11-10", "2026-11-12", "2026-11-06"),
        ),
    ],
)
def test_expected_days(moment: datetime, days: tuple[str, ...]) -> None:
    found = due.expected_days(moment)
    names = ("prices (alpaca)", "btc (alpaca)", "rates (us_treasury)", "fx (ecb)", "fx (fed)")
    assert tuple(found[name] for name in names) == days
    assert found["indicators (calculated)"] == found["valuations (calculated)"] == days[0]


def test_late_is_three_days_and_a_closed_market_is_not_late() -> None:
    prices = sources.DAILY[0]
    fact = sources.Fact("succeeded", 1, 1, None, None, date(2026, 12, 24))
    assert not sources.is_late(prices, fact, at(12, 0, date(2026, 12, 29)))  # Christmas, a weekend
    assert not sources.is_late(prices, fact, at(12, 0, date(2027, 1, 1)) - timedelta(days=1))
    assert sources.is_late(prices, fact, at(12, 0, date(2027, 1, 1)))  # Monday 28 is still missing


# --- one run of the timer


class Timer:
    """The world around `tick`, with a real database and made-up jobs."""

    def __init__(self, engine: Engine) -> None:
        self.engine = engine
        self.now = at(8, 11)
        self.container: str | None = None
        self.closed = False
        self.ran: list[str] = []
        self.told: list[str] = []
        self.lines: list[str] = []
        self.results: dict[str, tuple[str, str | None]] = {}
        """Another status and error than success, for each source."""
        self.silent: tuple[str, ...] = ()
        """These commands end before any source has a row."""
        self.differences = 0
        """Between the two lists of the S&P 500."""
        self.old_code = False
        """From before there was a check of the list."""
        self.waiting = 0
        with engine.connect() as connection:
            database, system = identity(connection)
        self.world = World(
            now=lambda: self.now,
            main=Main("main-postgres-1", "main_data", database, system),
            with_sec=True,
            check_container=lambda: self.container,
            connect=self.connect,
            run=self.run,
            count_waiting=lambda _connection, _day: self.waiting,
            notify=lambda _title, body: self.told.append(body),
            log=self.lines.append,
        )
        self.state = State()

    @contextmanager
    def connect(self) -> Iterator[Connection]:
        if self.closed:
            raise OperationalError("x", {}, Exception())
        with self.engine.connect() as connection:
            yield connection

    def run(self, name: str) -> int:
        self.ran.append(name)
        if name in self.silent:
            return 1
        worst = 0
        with self.engine.begin() as connection:
            for source in sources.WEEKLY if name == "weekly" else sources.DAILY:
                if self.old_code and source == sources.INDEX_CHECK:
                    continue
                result, error = self.results.get(source.name, ("succeeded", None))
                counts: tuple[int | None, int | None] = (503, 480)
                if source == sources.INDEX_CHECK:
                    counts = (503, 503 - self.differences) if error is None else (None, 0)
                day = source.expected(self.now) if source.expected else None
                connection.exec_driver_sql(
                    "INSERT INTO ingest_runs (job, provider, status, expected, received, "
                    "data_through, error, started_at, finished_at) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    (source.job, source.provider, result, *counts, day, error, self.now, self.now),
                )
                worst = {"failed": 1, "partial": worst or 3}.get(result, worst)
        return worst

    def tick(self, now: datetime | None = None) -> str:
        """The state goes through JSON, as between two real runs."""
        self.now = now or self.now
        result = tick(self.world, self.state)
        self.state = State.load(json.loads(json.dumps(self.state.save())))
        return result


@pytest.fixture
def timer(database: Engine) -> Timer:
    return Timer(database)


def test_a_normal_day(timer: Timer) -> None:
    assert timer.tick() == "ran"
    assert timer.ran == ["weekly", "daily"]  # the reports first, the ratios need them
    timer.ran.clear()
    for hour in (9, 12, 13, 20, 21):
        assert timer.tick(at(hour, 30)) == "done"
    assert timer.ran == []
    assert timer.told == []
    assert timer.tick(at(7, 30, FRIDAY + timedelta(days=1))) == "done"  # not before 08:11
    assert timer.tick(at(8, 11, FRIDAY + timedelta(days=1))) == "ran"
    assert timer.ran == ["daily"]


def test_weekly_after_seven_days(timer: Timer) -> None:
    for day in range(8):
        timer.ran.clear()
        timer.tick(at(8, 20 - day, FRIDAY + timedelta(days=day)))
        assert timer.ran == (["weekly", "daily"] if day in (0, 7) else ["daily"])


def test_weekly_fails_and_daily_still_runs(timer: Timer) -> None:
    timer.results["sec (sec_edgar)"] = ("partial", "3 of 503 symbols not read")
    timer.tick()
    assert timer.ran == ["weekly", "daily"]
    assert timer.told == ["sec (sec_edgar): ได้บางส่วน 480/503"]
    assert timer.tick(at(12, 11)) == "done"  # not twice on a day
    timer.ran.clear()
    timer.results.clear()
    timer.tick(at(8, 11, FRIDAY + timedelta(days=1)))
    assert timer.ran == ["weekly", "daily"]
    assert timer.told[1:] == ["sec (sec_edgar): กลับมาปกติ"]


@pytest.mark.parametrize("problem", [OTHER, OFF])
def test_the_database_is_checked_again_after_weekly(timer: Timer, problem: str) -> None:
    run = timer.run

    def change(name: str) -> int:
        timer.container = problem
        return run(name)

    timer.world = replace(timer.world, run=change)
    assert timer.tick() == problem
    assert timer.ran == ["weekly"]
    assert len(timer.told) == 1
    timer.container = None
    timer.world = replace(timer.world, run=run)
    assert timer.tick(at(8, 41)) == "ran"
    assert timer.ran == ["weekly", "daily"]


def test_done_means_the_newest_day_and_not_a_run(timer: Timer) -> None:
    timer.tick()
    with timer.engine.begin() as connection:
        connection.exec_driver_sql(
            "UPDATE ingest_runs SET data_through = '2026-12-16' WHERE job = 'indicators'"
        )
    timer.state.done = {}
    timer.ran.clear()
    assert timer.tick(at(9)) == "ran"
    assert timer.ran == ["daily"]


def test_the_database_is_not_open(timer: Timer) -> None:
    timer.container = OFF
    assert timer.tick(at(8, 11)) == OFF
    for moment in (at(8, 41), at(12, 11), at(12, 41), at(20, 11)):
        assert timer.tick(moment) == OFF
    assert timer.told == [OFF_TEXT]  # once a day
    assert len(timer.lines) == 3  # one line for each slot
    assert timer.tick(at(8, 11, FRIDAY + timedelta(days=1))) == OFF
    assert timer.told == [OFF_TEXT] * 2
    assert timer.ran == []

    timer.container, timer.closed = None, True  # Docker is there, Postgres is still starting
    assert timer.tick(at(8, 41, FRIDAY + timedelta(days=1))) == OFF
    timer.closed = False
    assert timer.tick(at(9, 11, FRIDAY + timedelta(days=1))) == "ran"  # between two slots
    assert len(timer.told) == 2


def test_nothing_is_said_when_the_day_is_done_and_docker_is_closed(timer: Timer) -> None:
    timer.tick()
    timer.container = OFF
    for moment in (at(12, 11), at(20, 11), at(7, 0, FRIDAY + timedelta(days=1))):
        assert timer.tick(moment) == "done"
    assert timer.told == []


def test_the_same_problem_twice_waits_for_the_next_slot(timer: Timer) -> None:
    timer.tick(at(8, 11, FRIDAY - timedelta(days=1)))
    timer.ran.clear()
    timer.results["prices (alpaca)"] = ("partial", "NO_LATEST_BAR 23")
    for moment, result in (
        (at(8, 11), "ran"),
        (at(8, 41), "ran"),  # once more, it may only be now
        (at(9, 11), "waits"),
        (at(11, 41), "waits"),
        (at(12, 11), "ran"),
        (at(12, 41), "waits"),
        (at(20, 11), "ran"),
        (at(20, 41), "waits"),
    ):
        timer.results["prices (alpaca)"] = ("partial", f"NO_LATEST_BAR {moment.hour}")
        assert timer.tick(moment) == result
    assert timer.told == ["prices (alpaca): ได้บางส่วน 480/503"]

    timer.results["prices (alpaca)"] = ("failed", "timeout")
    timer.tick(at(8, 11, FRIDAY + timedelta(days=1)))
    timer.results.clear()
    timer.tick(at(8, 41, FRIDAY + timedelta(days=1)))
    assert timer.told[1:] == ["prices (alpaca): ล้มเหลว", "prices (alpaca): กลับมาปกติ"]


def test_a_command_that_cannot_start(timer: Timer) -> None:
    timer.silent = ("weekly", "daily")
    timer.tick()
    timer.tick(at(8, 41))
    assert timer.told == ["weekly: ล้มเหลว, daily: ล้มเหลว"]
    assert timer.tick(at(9, 11)) == "waits"


def test_the_number_of_waiting_share_counts(timer: Timer) -> None:
    timer.waiting = 2
    timer.tick()
    timer.tick(at(12, 11, FRIDAY + timedelta(days=1)))
    timer.waiting = 0
    timer.tick(at(12, 11, FRIDAY + timedelta(days=2)))
    assert timer.told == ["รออนุมัติจำนวนหุ้น: 2", "รออนุมัติจำนวนหุ้น: 0"]


# --- the check of the list of the S&P 500

CHECK = "index_check (wikipedia)"
DOWN = ("failed", "status 503")


def on(day: int, hour: int = 8, minute: int = 11) -> datetime:
    return at(hour, minute, FRIDAY + timedelta(days=day))


def test_weekly_is_complete_when_wikipedia_is_down(timer: Timer) -> None:
    """The reports of the SEC take an hour. They are not read again every day because of this."""
    timer.results[CHECK] = DOWN
    for day in range(15):
        timer.ran.clear()
        for hour in (8, 12, 20):
            timer.tick(on(day, hour, 20))
        assert timer.ran == (["weekly", "daily"] if day in (0, 7, 14) else ["daily"])
    assert timer.told == [f"{CHECK}: ล้มเหลว"]  # once, and not every week
    timer.results.clear()
    timer.tick(on(21))
    assert timer.told[1:] == [f"{CHECK}: กลับมาปกติ"]


def test_a_database_from_before_the_check(timer: Timer) -> None:
    timer.old_code = True
    timer.tick()
    timer.old_code = False
    timer.ran.clear()
    lines: list[str] = []
    for day in range(1, 8):
        timer.tick(on(day))
        if day == 6:
            with timer.engine.connect() as connection:
                assert status.show(connection, timer.now, lines.append) == 0
    assert timer.ran == [*["daily"] * 6, "weekly", "daily"]
    assert timer.told == []
    assert f"{CHECK:<26}never" in lines
    assert "compared with Wikipedia (CC BY-SA 4.0) on: never" in "\n".join(lines)
    assert not any("the lists" in line for line in lines)


def test_the_number_of_differences_is_told_when_it_changes(timer: Timer) -> None:
    timer.differences = 2
    timer.tick(on(0))
    timer.tick(on(1))
    assert timer.told == ["รายชื่อ S&P 500 ต่างจาก Wikipedia: 2 ตัว"]
    timer.tick(on(7))  # still the same number
    assert len(timer.told) == 1
    timer.differences = 3
    timer.tick(on(14))
    assert timer.told[1:] == ["รายชื่อ S&P 500 ต่างจาก Wikipedia: 3 ตัว"]
    timer.differences = 0
    for day in (21, 22, 28):
        timer.tick(on(day))
    assert timer.told[2:] == ["รายชื่อ S&P 500 ตรงกับ Wikipedia แล้ว"]


def test_a_state_from_before_the_check(timer: Timer) -> None:
    old = timer.state.save()
    del old["differences"]
    timer.state = State.load(old)
    timer.tick()
    assert timer.told == []  # the first check, and the lists are the same
    assert timer.state.differences == 0


def test_a_check_that_fails_does_not_change_the_number(timer: Timer) -> None:
    timer.differences = 2
    timer.tick(on(0))
    timer.results[CHECK] = DOWN
    timer.tick(on(7))
    assert timer.state.differences == 2
    assert timer.told[1:] == [f"{CHECK}: ล้มเหลว"]
    timer.results.clear()
    timer.tick(on(14))
    assert timer.told[2:] == [f"{CHECK}: กลับมาปกติ"]  # and not the 2 again


def test_a_first_check_that_fails_is_no_number(timer: Timer) -> None:
    timer.results[CHECK] = DOWN
    timer.tick()
    assert timer.state.differences is None


def test_status_of_the_check(timer: Timer) -> None:
    def shown(moment: datetime) -> tuple[int, str]:
        lines: list[str] = []
        with timer.engine.connect() as connection:
            return status.show(connection, moment, lines.append), "\n".join(lines)

    timer.tick(on(0))
    assert "on: 2026-12-18\n  the lists are the same\n" in shown(on(0, 9))[1]
    timer.differences = 2
    timer.tick(on(7))
    warnings, words = shown(on(7, 9))
    assert warnings == 0  # a difference is not a problem of a source
    assert "on: 2026-12-25\n  the lists differ, symbols: 2. Run `qts index check`" in words
    timer.results[CHECK] = DOWN
    timer.tick(on(14))
    warnings, words = shown(on(14, 9))
    assert warnings == 0
    assert "on: 2026-12-25\n  the lists differ, symbols: 2" in words  # the last good one
    assert "index_check (wikipedia)   failed     2026-12-25" in words
    timer.tick(on(18))
    assert shown(on(18, 9))[0] == 1  # more than ten days


# --- a command that cannot start, while something else has failed


def test_daily_cannot_start_while_a_weekly_source_has_failed(timer: Timer) -> None:
    timer.results[CHECK] = DOWN
    timer.tick(on(0))
    timer.silent = ("daily",)
    timer.tick(on(1))
    assert timer.told == [f"{CHECK}: ล้มเหลว", "daily: ล้มเหลว"]
    timer.silent = ()
    timer.tick(on(1, 12))
    assert timer.told[2:] == ["daily: กลับมาปกติ"]


@pytest.mark.parametrize(("source", "day"), [(CHECK, 7), ("sec (sec_edgar)", 1)])
def test_weekly_cannot_start_while_a_weekly_source_has_failed(
    timer: Timer, source: str, day: int
) -> None:
    """The failure is from the run before this one, so it explains nothing."""
    timer.results[source] = DOWN
    timer.tick(on(0))
    timer.silent = ("weekly",)
    timer.tick(on(day))
    assert timer.ran[-2:] == ["weekly", "daily"]
    assert timer.told == [f"{source}: ล้มเหลว", "weekly: ล้มเหลว"]


def test_weekly_cannot_start_while_a_daily_source_fails(timer: Timer) -> None:
    timer.results["prices (alpaca)"] = ("failed", "timeout")
    timer.silent = ("weekly",)
    timer.tick()
    assert timer.told == ["prices (alpaca): ล้มเหลว, weekly: ล้มเหลว"]


@pytest.mark.parametrize("source", ["prices (alpaca)", "sec (sec_edgar)", CHECK])
def test_a_source_that_fails_is_told_once_and_without_its_command(
    timer: Timer, source: str
) -> None:
    timer.results[source] = DOWN
    for hour in (8, 12, 20):
        timer.tick(on(0, hour, 15))
    timer.tick(on(1))
    assert timer.told == [f"{source}: ล้มเหลว"]


def test_another_ingest_is_running(timer: Timer) -> None:
    with one_at_a_time(timer.engine):
        assert timer.tick() == "busy"
    assert timer.told == timer.ran == []
    assert timer.tick(at(8, 41)) == "ran"


def _other_port(timer: Timer) -> None:
    timer.container = OTHER


def _other_server(timer: Timer) -> None:
    """The same names, but somebody made the volume again."""
    timer.world = replace(timer.world, main=replace(timer.world.main, system="1"))


def _newer_tables(timer: Timer) -> None:
    with timer.engine.begin() as connection:
        connection.exec_driver_sql("UPDATE alembic_version SET version_num = 'of_a_branch'")


@pytest.mark.parametrize(
    ("change", "problem"),
    [(_other_port, OTHER), (_other_server, OTHER), (_newer_tables, SCHEMA)],
)
def test_a_database_that_is_not_ours(
    timer: Timer, change: Callable[[Timer], None], problem: str
) -> None:
    change(timer)
    for moment in (at(8, 11), at(8, 41), at(12, 11)):
        assert timer.tick(moment) == problem
    assert timer.ran == []
    assert len(timer.told) == 1
    assert "จึงหยุด" in timer.told[0]


# --- which container


def container(name: str, port: str | None, volume: str = "main_data") -> str:
    ports = {"5432/tcp": [{"HostIp": "127.0.0.1", "HostPort": port}] if port else None}
    mounts = [{"Type": "volume", "Name": volume, "Destination": "/var/lib/postgresql"}]
    labels = {"com.docker.compose.project.working_dir": "/made/up"}
    return json.dumps([f"/{name}", ports, mounts, labels])


def fake_docker(*lines: str, running: bool = True) -> Callable[[Any], str | None]:
    def ask(arguments: Any) -> str | None:
        assert arguments[0] in ("ps", "inspect")  # it never starts or changes anything
        if not running:
            return None
        return "\n".join("id" for _ in lines) if arguments[0] == "ps" else "\n".join(lines)

    return ask


def test_the_container_on_the_port() -> None:
    main = Main("main-postgres-1", "main_data", "x", "1")
    good = container("main-postgres-1", "5432")
    test = container("qts-test-1", "61234", "")
    worktree = container("worktree-postgres-1", "5432", "worktree_data")
    again = container("main-postgres-1", "5432", "new_data")
    assert on_port(fake_docker(test, good)) == Container("main-postgres-1", "main_data", "/made/up")
    assert check_container(fake_docker(test, good), main) is None
    assert check_container(fake_docker(worktree), main) == OTHER
    assert check_container(fake_docker(again), main) == OTHER
    assert check_container(fake_docker(test, container("main-postgres-1", None)), main) == OFF
    assert check_container(fake_docker(), main) == OFF
    assert check_container(fake_docker(running=False), main) == OFF


def test_only_the_port_of_this_computer() -> None:
    good = "postgresql+psycopg://me:secret@127.0.0.1:5432/x"
    assert local_address(good) == good
    assert local_address("postgresql+psycopg://me:secret@localhost/x") == good
    for bad in (
        "",
        "nonsense",
        "postgresql://me:secret@example.invalid:5432/x",
        "postgresql://me:secret@127.0.0.1:5433/x",
        "postgresql://me:secret@127.0.0.1:5432/x?host=example.invalid",
        "postgresql://me:secret@127.0.0.1:5432",
    ):
        with pytest.raises(ScheduleError) as error:
            local_address(bad)
        assert "secret" not in str(error.value)


# --- qts status


def test_status(timer: Timer) -> None:
    timer.tick()
    lines: list[str] = []
    with timer.engine.begin() as connection:
        connection.exec_driver_sql(
            "UPDATE ingest_runs SET data_through = '2026-12-01' WHERE job = 'reference'"
        )
    with timer.engine.connect() as connection:
        assert status.show(connection, at(9), lines.append) == 0
    shown = "\n".join(lines)
    assert "prices (alpaca)           succeeded  2026-12-18 08:11   2026-12-17" in shown
    assert "2026-12-01" not in shown  # `checked_at` of our file is not a check with Wikipedia

    lines.clear()
    with timer.engine.connect() as connection:
        late = status.show(connection, at(9, 0, date(2026, 12, 23)), lines.append)
    assert late == 7  # the Fed and the weekly ones are not late yet
    assert lines[-1].startswith("WARNING: 7 sources")


def test_status_of_the_timer(timer: Timer) -> None:
    timer.results["prices (alpaca)"] = ("failed", "timeout")
    timer.tick()
    lines: list[str] = []
    main = {"container": "main-postgres-1", "volume": "main_data"}
    config = {"branch": "main", "commit": "0123456789abcdef", "main": main}
    status.show_timer(config, timer.state.save(), True, lines.append)
    assert "  code: main at 0123456789ab" in lines
    assert "  known problems: prices (alpaca) failed" in lines
    lines.clear()
    status.show_timer({}, {}, False, lines.append)
    assert lines == ["timer: not installed"]


def test_utc_times_of_runs_are_shown_in_local_time(timer: Timer) -> None:
    timer.now = datetime(2026, 12, 18, 1, 30, tzinfo=UTC)
    timer.run("daily")
    lines: list[str] = []
    with timer.engine.connect() as connection:
        status.show(connection, at(9), lines.append)
    assert "2026-12-18 08:30" in lines[1]


def test_trial_fails() -> None:
    raise AssertionError("CI trial: fails on purpose")
