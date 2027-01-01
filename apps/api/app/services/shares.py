"""Decisions about share counts (spec 03, section 3.6; 05, section 3).

Everything here is from reports of the SEC. No error repeats what was sent: not a symbol, not a
number and not the name of an unknown field.
"""

from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from datetime import date, datetime
from typing import Any, Literal
from urllib.parse import urlsplit

from fastapi import Request
from pydantic import Field, ValidationError

from app.db.approvals import OWNER, Approval
from app.db.jobs import OwnerWriter
from app.db.read import Reader
from app.db.share_counts import (
    AFTER_MERGER,
    NO_PROPOSAL,
    OTHER_DAY,
    OUT_OF_RANGE,
    UNVESTED,
    Decided,
    IngestRunningError,
    Pending,
    RefusedError,
    UnknownError,
    proposal_problem,
)
from app.errors import CONFLICT, NOT_FOUND, ApiError, invalid
from app.schemas import Envelope, Model, Note, Notes, WarningItem
from app.services.answers import NO_VALUE, meta, sources_of
from app.services.commands import command

SEC = "sec_edgar"
NEXT_COMMANDS = (("ingest", "sec"), ("valuations",))

Symbol = Field(pattern=r"^[A-Z0-9][A-Z0-9.\-]{0,19}$", strict=True)
Accession = Field(pattern=r"^[A-Za-z0-9\-]{1,40}$", strict=True)

BlockedBy = Literal[
    "NO_PROPOSAL", "PROPOSAL_OUT_OF_RANGE", "UNVESTED_SHARES", "OTHER_DAY", "AFTER_MERGER"
]


class Approve(Model):
    """What the owner has seen. Only the proposed number can be approved."""

    symbol: str = Symbol
    accession: str = Accession
    cover_shares: float = Field(gt=0, strict=True)
    use_shares: float = Field(gt=0, strict=True, description="`proposed_shares` of the list")


class Revoke(Model):
    symbol: str = Symbol
    accession: str = Accession


class ApprovalItem(Model):
    accession: str
    cover_shares: float
    cover_as_of: date
    use_shares: float
    decided_by: Literal["owner", "system"]
    decided_at: datetime


class ShareCount(Model):
    symbol: str
    name: str
    accession: str
    filed_at: date | None
    report_url: str | None = Field(description="Only https of sec.gov")
    cover_shares: float
    cover_as_of: date
    average_shares: float | None = Field(
        description="What the cover was compared with: the basic average of the quarter or, when "
        "the report has none, the count of the balance sheet. The stored data does not say which "
        "of the two it is, so do not call it an average"
    )
    proposed_shares: float | None
    left_out_shares: float | None = Field(
        description="The cover without the proposed number. Who holds them is not known"
    )
    method: str = Field(description="How the proposed number was found, in English, plain text")
    status: Literal["waiting", "approved"] = Field(
        description="approved: the next `qts ingest sec` will use `approval`"
    )
    current_shares: float | None = Field(description="What is used until the next calculation")
    current_state: Literal["empty", "last_approved"]
    approval: ApprovalItem | None = Field(description="Of this report. It can be taken back")
    last_approval: ApprovalItem | None = Field(description="The newest other one that counts")
    automatic_stopped: bool = Field(
        description="An approval was taken back, and the owner has approved none since"
    )
    can_approve: bool
    blocked_by: list[BlockedBy] = Field(description="Why only the command can approve it")
    command: str | None = Field(
        description="When `blocked_by` is not empty. N, TEXT and YYYY-MM-DD are for the owner"
    )
    notes: Notes


class ShareCounts(Model):
    items: list[ShareCount]


class ShareDecision(Model):
    decision: Literal["approved", "revoked"]
    symbol: str
    accession: str
    cover_shares: float
    use_shares: float
    decided_at: datetime
    is_new: bool = Field(description="False: it was decided before, and nothing was added")
    automatic_stopped: bool = Field(
        description="Nothing of the symbol is approved automatically until the owner approves one"
    )
    next_commands: list[str] = Field(
        description="The shown values change only after these. The API does not run them"
    )


def body_of[T: Model](kind: type[T]) -> Callable[[Request], Awaitable[T]]:
    """The body, read after the look at who is asking. FastAPI would answer broken JSON before
    that, and would repeat the name of an unknown field."""

    async def read(request: Request) -> T:
        try:
            return kind.model_validate_json(await request.body())
        except ValidationError as error:
            fields = [
                (
                    ".".join(["body", *map(str, one["loc"])])
                    if one["type"] != "extra_forbidden"
                    else "body",
                    one["type"],
                )
                for one in error.errors(include_url=False, include_input=False)
            ]
            raise invalid(*fields) from None

    return read


def body_schema(kind: type[Model]) -> dict[str, Any]:
    content = {"application/json": {"schema": kind.model_json_schema()}}
    return {"requestBody": {"required": True, "content": content}}


def list_counts(reader: Reader, today: date) -> Envelope[ShareCounts]:
    found = reader.share_counts(today)
    return Envelope(
        data=ShareCounts(items=[_item(one) for one in found]),
        meta=meta(reader.is_demo, sources_of(SEC, *(one.row.sources for one in found))),
    )


