"""The search for values that must not be in an answer leaves out the random request id only."""

from typing import Any
from uuid import UUID

import pytest
from app import logs
from app.errors import NOT_FOUND, ApiError
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from apps.api.tests.lab import V1, searchable

VALUE = "123450"
FORCED = UUID(f"{VALUE}00-0000-4000-8000-000000000000")


@pytest.fixture
def client(no_database: TestClient, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """Each of its request ids has the value in it."""
    monkeypatch.setattr(logs, "uuid4", lambda: FORCED)
    return no_database


def answer_of(client: TestClient, result: Any) -> Any:
    app = client.app
    assert isinstance(app, FastAPI)

    @app.get("/made")
    def made() -> Any:
        if isinstance(result, Exception):
            raise result
        return result

    return client.get("/made")


def test_the_value_in_the_request_id_is_not_found(client: TestClient) -> None:
    good, bad = client.get(f"{V1}/strategies"), client.get(f"{V1}/nothing")
    assert (good.status_code, bad.status_code) == (200, 404)
    assert VALUE in good.headers["X-Request-ID"] and VALUE in bad.headers["X-Request-ID"]
    assert VALUE in bad.json()["error"]["request_id"]
    for answer in (good, bad):
        assert VALUE not in searchable(answer)
    # The rest is still there.
    assert good.text in searchable(good) and "cache-control: no-store" in searchable(good)
    assert '"code":"NOT_FOUND"' in searchable(bad)


@pytest.mark.parametrize(
    "result",
    [
        {"data": {"close": 123450.0}},
        {"data": {"request_id": FORCED.hex}},
        {"request_id": FORCED.hex},
        JSONResponse({}, headers={"X-Other": VALUE}),
        JSONResponse({}, headers={"X-Other": FORCED.hex}),
        ApiError(NOT_FOUND, {"close": 123450.0}),
        ApiError(NOT_FOUND, {"id": FORCED.hex}),
        ApiError(NOT_FOUND, headers={"X-Other": VALUE}),
    ],
    ids=str,
)
def test_the_value_in_another_place_is_found(client: TestClient, result: Any) -> None:
    assert VALUE in searchable(answer_of(client, result))


@pytest.mark.parametrize("wrong", [VALUE, f"{FORCED.hex}0", str(FORCED), FORCED.hex[:-1] + "x"])
def test_only_an_id_of_the_api_is_left_out(client: TestClient, wrong: str) -> None:
    answer = client.get(f"{V1}/strategies")
    answer.headers["X-Request-ID"] = wrong
    with pytest.raises(AssertionError):
        searchable(answer)


def test_the_id_in_the_body_is_the_one_in_the_header(client: TestClient) -> None:
    body = {"error": {"request_id": f"{VALUE}11-0000-4000-8000-000000000000".replace("-", "")}}
    with pytest.raises(AssertionError):
        searchable(answer_of(client, JSONResponse(body, 404)))
    # Twice in the body: one of them is not the request id.
    twice = ApiError(NOT_FOUND, {"request_id": FORCED.hex})
    with pytest.raises(AssertionError):
        searchable(answer_of(client, twice))
