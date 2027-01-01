"""Share counts that wait for the owner (spec 03, section 3.6), for `qts shares` and for the web.

The state is in the report that is stored: a count waits until the next `qts ingest sec`, also after
it was approved. A decision is only a new row in `share_approvals`, and nothing here starts a job.
"""

import json
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Any

from psycopg.errors import LockNotAvailable
from sqlalchemy import Connection, Engine, text
from sqlalchemy.exc import OperationalError

from app.db.approvals import APPROVED, OWNER, REVOKED, Approval, Decisions, add, read, revoke
from app.db.queue import INGEST_LOCK
from app.db.rights import RULES, is_hosted

HELD = ("FAR_FROM_AVERAGE", "APPROVAL_EXPIRED", "APPROVAL_REVOKED")
"""Empty until the owner decides."""
WAITING = "SHARES_WAIT_FOR_APPROVAL"
"""A warning: still the number of the last approval."""
# About `note`, the note of `shares_outstanding`.
WAITS = "(note ->> 'empty' = ANY(:held) OR note -> 'warnings' @> CAST(:waiting AS jsonb))"
WAITS_VALUES = {"held": list(HELD), "waiting": json.dumps([{"code": WAITING}])}

MEMBERS = """
    SELECT i.id, i.symbol, i.provider_ids ->> 'sec_edgar' AS cik
    FROM universe_members m JOIN instruments i ON i.id = m.instrument_id
    WHERE m.universe_code = 'SP500' AND NOT i.is_demo AND m.valid_from <= :today
      AND (m.valid_to IS NULL OR m.valid_to >= :today)
    ORDER BY i.symbol
"""
"""The ones that `qts ingest sec` reads."""
NEWEST = f"""
    SELECT i.id, i.symbol, i.name_en, i.sources, f.accession, f.shares_as_of, f.filed_at,
      f.shares_outstanding, n.note, coalesce({WAITS}, false) AS waits
    FROM instruments i CROSS JOIN LATERAL (
      SELECT * FROM fundamentals WHERE instrument_id = i.id AND source = 'sec_edgar'
      ORDER BY as_of DESC LIMIT 1) f
    CROSS JOIN LATERAL (SELECT f.notes -> 'shares_outstanding' AS note) n
    WHERE NOT i.is_demo
"""  # noqa: S608 - a constant

LOCK_SECONDS = 2
ON_THE_WEB = "taken back by the owner on the web"
"""The reason in the table. The web sends no text."""

NO_PROPOSAL, OUT_OF_RANGE = "NO_PROPOSAL", "PROPOSAL_OUT_OF_RANGE"
UNVESTED, OTHER_DAY, AFTER_MERGER = "UNVESTED_SHARES", "OTHER_DAY", "AFTER_MERGER"


class UnknownError(LookupError):
    """No member with this symbol, or no decision about this report."""


class IngestRunningError(Exception):
    """A `qts` command has the lock."""


class RefusedError(Exception):
    def __init__(self, reason: str, blocked_by: tuple[str, ...] = ()) -> None:
        super().__init__(reason)
        self.reason, self.blocked_by = reason, blocked_by


@dataclass(frozen=True)
class Pending:
    """A count that waits in the stored report."""

    row: Any
    """Of NEWEST."""
    approval: Approval | None
    """The one that the next `qts ingest sec` will use. None: the owner has to decide."""
    last: Approval | None
    """The newest other approval that counts."""
    blocked_by: tuple[str, ...]
    """Why it cannot be approved on the web. Empty for one that is approved."""
    automatic_stopped: bool


@dataclass(frozen=True)
class Decided:
    approval: Approval
    decision: str
    is_new: bool
    automatic_stopped: bool


def waiting(connection: Connection) -> list[Any]:
    """Every count that waits, as rows of NEWEST. Also of companies that left the index."""
    return list(connection.execute(text(f"{NEWEST} AND {WAITS} ORDER BY i.symbol"), WAITS_VALUES))


@dataclass(frozen=True)
class Unused:
    """Decisions of the owner that no number uses yet."""

    count: int
    is_new: bool
    """One of them was made after the last time that the reports were read, also in part. If not,
    to read them again right away would change nothing that the last time could not."""


