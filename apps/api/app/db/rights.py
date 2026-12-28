"""Which sources may be shown where (spec 05, section 1; 11, section 7).

On the computer of the owner, the owner sees every source. In `hosted` nobody sees data of Alpaca or
Finnhub, or a value that was made from it, and the owner is no exception. The list says what is
allowed. A source that is not in it is forbidden, and so is a row that does not name its source.

The rules are used twice: `Reader` and `OwnerWriter` leave out the rows, and `check_sources` looks
again before an answer is sent and before a job or a result is stored.
"""

import os
from collections.abc import Iterable, Mapping

SYNTHETIC = "synthetic"
UNKNOWN = "unknown"
"""In an answer: a row that does not name its source."""
ALLOWED = ("sec_edgar", "us_treasury", "ecb", "fed", "wikipedia", "manual")
MARKET_KEYS = ("ALPACA_", "FINNHUB_")


class ForbiddenSourceError(RuntimeError):
    """A mistake in the code: a rule was forgotten. The text says nothing about the data."""

    def __init__(self) -> None:
        super().__init__("a source that is forbidden in this RUN_MODE")


def is_hosted() -> bool:
    """Everything but `local` is treated as `hosted`, the mode that shows less."""
    return not _is_local(os.environ)


def _is_local(env: Mapping[str, str]) -> bool:
    return env.get("RUN_MODE", "local").strip() == "local"


def market_key(env: Mapping[str, str]) -> str | None:
    """The name of a variable that must not be there: a key of Alpaca or Finnhub on a server."""
    if _is_local(env):
        return None
    names = (name for name, value in env.items() if name.startswith(MARKET_KEYS) and value.strip())
    return min(names, default=None)


def may_show(source: str, *, is_demo: bool = False) -> bool:
    return not is_hosted() or source in ((SYNTHETIC,) if is_demo else ALLOWED)


def check_sources(sources: Iterable[str], *, is_demo: bool) -> None:
    if not all(may_show(source, is_demo=is_demo) for source in sources):
        raise ForbiddenSourceError


# --- the same in SQL, for the owner in `hosted`. Every part is a constant.

_NAMES = ", ".join(f"'{name}'" for name in ALLOWED)


def _one(column: str) -> str:
    return f"{column} IN ({_NAMES})"


def _all(column: str) -> str:
    return f"(cardinality({column}) > 0 AND {column} <@ ARRAY[{_NAMES}])"


_INSTRUMENTS = f"SELECT id FROM instruments WHERE {_all('sources')}"  # noqa: S608
_RUN = f"({_all('backtest_runs.sources')} AND instrument_ids <@ ARRAY({_INSTRUMENTS}))"
_JOB = f"""({_all("jobs.sources")} AND (jobs.request->>'instrument_id' IS NULL
    OR CAST(jobs.request->>'instrument_id' AS integer) IN ({_INSTRUMENTS})))"""
# One forbidden row hides the whole family. Without that row, N would be too small, and a result
# would look better than it is.
FORBIDDEN_FAMILIES = f"""
    SELECT family_id::text AS family_id FROM backtest_runs WHERE NOT {_RUN}
    UNION SELECT trials.family_id::text FROM trials
      JOIN backtest_runs ON backtest_runs.id = trials.run_id WHERE NOT {_RUN}
    UNION SELECT backtest_runs.family_id::text FROM audit_reports
      JOIN backtest_runs ON backtest_runs.id = audit_reports.run_id
      LEFT JOIN jobs ON jobs.id = audit_reports.id
      WHERE NOT coalesce({_all("jobs.sources")}, false)
    UNION SELECT jobs.request->>'family_id' FROM jobs
      WHERE jobs.scope = 'owner' AND jobs.request->>'family_id' IS NOT NULL AND NOT {_JOB}
    UNION SELECT backtest_runs.family_id::text FROM jobs
      JOIN backtest_runs ON backtest_runs.id::text = jobs.request->>'run_id'
      WHERE jobs.scope = 'owner' AND NOT {_JOB}
"""  # noqa: S608


def family_rule(column: str, forbidden: str = FORBIDDEN_FAMILIES) -> str:
    return f"{column}::text NOT IN ({forbidden})"


def job_rule(forbidden: str = FORBIDDEN_FAMILIES) -> str:
    runs = f"SELECT id::text FROM backtest_runs WHERE {family_rule('family_id', forbidden)}"  # noqa: S608
    return f"""({_JOB} AND coalesce(jobs.request->>'family_id', '') NOT IN ({forbidden})
        AND (jobs.request->>'run_id' IS NULL OR jobs.request->>'run_id' IN ({runs})))"""


_FORBIDDEN = "SELECT family_id FROM forbidden_families"  # `Reader` has them under this name
_OPEN = family_rule("family_id", _FORBIDDEN)
# For each table of `Reader`. One that is not here is not shown at all.
RULES = {
    "instruments": _all("sources"),
    # These two do not name a source. They go by the instruments, which do.
    "universes": f"""code IN (SELECT universe_code FROM universe_members
        WHERE instrument_id IN ({_INSTRUMENTS}))""",  # noqa: S608
    "universe_members": f"instrument_id IN ({_INSTRUMENTS})",
    "prices_daily": _one("source"),
    "fundamentals": _one("source"),
    "valuations_latest": _all("sources"),
    "indicators_latest": _all("sources"),
    "data_gaps": _one("source"),
    "ingest_runs": _one("provider"),
    "rates_daily": _one("source"),
    "strategy_families": family_rule("id", _FORBIDDEN),
    "backtest_runs": _OPEN,
    "trials": _OPEN,
    "audit_reports": f"run_id IN (SELECT id FROM backtest_runs WHERE {_OPEN})",  # noqa: S608
    "jobs": job_rule(_FORBIDDEN),
}
