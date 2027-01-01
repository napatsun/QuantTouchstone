import json
import re
from pathlib import Path

import ci_tests
import pytest
from coverage import CoverageData

REPO = Path(__file__).resolve().parents[2]
TESTS = [f"{group}::test" for group in ci_tests.GROUPS]


@pytest.fixture
def results(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """What the jobs leave when every group passed."""
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    for group, test in zip(ci_tests.GROUPS, TESTS, strict=True):
        folder = ci_tests.folder_of(group, tmp_path)
        folder.mkdir()
        write(folder, [test])
        data = CoverageData(basename=str(folder / "coverage.data"))
        data.add_lines({"some.py": [1]})
        data.write()
        data.close()
    return tmp_path


def write(folder: Path, tests: list[str]) -> None:
    record = {"seconds": 1.0, "tests": tests, "files": {"a/test_a.py": 1.0}}
    (folder / "tests.json").write_text(json.dumps(record))


def problems(results: Path) -> list[str]:
    return ci_tests.find_problems(results, [], TESTS)


def test_every_test_file_of_this_repository_has_a_group() -> None:
    assert ci_tests.without_group(ci_tests.repository_files()) == []


def test_the_named_files_exist() -> None:
    assert [file for file in ci_tests.BY_FILE if not (REPO / file).is_file()] == []


def test_the_jobs_of_the_workflow_are_the_groups() -> None:
    workflow = (REPO / ".github/workflows/ci.yml").read_text(encoding="utf-8")
    found = re.search(r"^ +group: \[(.+)\]$", workflow, re.MULTILINE)
    assert found and sorted(found[1].split(", ")) == list(ci_tests.GROUPS)


def test_the_makefile_selects_the_same_tests() -> None:
    option, expression = ci_tests.SELECT
    assert f'pytest {option} "{expression}" ' in (REPO / "Makefile").read_text(encoding="utf-8")


@pytest.mark.parametrize(
    ("file", "group"),
    [
        ("apps/api/tests/test_audits.py", "api-1"),
        ("apps/api/tests/test_new.py", "api-3"),
        ("apps/api/tests/more/test_audits.py", "api-3"),
        ("packages/quanttouchstone/tests/test_new.py", "core"),
        ("pipelines/tests/test_demo.py", "pipelines-1"),
        ("pipelines/tests/test_new.py", "pipelines-2"),
        ("scripts/tests/test_new.py", "pipelines-2"),
        ("packages/other/tests/test_new.py", None),
    ],
)
def test_the_group_of_a_file(file: str, group: str | None) -> None:
    assert ci_tests.group_of(file) == group
    assert ci_tests.without_group([file]) == ([] if group else [file])


@pytest.mark.parametrize(
    "file", ["test_a.py", "db/a_test.py", "packages/ui/a.test.tsx", "e2e/a.spec.ts"]
)
def test_a_test_in_a_new_folder_has_no_group(file: str) -> None:
    assert ci_tests.without_group([file]) == [file]


def test_other_files_need_no_group() -> None:
    files = ["scripts/with_test_database.py", "apps/web/tests/a.test.tsx", "db/latest.py"]
    assert ci_tests.without_group(files) == []


def test_complete_results_have_no_problem(
    results: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert problems(results) == []
    assert "| core | 1 | 1 s | test_a.py 1s |" in capsys.readouterr().out


def test_missing_coverage_is_a_problem(results: Path) -> None:
    (results / "tests-core/coverage.data").unlink()
    assert problems(results) == ["the coverage of core is missing"]


def test_damaged_coverage_is_a_problem(results: Path) -> None:
    (results / "tests-core/coverage.data").write_text("not a database")
    (found,) = problems(results)
    assert found.startswith("the coverage of core cannot be read")


def test_empty_coverage_is_a_problem(results: Path) -> None:
    file = results / "tests-core/coverage.data"
    file.unlink()
    data = CoverageData(basename=str(file))
    data.add_lines({})
    data.write()
    data.close()
    (found,) = problems(results)
    assert found.startswith("the coverage of core is")


def test_a_group_without_results_is_a_problem(results: Path) -> None:
    for file in (results / "tests-core").iterdir():
        file.unlink()
    assert problems(results) == [
        "the coverage of core is missing",
        "the list of tests of core is missing",
        "did not run: core::test",
    ]


def test_every_test_runs_exactly_once(results: Path) -> None:
    write(results / "tests-core", ["api-1::test", "other::test"])
    assert problems(results) == [
        "did not run: core::test",
        "ran more than once: api-1::test",
        "ran but is not in the full list: other::test",
    ]


def test_an_unknown_group_is_refused(capsys: pytest.CaptureFixture[str]) -> None:
    assert ci_tests.main(["run", "api-9"]) == 2
    assert "api-1" in capsys.readouterr().err
