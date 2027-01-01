"""Data of Alpaca and Finnhub stays on the computer of the owner (spec 11, section 5)."""

from pathlib import Path

import pytest

FILES = sorted((Path(__file__).resolve().parents[2] / ".github").rglob("*.y*ml"))


def test_the_files_are_found() -> None:
    assert "ci.yml" in {file.name for file in FILES}


@pytest.mark.parametrize("file", FILES, ids=lambda file: file.name)
def test_no_workflow_names_a_key_of_market_data(file: Path) -> None:
    text = file.read_text(encoding="utf-8").upper()
    assert "ALPACA_" not in text and "FINNHUB_" not in text


def test_trial_fails() -> None:
    raise AssertionError("CI trial: fails on purpose")
