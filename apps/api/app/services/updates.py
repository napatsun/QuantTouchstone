"""Update now: ask launchd to start the timer of this Mac (spec 05, section 3.2; 10, 5.2).

The API reads no data of a source here and has no key for it. It leaves a request, starts the job
that is installed already, and shows what the timer answers. The command is fixed: nothing of a
request is in it. What it returns is not believed: only the files of the timer say what happened.
"""

import os
import subprocess
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal

from pydantic import Field

from app.db import updates as files
from app.db.read import Reader
from app.db.rights import is_hosted
from app.db.updates import Paths, Request
from app.errors import CONFLICT, ApiError
from app.schemas import Envelope, Model
from app.services.answers import meta

LAUNCHCTL_SECONDS = 10
LOOK_SECONDS, LOOK_EVERY = 5.0, 0.2
"""How long the timer may need to take the request before launchd is asked once more."""

type Blocked = Literal[
    "not_supported", "timer_not_installed", "other_database", "timer_too_old", "update_running"
]


class Update(Model):
    id: str
    state: Literal["requested", "running", "finished", "not_started"] = Field(
        description="not_started: the timer did not take it in 2 minutes and will not do it"
    )
    asked_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    result: (
        Literal[
            "updated",
            "complete",
            "not_published",
            "incomplete",
            "busy",
            "docker_off",
            "other_database",
            "other_version",
            "failed",
        ]
        | None
    ) = Field(
        description="complete: nothing was missing. not_published: every source was read, and some "
        "do not have the newest day yet. incomplete: a source failed, or a decision is not used"
    )
    reports: Literal["not_needed", "read", "partial", "failed", "too_soon", "not_set_up"] | None = (
        Field(description="The reports of the SEC. not_set_up: the timer has no contact email")
    )
    unused_decisions: int | None = Field(description="After this update")
    missing_sources: int | None = Field(description="Daily sources without the newest day")
    retry_at: datetime | None
    retry_reason: Literal["not_published", "weekly_failed", "sec_refused"] | None = Field(
        description="not_published: no update before `retry_at`. The others are only about the "
        "reports: an update before it reads everything else"
    )


class UpdateAsked(Model):
    id: str
    is_new: bool = Field(description="False: an earlier request still waits, and this is its id")


class UpdateStatus(Model):
    blocked_by: Blocked | None = Field(description="Why an update cannot be started now")
    retry_at: datetime | None = Field(description="Before this an update is refused")
    unused_decisions: int | None = Field(
        description="Decisions about share counts that no number uses yet, of current members"
    )
    report_seconds: float | None = Field(
        description="How long the last complete read of the reports took. During an update no "
        "share count can be approved"
    )
    update: Update | None


@dataclass(frozen=True)
class Timer:
    """Everything outside of this process, so that a test can replace it."""

    paths: Paths
    start: Callable[[], bool]
    sleep: Callable[[float], None] = time.sleep


def timer() -> Timer:
    return Timer(Paths.of(Path.home()), start_job)


def start_job() -> bool:
    """Without -k: a run that is going on is never stopped. Nothing of the output is kept."""
    command = ["/bin/launchctl", "kickstart", f"gui/{os.getuid()}/{files.LABEL}"]
    try:
        done = subprocess.run(  # noqa: S603 - a fixed command, without a shell
            command,
            cwd="/",
            env={},  # the environment of the API has keys
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=LAUNCHCTL_SECONDS,
            check=False,
        )
    except OSError, subprocess.TimeoutExpired:
        return False
    return done.returncode == 0


