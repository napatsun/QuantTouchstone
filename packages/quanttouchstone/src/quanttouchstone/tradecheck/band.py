"""What luck alone would do (spec 07, section 10.6).

Take away the mean of the daily results, so that no skill is left, and draw new histories from
them. Then ask where the best of `n_tried` such histories would be on each day. The band is only a
picture: the verdict uses the interval and the DSR.
"""

import math
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

import numpy as np

from quanttouchstone.indicators._checks import Floats
from quanttouchstone.montecarlo import stationary_bootstrap
from quanttouchstone.tradecheck._random import stream_seeds
from quanttouchstone.tradecheck.messages import Message

LINES = 10_000
PARTS = 4  # each has its own seed. Changing it changes the result of every seed.
THREADS = 2  # of `workers`. Changes only the time and the memory
MAX_TRIED = 100  # above this, too few of the lines have any weight
MAX_POINTS = 600
BINS = 2_048  # changes only the time
LEVELS = np.array([0.05, 0.25, 0.5, 0.75, 0.95])
ROUNDING = 1e-12


@dataclass(frozen=True)
class Band:
    """Percentiles of the running result on some of the days, in the unit of `days.cumulative`."""

    date: tuple[str, ...]
    """At most 600 of the days, with the first and the last."""
    p5: tuple[float, ...]
    p25: tuple[float, ...]
    p50: tuple[float, ...]
    p75: tuple[float, ...]
    p95: tuple[float, ...]
    n_tried_used: int
    """`n_tried`, but at most 100."""
    rounds: int
    notes: tuple[Message, ...]


def workers() -> ThreadPoolExecutor:
    """Leaving its `with` waits for the threads, also after an error."""
    return ThreadPoolExecutor(THREADS)


def add_up(lines: Floats) -> None:
    """The running sum of each line, in place."""
    np.cumsum(lines, axis=1, out=lines)


def compound(lines: Floats) -> None:
    """The running growth of each line, in place. A line that lost everything stays at -1."""
    lines += 1
    np.maximum(lines, 0, out=lines)
    np.cumprod(lines, axis=1, out=lines)
    lines -= 1


def luck_band(
    results: Floats,
    dates: Sequence[str],
    *,
    pool: ThreadPoolExecutor,
    running: Callable[[Floats], None],
    total: float,
    scale: float,
    block_length: float,
    n_tried: int,
    seed: int,
) -> tuple[Band, float] | None:
    """The band, and how often luck ends at `total` or higher. None if a float cannot hold it.

    `results` has one result per day and `running` changes lines of them into running results.
    `scale` is the size of the numbers in `total`, to tell a difference from a rounding error.
    """
    days = len(results)
    points = np.unique(np.linspace(0, days - 1, min(days, MAX_POINTS)).round().astype(np.int64))
    without_skill = results - results.mean()
    values = np.empty((len(points), LINES))  # only the days that are shown
    size = LINES // PARTS
    seeds = stream_seeds(seed, "luck_band", PARTS)

    def draw(part: int) -> None:
        done = part * size
        lines = np.empty((0, days))
        for rows in stationary_bootstrap(days, block_length, seed=seeds[part], rounds=size):
            if len(lines) != len(rows):
                lines = np.empty(rows.shape)
            np.take(without_skill, rows, out=lines, mode="clip")  # "clip" needs no copy
            with np.errstate(over="ignore", invalid="ignore"):
                running(lines)
            values[:, done : done + len(rows)] = lines[:, points].T
            done += len(rows)

    list(pool.map(draw, range(PARTS)))  # reading the results raises the errors of the threads
    if not np.isfinite(values[-1]).all():  # a line never comes back from infinity or NaN
        return None
    used = min(n_tried, MAX_TRIED)
    weights = best_of_weights(values[-1], used)
    parts = pool.map(lambda some: weighted_percentiles(some, weights), _split(values))
    percentiles = np.concatenate(list(parts))

    lower = np.count_nonzero(values[-1] < total - ROUNDING * scale)
    share = 1 - (float(lower) / LINES) ** used
    notes = (
        (Message("tradecheck.notes.band_tries", {"n_tried": n_tried, "used": used}),)
        if n_tried > used
        else ()
    )
    p5, p25, p50, p75, p95 = (tuple(line) for line in percentiles.T.tolist())
    shown = tuple(dates[point] for point in points)
    band = Band(shown, p5, p25, p50, p75, p95, used, LINES, notes)
    return band, share


def best_of_weights(ends: Floats, tries: int) -> Floats:
    """The chance of each line to be the best of `tries` lines drawn from all of them.

    Lines with an equal end keep the order in which they were drawn.
    """
    ranks = np.arange(len(ends) + 1) / len(ends)
    weights = np.empty(len(ends))
    weights[np.argsort(ends, kind="stable")] = np.diff(ranks**tries)
    return weights


def weighted_percentiles(values: Floats, weights: Floats) -> Floats:
    """For each row, the lowest value at which the weights up to it reach each of `LEVELS`.

    Sorting whole rows takes too long. This finds the bin of a level first and sorts only that.
    """
    found = np.empty((len(values), len(LEVELS)))
    for row, line in enumerate(values):
        low = line.min()
        width = line.max() - low
        # A higher value is never in a lower bin.
        bins = ((line - low) / (width or 1.0) * BINS).astype(np.intp)
        up_to = np.cumsum(np.bincount(bins, weights, BINS + 1))
        for column, level in enumerate(LEVELS - ROUNDING):
            place = np.searchsorted(up_to, level)
            inside = np.flatnonzero(bins == place)
            inside = inside[np.argsort(line[inside], kind="stable")]
            missing = level - (up_to[place - 1] if place else 0.0)
            reached = np.searchsorted(np.cumsum(weights[inside]), missing)
            found[row, column] = line[inside[min(reached, len(inside) - 1)]]
    return found


def _split(values: Floats) -> list[Floats]:
    step = math.ceil(len(values) / THREADS)
    return [values[start : start + step] for start in range(0, len(values), step)]
