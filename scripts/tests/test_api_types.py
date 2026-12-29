from pathlib import Path

import api_types
import pytest


def test_types_that_do_not_match_fail(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    file = tmp_path / "schema.d.ts"
    monkeypatch.setattr(api_types, "ROOT", tmp_path)
    monkeypatch.setattr(api_types, "TYPES", file)
    monkeypatch.setattr(api_types, "types", lambda: "new")
    assert api_types.main(["--check"]) == 1
    file.write_text("old")
    assert api_types.main(["--check"]) == 1
    assert "schema.d.ts does not match the API" in capsys.readouterr().err
    assert file.read_text() == "old"
    assert api_types.main([]) == 0
    assert api_types.main(["--check"]) == 0
