"""The README in both languages and docs/setup.md say only what the project really has (spec 12.8).

Every check is a function of the text, so the tests can also prove that a wrong text fails.
"""

import argparse
import json
import re
import shlex
import subprocess
from pathlib import Path
from typing import Any

import pytest
import try_demo
from app.db.market import read_market
from app.db.read import Reader
from app.services.requests import DEFAULT_DAYS, DEMO_RATE
from quanttouchstone.audit.report import audit
from quanttouchstone.backtest import US_COSTS
from quanttouchstone.backtest.configs import Config
from quanttouchstone.backtest.trials import MemoryLedger, record_trials
from quanttouchstone.backtest.validation import Market, evaluate
from sqlalchemy import Engine, text

from pipelines import cli

ROOT = Path(__file__).resolve().parents[2]
ENGLISH, THAI, SETUP = ROOT / "README.md", ROOT / "README.th.md", ROOT / "docs/setup.md"
READMES = {"en": ENGLISH, "th": THAI}
DOCS = (ENGLISH, THAI, SETUP)
CALIBRATION = (ROOT / "docs/calibration.md").read_text()
IMAGES = {"home.webp", "audit.webp", "trade-check.webp"}
MAX_IMAGE_BYTES = 300_000
WORDS = {
    language: json.loads((ROOT / f"apps/web/messages/{language}.json").read_text())
    for language in READMES
}
LANDING = json.loads((ROOT / "apps/web/data/landing.json").read_text())

LINK = re.compile(r"(!?)\[([^\]]*)\]\(([^)\s]+)\)")
FENCE = re.compile(r"^ *```(\w*)\n(.*?)^ *```$", re.MULTILINE | re.DOTALL)


by_language = pytest.mark.parametrize("language", list(READMES))


def rows(text: str) -> list[list[str]]:
    lines = [line for line in text.splitlines() if line.startswith("|")]
    return [[cell.strip() for cell in line.strip("|").split("|")] for line in lines]


# --- Numbers of the calibration ---


def calibration_rows() -> list[list[str]]:
    """Markets, EVIDENCE_FOUND and its upper bound, in the order of the report."""
    table = CALIBRATION.split("## อัตราผ่านทุกด่าน")[1].split("\n## ")[0]
    found = [[row[1], row[-2], row[-1]] for row in rows(table) if row[-2].endswith("%")]
    assert len(found) == 6
    return found


def cheating_cases() -> tuple[int, int, int, int]:
    """Cheating strategies, their counted markets, those caught, and the honest strategies."""
    table = rows(CALIBRATION.split("## จับ look-ahead")[1])
    cheats = [row for row in table if row[1] == "ใช่"]
    honest = [row for row in table if row[1] == "ไม่"]
    assert all(row[3] == "0" for row in honest)
    markets, caught = (sum(int(row[column]) for row in cheats) for column in (2, 3))
    return len(cheats), markets, caught, len(honest)


def check_calibration(text: str, language: str) -> None:
    table = [row[1:] for row in rows(text) if len(row) == 4 and row[-2].endswith("%")]
    assert table == calibration_rows()

    cheats, markets, caught, honest = cheating_cases()
    sentence = {
        "en": f"{caught:,} of {markets:,} cases",
        "th": f"{caught:,} จาก {markets:,} กรณี",
    }[language]
    assert sentence in text
    assert {"en": "five strategies that look", "th": f"กลยุทธ์ {cheats} แบบที่แอบดู"}[language] in text
    assert cheats == 5
    assert honest == 8

    strongest = float(calibration_rows()[-1][1].rstrip("%"))
    limit = {"en": "**The cost of being strict:**", "th": "**ความเข้มงวดมีราคา:**"}[language]
    paragraph = text.split(limit)[1].split("\n")[0]
    assert re.findall(r"[\d.]+%", paragraph) == [f"{strongest:.1f}%"]


@by_language
def test_calibration_numbers_are_those_of_the_report(language: str) -> None:
    check_calibration(READMES[language].read_text(), language)


