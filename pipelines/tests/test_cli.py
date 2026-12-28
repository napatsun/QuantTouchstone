import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from quanttouchstone.audit.calibration import FULL, Settings

from pipelines import cli
from pipelines.cli import main


def test_shows_help(capsys: pytest.CaptureFixture[str]) -> None:
    assert main([]) == 0
    assert "usage: qts" in capsys.readouterr().out


@pytest.mark.parametrize("arguments", [["hourly"], ["calibration"]])
def test_unknown_command_fails(arguments: list[str]) -> None:
    with pytest.raises(SystemExit) as error:
        main(arguments)
    assert error.value.code == 2


@dataclass
class Result:
    """In place of a real one, which takes long. Its content is tested in the core package."""

    passed: bool

    def as_dict(self) -> dict[str, Any]:
        return {"passed": self.passed, "name": "ผล"}


@pytest.fixture
def asked(monkeypatch: pytest.MonkeyPatch) -> list[tuple[Settings, dict[str, Any]]]:
    """What the calibration was called with. It passes only with 9 processes."""
    calls: list[tuple[Settings, dict[str, Any]]] = []

    def fake(settings: Settings, **options: Any) -> Result:
        calls.append((settings, options))
        options["progress"]("gbm: 1 s")
        return Result(passed=options["processes"] == 9)

    monkeypatch.setattr(cli, "calibrate", fake)
    monkeypatch.setattr(cli, "markdown", lambda result: f"# ผล {result.passed}\n")
    return calls


def test_calibration(
    asked: list[tuple[Settings, dict[str, Any]]],
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """The full run is the default. A failure still writes both reports."""
    folder = tmp_path / "new" / "folder"
    command = ["calibration", "run", "--out", str(folder)]
    assert main([*command, "--processes", "3"]) == 1
    ((settings, options),) = asked
    assert settings == FULL
    assert options["processes"] == 3
    content = json.loads((folder / "calibration.json").read_text(encoding="utf-8"))
    assert content == {"passed": False, "name": "ผล"}
    assert (folder / "calibration.md").read_text(encoding="utf-8") == "# ผล False\n"
    shown = capsys.readouterr()
    assert "# ผล False" in shown.out
    assert "gbm: 1 s" in shown.err

    fewer = ["--random-markets", "5", "--trend-markets", "4", "--look-ahead-markets", "3"]
    assert main([*command, *fewer, "--processes", "9"]) == 0
    assert asked[-1][0] == Settings(5, 4, 3)


@pytest.mark.parametrize("name", ["ALPACA_API_SECRET_KEY", "FINNHUB_API_KEY"])
@pytest.mark.parametrize("mode", ["hosted", "x"])
def test_no_command_starts_on_a_server_with_a_key_of_market_data(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], name: str, mode: str
) -> None:
    monkeypatch.setenv("RUN_MODE", mode)
    monkeypatch.setenv(name, "hidden-value")
    monkeypatch.setenv("DATABASE_URL", "hidden-address")
    for words in (["status"], ["demo", "build"], ["daily"], ["purge", "--source", "alpaca"]):
        assert main(words) == 1
        shown = "".join(capsys.readouterr())
        assert name in shown and "hidden" not in shown


def test_calibration_with_wrong_input(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="random_markets must be at least 1"):
        main(["calibration", "run", "--out", str(tmp_path), "--random-markets", "0"])
