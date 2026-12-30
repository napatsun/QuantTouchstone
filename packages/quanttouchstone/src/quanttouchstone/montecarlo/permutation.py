"""Is the timing better than chance? Permutation by circular shift (spec 07, section 6.2).

Each round keeps the positions and their costs, and moves the returns of the asset by k days. The
best Sharpe ratio of the whole comparison group is kept, which corrects for choosing among many.

Uses returns from close to close, so the Sharpe ratio differs a little from that of the backtest.
"""

import math
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Literal

import numpy as np
import numpy.typing as npt

from quanttouchstone import metrics
from quanttouchstone.backtest import _signal_values, _yearly_rates
from quanttouchstone.backtest.configs import Config, comparison_group
from quanttouchstone.backtest.strategies import RSI_PERIOD
from quanttouchstone.backtest.validation import Market, _signals, _window
from quanttouchstone.indicators._checks import Floats, price_values, whole_number
from quanttouchstone.montecarlo._bootstrap import CHUNK
from quanttouchstone.montecarlo._distribution import Distribution, distribution
from quanttouchstone.montecarlo._random import stream

__all__ = ["Histogram", "Permutation", "permutation"]

MARGIN = 20  # days between a shift and the lookback, and between a shift and a full circle
MIN_SHIFTS = 200
LONG_HOLD = 0.95  # quantile of the holding periods
TOLERANCE = 1e-12  # Sharpe ratios per period this close are equal
MAX_BINS = 40
MIN_WIDTH = 0.001  # of a bin, in Sharpe ratio per year

# Days of prices that a signal depends on. An average with a long tail counts twice its period.
# buy_hold and random do not use prices.
LOOKBACKS: Mapping[str, Callable[[Mapping[str, Any]], int]] = {
    "buy_hold": lambda p: 0,
    "sma_cross": lambda p: p["slow"],
    "ema_trend": lambda p: 2 * p["n"],
    "rsi_reversion": lambda p: 2 * RSI_PERIOD,
    "macd": lambda p: 2 * max(p.values()),
    "bollinger": lambda p: p["n"],
    "donchian": lambda p: max(p["n"], p["m"]),
    "random": lambda p: 0,
}
# These also depend on the day of their entry, so a long holding period is added.
REMEMBERS = ("rsi_reversion", "bollinger", "donchian")


@dataclass(frozen=True)
class Histogram:
    """The rounds in bins of the same width. One edge is the Sharpe ratio of the run itself.

    All bins from there on have exactly the rounds that the p-value counts as good as the run, also
    those that are only equal within the last digits.
    """

    edges: tuple[float, ...]
    """Per year, one more than `counts`. A bin has its lower edge, and the last one both."""
    counts: tuple[int, ...]


@dataclass(frozen=True)
class Permutation:
    p_value: float | None
    reason: Literal["ZERO_DEVIATION", "TOO_FEW_SHIFTS"] | None
    """Why there is no p-value: the returns of the run do not vary, or under 200 shifts exist."""
    sharpe: float | None
    """Per year, of the run, from returns from close to close."""
    best_sharpe: Distribution | None
    """Per year: the best of the group in each round."""
    as_good: int
    """Rounds that are as good as the run or better: p = (1 + as_good) / (rounds + 1)."""
    without_sharpe: int
    """Rounds in which no config of the group has a Sharpe ratio. They are not in the histogram."""
    histogram: Histogram | None
    configs: int
    """Size of the comparison group."""
    lookback: int
    """L: the longest one in the comparison group, in days."""
    first_shift: int
    last_shift: int
    """The shifts allowed: L + 20 to T - 20. There is none if `last_shift` is the lower one."""
    rounds: int
    """B: the number of shifts used. 0 without a p-value."""
    every_shift: bool
    """All allowed shifts were used once, because there are not more of them than rounds."""


def permutation(
    config: Config,
    family: Iterable[Config],
    market: Market,
    *,
    seed: int,
    rounds: int = 10_000,
) -> Permutation:
    """Compare the Sharpe ratio of `config` with the best of its comparison group in each round.

    `family` must contain `config`. Its comparison group is used: see `comparison_group`.
    """
    rounds = whole_number("rounds", rounds, minimum=1)
    seed = whole_number("seed", seed, minimum=0)
    group = comparison_group(config, family)
    hashes = [member.config_hash for member in group]
    if config.config_hash not in hashes:
        raise ValueError("family must contain the config")

    asset, held, costs = _positions(group, market)
    lookback = max(_lookback(*pair) for pair in zip(group, held.T, strict=True))
    first, last = lookback + MARGIN, len(asset) - MARGIN
    own = [hashes.index(config.config_hash)]
    actual = float(_best_ratios(asset, held[:, own], costs[:, own], np.array([0]))[0])
    scale = market.periods_per_year**0.5

    reason: Literal["ZERO_DEVIATION", "TOO_FEW_SHIFTS"] | None = None
    if last - first + 1 < MIN_SHIFTS:
        reason = "TOO_FEW_SHIFTS"
    elif actual == -np.inf:
        reason = "ZERO_DEVIATION"
    best = good = None
    if reason is None:
        shifts = _shifts(first, last, rounds, seed)
        best = _best_ratios(asset, held, costs, shifts)
        good = _as_good(best, actual)
    as_good = 0 if good is None else int(np.sum(good))
    return Permutation(
        p_value=None if best is None else (1 + as_good) / (len(best) + 1),
        reason=reason,
        sharpe=None if actual == -np.inf else actual * scale,
        best_sharpe=_summary(best, scale),
        as_good=as_good,
        without_sharpe=0 if best is None else int(np.sum(~np.isfinite(best))),
        histogram=None if best is None or good is None else _histogram(best, good, actual, scale),
        configs=len(group),
        lookback=lookback,
        first_shift=first,
        last_shift=last,
        rounds=0 if best is None else len(best),
        every_shift=best is not None and len(best) == last - first + 1,
    )


