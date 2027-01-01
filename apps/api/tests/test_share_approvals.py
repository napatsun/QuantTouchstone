"""Decisions about share counts through the API, next to the real `qts ingest sec` and `qts shares`.

Every company and every number is made up, and nothing uses the network.
"""

# ruff: noqa: F811 - the fixtures of test_ingest are arguments here

import json
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from app.auth.access import current_time
from app.db.approvals import OWNER, REVOKED, Approval, add, read
from app.db.share_counts import LOCK_SECONDS, ON_THE_WEB
from app.limits import DECISIONS_OWNER, Limiter
from app.services.shares import safe_link
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from apps.api.tests.lab import SESSION, V1, ask, bearer, change, error, searchable, token
from apps.api.tests.test_basics import lines
from pipelines.cli import main
from pipelines.jobs._runs import one_at_a_time
from pipelines.tests.test_ingest import (  # noqa: F401 - fixtures
    FUNDAMENTALS,
    NOW,
    Sec,
    approval,
    commands,
    covered,
    query,
    sec,
)

URL = "/share-approvals"
REVOKE = f"{URL}/revoke"
SEEN = {"symbol": "ONE", "accession": "0-26-1", "cover_shares": 120_000, "use_shares": 100_000}
ABOUT = {"symbol": "ONE", "accession": "0-26-1"}
ROWS = "SELECT decision, decided_by, accession, use_shares, method FROM share_approvals ORDER BY id"
INGEST, VALUATIONS = (f"uv run --env-file .env qts {name}" for name in ("ingest sec", "valuations"))


@pytest.fixture
def app(database: Engine, commands: Sec, make_app: Callable[[str], FastAPI]) -> FastAPI:
    found = make_app(database.url.render_as_string(hide_password=False))
    found.dependency_overrides[current_time] = lambda: NOW
    return found


@pytest.fixture
def owner(app: FastAPI) -> TestClient:
    return TestClient(app, headers=bearer(token()))


@pytest.fixture
def held(covered: Sec, owner: TestClient) -> Sec:
    """ONE waits: the cover says 100,000, but that is too far from the average for the system."""
    covered.names[1]["WeightedAverageNumberOfSharesOutstandingBasic"] = 90_000
    ingest()
    return covered


def ingest() -> None:
    assert main(["ingest", "sec"]) == 0


def rows(engine: Engine) -> list[tuple[Any, ...]]:
    return [tuple(row) for row in query(engine, ROWS)]


def items(client: TestClient) -> list[Any]:
    return list(ask(client, "GET", URL)["data"]["items"])


def item(client: TestClient) -> Any:
    (found,) = items(client)
    return found


def approve(client: TestClient, status: int = 200, **changes: Any) -> Any:
    return ask(client, "POST", URL, status, {**SEEN, **changes})


def revoke(client: TestClient, status: int = 200, **changes: Any) -> Any:
    return ask(client, "POST", REVOKE, status, {**ABOUT, **changes})


def reason(answer: Any) -> Any:
    assert answer["error"]["code"] == "CONFLICT"
    return answer["error"]["details"]["reason"]


def store(engine: Engine, *approvals: Approval, decision: str = "approved") -> None:
    with engine.begin() as connection:
        add(connection, approvals, decision)


def set_note(engine: Engine, **values: Any) -> None:
    change(
        engine,
        "UPDATE fundamentals SET notes = jsonb_set(notes, '{shares_outstanding}', "
        "notes -> 'shares_outstanding' || CAST(:new AS jsonb)) "
        "WHERE notes -> 'shares_outstanding' ? 'cover'",
        new=json.dumps(values),
    )


# --- who


def test_only_the_owner(
    database: Engine, app: FastAPI, held: Sec, caplog: pytest.LogCaptureFixture
) -> None:
    requests: list[tuple[str, str, dict[str, Any]]] = [
        ("GET", URL, {}),
        ("GET", f"{URL}?symbol=ONE", {}),
        *(
            ("POST", path, sent)
            for path in (URL, REVOKE)
            for sent in (
                {"json": SEEN},
                {"json": ABOUT},
                {"json": {**ABOUT, "symbol": "NOBODY"}},
                {"content": b"{ONE"},
                {},
            )
        ),
    ]
    callers = (
        ({}, 401, "UNAUTHENTICATED"),
        ({"X-Demo-Session": SESSION}, 401, "UNAUTHENTICATED"),
        (bearer("x"), 401, "UNAUTHENTICATED"),
        (bearer(token(sub="1")), 403, "OWNER_ONLY"),
    )
    for mode in ("local", "hosted"):
        with pytest.MonkeyPatch.context() as patch:
            patch.setenv("RUN_MODE", mode)
            for headers, status, code in callers:
                for method, path, sent in requests:
                    answer = TestClient(app).request(method, V1 + path, headers=headers, **sent)
                    found = answer.json()["error"]
                    # The same answer for a symbol that waits and for one that is not there.
                    assert (answer.status_code, found["code"]) == (status, code), (path, sent)
                    assert found["details"] == {}
                    assert "ONE" not in searchable(answer)
    assert rows(database) == []
    assert "ONE" not in json.dumps(lines(caplog))


