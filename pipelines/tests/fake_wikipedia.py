"""A made-up answer of the API of Wikipedia. Only the shape of the page is the real one."""

import csv
import itertools
import json
from collections.abc import Callable, Iterable
from datetime import date
from pathlib import Path

import httpx2 as httpx

from pipelines.jobs.reference import is_member
from pipelines.providers import wikipedia
from pipelines.providers._http import Get

HEAD = ("Symbol", "Security", "GICS Sector", "GICS Sub-Industry", "Date added", "CIK")
REVISION = 7770077

type Row = tuple[str, ...]


def row(symbol: str, name: str = "", sector: str = "Energy") -> Row:
    return (symbol, name or f"Made-up {symbol}", sector, "Something", "2020-01-01", "0000000007")


COMPANIES = tuple(
    row(symbol)
    for symbol in [
        *("QQ.A", "QQ.B"),  # two classes of one company
        *(
            "".join(three)
            for three in itertools.islice(itertools.product("QXZJKVWY", repeat=3), 501)
        ),
    ]
)
"""503 companies that do not exist."""


def page(rows: Iterable[Row] = COMPANIES, head: Row = HEAD) -> str:
    def line(cells: Row, tag: str) -> str:
        return "<tr>\n" + "\n".join(f"<{tag}>{cell}\n</{tag}>" for cell in cells) + "</tr>"

    body = "\n".join(line(cells, "td") for cells in rows)
    return (
        "<style>.x{}</style><p>Words</p><table><tr><td>other table</td></tr></table>"
        f'<table class="wikitable sortable" id="constituents">\n<tbody>{line(head, "th")}\n{body}'
        "</tbody></table><table><tr><td>one more</td></tr></table>"
    )


def answer(html: str, revision: object = REVISION) -> bytes:
    return json.dumps({"parse": {"title": "x", "revid": revision, "text": html}}).encode()


def members_page(file: Path, day: date) -> str:
    """The page that is the same as this file of ours."""
    with file.open(encoding="utf-8", newline="") as opened:
        found = [one for one in csv.DictReader(opened) if is_member(one, day)]
    return page(row(one["symbol"], one["name"], one["sector"]) for one in found)


REAL_GET = wikipedia.make_get  # a test may replace the one in the module


def fake_get(handler: Callable[[httpx.Request], httpx.Response]) -> Get:
    return REAL_GET(httpx.MockTransport(handler))


def fake_source(html: Callable[[], str]) -> Callable[[], Get]:
    """Instead of `wikipedia.make_get`."""
    return lambda: fake_get(lambda _: httpx.Response(200, content=answer(html())))
