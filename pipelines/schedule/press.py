"""A run that the owner asked for with "update now" (spec 10, section 5.2).

It skips what keeps the timer quiet: the day is done, the same problem twice, weekly once a day. It
never skips a look at the database: the right one, the version of its tables and the lock.

What the timer remembers stays as it is: its own day, its notifications and the slot. Only two
things count for both, because the sources do not care who asks: a try of `qts weekly`, and a
problem.
"""

from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from typing import Any

from app.db import updates
from app.db.days import last_morning
from app.db.share_counts import Unused, unused
from app.db.sources import DAILY, WEEK, Facts
from app.db.updates import Answer
from sqlalchemy import Connection
from sqlalchemy.exc import OperationalError

from pipelines.schedule import due
from pipelines.schedule.database import OFF, OTHER, SCHEMA, is_busy
from pipelines.schedule.tick import State, World, cause_of, check_database, latest_slot

PROBLEMS = {
    OFF: updates.DOCKER_OFF,
    OTHER: updates.OTHER_DATABASE,
    SCHEMA: updates.OTHER_VERSION,
}
AFTER_A_FAILURE = timedelta(minutes=30)
"""Of `qts weekly`. Longer than the 10 minutes after a 403 or 429 of the SEC."""
UNTIL_PUBLISHED = timedelta(minutes=10)


@dataclass(frozen=True)
class _Seen:
    """What the database says."""

    facts: Facts
    unused: Unused
    failure: due.WeeklyFailure | None
    weekly_done: date | None
    missing: int


def press(world: World, state: State, answer: Answer) -> Answer:
    """Changes `state`. Returns the answer with its result."""
    now = world.now()
    found = _press(world, state, now)
    return replace(
        answer, **{"state": updates.FINISHED, "finished_at": max(world.now(), now), **found}
    )


def _press(world: World, state: State, now: datetime) -> dict[str, Any]:
    slot = latest_slot(now)
    if problem := check_database(world):
        return {"result": PROBLEMS[problem]}
    try:
        with world.connect() as connection:
            if is_busy(connection):
                return {"result": updates.BUSY}
            before = _look(connection, world, now)
    except OperationalError:
        return {"result": updates.DOCKER_OFF}

    wanted = _wants_reports(before, world, slot)
    wait = _wait(before.failure, now) if wanted else None
    runs_weekly = wanted and wait is None
    runs_daily = runs_weekly or before.missing > 0
    codes = {}
    if runs_weekly:
        state.weekly_tried = str(slot.date())
        state.done = {}  # as in a run of the timer: new reports change the ratios
        codes["weekly"] = world.run("weekly")
        if problem := check_database(world):
            return {"result": PROBLEMS[problem]}
    if runs_daily:
        codes["daily"] = world.run("daily")
    try:
        with world.connect() as connection:
            after = _look(connection, world, now)
    except OperationalError:
        return {"result": updates.DOCKER_OFF}

    reports = _reports(before, after, world, wanted=wanted, ran=runs_weekly)
    result = _result(before, after, codes, reports)
    if runs_daily and result != updates.NOT_PUBLISHED:
        _remember_problem(state, after.facts, codes, slot, last_morning(now))
    retry: dict[str, Any] = {}
    if result == updates.NOT_PUBLISHED:
        retry = {
            "retry_at": max(world.now(), now) + UNTIL_PUBLISHED,
            "retry_reason": updates.NOT_PUBLISHED,
        }
    elif after.failure and _wants_reports(after, world, slot):
        reason = updates.SEC_REFUSED if after.failure.refused else updates.WEEKLY_FAILED
        if again := _wait(after.failure, max(world.now(), now)):
            retry = {"retry_at": again, "retry_reason": reason}
    return {
        "result": result,
        "reports": reports,
        "unused_decisions": after.unused.count,
        "missing_sources": after.missing,
        **retry,
    }


def _look(connection: Connection, world: World, now: datetime) -> _Seen:
    facts = due.read_facts(connection)
    found = unused(connection, now.date())
    connection.commit()
    return _Seen(
        facts=facts,
        unused=found,
        failure=due.weekly_failure(connection, world.with_sec),
        weekly_done=due.weekly_done_on(facts, world.with_sec, now.tzinfo),
        missing=due.missing_now(facts, now),
    )


def _wants_reports(seen: _Seen, world: World, slot: datetime) -> bool:
    """A week is over, or the owner decided something that could be used now."""
    last = seen.weekly_done
    is_due = last is None or slot.date() - last >= WEEK
    return is_due or (seen.unused.is_new and world.with_sec)


def _wait(failure: due.WeeklyFailure | None, now: datetime) -> datetime | None:
    """Until when `qts weekly` must not ask again. A failure in the future is a wrong clock."""
    if failure is None or failure.ended_at > now + updates.FRESH:
        return None
    until = failure.ended_at.astimezone(now.tzinfo) + AFTER_A_FAILURE
    return until if now < until else None


def _reports(before: _Seen, after: _Seen, world: World, *, wanted: bool, ran: bool) -> str:
    if not ran:
        if wanted:
            return updates.TOO_SOON
        no_email = after.unused.count and not world.with_sec
        return updates.NOT_SET_UP if no_email else updates.NOT_NEEDED
    statuses = []
    for source in due.needed_weekly(world.with_sec):
        fact, old = after.facts.get(source), before.facts.get(source)
        is_new = fact is not None and (old is None or old.number != fact.number)
        statuses.append(fact.status if fact and is_new else "failed")
    if all(status == "succeeded" for status in statuses):
        return updates.READ
    return updates.PARTLY if set(statuses) <= {"succeeded", "partial"} else updates.FAILED


def _result(before: _Seen, after: _Seen, codes: dict[str, int], reports: str) -> str:
    good = True
    if "daily" in codes:
        new = [
            fact.status
            for source in DAILY
            if (fact := after.facts.get(source))
            and (source not in before.facts or before.facts[source].number != fact.number)
        ]
        if not new:
            return updates.FAILED  # it could not even start
        good = len(new) == len(DAILY) and set(new) == {"succeeded"}
    if not good or after.unused.count or reports not in (updates.NOT_NEEDED, updates.READ):
        return updates.INCOMPLETE
    if after.missing:
        return updates.NOT_PUBLISHED
    return updates.UPDATED if codes else updates.COMPLETE


def _remember_problem(
    state: State, facts: Facts, codes: dict[str, int], slot: datetime, morning: datetime
) -> None:
    """As after a run of the timer, and with its rule for a day that is done."""
    done = due.daily_done(facts, morning)
    cause = cause_of(facts, codes)
    state.tried_in = slot.isoformat()
    state.hold = not done and cause == state.cause
    state.cause = None if done else cause
