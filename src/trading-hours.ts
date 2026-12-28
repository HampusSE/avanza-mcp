import { day } from "./domain.ts";
import { startTime, minute } from "./opening.ts";
import type { Stock } from "./stock.ts";

// Nasdaq Stockholm, Main Market Equities. Förnya både hel- och halvdagar samtidigt.
const halfDays = new Set([
  "2026-01-05",
  "2026-04-02",
  "2026-04-30",
  "2026-05-13",
  "2026-10-30",
  "2027-01-05",
  "2027-03-25",
  "2027-04-30",
  "2027-05-05",
  "2027-11-05",
]);
export function tradingDay(date: string) {
  if (!/^202[67]-/.test(date)) return;
  try {
    const open = startTime(date);
    const short = halfDays.has(date),
      close = open + (short ? 240 : 510) * minute;
    return { open, close, auction: close - 5 * minute, short };
  } catch {
    return null;
  }
}
export function scheduledPhase(time: number) {
  const session = tradingDay(day(time));
  if (session === undefined) return "unknown";
  if (!session || time >= session.close) return "closed";
  if (time < session.open) return "before_open";
  return time < session.auction ? "continuous" : "possible_closing_auction";
}
export function tradingPhase(s: Stock, time: number) {
  if (s.mic !== "XSTO" || !s.market) return "unknown";
  if (!s.market.marketOpen) return "closed";
  if (s.market.currentStatus !== "OPEN") return "unconfirmed";
  const phase = scheduledPhase(time);
  return phase === "closed" || phase === "before_open" ? "status_conflict" : phase;
}
export function auctionGap(from: number, until: number) {
  const session = tradingDay(day(from));
  return !!session && from >= session.auction && until <= session.close && from < until;
}
