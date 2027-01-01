import importlib
import os

import pytest

SUBPACKAGES = [
    "indicators",
    "metrics",
    "pairs",
    "portfolio",
    "backtest",
    "audit",
    "montecarlo",
    "synthetic",
    "sentiment",
    "tradecheck",
]


@pytest.mark.parametrize("name", SUBPACKAGES)
def test_subpackage_is_installed(name: str) -> None:
    importlib.import_module(f"quanttouchstone.{name}")


def test_trial_fails_in_the_first_attempt() -> None:
    assert os.environ.get("GITHUB_RUN_ATTEMPT") != "1", "CI trial: fails on purpose"
