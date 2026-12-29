import json
from itertools import accumulate
from typing import Any

import landing_data
import numpy as np
import pytest


@pytest.fixture(scope="module")
def landing() -> dict[str, Any]:
    landing: dict[str, Any] = json.loads(landing_data.LANDING.read_text())
    return landing


@pytest.fixture(scope="module")
def lines() -> np.ndarray:
    changes = json.loads(landing_data.LINES.read_text())["changes"]
    return np.array([list(accumulate(line, initial=1000)) for line in changes])


def test_running_again_gives_the_files_in_the_repo() -> None:
    landing, lines = landing_data.build()
    assert landing_data.LANDING.read_text() == landing_data.text(landing)
    assert landing_data.LINES.read_text() == landing_data.text(lines)


def test_the_numbers_are_those_of_spec_12(landing: dict[str, Any]) -> None:
    assert (landing["days"], landing["strategies"], landing["years"]) == (1250, 1000, 5)
    assert (landing["sharpe"], landing["dsr"]) == (1.766822, 0.717112)
    assert landing["line"][-1] == landing["table"]["line"][-1] == 3659  # +265.9%


def test_the_line_of_the_page_is_the_best_of_all_lines(
    landing: dict[str, Any], lines: np.ndarray
) -> None:
    assert lines.shape == (1000, 126)
    assert lines[landing["best"]].tolist() == landing["line"]
    assert int(lines[:, -1].argmax()) == landing["best"]
    for sample in landing["samples"]:
        assert lines[sample["strategy"]].tolist() == sample["line"]


def test_each_count_has_the_bands_of_exactly_so_many_lines(
    landing: dict[str, Any], lines: np.ndarray
) -> None:
    assert [one["count"] for one in landing["counts"]] == [10, 20, 50, 100, 200, 500, 1000]
    for one in landing["counts"]:
        expected = np.quantile(lines[: one["count"]], landing_data.BANDS, axis=0)
        # The lines are rounded already, so a band may differ by one in the last digit.
        assert np.abs(np.array(one["bands"]) - expected).max() <= 1.001


def test_every_line_fits_on_the_axis(landing: dict[str, Any], lines: np.ndarray) -> None:
    axis = landing["axis"]
    assert axis["min"] < lines.min() / 10 and lines.max() / 10 < axis["max"]
    assert all(axis["min"] < tick < axis["max"] for tick in axis["ticks"])