# --- the list


def test_nothing_waits(owner: TestClient) -> None:
    ingest()
    answer = ask(owner, "GET", URL)
    assert answer["data"] == {"items": []}
    assert answer["meta"] == {
        "sources": ["sec_edgar"],
        "as_of": None,
        "freshness": None,
        "is_demo": False,
        "warnings": [],
    }


def test_what_waits(owner: TestClient, held: Sec) -> None:
    answer = ask(owner, "GET", URL)
    assert answer["meta"]["sources"] == ["sec_edgar", "wikipedia"]
    (found,) = answer["data"]["items"]
    assert "the cover says" in found.pop("method")
    assert found == {
        "symbol": "ONE",
        "name": "Name",
        "accession": "0-26-1",
        "filed_at": "2026-10-30",
        "report_url": "https://www.sec.gov/Archives/edgar/data/1/0261/tw.htm",
        "cover_shares": 120_000,
        "cover_as_of": "2026-10-20",
        "average_shares": 90_000,
        "proposed_shares": 100_000,
        "left_out_shares": 20_000,
        "status": "waiting",
        "current_shares": None,
        "current_state": "empty",
        "approval": None,
        "last_approval": None,
        "automatic_stopped": False,
        "can_approve": True,
        "blocked_by": [],
        "command": None,
        "notes": {"current_shares": {"empty": "FAR_FROM_AVERAGE", "warnings": []}},
    }


def test_the_last_number_is_used_while_it_waits(
    database: Engine, owner: TestClient, covered: Sec
) -> None:
    covered.names[1]["WeightedAverageNumberOfSharesOutstandingBasic"] = 90_000
    store(database, approval("0-25-9", 118_000, 98_000))
    ingest()
    found = item(owner)
    assert (found["current_shares"], found["current_state"]) == (98_000, "last_approved")
    (warning,) = found["notes"]["current_shares"]["warnings"]
    assert warning["code"] == "SHARES_WAIT_FOR_APPROVAL"
    last = found["last_approval"]
    assert (last["accession"], last["use_shares"]) == ("0-25-9", 98_000)
    assert (found["can_approve"], found["approval"]) == (True, None)


def test_empty_values_have_a_reason(database: Engine, owner: TestClient, held: Sec) -> None:
    change(database, "UPDATE fundamentals SET filed_at = NULL")
    set_note(database, average=None, proposed=None, url="http://www.sec.gov/x")
    found = item(owner)
    reasons = {name: note["empty"] for name, note in found["notes"].items()}
    assert reasons == {
        "filed_at": "NO_VALUE",
        "report_url": "LINK_NOT_ALLOWED",
        "average_shares": "NO_AVERAGE",
        "proposed_shares": "NO_PROPOSAL",
        "left_out_shares": "NO_PROPOSAL",
        "current_shares": "FAR_FROM_AVERAGE",
    }
    assert {name for name in reasons if found[name] is not None} == set()


@pytest.mark.parametrize(
    ("url", "is_good"),
    [
        ("https://www.sec.gov/Archives/a.htm", True),
        ("https://sec.gov/a", True),
        ("http://www.sec.gov/a", False),
        ("https://sec.gov.example.com/a", False),
        ("https://notsec.gov/a", False),
        ("https://www.sec.gov@example.com/a", False),
        ("https://x@www.sec.gov/a", False),
        ("https://www.sec.gov:8443/a", False),
        ("https://www.sec.gov:x/a", False),
        ("https://example.com\\.sec.gov/a", False),
        ("https://www.sec.gov/a\n", False),
        ("javascript:alert(1)//www.sec.gov", False),
        ("https://[/a", False),
        ("", False),
    ],
)
def test_links(url: str, is_good: bool) -> None:
    assert safe_link(url) == (url if is_good else None)


