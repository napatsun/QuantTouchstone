"""Is everything there that should be there by now (spec 10, section 5.1)?

"Done" means that every source has the newest day that it can have, not that a run took place.
The sources and their days are in `app.db`, because the API uses the same rules.
"""

import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from app.db.days import last_morning
from app.db.sources import DAILY, FACTS, INDEX_CHECK, SEC, WEEKLY, Facts, Source, to_facts
from sqlalchemy import Connection, text


def read_facts(connection: Connection) -> Facts:
    found = to_facts(connection.execute(text(FACTS)).mappings())
    connection.commit()
    return found


LAST_CHECK = """
    SELECT finished_at, expected - received AS differences FROM ingest_runs
    WHERE job = :job AND provider = :provider AND status = 'succeeded' AND NOT is_demo
    ORDER BY id DESC LIMIT 1
"""


@dataclass(frozen=True)
class ListCheck:
    """The last time that our list of the S&P 500 could be compared with the one in Wikipedia."""

    finished_at: datetime
    differences: int


def read_check(connection: Connection) -> ListCheck | None:
    """A check that failed after it changes nothing. None if there never was one."""
    names = {"job": INDEX_CHECK.job, "provider": INDEX_CHECK.provider}
    row = connection.execute(text(LAST_CHECK), names).one_or_none()
    connection.commit()
    return ListCheck(row.finished_at, row.differences) if row else None


def expected_days(moment: datetime) -> dict[str, str]:
    """What must be there for the day to be done. `moment` is 08:11 of the day."""
    days = {source.name: source.expected(moment) for source in DAILY if source.expected}
    return {name: str(day) for name, day in days.items()} | {"cleanup": str(moment.date())}


def daily_done(facts: Facts, moment: datetime) -> bool:
    """`moment` is 08:11 of the day. The cleanup has no data, so it has to run after that."""
    for source in DAILY:
        fact = facts.get(source)
        if fact is None or fact.succeeded_at is None:
            return False
        if source.expected is None:
            if fact.succeeded_at < moment:
                return False
        elif fact.through is None or fact.through < source.expected(moment):
            return False
    return True


def missing_now(facts: Facts, now: datetime) -> int:
    """How many daily sources do not have the newest day that exists at `now`, maybe newer than what
    the timer waits for. Only for a run that the owner asked for (section 5.2)."""
    morning = last_morning(now)
    return sum(
        fact is None
        or fact.succeeded_at is None
        or (
            fact.succeeded_at < morning
            if source.expected is None
            else fact.through is None or fact.through < source.expected(now)
        )
        for source, fact in ((source, facts.get(source)) for source in DAILY)
    )


LAST_RUNS = """
    SELECT DISTINCT ON (job, provider) job, provider, status, error,
      coalesce(finished_at, started_at) AS ended_at
    FROM ingest_runs WHERE NOT is_demo ORDER BY job, provider, id DESC
"""


@dataclass(frozen=True)
class WeeklyFailure:
    ended_at: datetime
    refused: bool
    """The SEC answered 403 or 429."""


def weekly_failure(connection: Connection, with_sec: bool) -> WeeklyFailure | None:
    """The newest run of a source that `qts weekly` needs, of those that are not complete."""
    needed = {(one.job, one.provider) for one in needed_weekly(with_sec)}
    rows = connection.execute(text(LAST_RUNS)).all()
    connection.commit()
    found = [
        WeeklyFailure(row.ended_at, bool(re.search(r"status (403|429)", row.error or "")))
        for row in rows
        if (row.job, row.provider) in needed and row.status != "succeeded"
    ]
    return max(found, key=lambda one: one.ended_at, default=None)


def needed_weekly(with_sec: bool) -> list[Source]:
    return [source for source in WEEKLY if source.needed and (source != SEC or with_sec)]


def weekly_done_on(facts: Facts, with_sec: bool, zone: Any) -> date | None:
    """The day of the last complete `qts weekly`. Without an email the reports are skipped."""
    days = []
    for source in needed_weekly(with_sec):
        fact = facts.get(source)
        if fact is None or fact.succeeded_at is None:
            return None
        days.append(fact.succeeded_at.astimezone(zone).date())
    return min(days)