def _positions(group: tuple[Config, ...], market: Market) -> tuple[Floats, Floats, Floats]:
    """Excess return of the asset, and w_t and the cost of each config, one column for each."""
    prices, warm_up_days = _window(group[0], market)
    days = prices.index[warm_up_days:]
    held = np.column_stack(
        [
            _signal_values(_signals(config, prices).iloc[warm_up_days:], days)[:-1]
            for config in group
        ]
    )
    changes = np.abs(np.diff(held, axis=0, prepend=0))
    changes[-1] += held[-1]  # the final sale

    closes = prices["adj_close"].iloc[warm_up_days:]
    price_values("adj_close", closes)
    base = group[0]
    rf = market.rates if isinstance(base.rf, str) else base.rf
    excess = metrics.excess_returns(
        closes.pct_change().iloc[1:],
        rf=_yearly_rates(rf, market.currency, days[1:]),
        periods_per_year=market.periods_per_year,
    )
    return excess.to_numpy(), held, changes * base.costs.per_side


def _lookback(config: Config, held: Floats) -> int:
    days = LOOKBACKS[config.strategy](config.params)
    if config.strategy in REMEMBERS:
        days += _long_hold(held)
    return days


def _long_hold(held: Floats) -> int:
    """95th percentile of the holding periods in days, rounded up. 0 without one."""
    edges = np.diff(held, prepend=0, append=0)
    periods = np.flatnonzero(edges == -1) - np.flatnonzero(edges == 1)
    return math.ceil(np.quantile(periods, LONG_HOLD)) if periods.size else 0


def _shifts(first: int, last: int, rounds: int, seed: int) -> npt.NDArray[np.int64]:
    """All shifts if there are not more than `rounds`, else a sample without repeats."""
    every = np.arange(first, last + 1)
    if len(every) <= rounds:
        return every
    return stream(seed, "permutation").choice(every, size=rounds, replace=False)


def _best_ratios(
    asset: Floats, held: Floats, costs: Floats, shifts: npt.NDArray[np.int64]
) -> Floats:
    """Highest Sharpe ratio per period for each shift, as with `np.roll(asset, shift)`.

    A config whose returns do not vary does not take part. Without any other it is -infinity.
    """
    days = len(asset)
    active = held.any(axis=0)
    held, costs = held[:, active], costs[:, active]
    best = np.full(len(shifts), -np.inf)
    if not active.any():
        return best
    cost_sums, cost_squares = costs.sum(axis=0), (costs**2).sum(axis=0)
    held_costs = held * costs
    for start in range(0, len(shifts), CHUNK):
        part = slice(start, start + CHUNK)
        moved = asset[(np.arange(days) - shifts[part, np.newaxis]) % days]
        # Sums over the days of x = held * moved - costs, where held is 0 or 1.
        sums = moved @ held - cost_sums
        squares = moved**2 @ held - 2 * (moved @ held_costs) + cost_squares
        deviations = squares - sums**2 / days
        # The subtraction loses digits where the returns hardly vary, so those are done directly.
        exact = deviations <= 0.01 * squares
        with np.errstate(divide="ignore", invalid="ignore"):
            ratios = sums / days / np.sqrt(deviations / (days - 1))
        for row, column in np.argwhere(exact):
            returns = held[:, column] * moved[row] - costs[:, column]
            ratios[row, column] = metrics._sharpe_ratios(returns)
        best[part] = np.where(np.isnan(ratios), -np.inf, ratios).max(axis=1)
    return best


def _as_good(best: Floats, actual: float) -> npt.NDArray[np.bool_]:
    tolerance = TOLERANCE * max(1, abs(actual))
    found: npt.NDArray[np.bool_] = best >= actual - tolerance
    return found


def _histogram(best: Floats, good: npt.NDArray[np.bool_], actual: float, scale: float) -> Histogram:
    """Bins to both sides of `actual`. The p-value says which side a round is on."""
    below = actual - best[~good & np.isfinite(best)]  # distances, all above 0
    above = np.maximum(best[good] - actual, 0)
    left, right = below.max(initial=0), above.max(initial=0)
    # Two bins are kept free, because each side is rounded up to whole bins.
    width = max((left + right) / (MAX_BINS - 2), MIN_WIDTH / scale)
    n_left = math.ceil(left / width)
    n_right = max(math.ceil(right / width), int(good.any()))
    counts = np.zeros(n_left + n_right, dtype=np.int64)
    np.add.at(counts, n_left - np.ceil(below / width).astype(np.int64), 1)
    places = np.minimum(np.floor(above / width).astype(np.int64), n_right - 1)
    np.add.at(counts, n_left + places, 1)
    sharpe = actual * scale
    return Histogram(
        edges=tuple(sharpe + k * width * scale for k in range(-n_left, n_right + 1)),
        counts=tuple(int(n) for n in counts),
    )


def _summary(best: Floats | None, scale: float) -> Distribution | None:
    if best is None or not np.isfinite(best).all():
        return None
    return distribution(best, scale)