LAST_READ = """
    SELECT max(started_at) FILTER (WHERE status = 'succeeded') AS complete, max(started_at) AS any
    FROM ingest_runs WHERE job = 'sec' AND provider = 'sec_edgar' AND NOT is_demo
      AND status IN ('succeeded', 'partial')
"""


def unused(connection: Connection, today: date) -> Unused:
    """Only of members of today: nobody reads the reports of the others again.

    An approval is used when its count does not wait any more. What is taken back is used after the
    next complete read, or before that when the stored report has no number left to take away.
    """
    ids, decisions = _members(connection, today), read(connection)
    read_at = connection.execute(text(LAST_READ)).one()
    used_next = (
        _approval_of(decisions, row.symbol, row.accession, row.note["cover"])
        for row in waiting(connection)
        if row.id in ids
    )
    times = [one.decided_at for one in used_next if one]
    newest = {(one.symbol, one.accession): (what, one) for what, one in decisions.history}
    back = [one for what, one in newest.values() if what == REVOKED and one.decided_by == OWNER]
    members = set(ids.values())
    rows = connection.execute(text(NEWEST), WAITS_VALUES).all() if back else []
    empty = {row.symbol for row in rows if row.note and row.note.get("empty") in HELD}
    times += [
        one.decided_at
        for one in back
        if one.symbol in members - empty
        and (read_at.complete is None or one.decided_at > read_at.complete)
    ]
    return Unused(len(times), any(read_at.any is None or at > read_at.any for at in times))


def fits(use: float, cover: float) -> bool:
    return 0 < use <= cover


def proposal_problem(note: Any) -> str | None:
    if note["proposed"] is None:
        return NO_PROPOSAL
    return None if fits(note["proposed"], note["cover"]) else OUT_OF_RANGE


def to_approval(row: Any, use: float, now: datetime, method: str | None = None) -> Approval:
    """Of a count that waits, by the owner and without a warning."""
    note = row.note
    return Approval(
        symbol=row.symbol,
        accession=row.accession,
        cover_shares=note["cover"],
        cover_as_of=date.fromisoformat(note["cover_as_of"]),
        use_shares=use,
        method=(method or note["method"]).strip(),
        url=note["url"],
        decided_by=OWNER,
        decided_at=now,
    )


def pending(connection: Connection, today: date) -> list[Pending]:
    """What the web shows: only members of today, because nobody reads the others again."""
    ids, decisions = _members(connection, today), read(connection)
    return [_pending(row, decisions) for row in waiting(connection) if row.id in ids]


def approve(
    engine: Engine, today: date, symbol: str, accession: str, cover: float, use: float
) -> Decided:
    """Store the proposed number, if the owner has seen what waits now."""
    with _alone(engine) as connection:
        row, decisions = _newest(connection, today, symbol), read(connection)
        if row is None:
            raise RefusedError("not_waiting")
        if not row.waits:
            # The same request again, after the next ingest.
            done = _approval_of(decisions, symbol, accession, cover)
            if done is None or row.accession != accession:
                raise RefusedError("not_waiting")
            return _again(done, use, decisions)
        if (row.accession, row.note["cover"]) != (accession, cover):
            raise RefusedError("report_changed")
        one = _pending(row, decisions)
        if one.approval:
            return _again(one.approval, use, decisions)
        if one.blocked_by:
            raise RefusedError("only_command", one.blocked_by)
        if row.note["proposed"] != use:
            raise RefusedError("report_changed")
        new = to_approval(row, use, _now(connection, row.id))
        add(connection, [new])
        return Decided(new, APPROVED, True, symbol in read(connection).blocked)


