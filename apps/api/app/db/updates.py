"""How the API asks the timer for a run, and how the timer answers (spec 10, section 5.2).

Two small files in the folder of the timer. The API writes only the request, the timer writes only
the answer. Neither has a symbol, a price, a path or the text of an error. The keys of the sources
are in another file of that folder, which nothing here opens.

Nobody waits for the other side: `round_lock` is held during a whole run of the timer, and the
system lets go of it also when the run is killed. So it says for sure if a run is going on.
"""

import json
import os
import stat
import tempfile
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager, suppress
from dataclasses import asdict, dataclass, fields, replace
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Connection, text

from app.db.queue import INGEST_LOCK

LABEL = "local.quanttouchstone.schedule"
FRESH = timedelta(minutes=2)
"""After this nobody waits for the request any more, so it may not start anything."""
AHEAD = timedelta(seconds=5)
"""A clock that was set back a little. What is further in the future is not believed."""
LARGEST_NOTE, LARGEST_CONFIG = 4_096, 65_536  # bytes

REQUESTED, RUNNING, FINISHED, NOT_STARTED = "requested", "running", "finished", "not_started"
# What came of it
UPDATED, COMPLETE = "updated", "complete"
NOT_PUBLISHED, INCOMPLETE = "not_published", "incomplete"
BUSY, DOCKER_OFF = "busy", "docker_off"
OTHER_DATABASE, OTHER_VERSION, FAILED = "other_database", "other_version", "failed"
RESULTS = (
    *(UPDATED, COMPLETE, NOT_PUBLISHED, INCOMPLETE),
    *(BUSY, DOCKER_OFF, OTHER_DATABASE, OTHER_VERSION, FAILED),
)
# What came of the reports of the SEC
NOT_NEEDED, READ, PARTLY, TOO_SOON = "not_needed", "read", "partial", "too_soon"
NOT_SET_UP = "not_set_up"
REPORTS = (NOT_NEEDED, READ, PARTLY, FAILED, TOO_SOON, NOT_SET_UP)
# Why to wait until `retry_at`
WEEKLY_FAILED, SEC_REFUSED = "weekly_failed", "sec_refused"
RETRY = (NOT_PUBLISHED, WEEKLY_FAILED, SEC_REFUSED)


@dataclass(frozen=True)
class Paths:
    root: Path
    agents: Path

    @classmethod
    def of(cls, home: Path) -> Paths:
        return cls(home / ".local/share/quanttouchstone", home / "Library/LaunchAgents")

    @property
    def request(self) -> Path:
        return self.root / "request.json"

    @property
    def taken(self) -> Path:
        """The request, from when the timer has it until the answer is there."""
        return self.root / "request-taken.json"

    @property
    def answer(self) -> Path:
        return self.root / "answer.json"

    @property
    def round(self) -> Path:
        return self.root / "round.lock"

    @property
    def press(self) -> Path:
        """Only one request at a time is made, also with two APIs."""
        return self.root / "press.lock"

    @property
    def config(self) -> Path:
        """What the owner confirmed. It has no key."""
        return self.root / "schedule.json"

    @property
    def plist(self) -> Path:
        return self.agents / f"{LABEL}.plist"

    @property
    def understands(self) -> Path:
        """This file in the code of the timer. Older code would not see a request."""
        return self.root / "app/apps/api/app/db/updates.py"

    @property
    def own(self) -> tuple[Path, ...]:
        return self.request, self.taken, self.answer, self.round, self.press


@dataclass(frozen=True)
class Request:
    id: str
    at: datetime

    def is_fresh(self, now: datetime, since: datetime | None = None) -> bool:
        """`since`: when the run started that takes it. What came during that run is not too old."""
        if self.at > now + AHEAD:
            return False
        return now - self.at <= FRESH or (since is not None and self.at >= since)


@dataclass(frozen=True)
class Answer:
    """Only an id, times, states and counts."""

    id: str
    asked_at: datetime
    started_at: datetime
    state: str = RUNNING
    finished_at: datetime | None = None
    result: str | None = None
    reports: str | None = None
    unused_decisions: int | None = None
    missing_sources: int | None = None
    """How many sources do not have the newest day that they can have."""
    retry_at: datetime | None = None
    retry_reason: str | None = None


