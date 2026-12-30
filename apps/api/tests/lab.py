"""Helpers for the tests of families, backtests and jobs."""

import json
import re
import time
from datetime import date, timedelta
from typing import Any

import jwt
import pytest
from app.logs import REQUEST_ID
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

V1 = "/api/v1"
SIGNING_KEY = "x" * 32
OWNER_ID = "4242"
SESSION = "7b1f9f0e-0000-4000-8000-000000000001"
OTHER = "7b1f9f0e-0000-4000-8000-000000000002"
OF_OWNER = ("strategy_families", "backtest_runs", "trials", "audit_reports")

# The prices of DM01 again, as if they were from Alpaca. No value is real.
LONG = """
    INSERT INTO instruments (symbol, name_en, asset_class, market, currency, calendar,
        periods_per_year, sources) VALUES
      ('ZQLONG', 'Long', 'equity', 'US', 'USD', 'XNYS', 252, '{wikipedia}'),
      ('ZQTHAI', 'Thai', 'equity', 'TH', 'THB', 'XBKK', 252, '{manual}'),
      ('ZQBIT', 'Bit', 'crypto', 'CRYPTO', 'USD', '24/7', 365, '{manual}');
    INSERT INTO prices_daily
      SELECT n.id, p.date, p.open, p.high, p.low, p.close, p.adj_close, p.volume, 'alpaca'
      FROM prices_daily p JOIN instruments d ON d.id = p.instrument_id AND d.symbol = 'DM01',
        instruments n WHERE n.symbol IN ('ZQLONG', 'ZQTHAI', 'ZQBIT');
    INSERT INTO rates_daily SELECT 'UST13W', date, 0.03, 'us_treasury' FROM prices_daily p
      JOIN instruments d ON d.id = p.instrument_id AND d.symbol = 'DM01';
"""


def token(key: str = SIGNING_KEY, algorithm: str = "HS256", **changes: Any) -> str:
    """What the web makes for the owner. A claim that is `...` is left out."""
    claims = {
        "sub": OWNER_ID,
        "role": "owner",
        "iss": "quanttouchstone-web",
        "aud": "quanttouchstone-api",
        "exp": int(time.time()) + 600,
        **changes,
    }
    kept = {name: value for name, value in claims.items() if value is not ...}
    return jwt.encode(kept, key, algorithm)


def bearer(value: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {value}"}


def ask(client: TestClient, method: str, path: str, status: int = 200, body: Any = None) -> Any:
    """The answer, after a look at its status. The limits for each minute do not count here."""
    client.app.state.limiter._used.clear()  # type: ignore[attr-defined]
    answer = client.request(method, V1 + path, json=body)
    assert answer.status_code == status, answer.text
    return json.loads(answer.text, parse_constant=pytest.fail)  # no NaN and no Infinity


def searchable(answer: Any) -> str:
    """The headers and the body, to look for what must not be in them.

    Only the value of the request id is left out: it is random, so it can have any digits in it.
    The same value in any other place stays.
    """
    request_id = answer.headers[REQUEST_ID]
    # What `uuid4().hex` makes, so nothing else can hide here.
    assert re.fullmatch(r"[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}", request_id), request_id
    body = answer.text
    if answer.status_code >= 400:
        assert answer.json()["error"]["request_id"] == request_id
        field = f'"request_id":"{request_id}"'
        assert body.count(field) == 1, body
        body = body.replace(field, '"request_id":""')
    headers = [
        f"{name}: {'' if name.lower() == REQUEST_ID.lower() else value}"
        for name, value in answer.headers.multi_items()
    ]
    return "\n".join((*headers, body))


def error(client: TestClient, method: str, path: str, status: int, body: Any = None) -> Any:
    found = ask(client, method, path, status, body)["error"]
    return found["code"], found["details"]


def drain(client: TestClient) -> None:
    """Do the jobs now. The thread of the worker only runs with the real API."""
    client.app.state.worker.drain()  # type: ignore[attr-defined]


def number(client: TestClient, symbol: str) -> int:
    found = ask(client, "GET", f"/instruments/search?q={symbol}")["data"]["items"]
    return int(next(item["id"] for item in found if item["symbol"] == symbol))


def family(client: TestClient, external: int = 0) -> str:
    body = {"name": "f", "hypothesis": "h", "external_trials": external}
    return str(ask(client, "POST", "/families", 201, body)["data"]["id"])


def request(family_id: str, instrument_id: int, **changes: Any) -> dict[str, Any]:
    return {
        "family_id": family_id,
        "strategy": "sma_cross",
        "instrument_id": instrument_id,
        "params": {"fast": 20, "slow": 100},
        **changes,
    }


def run(client: TestClient, body: dict[str, Any]) -> Any:
    """Start it, wait for it and return the finished run."""
    job = ask(client, "POST", "/backtests", 202, body)["data"]["job_id"]
    drain(client)
    status = ask(client, "GET", f"/jobs/{job}")["data"]
    assert (status["status"], status["resource_id"]) == ("succeeded", job), status
    return ask(client, "GET", f"/backtests/{job}")


def n_trials(client: TestClient, family_id: str) -> int:
    items = ask(client, "GET", "/families")["data"]["items"]
    return int(next(item["n_trials"] for item in items if item["id"] == family_id))


def codes(answer: Any) -> list[str]:
    return [one["code"] for one in answer["meta"]["warnings"]]


def sizes(engine: Engine) -> dict[str, int]:
    """The number of rows of every table."""
    with engine.connect() as connection:
        names = connection.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
        ).scalars()
        return {
            name: connection.execute(text(f"SELECT count(*) FROM {name}")).scalar_one()
            for name in list(names)
        }


def change(engine: Engine, command: str, **values: Any) -> None:
    with engine.begin() as connection:
        connection.execute(text(command), values)


# Where each table names its source.
ONE = {
    "prices_daily": "source",
    "fundamentals": "source",
    "data_gaps": "source",
    "rates_daily": "source",
    "ingest_runs": "provider",
}
MANY = ("instruments", "valuations_latest", "indicators_latest", "backtest_runs", "jobs")


def name_source(engine: Engine, source: str, tables: tuple[str, ...] = (*ONE, *MANY)) -> None:
    """All real rows of these tables get this source. An empty one is not named at all."""
    many = f"{{{source}}}"
    with engine.begin() as connection:
        for table in tables:
            column, value = (ONE[table], source) if table in ONE else ("sources", many)
            old = "synthetic"
            real = f"{column} <> '{old}'" if table in ONE else f"NOT '{old}' = ANY ({column})"
            if table == "instruments":
                real = "NOT is_demo"
            connection.execute(text(f"UPDATE {table} SET {column} = :v WHERE {real}"), {"v": value})


def days_before(day: str, days: int) -> str:
    return (date.fromisoformat(day) - timedelta(days=days)).isoformat()
