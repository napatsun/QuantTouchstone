"""The script of the workflow `fresh-clone`. No test here starts the system."""

import subprocess
from pathlib import Path

import pytest
import try_demo


@pytest.fixture(autouse=True)
def nothing_starts(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_: object, **__: object) -> None:
        raise AssertionError("it would start the system")

    monkeypatch.setattr(subprocess, "Popen", refuse)
    monkeypatch.setattr(subprocess, "run", refuse)


@pytest.mark.parametrize("value", [None, "", "false"])
def test_it_only_runs_on_a_runner(
    value: str | None, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)
    if value is not None:
        monkeypatch.setenv("GITHUB_ACTIONS", value)
    assert try_demo.main() == 1
    assert "only for GitHub Actions" in capsys.readouterr().err


def test_an_env_file_is_not_a_fresh_clone(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    monkeypatch.setattr(try_demo, "ROOT", tmp_path)
    (tmp_path / ".env").write_text("")
    assert try_demo.main() == 1
    assert "not a fresh clone" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("demo data built: 104,871 rows up to 2026-12-18", ("built", "104,871")),
        (
            "x\ndemo data already complete, skipped: 104,871 rows up to 2026-12-18\ny",
            ("already complete, skipped", "104,871"),
        ),
    ],
)
def test_the_line_of_the_demo(line: str, expected: tuple[str, str], tmp_path: Path) -> None:
    log = tmp_path / "log"
    log.write_text(line)
    assert try_demo.demo_rows(log) == expected


def test_a_log_without_that_line(tmp_path: Path) -> None:
    log = tmp_path / "log"
    log.write_text("nothing")
    with pytest.raises(try_demo.DemoFailed):
        try_demo.demo_rows(log)