@by_language
@pytest.mark.parametrize("number", ["0.40%", "36.42%", "1,990", "32.8%", "32.80%"])
def test_a_wrong_calibration_number_fails(language: str, number: str) -> None:
    text = READMES[language].read_text()
    assert number in text
    wrong = number.replace(number[0], str((int(number[0]) + 1) % 10), 1)
    with pytest.raises(AssertionError):
        check_calibration(text.replace(number, wrong, 1), language)


# --- Numbers of the first page ---


def check_landing(text: str) -> None:
    table = [row[1] for row in rows(text) if len(row) == 2]
    spec = dict(
        row
        for row in rows(
            (ROOT / "docs/specs/12-testing.md")
            .read_text()
            .split("### ตัวอย่างหน้าแรก")[1]
            .split("###")[0]
        )
        if len(row) == 2
    )
    final = LANDING["line"][-1] / LANDING["line"][0] - 1
    assert table[2].startswith(f"+{final:.1%}")
    assert table[3] == f"{LANDING['sharpe']:.2f}"
    assert table[4] == spec["p-value ถ้าไม่ปรับการลองหลายแบบ"]
    assert table[5] == f"{float(spec['Sharpe ต่อปีที่ต้องได้']):.2f}"
    assert table[6].startswith(f"{LANDING['dsr']:.3f}")
    assert f"{LANDING['strategies']:,}" in text
    assert f"{LANDING['days']:,}" in text


@by_language
def test_example_numbers_are_those_of_the_first_page(language: str) -> None:
    check_landing(READMES[language].read_text())


@by_language
@pytest.mark.parametrize("number", ["+265.9%", "| 1.77 |", "0.000044", "| 2.25 |", "0.717"])
def test_a_wrong_example_number_fails(language: str, number: str) -> None:
    text = READMES[language].read_text()
    assert number in text
    with pytest.raises(AssertionError):
        check_landing(text.replace(number, re.sub(r"[1-9]", "8", number, count=1)))


# --- Numbers under the image of the audit ---


def demo_market(engine: Engine, symbol: str) -> tuple[int, Market]:
    find = text("SELECT id FROM instruments WHERE symbol = :symbol")
    with engine.connect() as connection:
        number: int = connection.execute(find, {"symbol": symbol}).scalar_one()
    with engine.connect() as connection:
        return number, read_market(Reader(connection, is_demo=True), number)


def suggested(params: dict[str, int], number: int, market: Market) -> Config:
    """The values that the page fills in, except `params`."""
    days = market.prices.index[-DEFAULT_DAYS:]
    first, last = days[0].date(), days[-1].date()
    return Config("sma_cross", params, (number,), first, last, US_COSTS, DEMO_RATE)


@pytest.fixture
def audit_image(demo_database: Engine) -> dict[str, str]:
    """The audit of the image, made again: what docs/setup.md says to press, on the demo data."""
    number, market = demo_market(demo_database, "DM12")
    config = suggested({"fast": 20, "slow": 100}, number, market)
    ledger = MemoryLedger()
    record_trials(ledger, [config], market)
    report = audit(config, ledger, {number: market})
    deciding = [gate for gate in report.gates if gate.affects_verdict]
    details = report.config["details"]
    assert [gate.id for gate in deciding if gate.status != "pass"] == ["G5_PERMUTATION"]
    assert report.verdict == "NO_EVIDENCE"
    shifted = details["permutation"]
    return {
        "gain": f"{evaluate(config, market).backtest.equity.iloc[-1] - 1:+.1%}",
        "passed": str(len(deciding) - 1),
        "checks": str(len(deciding)),
        "random": f"{shifted['as_good'] / shifted['rounds']:.0%}",
        "table": f"{details['dsr']['sharpe']:.2f}",
        "chart": f"{shifted['sharpe']:.2f}",
    }


def check_audit_image(text: str, numbers: dict[str, str]) -> None:
    (line,) = re.findall(r"\(docs/images/audit\.webp\)\n\n(.+)\n", text)
    assert re.findall(r"[+\d.]*\d%?", line) == list(numbers.values())


@by_language
def test_numbers_under_the_audit_image_can_be_made_again(
    language: str, audit_image: dict[str, str]
) -> None:
    readme = READMES[language].read_text()
    check_audit_image(readme, audit_image)
    for number in audit_image.values():
        with pytest.raises(AssertionError):
            check_audit_image(readme.replace(f" {number} ", " 12 "), audit_image)


