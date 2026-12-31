"""The members of the S&P 500 in the article of Wikipedia (spec 03, section 5).

The text of Wikipedia is under CC BY-SA 4.0. Whoever shows something of it shows `CREDIT` too.
"""

import json
import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Any

import httpx2 as httpx

from pipelines.providers import _http
from pipelines.providers._http import Get, SourceError

NAME = "wikipedia"
ARTICLE = "List of S&P 500 companies"
URL = (
    "https://en.wikipedia.org/w/api.php?action=parse&page=List_of_S%26P_500_companies"
    "&prop=revid%7Ctext&format=json&formatversion=2"
)
REVISION = "https://en.wikipedia.org/w/index.php?oldid={}"
LICENSE = "CC BY-SA 4.0"
CREDIT = (
    f'Source: "{ARTICLE}" by the authors of Wikipedia, {LICENSE} '
    "(https://creativecommons.org/licenses/by-sa/4.0/)"
)
AGENT = "QuantTouchstone/0.1 (https://github.com/napatsun/QuantTouchstone)"
SECONDS = 20
BYTES = 5_000_000  # the answer had 0.3 MB in December 2026

TABLE = "constituents"
COLUMNS = ("Symbol", "Security", "GICS Sector")
FEWEST, MOST = 495, 510
"""The index has 500 companies, and a few of them have two classes: 503 in December 2026."""
SYMBOL = re.compile(r"[A-Z]{1,5}(\.[A-Z]{1,2})?")


@dataclass(frozen=True)
class Company:
    symbol: str
    name: str
    sector: str


@dataclass(frozen=True)
class Table:
    revision: int
    companies: dict[str, Company]

    @property
    def link(self) -> str:
        """To exactly this version of the article."""
        return REVISION.format(self.revision)


def make_get(transport: httpx.BaseTransport | None = None) -> Get:
    """One request and no second try, also not after a 429."""
    return _http.make_get(transport, agent=AGENT, waits=(), timeout=SECONDS, limit=BYTES)


def spell(symbol: str) -> str:
    """One spelling for the classes of a stock: BRK-B and BRK/B are BRK.B."""
    return re.sub(r"[-/]", ".", symbol.strip().upper())


def read(get: Get) -> Table:
    """Raises SourceError if the table is not one to believe. The text never has a symbol."""
    try:
        answer = json.loads(get(URL))
    except ValueError:
        raise SourceError("the answer is not JSON") from None
    if isinstance(answer, dict) and "error" in answer:
        raise SourceError("the API answered with an error")
    try:
        revision, html = answer["parse"]["revid"], answer["parse"]["text"]
    except KeyError, TypeError:
        raise SourceError("not the expected content") from None
    if type(revision) is not int or revision <= 0 or not isinstance(html, str):
        raise SourceError("not the expected content")
    return Table(revision, parse(html))


def parse(html: str) -> dict[str, Company]:
    reader = _Reader()
    reader.feed(html)
    reader.close()
    if reader.tables != 1 or reader.inside or not reader.rows:
        raise SourceError("the table of the members was not found")
    head, *rows = reader.rows
    count = Counter(head)
    if any(count[name] != 1 for name in COLUMNS):
        raise SourceError("the table has other columns")
    if reader.irregular or any(len(row) != len(head) for row in rows):
        raise SourceError("the table has rows with another number of cells")
    return _companies(rows, [head.index(name) for name in COLUMNS])


def _companies(rows: Sequence[Sequence[str]], places: Sequence[int]) -> dict[str, Company]:
    if not FEWEST <= len(rows) <= MOST:
        raise SourceError(f"the table has {len(rows):,} rows, not {FEWEST} to {MOST}")
    found: dict[str, Company] = {}
    for row in rows:
        symbol, name, sector = (row[place] for place in places)
        symbol = spell(symbol)
        if not (SYMBOL.fullmatch(symbol) and name and sector):
            raise SourceError("the table has an empty or a wrong cell")
        if symbol in found:
            raise SourceError("the table has the same symbol twice")
        found[symbol] = Company(symbol, name, sector)
    return found


class _Reader(HTMLParser):
    """The cells of the table with the id of the members."""

    HIDDEN = ("sup", "style", "script")  # footnotes and what is not text

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables = 0
        self.inside = False
        self.irregular = False
        """A table in a cell, or a cell over several rows or columns."""
        self.rows: list[list[str]] = []
        self.cell: list[str] | None = None
        self.hidden = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values: dict[str, Any] = dict(attrs)
        if tag == "table":
            if self.inside:
                self.irregular = True
            elif values.get("id") == TABLE:
                self.tables += 1
                self.inside = True
        elif not self.inside:
            return
        elif tag == "tr":
            self.rows.append([])
        elif tag in ("td", "th"):
            self.irregular |= any(values.get(n, "1") != "1" for n in ("rowspan", "colspan"))
            self.cell = []
        elif tag == "br" and self.cell is not None:
            self.cell.append(" ")
        elif tag in self.HIDDEN:
            self.hidden += 1

    def handle_endtag(self, tag: str) -> None:
        if not self.inside:
            return
        if tag == "table":
            self.inside = False
        elif tag in ("td", "th") and self.cell is not None and self.rows:
            words = " ".join("".join(self.cell).split())
            self.rows[-1].append("".join(one for one in words if one.isprintable()))
            self.cell = None
        elif tag in self.HIDDEN and self.hidden:
            self.hidden -= 1

    def handle_data(self, data: str) -> None:
        if self.cell is not None and not self.hidden:
            self.cell.append(data)
