English | [ภาษาไทย](README.th.md)

# QuantTouchstone

[![ci](https://github.com/napatsun/QuantTouchstone/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/napatsun/QuantTouchstone/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Real edge, or just luck?**

Try enough trading strategies and one of them will look good by chance. QuantTouchstone counts how many were tried, tests the result against luck, and says why it passes or fails. It checks strategies on past prices, and trade histories from a CSV file.

Built with Python, FastAPI, Next.js and Postgres. It runs on your own computer; there is no public website yet.

![First page after the answer: a rising orange line, the best of 1,000 random strategies, above the range of the others, with the verdict "Just luck."](docs/images/home.webp)

## The problem, in one example

Take 1,000 strategies of pure noise, each with 1,250 days of random returns. Show only the best.

| The best of 1,000 random strategies | |
|---|---|
| Total return | +265.9% in about 5 years |
| Sharpe ratio per year | 1.77 |
| p-value, if you forget the other 999 | 0.000044 |
| Sharpe ratio needed after 1,000 tries | 2.25 |
| Deflated Sharpe Ratio | 0.717, and 0.95 is needed |

Alone, it looks significant. Corrected for 1,000 tries, it fails. The first page shows this example, and [a script](scripts/landing_data.py) makes it again from seed 42.

## What it does

**Audit.** Backtest one of eight built-in strategies, then run seven checks: enough data, no future data, the Sharpe ratio corrected for the number of tries, random timing, walk-forward, double costs, and nearby settings. Every failed check says why. The Probability of Backtest Overfitting (PBO) is shown for information only.

![Audit of a simulated stock: the verdict "Could be luck.", six of seven checks passed, the comparison with random timing that failed, and the notice "Simulated data, not real prices"](docs/images/audit.webp)

The gain is +169.5% and 6 of 7 checks pass, but 69% of random timings did as well or better. The Sharpe ratio is 0.98 in the table, which trades at the next open, and 0.95 in the chart, which goes from close to close to compare with random timing.

**Trade Check.** Upload a CSV of trades or daily account values. It asks how many strategies or accounts you tried, because that changes the answer. The sample file has 60 trades: with 5 tries the verdict is "Could be luck.", with 1 try it is "Looks like a real edge." The file is not stored.

![Trade Check of the sample file: the verdict, the profit against the range that luck reaches, and the notice that these are not your trades](docs/images/trade-check.webp)

**Price simulation.** A range of possible prices from geometric Brownian motion or a block bootstrap of past returns, and the chance to reach a target. It is not a forecast.

**Market overview.** A map of the market by sector and size. The demo has 60 made-up companies.

## Does the audit itself work?

The audit is tested on simulated markets with known answers.

- **Cheating:** five strategies that look at future prices were caught in every market where the cheating changed the signal: 1,990 of 1,990 cases. None of the eight built-in strategies was flagged.
- **Luck and real trends:** the best of 64 settings was audited in each market.

| Simulated market | Markets | Passed as a real edge | Upper 95% bound |
|---|---|---|---|
| Random, constant volatility | 1,000 | 0.40% | 0.91% |
| Random, changing volatility | 1,000 | 0.20% | 0.63% |
| Trend, strength 0.8 | 500 | 1.00% | 2.09% |
| Trend, strength 1.6 | 500 | 4.60% | 6.45% |
| Trend, strength 2.4 | 500 | 19.60% | 22.75% |
| Trend, strength 3.2 | 500 | 32.80% | 36.42% |

Strength is the yearly Sharpe ratio of somebody who knows the trend in advance.

**The cost of being strict:** even the strongest trend tested was found only 32.8% of the time. "Could be luck." means that there is not enough evidence. It does not mean that the strategy is worthless. Full report: [docs/calibration.md](docs/calibration.md) (in Thai).

## Try it on your computer

You need [Git](https://git-scm.com/), `make`, [uv](https://docs.astral.sh/uv/), [Node.js](https://nodejs.org/) 26.15.1 or a later 26, [pnpm](https://pnpm.io/installation), and Docker, already running. uv installs Python. Ports 3000, 8000 and 5432 must be free. No account or key is needed.

```bash
git clone https://github.com/napatsun/QuantTouchstone.git
cd QuantTouchstone
make dev
```

On a new GitHub runner, the first start took 30-41 seconds and the second 6-7. Downloads depend on your connection. When the terminal shows the address, open http://127.0.0.1:3000.

1. On the first page, press **Compare with 1,000 random ones**.
2. Open **Analysis**. Fill in **Name of the group** and **Hypothesis**, then press **Create the group**. Keep the suggested settings and press **Run and audit**. The verdict is "Could be luck." Read why.
3. Go back to **Backtest setup**. Set **Fast (days)** to 50 and **Slow (days)** to 200, then press **Run and audit** again. That makes 2 tries, and the Sharpe ratio needed goes up from 0.73 to 0.88.
4. Open **Tools**, then **Try the sample file** and **Check the trades**. It starts with 5 tries; go back and check with 1. The first check loads the statistics libraries: 2-3 seconds on that runner, then less than 1.

To stop, press `Ctrl+C`, then run `docker compose stop`. The demo data stays for the next start.

**Tested on:** Ubuntu 26.04. [A workflow](.github/workflows/fresh-clone.yml) follows these commands on a new machine, twice. Development is on macOS, but a fresh clone there has not been tested, and neither has Windows.

**Sign in:** only for the owner of an installation. The demo does not need it. Steps: [docs/setup.md](docs/setup.md#เข้าสู่ระบบเป็นเจ้าของ) (in Thai).

## How it is built

```mermaid
flowchart LR
  B[Browser] --> W[Next.js web]
  B --> A[FastAPI and one job worker]
  A --> Q[quanttouchstone: calculations only]
  A --> P[(Postgres)]
  C[qts command line] --> Q
  C --> P
```

- **Calculations know nothing of the web.** The `quanttouchstone` package cannot import the API, the pipelines or a database. CI checks this. The API, command line and tests share one implementation.
- **Every try counts.** You write a hypothesis first. Each different setting adds one to the count, and tries made elsewhere can be added but never removed.
- **No future data.** A signal uses prices up to yesterday's close and trades at today's open. The audit also cuts off later data and checks that earlier signals stay the same.
- **Results can be repeated.** Each audit keeps its seed, code version, thresholds and a hash of its data.
- **Real and simulated data are kept apart.** All reads go through one filter, so a visitor cannot reach real data.

## Data and rights

Without signing in, you see simulated data only. Real stock prices come from Alpaca with the owner's key and stay on the owner's computer. As read for this project, Alpaca's terms do not allow publishing the data or results calculated from it. So this repository has no real prices, and its pictures show simulated or sample data. Details: [docs/decisions](docs/decisions/0004-replace-yahoo.md) (in Thai).

## Limits, and what is not there yet

**Limits**

- The audit only knows the tries that you made here or told it about.
- Strategies are built in, long only, and use one asset at a time.
- Trade Check cannot detect a made-up history, or an account chosen because it did well.
- The calibration uses simulated markets and says nothing about profit on real ones.

**Planned, not built:** portfolio analysis, pair trading, alerts, news, an AI assistant and a public website. The menu entries Portfolio and Assistant say "coming soon". See the [roadmap](docs/specs/13-roadmap.md) (in Thai).

## More

- [Specification](docs/specs/README.md), [calibration](docs/calibration.md) and [setup](docs/setup.md), all in Thai
- [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md)

This is not investment advice and does not guarantee future results.
