"""SEC EDGAR: company reports by the rules of decision 0006 (spec 03, section 3.6)."""

from pipelines.providers.sec_edgar._client import Files, make_fetch
from pipelines.providers.sec_edgar._cover import (
    AMBIGUOUS,
    CLASSES,
    FOUND,
    NOT_FETCHED,
    NOT_READ,
    NOTHING,
)
from pipelines.providers.sec_edgar._provider import (
    ReferenceFileError,
    Result,
    SecEdgar,
    read_approvals,
    read_classes,
)
from pipelines.providers.sec_edgar._row import Draft, Fundamentals

__all__ = [
    "AMBIGUOUS",
    "CLASSES",
    "FOUND",
    "NOTHING",
    "NOT_FETCHED",
    "NOT_READ",
    "Draft",
    "Files",
    "Fundamentals",
    "ReferenceFileError",
    "Result",
    "SecEdgar",
    "make_fetch",
    "read_approvals",
    "read_classes",
]
