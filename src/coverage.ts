import type { Stock } from "./stock.ts";
import { day } from "./domain.ts";
import { auctionGap } from "./trading-hours.ts";

// Räknar bara mellan observerade punkter. Marknadsfas är en tolkning, aldrig ett handelsbesked.
export function coverage(stock: Stock, start?: number, end?: number) {
  const bars = stock.bars.filter(
    (b) =>
      (start === undefined || b.timestamp >= start) && (end === undefined || b.timestamp < end),
  );
  const minute = stock.resolution === "minute";
  const firstAt = bars[0]?.timestamp ?? null,
    lastAt = bars.at(-1)?.timestamp ?? null;
  const from = start ?? firstAt,
    to = end ?? (lastAt === null ? null : lastAt + 60000);
  const expected = minute && from !== null && to !== null ? Math.round((to - from) / 60000) : null;
  const gaps: { from: number; until: number; minutes: number; possibleClosingAuction: boolean }[] =
    [];
  if (minute && from !== null && to !== null) {
    let next = from;
    for (const time of [...bars.map((b) => b.timestamp), to]) {
      if (time > next)
        gaps.push({
          from: next,
          until: time,
          minutes: (time - next) / 60000,
          possibleClosingAuction: stock.mic === "XSTO" && auctionGap(next, time),
        });
      next = time + 60000;
    }
  }
  const barVolume =
    bars.length && bars.every((b) => b.totalVolumeTraded != null)
      ? bars.reduce((sum, b) => sum + b.totalVolumeTraded!, 0)
      : null;
  const dayVolume =
    stock.period === "today" &&
    start === undefined &&
    end === undefined &&
    firstAt !== null &&
    lastAt !== null &&
    day(firstAt) === day(lastAt) &&
    day(lastAt) === day(stock.quote.timeOfLast)
      ? (stock.quote.totalVolumeTraded ?? null)
      : null;
  return {
    firstAt,
    lastAt,
    observations: bars.length,
    expectedMinutes: expected,
    continuous:
      expected === null
        ? null
        : bars.length === expected &&
          !gaps.length &&
          bars.every((b, i) => b.timestamp === from! + i * 60000),
    gaps: gaps.slice(0, 20),
    gapCount: gaps.length,
    barVolume,
    dayVolume,
    volumeDifference: barVolume === null || dayVolume === null ? null : dayVolume - barVolume,
  };
}
