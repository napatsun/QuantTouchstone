/** The pictures of the four cards. They are made up and show no data. */

import type { ReactNode } from "react";

const [WIDTH, HEIGHT] = [320, 176];

/** On a phone it is small, left of the text, and only its middle is seen. */
const Picture = ({ behind, children }: { behind: string; children: ReactNode }) => (
  <svg
    aria-hidden
    viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
    preserveAspectRatio="xMidYMid slice"
    className="h-16 w-21 shrink-0 rounded-control md:h-44 md:w-full md:rounded-none"
    style={{ background: `var(--${behind})` }}
  >
    {children}
  </svg>
);

const CHANCE = [7, 14, 27, 46, 70, 92, 106, 101, 85, 66, 47, 33, 22, 14, 9];
const RESULT = 9; // the bar where the strategy stands

export const StrategyPicture = () => (
  <Picture behind="random-99">
    {CHANCE.map((size, at) => (
      <rect
        key={at}
        x={26 + at * 18}
        y={150 - size}
        width={15}
        height={size}
        fill={`var(--${at < RESULT ? "random-50" : "random"})`}
      />
    ))}
    <rect x={24 + RESULT * 18 - 2} y={24} width={4} height={126} fill="var(--strategy)" />
    <rect x={22} y={150} width={276} height={1.5} fill="var(--random)" />
  </Picture>
);

const TRADES = [24, -12, 32, 15, -28, 42, -9, 26, 50, -32, 22, 44, -18, 58, 34];

export const TradesPicture = () => (
  <Picture behind="strip">
    {TRADES.map((size, at) => (
      <rect
        key={at}
        x={25 + at * 18}
        y={size > 0 ? 102 - size : 103}
        width={13}
        height={Math.abs(size)}
        rx={1.5}
        fill={`var(--${size > 0 ? "gain" : "loss"})`}
      />
    ))}
    <rect x={20} y={101.5} width={280} height={1.5} fill="var(--text)" />
  </Picture>
);

const [NOW, PRICE] = [124, 90];
const PAST = [126, 113, 121, 101, 111, 94, 105, 91, 99, PRICE];
/** Uncertainty grows with the root of the time. */
function cone(up: number, down: number): string {
  const steps = Array.from({ length: 21 }, (_, at) => at / 20);
  const side = (size: number) =>
    steps.map((time) => `${NOW + time * (WIDTH - NOW)} ${(PRICE + size * Math.sqrt(time)).toFixed(1)}`);
  return `M${[...side(-up), ...side(down).reverse()].join("L")}Z`;
}

export const PricesPicture = () => (
  <Picture behind="art-night">
    <path d={cone(72, 58)} fill="var(--art-wide)" />
    <path d={cone(35, 28)} fill="var(--art-narrow)" />
    <path d={`M${NOW} ${PRICE}H${WIDTH}`} stroke="var(--art-middle)" strokeWidth={2} />
    <path
      d={`M${PAST.map((price, at) => `${((at * NOW) / (PAST.length - 1)).toFixed(1)} ${price}`).join("L")}`}
      fill="none"
      stroke="var(--art-price)"
      strokeWidth={4}
      strokeLinejoin="round"
    />
    <circle cx={NOW} cy={PRICE} r={6} fill="var(--art-price)" />
  </Picture>
);

type Tile = [x: number, y: number, width: number, height: number, color: string];
const TILES: Tile[] = [
  [0, 0, 112, 98, "up-2"],
  [0, 98, 64, 78, "up-5"],
  [64, 98, 48, 78, "down-3"],
  [112, 0, 100, 70, "down-1"],
  [212, 0, 108, 48, "up-4"],
  [212, 48, 56, 52, "up-1"],
  [268, 48, 52, 52, "down-4"],
  [112, 70, 46, 54, "up-6"],
  [158, 70, 54, 54, "up-3"],
  [112, 124, 100, 52, "up-1"],
  [212, 100, 64, 76, "down-2"],
  [276, 100, 44, 38, "up-5"],
  [276, 138, 44, 38, "up-2"],
];

export const MarketPicture = () => (
  <Picture behind="surface">
    {TILES.map(([x, y, width, height, color]) => (
      <rect
        key={`${x} ${y}`}
        x={x + 1}
        y={y + 1}
        width={width - 2}
        height={height - 2}
        fill={`var(--art-${color})`}
      />
    ))}
  </Picture>
);