def ask(reader: Reader, now: datetime, timer: Timer) -> Envelope[UpdateAsked]:
    """Nothing is written and nothing is started before every check of `_problem`."""
    if problem := _problem(reader, timer):
        raise _conflict(problem)
    began = time.monotonic()
    try:
        with files.press_lock(timer.paths):
            now += timedelta(seconds=time.monotonic() - began)  # another request had the lock
            found = files.waiting(timer.paths, now)
            if found and found[1]:
                return _asked(found[0], is_new=False)
            if _is_running(reader, timer):
                raise _conflict("update_running")
            if until := _not_before(timer, now):
                raise _conflict("too_soon", retry_at=until.isoformat())
            request = files.ask(timer.paths, now)
            if not _start(timer, request):
                raise _conflict("start_failed")
    except OSError:  # its text has a path
        raise _conflict("start_failed") from None
    return _asked(request, is_new=True)


def _start(timer: Timer, request: Request) -> bool:
    """False if the request was taken back, so that it cannot start anything later.

    A run that was just ending can miss the request while launchd says that the job is running, so
    launchd is asked twice. That cannot make two runs: it has one process for the job.
    """
    started = False
    for _ in range(2):
        started = timer.start() or started
        waited = 0.0
        while waited < LOOK_SECONDS:
            if files.is_taken(timer.paths, request):
                return True
            timer.sleep(LOOK_EVERY)
            waited += LOOK_EVERY
        if files.is_round(timer.paths):
            return True  # it looks for requests again before it ends
    return started or not files.withdraw(timer.paths)


def latest(reader: Reader, now: datetime, timer: Timer) -> Envelope[UpdateStatus]:
    blocked = _problem(reader, timer)
    if blocked in ("not_supported", "timer_not_installed", "other_database"):
        # What the timer says is about another database, or there is no timer.
        status = UpdateStatus(
            blocked_by=blocked,
            retry_at=None,
            unused_decisions=None,
            report_seconds=None,
            update=None,
        )
    else:
        update = _last(timer, now)
        if blocked is None and _is_running(reader, timer):
            blocked = "update_running"
        status = UpdateStatus(
            blocked_by=blocked,
            retry_at=_not_before(timer, now),
            unused_decisions=reader.unused_decisions(now.date()),
            report_seconds=reader.report_seconds(),
            update=update,
        )
    return Envelope(data=status, meta=meta(False))


def _problem(reader: Reader, timer: Timer) -> Blocked | None:
    """An API on another database must never start the timer of the owner."""
    if is_hosted() or sys.platform != "darwin":
        return "not_supported"
    main = files.confirmed(timer.paths)
    if main is None or not timer.paths.plist.is_file():
        return "timer_not_installed"
    if reader.identity() != main:
        return "other_database"
    return None if timer.paths.understands.is_file() else "timer_too_old"


def _is_running(reader: Reader, timer: Timer) -> bool:
    return files.is_round(timer.paths) or reader.is_ingesting()


def _not_before(timer: Timer, now: datetime) -> datetime | None:
    """Only after `not_published`. An answer from the future is from a wrong clock."""
    last = files.last_answer(timer.paths)
    if last is None or last.result != files.NOT_PUBLISHED or last.retry_at is None:
        return None
    if last.finished_at is None or last.finished_at > now + files.AHEAD:
        return None
    return last.retry_at if now < last.retry_at else None


def _last(timer: Timer, now: datetime) -> Update | None:
    if found := files.waiting(timer.paths, now):
        request, can_start = found
        return Update(
            id=request.id,
            state="requested" if can_start else "not_started",
            asked_at=request.at,
            started_at=None,
            finished_at=None,
            result=None,
            reports=None,
            unused_decisions=None,
            missing_sources=None,
            retry_at=None,
            retry_reason=None,
        )
    answer = files.last_answer(timer.paths)
    return Update.model_validate(vars(answer)) if answer else None


def _asked(request: Request, *, is_new: bool) -> Envelope[UpdateAsked]:
    return Envelope(data=UpdateAsked(id=request.id, is_new=is_new), meta=meta(False))


def _conflict(reason: str, **details: str) -> ApiError:
    return ApiError(CONFLICT, {"reason": reason, **details})
