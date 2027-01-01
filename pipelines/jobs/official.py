"""UST13W and USDTHB from public offices (spec 03, section 3.2)."""

from datetime import UTC, date, datetime, timedelta

from app.db.days import last_treasury_day
from app.db.write import merge, stage, upsert
from sqlalchemy import Connection, text

from pipelines.jobs._runs import FAILED, PARTIAL, Run, recorded
from pipelines.providers import us_treasury, usdthb
from pipelines.providers._http import Get, SourceError

OVERLAP = timedelta(days=7)


def ingest_rates(connection: Connection, get: Get, now: datetime) -> Run:
    """All years on the first run, then the years since a week before the last day.

    The file of a new year is asked for from its first day in UTC, but it may come later.
    """
    newest = now.astimezone(UTC).year
    with recorded(connection, "rates", us_treasury.NAME) as run:
        last = connection.execute(
            text("SELECT max(date) FROM rates_daily WHERE series = :series"),
            {"series": us_treasury.SERIES},
        ).scalar_one()
        first = (last - OVERLAP).year if last else us_treasury.FIRST_YEAR
        found: dict[date, float] = {}
        for year in range(first, newest + 1):  # the oldest first: the next run goes on
            try:
                found |= us_treasury.read_year(get, year)
            except SourceError as error:
                if error.status == 404 and year == newest and _may_be_missing(year, found, now):
                    break
                run.status = PARTIAL if found else FAILED
                run.error = f"{year}: {error}"
                break
        rows = [(us_treasury.SERIES, day, value, us_treasury.NAME) for day, value in found.items()]
        columns = ["series", "date", "value", "source"]
        upsert(connection, "rates_daily", columns, rows, key=columns[:2])
        run.received = len(rows)
        run.data_through = max(found, default=None)
        if not found and not run.error:
            run.status, run.error = FAILED, "the source has no days"
    return run


def _may_be_missing(year: int, found: dict[date, float], now: datetime) -> bool:
    """No day of this year is expected yet, and this run has read days of the year before."""
    return last_treasury_day(now).year < year and any(day.year == year - 1 for day in found)


def ingest_fx(connection: Connection, get: Get, source: str) -> Run:
    """All days of one source. A day of the ECB is never changed by the Fed, but the other way."""
    with recorded(connection, "fx", source) as run:
        found = usdthb.read(get, source)
        columns = ["pair", "date", "rate", "source"]
        staged = stage(
            connection,
            "fx_daily",
            columns,
            [(usdthb.PAIR, day, rate, source) for day, rate in found.items()],
        )
        if source == usdthb.FED:
            connection.execute(
                text(
                    f"DELETE FROM {staged} n USING fx_daily t "  # noqa: S608 - a constant
                    "WHERE t.pair = n.pair AND t.date = n.date AND t.source = :ecb"
                ),
                {"ecb": usdthb.ECB},
            )
        merge(connection, "fx_daily", staged, columns, key=columns[:2])
        run.received = len(found)
        run.data_through = max(found)
    return run
