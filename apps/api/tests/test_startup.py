import pytest
from app.main import create_app
from app.startup import StartupError, check_environment, owner_id, thai_rate

GOOD = "g" * 32
REQUIRED = {
    "local": ["API_JWT_SECRET"],
    "hosted": ["API_JWT_SECRET", "VISITOR_TICKET_SECRET"],
}
CASES = [(mode, name) for mode, names in REQUIRED.items() for name in names]


def environment(mode: str) -> dict[str, str]:
    return {"RUN_MODE": mode} | dict.fromkeys(REQUIRED[mode], GOOD)


@pytest.mark.parametrize(("mode", "name"), CASES)
@pytest.mark.parametrize("value", ["", " " * 40, "x" * 31])
def test_refuses_bad_secret_and_names_only_the_variable(mode: str, name: str, value: str) -> None:
    with pytest.raises(StartupError) as error:
        check_environment(environment(mode) | {name: value})
    assert name in str(error.value)
    if value.strip():
        assert value not in str(error.value)


@pytest.mark.parametrize("mode", REQUIRED)
def test_accepts_32_bytes(mode: str) -> None:
    check_environment(environment(mode))


def test_length_is_counted_in_bytes() -> None:
    check_environment({"API_JWT_SECRET": "ก" * 11})  # 33 bytes


def test_missing_secret_is_refused() -> None:
    with pytest.raises(StartupError, match="API_JWT_SECRET"):
        check_environment({})


def test_unknown_run_mode_is_refused() -> None:
    with pytest.raises(StartupError, match="RUN_MODE"):
        check_environment(environment("local") | {"RUN_MODE": "Hosted"})


@pytest.mark.parametrize("name", ["ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY", "FINNHUB_API_KEY"])
def test_a_key_of_market_data_is_only_for_local(name: str) -> None:
    keys = {name: "hidden-value"}
    check_environment(environment("local") | keys)
    check_environment(environment("hosted") | {name: " "})
    with pytest.raises(StartupError, match=name) as error:
        check_environment(environment("hosted") | keys)
    assert "hidden" not in str(error.value)


def test_the_owner_is_a_number_or_nobody() -> None:
    for value in ("", " "):
        check_environment(environment("local") | {"OWNER_GITHUB_ID": value})
        assert owner_id({"OWNER_GITHUB_ID": value}) is None
    assert owner_id({}) is None
    assert owner_id({"OWNER_GITHUB_ID": "4242"}) == "4242"
    for value in ("hidden-name", "42 42", "-1", "4.2", "\u0e54\u0e52", "\u00b2"):
        with pytest.raises(StartupError, match="OWNER_GITHUB_ID") as error:
            check_environment(environment("local") | {"OWNER_GITHUB_ID": value})
        assert value not in str(error.value)


def test_app_is_not_created_with_a_short_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RUN_MODE", "local")
    monkeypatch.setenv("API_JWT_SECRET", "x" * 31)
    with pytest.raises(StartupError, match="API_JWT_SECRET"):
        create_app()


@pytest.mark.parametrize("value", ["1.5", "-0.06", "nan", "inf", "1.5%", "secret"])
def test_a_wrong_thai_rate_is_refused(value: str) -> None:
    """1.5 is most likely meant as 1.5%, and that would be a wrong Sharpe without any message."""
    with pytest.raises(StartupError, match="RF_THB_ANNUAL") as error:
        check_environment(environment("local") | {"RF_THB_ANNUAL": value})
    assert "secret" not in str(error.value)


def test_a_thai_rate_has_no_default() -> None:
    assert thai_rate({}) is thai_rate({"RF_THB_ANNUAL": " "}) is None
    assert thai_rate({"RF_THB_ANNUAL": "0"}) == 0