# --- files


def read_private(path: Path, largest: int = LARGEST_NOTE) -> dict[str, Any] | None:
    """A JSON object from a plain file of this user. Everything else is the same as no file."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        descriptor = os.open(path, flags)
    except OSError:
        return None
    with os.fdopen(descriptor, "rb") as file:
        about = os.fstat(descriptor)
        if not stat.S_ISREG(about.st_mode) or about.st_size > largest:
            return None
        if hasattr(os, "getuid") and about.st_uid != os.getuid():
            return None
        content = file.read(largest + 1)
    if len(content) > largest:
        return None
    try:
        found = json.loads(content)
    except ValueError, RecursionError:
        return None
    return found if isinstance(found, dict) else None


@contextmanager
def _written(path: Path, content: dict[str, Any]) -> Iterator[str]:
    """The name of a complete new file next to `path`, with mode 600."""
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as file:
            json.dump(content, file, default=_plain)
        yield temporary
    finally:
        Path(temporary).unlink(missing_ok=True)


def _plain(value: object) -> str:
    if isinstance(value, datetime):
        return value.isoformat()
    raise TypeError(type(value).__name__)


def _time(value: object) -> datetime:
    found = datetime.fromisoformat(value) if isinstance(value, str) else None
    if found is None or found.tzinfo is None:
        raise ValueError
    return found


def _request(path: Path) -> Request | None:
    content = read_private(path)
    try:
        return Request(str(UUID((content or {})["id"])), _time((content or {})["at"]))
    except KeyError, TypeError, ValueError, AttributeError:
        return None


def read_answer(paths: Paths) -> Answer | None:
    """Only values that are known here, so nothing else can reach the web."""
    content = read_private(paths.answer)
    if content is None:
        return None
    try:
        found = Answer(
            id=str(UUID(content["id"])),
            asked_at=_time(content["asked_at"]),
            started_at=_time(content["started_at"]),
            state=_one_of((RUNNING, FINISHED), content["state"]),
            finished_at=_maybe(_time, content.get("finished_at")),
            result=_maybe(lambda one: _one_of(RESULTS, one), content.get("result")),
            reports=_maybe(lambda one: _one_of(REPORTS, one), content.get("reports")),
            unused_decisions=_maybe(_count, content.get("unused_decisions")),
            missing_sources=_maybe(_count, content.get("missing_sources")),
            retry_at=_maybe(_time, content.get("retry_at")),
            retry_reason=_maybe(lambda one: _one_of(RETRY, one), content.get("retry_reason")),
        )
    except KeyError, TypeError, ValueError, AttributeError:
        return None
    is_over = found.finished_at is not None and found.result is not None
    return found if is_over == (found.state == FINISHED) else None


def _maybe[T](check: Callable[[Any], T], value: Any) -> T | None:
    return None if value is None else check(value)


def _one_of(known: tuple[str, ...], value: Any) -> str:
    if value not in known:
        raise ValueError
    return str(value)


def _count(value: Any) -> int:
    if type(value) is not int or value < 0:
        raise ValueError
    return value


def write_answer(paths: Paths, answer: Answer) -> None:
    content = {one.name: getattr(answer, one.name) for one in fields(answer)}
    with _written(paths.answer, content) as temporary:
        os.replace(temporary, paths.answer)


# --- locks


@contextmanager
def _locked(path: Path) -> Iterator[None]:
    import fcntl  # not on Windows, where the rest of the API must work

    flags = os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW
    with os.fdopen(os.open(path, flags, 0o600), "r+b") as file:
        fcntl.flock(file, fcntl.LOCK_EX)
        yield


def round_lock(paths: Paths) -> AbstractContextManager[None]:
    """Held by the timer during a run. The only others are looks that end at once."""
    return _locked(paths.round)


def press_lock(paths: Paths) -> AbstractContextManager[None]:
    return _locked(paths.press)


def is_round(paths: Paths) -> bool:
    """A run of the timer is going on now."""
    import fcntl

    try:
        descriptor = os.open(paths.round, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        return False
    with os.fdopen(descriptor, "rb") as file:
        try:
            fcntl.flock(file, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
        return False


# --- the side of the API


def waiting(paths: Paths, now: datetime) -> tuple[Request, bool] | None:
    """The request without an answer, and if the timer can still take it."""
    # In this order: a request moves from the first file to the second, and then to the answer.
    for path in (paths.request, paths.taken):
        if found := _request(path):
            return found, found.at <= now + AHEAD and (now - found.at <= FRESH or is_round(paths))
    return None


def ask(paths: Paths, now: datetime) -> Request:
    """Leave a request. The caller has `press_lock` and has looked for one that is there.

    What is there is over its time, broken or not ours. A link is replaced and never followed.
    """
    request = Request(str(uuid4()), now)
    with _written(paths.request, asdict(request)) as temporary:
        os.replace(temporary, paths.request)
    return request


def is_taken(paths: Paths, request: Request) -> bool:
    return _request(paths.request) != request


def withdraw(paths: Paths) -> bool:
    """False if the timer was faster. It renames the file, so only one of the two gets it."""
    try:
        paths.request.unlink()
    except FileNotFoundError:
        return False
    return True


def last_answer(paths: Paths) -> Answer | None:
    """A run that was killed is over, although nobody could write that."""
    found = read_answer(paths)
    if found is None or found.state == FINISHED or is_round(paths):
        return found
    found = read_answer(paths)  # it can have ended between the two looks
    return _cut_off(found) if found and found.state == RUNNING else found


def _cut_off(answer: Answer, now: datetime | None = None) -> Answer:
    ended = now or answer.started_at
    return replace(answer, state=FINISHED, result=FAILED, finished_at=ended)


# --- the side of the timer. It has `round_lock`.


def close_old(paths: Paths, now: datetime) -> None:
    """After a run that was killed."""
    with suppress(OSError):
        paths.taken.unlink()
    found = read_answer(paths)
    if found and found.state == RUNNING:
        write_answer(paths, _cut_off(found, now))


def take(paths: Paths, now: datetime, since: datetime | None = None) -> Answer | None:
    """Each request once, as an answer that says `running`. One that is too old is thrown away."""
    try:
        os.rename(paths.request, paths.taken)
    except OSError:
        return None
    try:
        request = _request(paths.taken)
        if request is None or not request.is_fresh(now, since):
            return None
        answer = Answer(request.id, request.at, now)
        write_answer(paths, answer)
        return answer
    finally:
        with suppress(OSError):
            paths.taken.unlink()


# --- the database


def identity(connection: Connection) -> tuple[str, str]:
    """The name of the database and the identifier of its server."""
    row = connection.execute(
        text("SELECT current_database(), system_identifier::text FROM pg_control_system()")
    ).one()
    return row[0], row[1]


def confirmed(paths: Paths) -> tuple[str, str] | None:
    """The main database as the owner confirmed it, in the form of `identity`."""
    main = (read_private(paths.config, LARGEST_CONFIG) or {}).get("main")
    if not isinstance(main, dict):
        return None
    database, system = main.get("database"), main.get("system")
    return (database, system) if isinstance(database, str) and isinstance(system, str) else None


def is_ingesting(connection: Connection) -> bool:
    """A `qts` command has the lock. This only looks: to try the lock could stop a command."""
    found = connection.execute(
        text(
            "SELECT EXISTS (SELECT FROM pg_locks WHERE locktype = 'advisory' AND granted "
            "AND database = (SELECT oid FROM pg_database WHERE datname = current_database()) "
            "AND classid = 0 AND objid = :key AND objsubid = 1)"
        ),
        {"key": INGEST_LOCK},
    )
    return bool(found.scalar_one())


def report_seconds(connection: Connection) -> float | None:
    """How long the newest complete read of the reports took. None: there never was one."""
    found = connection.execute(
        text(
            "SELECT extract(epoch FROM finished_at - started_at)::float8 FROM ingest_runs "
            "WHERE job = 'sec' AND provider = 'sec_edgar' AND status = 'succeeded' AND NOT is_demo "
            "ORDER BY id DESC LIMIT 1"
        )
    ).scalar_one_or_none()
    return None if found is None else max(0.0, float(found))
