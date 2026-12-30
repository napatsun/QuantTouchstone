"""Write the numbers of the first page of the web (spec 12, section 2, and spec 09, section 6).

1,000 strategies that are nothing but chance. The page shows the best one as if it had skill. Every
number on the page comes from the two files that this script writes:

- LANDING goes into the page: the best line, the bands and the texts' numbers.
- LINES has all 1,000 lines. A browser loads it only when somebody asks for them.

Run again after a change: uv run --no-sync python scripts/landing_data.py
"""

import json
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pandas as pd
from quanttouchstone.audit.deflated_sharpe import deflated_sharpe

WEB = Path(__file__).resolve().parent.parent / "apps/web"
LANDING = WEB / "data/landing.json"
LINES = WEB / "public/landing/lines.json"

SEED, DAYS, STRATEGIES = 42, 1250, 1000
DAYS_PER_YEAR = 252
STEP = 10  # the charts have one point for so many days
TABLE_STEP = 125
# What the count before the answer stops at. Each has the bands of exactly the first so many.
COUNTS = [10, 20, 50, 100, 200, 500, STRATEGIES]
BANDS = [0.005, 0.05, 0.25, 0.5, 0.75, 0.95, 0.995]
SAMPLES = 7
START = 100  # money at the start
SCALE = 10  # the files have whole numbers: 3659 is 365.9
AXIS = {"min": 20, "max": 430, "ticks": [50, 100, 200, 300, 400]}  # logarithmic

Numbers = npt.NDArray[np.float64]


def whole(values: Numbers) -> list[int]:
    return [int(value) for value in np.rint(values * START * SCALE)]


def build() -> tuple[dict[str, object], dict[str, object]]:
    returns = np.random.default_rng(SEED).normal(0, 0.01, (DAYS, STRATEGIES))
    money = np.vstack(
        [np.ones(STRATEGIES), np.cumprod(1 + returns, axis=0)]
    )  # money[day, strategy]
    sharpes = returns.mean(axis=0) / returns.std(axis=0, ddof=1)
    best = int(sharpes.argmax())
    if best != int(money[-1].argmax()):
        raise ValueError("the page says that the best Sharpe also has the highest return")
    if money.min() * START <= AXIS["min"] or money.max() * START >= AXIS["max"]:
        raise ValueError("a line does not fit on the axis")
    result = deflated_sharpe(
        pd.Series(returns[:, best]),
        sharpes.tolist(),
        n_trials=STRATEGIES,
        periods_per_year=DAYS_PER_YEAR,
    )
    if result.sharpe is None or result.dsr is None:
        raise ValueError("no Sharpe or DSR")

    points = money[::STEP]
    table = money[::TABLE_STEP]
    # Spread evenly from the worst end to the best one, without the line of the page itself.
    order = [int(one) for one in money[-1].argsort() if one != best]
    samples = [order[round(at)] for at in np.linspace(0, len(order) - 1, SAMPLES)]
    landing: dict[str, object] = {
        "days": DAYS,
        "years": round(DAYS / DAYS_PER_YEAR),
        "strategies": STRATEGIES,
        "sharpe": round(result.sharpe, 6),
        "dsr": round(result.dsr, 6),
        "start": START,
        "scale": SCALE,
        "step": STEP,
        "axis": AXIS,
        "best": best,
        "line": whole(points[:, best]),
        "samples": [{"strategy": one, "line": whole(points[:, one])} for one in samples],
        "counts": [
            {
                "count": count,
                "bands": [whole(band) for band in np.quantile(points[:, :count], BANDS, axis=1)],
            }
            for count in COUNTS
        ],
        "table": {
            "step": TABLE_STEP,
            "line": whole(table[:, best]),
            "bands": [whole(band) for band in np.quantile(table, BANDS, axis=1)],
        },
    }
    # Only the changes from point to point: they are shorter, and add up without an error.
    changes = [np.diff(whole(points[:, one])).tolist() for one in range(STRATEGIES)]
    return landing, {"changes": changes}


def text(content: dict[str, object]) -> str:
    return json.dumps(content, separators=(",", ":")) + "\n"


def main() -> None:
    for path, content in zip((LANDING, LINES), build(), strict=True):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text(content))


if __name__ == "__main__":
    main()