def test_a_link_in_a_warning_follows_the_same_rule(
    database: Engine, owner: TestClient, covered: Sec
) -> None:
    covered.names[1]["WeightedAverageNumberOfSharesOutstandingBasic"] = 90_000
    bad = approval("0-25-9", 118_000, 98_000, decided_by="system", url="https://example.com/x")
    store(database, bad)
    ingest()
    answer = ask(owner, "GET", URL)
    assert "SHARES_AUTO_APPROVED" in json.dumps(answer)
    assert "example.com" not in json.dumps(answer)


# --- only with the command

EARLIER = approval("0-25-9", 118_000, 98_000)
WARNINGS = {
    "UNVESTED_SHARES": ({"unvested_shares": 5}, "--unvested N"),
    "OTHER_DAY": (
        {"other_day": date(2025, 12, 31)},
        "--use N --reason TEXT --other-day YYYY-MM-DD",
    ),
    "AFTER_MERGER": ({"ratios": "after_merger"}, "--after-merger"),
}


def only_command(engine: Engine, client: TestClient, why: list[str], options: str) -> None:
    before = rows(engine)
    found = item(client)
    assert (found["can_approve"], found["blocked_by"]) == (False, why)
    assert found["command"] == f"uv run --env-file .env qts shares approve ONE {options}"
    use = found["proposed_shares"] or 1
    details = approve(client, 409, use_shares=max(use, 1))["error"]["details"]
    assert details == {"reason": "only_command", "blocked_by": why}
    assert rows(engine) == before


@pytest.mark.parametrize(
    ("proposed", "why"),
    [
        (None, "NO_PROPOSAL"),
        (0, "PROPOSAL_OUT_OF_RANGE"),
        (-1, "PROPOSAL_OUT_OF_RANGE"),
        (120_001, "PROPOSAL_OUT_OF_RANGE"),
    ],
)
def test_without_a_good_proposal(
    database: Engine, owner: TestClient, held: Sec, proposed: float | None, why: str
) -> None:
    set_note(database, proposed=proposed)
    only_command(database, owner, [why], "--use N --reason TEXT")


def test_the_whole_cover_can_be_approved(database: Engine, owner: TestClient, held: Sec) -> None:
    set_note(database, proposed=120_000)
    assert item(owner)["left_out_shares"] == 0
    assert approve(owner, use_shares=120_000)["data"]["is_new"] is True


@pytest.mark.parametrize("why", WARNINGS)
@pytest.mark.parametrize("is_taken_back", [False, True])
def test_a_warning_of_the_last_approval_is_not_lost(
    database: Engine, owner: TestClient, held: Sec, why: str, is_taken_back: bool
) -> None:
    values, options = WARNINGS[why]
    last = replace(EARLIER, **values)
    store(database, last)
    if is_taken_back:
        store(database, replace(last, decided_at=NOW), decision=REVOKED)
    only_command(database, owner, [why], options)
    # A later one of the owner without a warning opens it again.
    store(database, replace(EARLIER, accession="0-25-10", decided_at=NOW + timedelta(seconds=1)))
    assert item(owner)["can_approve"] is True