def approve(writer: OwnerWriter, today: date, asked: Approve) -> Envelope[ShareDecision]:
    with _refusals():
        done = writer.approve_shares(
            today, asked.symbol, asked.accession, asked.cover_shares, asked.use_shares
        )
    return _decision(done)


def revoke(writer: OwnerWriter, today: date, asked: Revoke) -> Envelope[ShareDecision]:
    with _refusals():
        done = writer.revoke_shares(today, asked.symbol, asked.accession)
    return _decision(done)


@contextmanager
def _refusals() -> Iterator[None]:
    try:
        yield
    except UnknownError:
        raise ApiError(NOT_FOUND) from None
    except IngestRunningError:
        raise ApiError(CONFLICT, {"reason": "ingest_running"}) from None
    except RefusedError as error:
        details: dict[str, Any] = {"reason": error.reason}
        if error.blocked_by:
            details["blocked_by"] = list(error.blocked_by)
        raise ApiError(CONFLICT, details) from None


def _decision(done: Decided) -> Envelope[ShareDecision]:
    one = done.approval
    return Envelope(
        data=ShareDecision(
            decision="approved" if done.decision == "approved" else "revoked",
            symbol=one.symbol,
            accession=one.accession,
            cover_shares=one.cover_shares,
            use_shares=one.use_shares,
            decided_at=one.decided_at,
            is_new=done.is_new,
            automatic_stopped=done.automatic_stopped,
            next_commands=[command(*words, is_demo=False) for words in NEXT_COMMANDS],
        ),
        meta=meta(False, {SEC}),
    )


def _item(one: Pending) -> ShareCount:
    row, note = one.row, one.row.note
    cover, proposed = note["cover"], note["proposed"]
    problem = proposal_problem(note)
    left_out = None if problem else cover - proposed
    url = safe_link(note["url"])
    current = row.shares_outstanding
    notes = {
        "filed_at": None if row.filed_at else Note(empty=NO_VALUE),
        "report_url": None if url else Note(empty="LINK_NOT_ALLOWED"),
        "average_shares": None if note["average"] is not None else Note(empty="NO_AVERAGE"),
        "proposed_shares": None if proposed is not None else Note(empty=NO_PROPOSAL),
        "left_out_shares": None if left_out is not None else Note(empty=problem),
        "current_shares": _about_current(current, note),
    }
    return ShareCount(
        symbol=row.symbol,
        name=row.name_en,
        accession=row.accession,
        filed_at=row.filed_at,
        report_url=url,
        cover_shares=cover,
        cover_as_of=note["cover_as_of"],
        average_shares=note["average"],
        proposed_shares=proposed,
        left_out_shares=left_out,
        method=note["method"],
        status="approved" if one.approval else "waiting",
        current_shares=current,
        current_state="empty" if current is None else "last_approved",
        approval=_approval(one.approval),
        last_approval=_approval(one.last),
        automatic_stopped=one.automatic_stopped,
        can_approve=not (one.approval or one.blocked_by),
        blocked_by=list(one.blocked_by),  # type: ignore[arg-type]
        command=_command(row.symbol, one.blocked_by) if one.blocked_by else None,
        notes={name: about for name, about in notes.items() if about},
    )


def _approval(one: Approval | None) -> ApprovalItem | None:
    if one is None:
        return None
    return ApprovalItem(
        accession=one.accession,
        cover_shares=one.cover_shares,
        cover_as_of=one.cover_as_of,
        use_shares=one.use_shares,
        decided_by="owner" if one.decided_by == OWNER else "system",
        decided_at=one.decided_at,
    )


def _about_current(value: float | None, note: dict[str, Any]) -> Note | None:
    """The reason or the warnings of the number in use. Their links follow the same rule."""
    if value is None:
        return Note(empty=note.get("empty") or NO_VALUE)
    warnings = []
    for one in note.get("warnings", []):
        args = dict(one.get("args", {}))
        if "url" in args:
            args["url"] = safe_link(args["url"])
        warnings.append(WarningItem(code=one["code"], args=args))
    return Note(warnings=warnings) if warnings else None


def _command(symbol: str, blocked_by: tuple[str, ...]) -> str:
    """With the option for each warning of the last approval, so that it is not forgotten."""
    words = ["shares", "approve", symbol]
    # Shares of another day are never a part of the proposed number.
    if {NO_PROPOSAL, OUT_OF_RANGE, OTHER_DAY} & set(blocked_by):
        words += ["--use", "N", "--reason", "TEXT"]
    if UNVESTED in blocked_by:
        words += ["--unvested", "N"]
    if OTHER_DAY in blocked_by:
        words += ["--other-day", "YYYY-MM-DD"]
    if AFTER_MERGER in blocked_by:
        words += ["--after-merger"]
    return command(*words, is_demo=False)


def safe_link(url: str) -> str | None:
    """The address, if it is https of sec.gov without a port, a user or strange characters."""
    try:
        parts = urlsplit(url)
        host, port = parts.hostname or "", parts.port
    except ValueError:
        return None
    plain = url.isascii() and url.isprintable() and not set(url) & set(' \\<>"')
    is_sec = host == "sec.gov" or host.endswith(".sec.gov")
    good = plain and url.startswith("https://") and is_sec and port is None
    return url if good and "@" not in parts.netloc and ":" not in parts.netloc else None