# --- Links and images ---


def anchors(text: str) -> set[str]:
    """As GitHub makes them: lower case, no punctuation, spaces to hyphens."""
    titles = re.findall(r"^#+ (.+)$", FENCE.sub("", text), re.MULTILINE)
    return {
        # The marks of Thai vowels and tones stay. `\w` of Python does not have them.
        re.sub(r"[^\w\u0e00-\u0e7f -]", "", title.strip().lower()).replace(" ", "-")
        for title in titles
    }


def tracked() -> set[str]:
    files = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard"],  # noqa: S607
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    return set(files.stdout.splitlines())


def check_links(text: str, page: Path) -> None:
    files = tracked()
    links = LINK.findall(FENCE.sub("", text))
    assert links
    for is_image, words, target in links:
        if target.startswith("https://"):
            continue
        assert not target.startswith(("http:", "/")), target
        name, _, anchor = target.partition("#")
        path = (page.parent / name).resolve() if name else page
        # A file that only exists on this computer is a broken link for everybody else.
        assert str(path.relative_to(ROOT)) in files, target
        if anchor:
            assert anchor in anchors(text if path == page else path.read_text()), target
        if is_image:
            assert len(words) > 40, f"{target} needs a text for people who cannot see it"


@pytest.mark.parametrize("page", DOCS, ids=lambda page: page.name)
def test_links_lead_to_files_and_headings_that_exist(page: Path) -> None:
    check_links(page.read_text(), page)


@pytest.mark.parametrize("page", DOCS, ids=lambda page: page.name)
@pytest.mark.parametrize("wrong", ["docs/nothing.md", "#nothing", "README.md#nothing"])
def test_a_broken_link_fails(page: Path, wrong: str) -> None:
    with pytest.raises(AssertionError):
        check_links(f"{page.read_text()}\n[here]({wrong})\n", page)


@by_language
def test_each_language_links_to_the_other_on_the_first_line(language: str) -> None:
    first = READMES[language].read_text().splitlines()[0]
    assert {"en": "(README.th.md)", "th": "(README.md)"}[language] in first


@by_language
def test_signing_in_is_easy_to_find(language: str) -> None:
    """The web says "see the README" when signing in is not set up."""
    words = {"en": "**Sign in:**", "th": "**เข้าสู่ระบบ:**"}[language]
    line = next(line for line in READMES[language].read_text().splitlines() if words in line)
    assert "(docs/setup.md#เข้าสู่ระบบเป็นเจ้าของ)" in line


@by_language
def test_the_three_images_are_shown(language: str) -> None:
    shown = [
        target for is_image, _, target in LINK.findall(READMES[language].read_text()) if is_image
    ]
    local = [target for target in shown if not target.startswith("https://")]
    assert local == [
        f"docs/images/{name}" for name in ("home.webp", "audit.webp", "trade-check.webp")
    ]


def test_images_are_small_and_carry_no_metadata() -> None:
    images = {path.name: path.read_bytes() for path in (ROOT / "docs/images").iterdir()}
    assert set(images) == IMAGES
    for name, data in images.items():
        assert len(data) <= MAX_IMAGE_BYTES, name
        assert (data[:4], data[8:12]) == (b"RIFF", b"WEBP"), name
        assert not {b"EXIF", b"XMP ", b"ICCP"} & chunks(data), name


def chunks(webp: bytes) -> set[bytes]:
    found, at = set(), 12
    while at < len(webp):
        size = int.from_bytes(webp[at + 4 : at + 8], "little")
        found.add(webp[at : at + 4])
        at += 8 + size + size % 2
    return found


# --- Commands ---


def commands(text: str) -> list[str]:
    """Lines of the shell blocks, and inline code that starts like a command."""
    blocks = [body for language, body in FENCE.findall(text) if language == "bash"]
    lines = [line.strip() for body in blocks for line in body.splitlines() if line.strip()]
    inline = re.findall(r"`([^`\n]+)`", FENCE.sub("", text))
    return lines + [code for code in inline if re.match(r"(make|qts|uv|docker|pnpm) ", code)]