def test_taking_back_does_not_open_the_web(
    database: Engine, owner: TestClient, held: Sec, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("builtins.input", lambda _: "ONE")
    assert main(["shares", "approve", "ONE", "--unvested", "5"]) == 0
    assert item(owner)["status"] == "approved"
    revoke(owner)
    only_command(database, owner, ["UNVESTED_SHARES"], "--unvested N")
    assert main(["shares", "approve", "ONE"]) == 0  # without a warning
    revoke(owner)
    assert item(owner)["can_approve"] is True


# --- approve


def test_approve_and_the_next_run(database: Engine, owner: TestClient, held: Sec) -> None:
    started = datetime.now(UTC)
    answer = approve(owner)
    data = answer["data"]
    decided_at = datetime.fromisoformat(data.pop("decided_at"))
    assert abs(decided_at - started) < timedelta(minutes=5)  # of the server, not of the test
    assert data == {
        "decision": "approved",
        **SEEN,
        "is_new": True,
        "automatic_stopped": False,
        "next_commands": [INGEST, VALUATIONS],
    }
    ((decision, by, accession, use, method),) = rows(database)
    assert (decision, by, accession, use) == ("approved", OWNER, "0-26-1", 100_000)
    assert method.startswith("the cover says")  # how the system found it
    for _ in range(2):  # a page that is loaded again
        found = item(owner)
        assert (found["status"], found["can_approve"]) == ("approved", False)
        assert found["approval"]["use_shares"] == 100_000
        assert found["last_approval"] is None
        assert found["current_state"] == "empty"  # nothing was calculated
    ingest()
    assert items(owner) == []
    assert query(database, FUNDAMENTALS)[0].shares_outstanding == 100_000


def test_the_same_values_as_with_the_command(
    database: Engine, owner: TestClient, held: Sec, monkeypatch: pytest.MonkeyPatch
) -> None:
    approve(owner)
    ingest()
    by_web = query(database, FUNDAMENTALS)
    revoke(owner)
    ingest()
    assert query(database, FUNDAMENTALS) != by_web
    monkeypatch.setattr("builtins.input", lambda _: "ONE")
    assert main(["shares", "approve", "ONE"]) == 0
    ingest()
    assert query(database, FUNDAMENTALS) == by_web
    web, _, command = query(database, "SELECT * FROM share_approvals ORDER BY id")
    names = [name for name in web._fields if name not in ("id", "decided_at")]
    assert [getattr(web, n) for n in names] == [getattr(command, n) for n in names]


def test_the_same_request_again(database: Engine, owner: TestClient, held: Sec) -> None:
    first = approve(owner)["data"]
    again = approve(owner)["data"]
    assert again == {**first, "is_new": False}
    ingest()
    assert approve(owner)["data"] == again  # also when it does not wait any more
    assert len(rows(database)) == 1
    assert reason(approve(owner, 409, use_shares=99_999)) == "already_decided"
    held.cover[1] = ("0-26-2", "2026-09-30")  # a newer report
    ingest()
    assert reason(approve(owner, 409)) == "report_changed"
    assert len([row for row in rows(database) if row[1] == OWNER]) == 1


def test_only_what_waits_now(database: Engine, owner: TestClient, held: Sec) -> None:
    for changes in ({"cover_shares": 119_999}, {"use_shares": 99_999}, {"accession": "0-26-9"}):
        assert reason(approve(owner, 409, **changes)) == "report_changed", changes
    held.cover[1] = ("0-26-2", "2026-09-30")  # while the owner looks at the old one
    ingest()
    assert reason(approve(owner, 409)) == "report_changed"
    assert rows(database) == []
    assert approve(owner, accession="0-26-2")["data"]["is_new"] is True


def test_another_cover_in_the_same_report_waits_again(
    database: Engine, owner: TestClient, held: Sec, tmp_path: Path
) -> None:
    approve(owner)
    held.names[1]["EntityCommonStockSharesOutstanding"] = 121_000
    held.covers[1] = held.covers[1].replace("120,000", "121,000")
    (text,) = (tmp_path / "cache").glob("text-1-*")
    text.unlink()
    ingest()
    found = item(owner)
    assert (found["status"], found["approval"]) == ("waiting", None)
    assert found["last_approval"]["cover_shares"] == 120_000
    assert reason(approve(owner, 409)) == "report_changed"  # not taken for the same request again
    assert len(rows(database)) == 1
    new = approve(owner, cover_shares=121_000, use_shares=found["proposed_shares"])
    assert new["data"]["is_new"] is True
    assert item(owner)["status"] == "approved"


def test_what_does_not_wait(database: Engine, owner: TestClient, held: Sec) -> None:
    other = {"symbol": "TWO", "cover_shares": 100, "use_shares": 100}
    assert reason(approve(owner, 409, **other)) == "not_waiting"
    change(
        database,
        "DELETE FROM fundamentals WHERE instrument_id = "
        "(SELECT id FROM instruments WHERE symbol = 'TWO')",
    )
    assert reason(approve(owner, 409, **other)) == "not_waiting"
    for symbol in ("NOBODY", "TWO-B"):
        path_and_body = (("POST", URL, SEEN), ("POST", REVOKE, ABOUT))
        for method, path, body in path_and_body:
            sent = {**body, "symbol": symbol}
            assert error(owner, method, path, 404, sent) == ("NOT_FOUND", {})
    assert rows(database) == []


def test_two_requests_at_the_same_time(database: Engine, app: FastAPI, held: Sec) -> None:
    clients = [TestClient(app, headers=bearer(token())) for _ in range(6)]
    with ThreadPoolExecutor(len(clients)) as pool:
        sent = list(pool.map(lambda one: one.post(V1 + URL, json=SEEN), clients))
        assert [one.status_code for one in sent] == [200] * 6
        assert sorted(one.json()["data"]["is_new"] for one in sent) == [False] * 5 + [True]
        assert len(rows(database)) == 1
        sent = list(pool.map(lambda one: one.post(V1 + REVOKE, json=ABOUT), clients))
        assert sorted(one.json()["data"]["is_new"] for one in sent) == [False] * 5 + [True]
    assert [row[0] for row in rows(database)] == ["approved", "revoked"]


def test_while_a_command_has_the_lock(database: Engine, owner: TestClient, held: Sec) -> None:
    with one_at_a_time(database):
        for path, body in ((URL, SEEN), (REVOKE, ABOUT)):
            started = time.monotonic()
            assert error(owner, "POST", path, 409, body) == (
                "CONFLICT",
                {"reason": "ingest_running"},
            )
            assert time.monotonic() - started >= LOCK_SECONDS  # it did wait
        assert item(owner)["status"] == "waiting"  # reading does not wait
        assert rows(database) == []
    assert approve(owner)["data"]["is_new"] is True


# --- take back


def test_take_back_and_approve_again(database: Engine, owner: TestClient, held: Sec) -> None:
    approve(owner)
    data = revoke(owner)["data"]
    assert data["decision"] == "revoked"
    assert (data["is_new"], data["automatic_stopped"]) == (True, True)
    assert data["next_commands"] == [INGEST, VALUATIONS]
    assert revoke(owner)["data"] == {**data, "is_new": False}
    found = item(owner)
    assert (found["status"], found["automatic_stopped"]) == ("waiting", True)
    again = approve(owner)["data"]  # the same values, but a new decision
    assert (again["is_new"], again["automatic_stopped"]) == (True, False)
    assert [(row[0], row[1]) for row in rows(database)] == [
        ("approved", OWNER),
        ("revoked", OWNER),
        ("approved", OWNER),
    ]
    assert rows(database)[1][4] == ON_THE_WEB
    assert item(owner)["status"] == "approved"


def test_what_cannot_be_taken_back(database: Engine, owner: TestClient, held: Sec) -> None:
    revoke(owner, 404)  # never approved
    approve(owner)
    revoke(owner, 404, accession="0-26-2")
    revoke(owner, 404, symbol="TWO")
    assert len(rows(database)) == 1


def test_an_automatic_approval_that_is_taken_back_does_not_return(
    database: Engine, owner: TestClient, covered: Sec
) -> None:
    ingest()
    assert [row[:2] for row in rows(database)] == [("approved", "system")]
    assert items(owner) == []
    assert revoke(owner)["data"]["automatic_stopped"] is True
    for accession in ("0-26-1", "0-26-2"):  # also not for the next report
        covered.cover[1] = (accession, "2026-09-30")
        ingest()
        assert [row[:2] for row in rows(database)] == [("approved", "system"), ("revoked", OWNER)]
        found = item(owner)
        assert found["notes"]["current_shares"]["empty"] == "APPROVAL_REVOKED"
        assert (found["automatic_stopped"], found["can_approve"]) == (True, True)


def test_a_clock_that_was_ahead_does_not_change_the_order(
    database: Engine, owner: TestClient, held: Sec
) -> None:
    ahead = datetime.now(UTC) + timedelta(hours=1)
    store(database, approval("0-26-1", 120_000, 100_000, decided_at=ahead))
    assert revoke(owner)["data"]["automatic_stopped"] is True
    assert approve(owner)["data"]["automatic_stopped"] is False
    with database.connect() as connection:
        decisions = read(connection)
    assert (len(decisions.valid), decisions.blocked) == (1, frozenset())


# --- what the API does not show


def test_only_members_of_today(
    database: Engine, owner: TestClient, held: Sec, capsys: pytest.CaptureFixture[str]
) -> None:
    approve(owner)
    change(
        database,
        "UPDATE universe_members SET valid_to = '2026-12-24' WHERE instrument_id = "
        "(SELECT id FROM instruments WHERE symbol = 'ONE')",
    )
    assert items(owner) == []
    approve(owner, 404)
    revoke(owner, 404)
    capsys.readouterr()
    assert main(["shares", "list"]) == 0  # the command still shows it
    assert "waiting (1): ONE" in capsys.readouterr().out
    change(database, "UPDATE universe_members SET valid_to = '2026-12-25'")
    assert item(owner)["symbol"] == "ONE"


def test_the_demo_is_never_shown(database: Engine, owner: TestClient, held: Sec) -> None:
    change(database, "UPDATE instruments SET is_demo = true WHERE symbol = 'ONE'")
    assert items(owner) == []
    approve(owner, 404)
    revoke(owner, 404)
    assert rows(database) == []


def test_hosted(
    database: Engine, owner: TestClient, held: Sec, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("RUN_MODE", "hosted")
    assert item(owner)["can_approve"] is True
    approve(owner)
    revoke(owner)
    before = rows(database)
    for source in ("{alpaca}", "{wikipedia,alpaca}", "{mystery}", "{}"):
        change(database, "UPDATE instruments SET sources = CAST(:s AS text[])", s=source)
        answer = ask(owner, "GET", URL)
        assert (answer["data"]["items"], answer["meta"]["sources"]) == ([], ["sec_edgar"])
        approve(owner, 404)
        revoke(owner, 404)
    assert rows(database) == before


# --- what was sent


def test_nothing_that_was_sent_is_repeated(
    database: Engine, owner: TestClient, held: Sec, caplog: pytest.LogCaptureFixture
) -> None:
    hidden = {**SEEN, "symbol": "ZQSECRET", "cover_shares": 7_770_077, "use_shares": 7_770_066}
    bodies: list[Any] = [
        hidden,
        {**SEEN, "cover_shares": 7_770_077},
        {**SEEN, "use_shares": 7_770_077},
        {**SEEN, "symbol": "zqsecret 7770077"},
        {**SEEN, "symbol": 7_770_077},
        {**SEEN, "use_shares": "7770077"},
        {**SEEN, "use_shares": -7_770_077},
        {**SEEN, "use_shares": True},
        {**SEEN, "ZQSECRET": 7_770_077},
        {**SEEN, "reason": "ZQSECRET", "unvested_shares": 7_770_077},
        {**SEEN, "accession": "ZQSECRET/7770077"},
        ["ZQSECRET", 7_770_077],
        "ZQSECRET",
        None,
    ]
    sent: list[bytes] = [json.dumps(body).encode() for body in bodies]
    sent += [b'{"symbol": "ZQSECRET", ', b"", b"\xff7770077", b'{"use_shares": NaN7770077}']
    sent.append(json.dumps(SEEN).replace("100000", "NaN").encode())
    sent.append(json.dumps(SEEN).replace("100000", "1e999").encode())
    for content in sent:
        for path in (URL, REVOKE):
            owner.app.state.limiter._used.clear()  # type: ignore[attr-defined]
            answer = owner.post(V1 + path, content=content)
            assert answer.status_code in (404, 409, 422), content
            shown = searchable(answer).lower()
            assert "zqsecret" not in shown and "77700" not in shown, content
    for query_ in ("?ZQSECRET=7770077", "?symbol=ZQSECRET"):
        for answer in (owner.get(V1 + URL + query_), owner.post(V1 + URL + query_, json=SEEN)):
            assert answer.status_code == 422
            assert "7770077" not in answer.text
    assert rows(database) == []
    approve(owner)
    revoke(owner)
    written = caplog.text + json.dumps(lines(caplog))
    for part in ("zqsecret", "77700", "120000", "100000", "0-26-1", '"one"'):
        assert part not in written.lower(), part


def test_a_mistake_says_nothing(
    database: Engine, owner: TestClient, held: Sec, caplog: pytest.LogCaptureFixture
) -> None:
    change(database, "ALTER TABLE share_approvals ADD CHECK (use_shares < 5)")
    answer = owner.post(V1 + URL, json=SEEN)
    assert answer.status_code == 500
    for text in (searchable(answer), json.dumps(lines(caplog)), caplog.text):
        assert "100000" not in text and "ONE" not in text
    assert rows(database) == []


def test_the_limit_of_writing(owner: TestClient, held: Sec) -> None:
    owner.app.state.limiter = Limiter(lambda: 0.0)  # type: ignore[attr-defined]
    for number in range(DECISIONS_OWNER):
        path, body = ((URL, SEEN), (REVOKE, ABOUT))[number % 2]
        assert owner.post(V1 + path, json=body).status_code == 200
    answer = owner.post(V1 + URL, json=SEEN)
    assert answer.status_code == 429
    assert answer.json()["error"]["details"]["per_minute"] == DECISIONS_OWNER
    assert owner.get(V1 + URL).status_code == 200