def take_back(engine: Engine, today: date, symbol: str, accession: str) -> Decided:
    """Also stops automatic approvals of the symbol, until the owner approves one."""
    with _alone(engine) as connection:
        ids, decisions = _members(connection, today), read(connection)
        number = next((number for number, name in ids.items() if name == symbol), None)
        if number is None:
            raise UnknownError
        about = (symbol, accession)
        valid = [one for one in decisions.valid if (one.symbol, one.accession) == about]
        if valid:
            now = _now(connection, number)
            revoke(connection, valid[-1], now, ON_THE_WEB)
            one = replace(valid[-1], decided_by=OWNER, decided_at=now, method=ON_THE_WEB)
            return Decided(one, REVOKED, True, symbol in read(connection).blocked)
        for decision, one in reversed(decisions.history):  # the same request again
            if decision == REVOKED and (one.symbol, one.accession) == about:
                return Decided(one, REVOKED, False, symbol in decisions.blocked)
        raise UnknownError


def _again(one: Approval, use: float, decisions: Decisions) -> Decided:
    if one.use_shares != use:
        raise RefusedError("already_decided")
    return Decided(one, APPROVED, False, one.symbol in decisions.blocked)


def _pending(row: Any, decisions: Decisions) -> Pending:
    approval = _approval_of(decisions, row.symbol, row.accession, row.note["cover"])
    others = [one for one in decisions.valid if one.symbol == row.symbol and one != approval]
    return Pending(
        row=row,
        approval=approval,
        last=others[-1] if others else None,
        blocked_by=() if approval else _blocked_by(row, decisions),
        automatic_stopped=row.symbol in decisions.blocked,
    )


def _approval_of(
    decisions: Decisions, symbol: str, accession: str, cover: float
) -> Approval | None:
    """As `hold` in pipelines/providers/sec_edgar looks for it."""
    about = (symbol, accession, cover)
    return next(
        (o for o in decisions.valid if (o.symbol, o.accession, o.cover_shares) == about), None
    )


def _blocked_by(row: Any, decisions: Decisions) -> tuple[str, ...]:
    problem = proposal_problem(row.note)
    found = [problem] if problem else []
    # Also one that was taken back: else to take it back and approve again would lose its warning.
    last = next(
        (
            one
            for decision, one in reversed(decisions.history)
            if decision == APPROVED and one.symbol == row.symbol
        ),
        None,
    )
    if last and last.unvested_shares:
        found.append(UNVESTED)
    if last and last.other_day:
        found.append(OTHER_DAY)
    if last and last.ratios != "ok":
        found.append(AFTER_MERGER)
    return tuple(found)


def _members(connection: Connection, today: date) -> dict[int, str]:
    rows = connection.execute(text(MEMBERS), {"today": today})
    found = {row.id: row.symbol for row in rows}
    if is_hosted():  # not one that `Reader` hides
        rule = f"SELECT id FROM instruments WHERE {RULES['instruments']}"  # noqa: S608 - constants
        shown = set(connection.execute(text(rule)).scalars())
        found = {number: symbol for number, symbol in found.items() if number in shown}
    return found


def _newest(connection: Connection, today: date, symbol: str) -> Any:
    """None: no report of this member is stored."""
    ids = _members(connection, today)
    number = next((number for number, name in ids.items() if name == symbol), None)
    if number is None:
        raise UnknownError
    values = {**WAITS_VALUES, "number": number}
    return connection.execute(text(f"{NEWEST} AND i.id = :number"), values).one_or_none()


@contextmanager
def _alone(engine: Engine) -> Iterator[Connection]:
    """One transaction with the lock of `qts ingest` and `qts shares`, to check and to write.

    An ingest decides with the approvals that it read at its start, so none may change meanwhile.
    """
    with engine.begin() as connection:
        connection.execute(text(f"SET LOCAL lock_timeout = '{LOCK_SECONDS}s'"))
        try:
            connection.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": INGEST_LOCK})
        except OperationalError as error:
            if isinstance(error.orig, LockNotAvailable):
                raise IngestRunningError from None
            raise
        connection.execute(text("SET LOCAL lock_timeout TO DEFAULT"))
        yield connection


def _now(connection: Connection, number: int) -> datetime:
    """Of the database, with the lock. After every earlier decision of the instrument, also when the
    clock of `qts` was ahead, because the order of the decisions counts."""
    now: datetime = connection.execute(
        text(
            "SELECT greatest(clock_timestamp(), max(decided_at) + interval '1 microsecond') "
            "FROM share_approvals WHERE instrument_id = :number"
        ),
        {"number": number},
    ).scalar_one()
    return now