class Understood(Exception):
    """The command line knows this command. It is raised before anything runs."""


@pytest.fixture
def qts_only_reads_its_arguments(monkeypatch: pytest.MonkeyPatch) -> None:
    parse = argparse.ArgumentParser.parse_args

    def stop(parser: argparse.ArgumentParser, *arguments: Any) -> None:
        parse(parser, *arguments)
        raise Understood

    monkeypatch.setattr(argparse.ArgumentParser, "parse_args", stop)


def check_commands(text: str) -> None:
    targets = set(re.findall(r"^([a-z0-9-]+):", (ROOT / "Makefile").read_text(), re.MULTILINE))
    for command in commands(text):
        for part in re.split(r"&&|\|", command):
            words = shlex.split(part, comments=True)
            if words[:1] == ["make"]:
                assert words[1] in targets, command
            if "qts" in words:
                try:
                    cli.main(words[words.index("qts") + 1 :])
                except Understood:
                    pass
                except SystemExit as stop:
                    assert stop.code == 0, command  # `--help`


@pytest.mark.parametrize("page", DOCS, ids=lambda page: page.name)
def test_commands_exist(page: Path, qts_only_reads_its_arguments: None) -> None:
    assert commands(page.read_text())
    check_commands(page.read_text())


@pytest.mark.parametrize(
    "wrong", ["make demo", "qts demo make", "uv run qts purge --soruce alpaca"]
)
def test_a_command_that_does_not_exist_fails(
    wrong: str, qts_only_reads_its_arguments: None
) -> None:
    with pytest.raises(AssertionError):
        check_commands(f"`{wrong}`")


@by_language
def test_the_workflow_runs_the_commands_of_the_readme(language: str) -> None:
    text = READMES[language].read_text()
    (block,) = [body for name, body in FENCE.findall(text) if name == "bash"]
    clone, folder, start = block.splitlines()
    assert clone == "git clone https://github.com/napatsun/QuantTouchstone.git"
    assert folder == "cd QuantTouchstone"
    assert shlex.split(start) == try_demo.START
    assert f"`{shlex.join(try_demo.STOP)}`" in text


@by_language
def test_node_is_the_version_that_the_web_needs(language: str) -> None:
    needed = json.loads((ROOT / "package.json").read_text())["engines"]["node"]
    version = re.search(r"\d+\.\d+\.\d+", needed)
    assert version is not None
    assert f"(https://nodejs.org/) {version[0]} " in READMES[language].read_text()


# --- Buttons and menus ---


def names(language: str) -> dict[str, str]:
    """What the README calls each button and menu, from the texts of the web."""
    words = WORDS[language]
    compare = words["luck"]["compare"].replace("{strategies, number}", f"{LANDING['strategies']:,}")
    sma = words["backtest"]["strategies"]["sma_cross"]["params"]
    return {
        "compare": compare,
        "analysis": words["shell"]["groups"]["lab"],
        "name": words["backtest"]["family"]["name"],
        "hypothesis": words["backtest"]["family"]["hypothesis_field"],
        "create": words["backtest"]["family"]["create"],
        "run": words["backtest"]["run"]["button"],
        "setup": words["shell"]["pages"]["backtest"],
        "fast": sma["fast"],
        "slow": sma["slow"],
        "again": words["backtest"]["run"]["button"],
        "tools": words["shell"]["groups"]["tools"],
        "sample": words["check"]["pick"]["sample"],
        "check": words["check"]["send"]["button"],
    }


def check_names(text: str, language: str) -> None:
    steps = re.findall(r"^\d\. .+$", text, re.MULTILINE)
    assert len(steps) == 4
    assert re.findall(r"\*\*(.+?)\*\*", "\n".join(steps)) == list(names(language).values())


@by_language
def test_buttons_and_menus_have_their_names_on_the_web(language: str) -> None:
    check_names(READMES[language].read_text(), language)


@by_language
@pytest.mark.parametrize("name", list(names("en")))
def test_a_wrong_button_name_fails(language: str, name: str) -> None:
    text = READMES[language].read_text()
    wrong = text.replace(f"**{names(language)[name]}**", "**Another name**")
    with pytest.raises(AssertionError):
        check_names(wrong, language)


