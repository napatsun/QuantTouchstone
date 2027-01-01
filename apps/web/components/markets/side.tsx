"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { directionOf, groupsInOrder, type Heatmap, moversOf } from "../../lib/markets/stocks";
import { NoValue } from "../states";
import { Change, useSectorName } from "./texts";

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="not-first:mt-6">
    <h2 className="mb-1 font-bold">{title}</h2>
    {children}
  </section>
);

/** The groups, and the stocks that went the furthest. */
export function Side({ map }: { map: Heatmap }) {
  const t = useTranslations("markets.side");
  return (
    <div className="grid-cols-[1.5fr_1fr_1fr] gap-x-7 md:max-[999px]:grid md:max-[999px]:*:mt-0">
      <Part title={t("groups")}>
        <Groups map={map} />
      </Part>
      <Part title={t("up")}>
        <Movers map={map} way={1} />
      </Part>
      <Part title={t("down")}>
        <Movers map={map} way={-1} />
      </Part>
    </div>
  );
}

function Groups({ map }: { map: Heatmap }) {
  const t = useTranslations("markets.side");
  const nameOf = useSectorName();
  const groups = groupsInOrder(map.groups);
  const most = Math.max(...groups.map(({ change }) => Math.abs(change ?? 0))) || 1;
  return (
    <>
      <ul>
        {groups.map(({ sector, change, used, members }) => (
          <li key={sector ?? ""} className="grid min-h-7.75 grid-cols-[minmax(0,1fr)_44px_70px] items-center gap-x-2 py-0.5">
            <span className="leading-snug">
              {nameOf(sector)}
              {used < members && <span className="block text-sm text-muted">{t("used", { used, members })}</span>}
            </span>
            <svg viewBox="6 0 44 12" width={44} height={12} aria-hidden>
              <rect x={27.5} width={1} height={12} className="fill-control" />
              {change !== null && directionOf(change) !== 0 && (
                <rect
                  x={change > 0 ? 28.5 : 27.5 - (21 * -change) / most}
                  y={2}
                  width={(21 * Math.abs(change)) / most}
                  height={8}
                  className={change > 0 ? "fill-gain" : "fill-loss"}
                />
              )}
            </svg>
            <span className="text-right">{change === null ? <NoValue why={t("no_value")} /> : <Change value={change} />}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-sm text-muted">{t("estimate")}</p>
    </>
  );
}

function Movers({ map, way }: { map: Heatmap; way: 1 | -1 }) {
  const t = useTranslations("markets.side");
  const nameOf = useSectorName();
  const stocks = moversOf(map, way);
  return stocks.length === 0 ? (
    <p className="text-muted">{t(way > 0 ? "no_up" : "no_down")}</p>
  ) : (
    <ol>
      {stocks.map(({ instrument_id: id, symbol, sector, change }) => (
        <li key={id} className="flex min-h-7.75 items-center justify-between gap-x-3">
          <span className="min-w-0 leading-snug">
            <strong>{symbol}</strong> <span className="text-muted">{nameOf(sector)}</span>
          </span>
          <Change value={change} />
        </li>
      ))}
    </ol>
  );
}
