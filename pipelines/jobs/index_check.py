"""Is our list of the S&P 500 the same as the one in Wikipedia (spec 03, section 5)?

It only looks. The owner decides about a difference and changes the file by hand: either side can
be the one that is updated later.
"""

import csv
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from app.db.sources import INDEX_CHECK
from sqlalchemy import Connection

from pipelines.jobs._runs import JobError, Run, recorded
from pipelines.jobs.reference import is_member, read_members
from pipelines.providers import wikipedia
from pipelines.providers._http import Get, SourceError
from pipelines.providers.wikipedia import Company, Table, spell

MOST_CHANGES = 20
"""On each side. Since 2012, at most 9 of the members that we have now came in one quarter."""


@dataclass(frozen=True)
class Check:
    run: Run
    """`expected` is how many symbols are in one of the lists, `received` how many are in both."""
    table: Table
    ours: dict[str, Company]
    later: dict[str, str]
    """The symbols that our file has only from a later day."""

    @property
    def only_there(self) -> list[Company]:
        return [one for key, one in sorted(self.table.companies.items()) if key not in self.ours]

    @property
    def only_here(self) -> list[Company]:
        return [one for key, one in sorted(self.ours.items()) if key not in self.table.companies]

    def summary(self) -> str:
        """Without a symbol."""
        there, here = len(self.only_there), len(self.only_here)
        if not there and not here:
            return f"the lists are the same, {len(self.ours):,} symbols"
        return f"the lists differ: {there:,} only in Wikipedia, {here:,} only in our file"

    def show(self, say: Callable[[str], None]) -> None:
        """For the owner: the symbols, the version of the article and its license."""
        if self.only_there:
            say("only in Wikipedia:")
            for one in self.only_there:
                day = self.later.get(one.symbol)
                more = f", in our file from {day}" if day else ""
                say(f"  {one.symbol}: {one.name} ({one.sector}){more}")
        if self.only_here:
            say("only in data/reference/sp500.csv:")
            for one in self.only_here:
                say(f"  {one.symbol}: {one.name} ({one.sector})")
        if self.only_there or self.only_here:
            say(
                "Either list can be the one that is updated later. Read the announcement of S&P "
                "before you change the file"
            )
        both = [
            (one, self.table.companies[key])
            for key, one in sorted(self.ours.items())
            if key in self.table.companies
        ]
        for word, pairs in (
            ("name", [(a.symbol, a.name, b.name) for a, b in both]),
            ("sector", [(a.symbol, a.sector, b.sector) for a, b in both]),
        ):
            other = [pair for pair in pairs if pair[1] != pair[2]]
            if other:
                say(f"another {word}, not counted as a difference of the lists:")
            for symbol, here, there in other:
                say(f'  {symbol}: "{here}" in our file, "{there}" in Wikipedia')
        say(f"version of the article: {self.table.link}")
        say(wikipedia.CREDIT)


def check_index(connection: Connection, get: Get, path: Path, today: date) -> Check:
    """A difference is a result and not a failure. No error has a symbol in it."""
    with recorded(connection, INDEX_CHECK.job, INDEX_CHECK.provider) as run:
        ours, later = _our_list(path, today)
        table = wikipedia.read(get)
        there, here = table.companies.keys() - ours.keys(), ours.keys() - table.companies.keys()
        if max(len(there), len(here)) > MOST_CHANGES:
            raise SourceError(
                f"too many differences to believe the table: {len(there):,} only in Wikipedia, "
                f"{len(here):,} only in our file, at most {MOST_CHANGES} each"
            )
        run.expected = len(table.companies.keys() | ours.keys())
        run.received = len(table.companies.keys() & ours.keys())
    return Check(run, table, ours, later)


def _our_list(path: Path, today: date) -> tuple[dict[str, Company], dict[str, str]]:
    try:
        rows = read_members(path)
    except JobError, OSError, ValueError, csv.Error:
        raise JobError(
            f"{path.name} is not correct. Run `qts ingest reference` to see more"
        ) from None
    members = [row for row in rows if is_member(row, today)]
    ours = {
        spell(row["symbol"]): Company(spell(row["symbol"]), row["name"], row["sector"])
        for row in members
    }
    if len(ours) != len(members):
        raise JobError(f"{path.name} has the same symbol twice on one day")
    later = {
        spell(row["symbol"]): row["valid_from"] for row in rows if row["valid_from"] > str(today)
    }
    return ours, later