def check_second_try(text: str, language: str) -> None:
    """Step 3 says what to type and what the page then shows. `try_demo.py` does the same."""
    step = next(line for line in text.splitlines() if line.startswith("3. "))
    shown = names(language)
    values = {
        "en": r"\*\*{}\*\* to (\d+)",
        "th": r"\*\*{}\*\* เป็น (\d+)",
    }[language]
    typed = {}
    for name in ("fast", "slow"):
        found = re.findall(values.format(re.escape(shown[name])), step)
        assert len(found) == 1
        typed[name] = int(found[0])
    assert typed == try_demo.SETTINGS[1]
    assert tuple(re.findall(r"\d\.\d+", step)) == try_demo.NEEDED
    tries = {"en": r"makes (\d+) tries", "th": r"ลอง (\d+) แบบ"}[language]
    assert re.findall(tries, step) == [str(len(try_demo.SETTINGS))]


@by_language
def test_the_second_try_is_the_one_of_the_workflow(language: str) -> None:
    check_second_try(READMES[language].read_text(), language)


@by_language
@pytest.mark.parametrize("number", [" 50", " 200", " 2 ", "0.73", "0.88"])
def test_a_wrong_number_of_the_second_try_fails(language: str, number: str) -> None:
    text = READMES[language].read_text()
    step = next(line for line in text.splitlines() if line.startswith("3. "))
    assert number in step
    wrong = text.replace(step, step.replace(number, number.replace(number.strip()[-1], "9")))
    with pytest.raises(AssertionError):
        check_second_try(wrong, language)


def test_the_needed_sharpe_ratios_can_be_made_again(demo_database: Engine) -> None:
    number, market = demo_market(demo_database, "DM01")
    ledger, needed = MemoryLedger(), []
    for params in try_demo.SETTINGS:
        config = suggested(params, number, market)
        record_trials(ledger, [config], market)
        report = audit(config, ledger, {number: market})
        needed.append(f"{report.config['details']['dsr']['sharpe_required']:.2f}")
    assert report.n_trials == len(try_demo.SETTINGS)
    assert tuple(needed) == try_demo.NEEDED


@by_language
def test_menus_without_a_page_are_named_as_on_the_web(language: str) -> None:
    words, text = WORDS[language], READMES[language].read_text()
    planned = {"en": "**Planned, not built:**", "th": "**อยู่ในแผน ยังไม่ได้ทำ:**"}[language]
    line = next(line for line in text.splitlines() if line.startswith(planned))
    for group in ("portfolio", "assistant"):
        assert words["shell"]["groups"][group] in line
    assert words["soon"]["title"].split(": ")[1] in line


@by_language
def test_sample_verdicts_are_those_of_the_web(language: str) -> None:
    """Headlines are English in both languages. `try_demo.py` checks which one each answer gives."""
    text = READMES[language].read_text()
    assert try_demo.VERDICTS_BY_TRIES == {5: "NO_EVIDENCE", 1: "EVIDENCE_FOUND"}
    messages = json.dumps(WORDS[language], ensure_ascii=False)
    for headline in ("Could be luck.", "Looks like a real edge."):
        assert headline in text
        assert headline in messages


# --- What the README must not say ---


@by_language
def test_no_advertising_and_nothing_private(language: str) -> None:
    text = READMES[language].read_text()
    banned = r"powerful|seamless|cutting-edge|revolutionary|[\w.]+@[\w-]+\.\w|/Users/|localhost:"
    assert re.findall(banned, text, re.IGNORECASE) == []
    assert re.findall("[\U0001f300-\U0001faff\u2600-\u27bf]", text) == []
    # Only in the sentence that says there is no guarantee.
    assert len(re.findall("guarantee", text)) == (language == "en")


def test_the_readme_is_short() -> None:
    text = re.sub(r"!\[.*?\]\(.*?\)", "", FENCE.sub("", ENGLISH.read_text()))
    prose = "\n".join(line for line in text.splitlines() if not line.startswith("|"))
    assert len(re.findall(r"[A-Za-z0-9][\w.,%'/:-]*", re.sub(r"\]\(.*?\)", "]", prose))) <= 1_000
