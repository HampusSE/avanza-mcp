import type { Candle, Stock } from "./stock.ts";
import { freshness } from "./stock.ts";
import { tradingPhase } from "./trading-hours.ts";
import { check, ore } from "./domain.ts";
import { coverage } from "./coverage.ts";

const round = (v: number) => Number(v.toFixed(5));
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const pct = (x: number, base: number) => round((x / base - 1) * 100);
export function sma(bars: Candle[], period: number, end = bars.length) {
  if (end < period) return null;
  return mean(bars.slice(end - period, end).map((c) => c.close));
}
function ema(xs: number[], n: number) {
  if (xs.length < n) return [];
  const values = [mean(xs.slice(0, n))];
  for (const next of xs.slice(n)) {
    const last = values.at(-1)!;
    values.push(last + ((next - last) * 2) / (n + 1));
  }
  return values;
}
function wilders(xs: number[], n: number) {
  return xs.slice(n).reduce((v, x) => (v * (n - 1) + x) / n, mean(xs.slice(0, n)));
}
export function indicators(bars: Candle[]) {
  check(bars.length, "Inga kursstaplar.");
  const xs = bars.map((b) => b.close);
  const first = bars[0]!,
    last = bars.at(-1)!;
  const deltas = xs.slice(1).map((x, i) => x - xs[i]!);
  let rsi14 = null,
    atr14 = null;
  if (deltas.length >= 14) {
    const up = wilders(
      deltas.map((d) => Math.max(0, d)),
      14,
    );
    const down = wilders(
      deltas.map((d) => Math.max(0, -d)),
      14,
    );
    rsi14 = up + down === 0 ? 50 : round((100 * up) / (up + down));
    atr14 = round(
      wilders(
        bars.slice(1).map((b, i) => Math.max(b.high, xs[i]!) - Math.min(b.low, xs[i]!)),
        14,
      ),
    );
  }
  const short = ema(xs, 12),
    long = ema(xs, 26);
  const macd = long.map((v, i) => short[i + 14]! - v);
  const signal = ema(macd, 9);
  let peak = xs[0]!,
    drawdown = 0;
  for (const x of xs) {
    peak = Math.max(x, peak);
    drawdown = Math.min(drawdown, pct(x, peak));
  }
  const avg = (n: number) => {
    const a = sma(bars, n);
    return a === null ? null : round(a);
  };
  const avg20 = sma(bars, 20);
  const sd = avg20 === null ? null : Math.sqrt(mean(xs.slice(-20).map((p) => (p - avg20) ** 2)));
  return {
    bars: bars.length,
    firstAt: first.timestamp,
    lastAt: last.timestamp,
    open: first.open,
    close: last.close,
    changePct: pct(last.close, first.open),
    low: Math.min(...bars.map((b) => b.low)),
    high: Math.max(...bars.map((b) => b.high)),
    maxDrawdownPct: drawdown,
    sma5: avg(5),
    sma20: avg(20),
    sma50: avg(50),
    sma200: avg(200),
    rsi14,
    atr14,
    macd: signal.length
      ? {
          line: round(macd.at(-1)!),
          signal: round(signal.at(-1)!),
          histogram: round(macd.at(-1)! - signal.at(-1)!),
        }
      : null,
    bollinger20:
      avg20 !== null && sd !== null
        ? { upper: round(avg20 + 2 * sd), lower: round(avg20 - 2 * sd) }
        : null,
    volume: bars.every((x) => x.totalVolumeTraded != null)
      ? bars.reduce((sum, c) => sum + c.totalVolumeTraded!, 0)
      : null,
  };
}
function spread({ quote: { buy, sell, updated }, currency }: Stock) {
  // Uppdatering av kursbilden är inte en separat tidsstämpel för orderdjupet.
  const source = { currency, quoteUpdated: updated ?? null };
  const missing = { ...source, midpoint: null, absolute: null, percentOfMid: null };
  if (buy == null || sell == null) return { ...missing, status: "missing_side" };
  if (!(buy > 0 && sell > 0 && Number.isFinite(buy + sell)))
    return { ...missing, status: "invalid_price" };
  if (buy > sell) return { ...missing, status: "crossed" };
  const midpoint = (buy + sell) / 2;
  const absolute = sell - buy;
  return {
    ...source,
    status: "calculated",
    midpoint: Number(midpoint.toPrecision(12)),
    absolute: Number(absolute.toPrecision(12)),
    percentOfMid: Number(((absolute / midpoint) * 100).toPrecision(12)),
  };
}
export function analyze(s: Stock, now = Date.now()) {
  const { bars, ...base } = s;
  return {
    ...base,
    source: "Avanza",
    freshness: freshness(s, now),
    tradingPhase: tradingPhase(s, now),
    spread: spread(s),
    ageSeconds: Math.floor((now - s.quote.timeOfLast) / 1000),
    indicators: indicators(bars),
    coverage: coverage(s),
  };
}

export function cross(bars: Candle[], end = bars.length) {
  if (end < 21) return "wait";
  const before = sma(bars, 5, end - 1)! - sma(bars, 20, end - 1)!;
  const after = sma(bars, 5, end)! - sma(bars, 20, end)!;
  return before <= 0 && after > 0 ? "up" : before >= 0 && after < 0 ? "down" : "wait";
}
export type PaperFill = {
  at: number;
  side: "buy" | "sell";
  priceSek: number;
  quantity: number;
  feeSek: number;
  reason: string;
};
export const model = {
  fast: 5,
  slow: 20,
  feeBps: 10,
  minFeeSek: 1,
  slippageBps: 5,
  positionPct: 25,
  stopPct: 1,
  maxFills: 10,
} as const;
const fee = (amount: number) => Math.max(100, Math.ceil((amount * model.feeBps) / 10000));
export class Paper {
  readonly capital: number;
  cash: number;
  units = 0;
  last = 0;
  time = 0;
  stopped = false;
  fills: PaperFill[] = [];
  constructor(capitalSek: number) {
    check(
      Number.isSafeInteger(capitalSek) && capitalSek >= 1000 && capitalSek <= 1000000,
      "Välj mellan 1 000 och 1 000 000 fiktiva kronor.",
    );
    this.capital = this.cash = capitalSek * 100;
  }
  value() {
    return this.cash + this.units * this.last;
  }
  observe(at: number, price: number, signal: ReturnType<typeof cross>) {
    if (this.stopped || at <= this.time) return;
    check(
      Number.isSafeInteger(at) && price > 0 && price <= 100_000_000 && ore(price) > 0,
      "Ogiltig observation.",
    );
    this.time = at;
    this.last = ore(price);
    const stop = this.value() <= this.capital * (1 - model.stopPct / 100);
    if (this.units && (stop || signal === "down")) {
      const p = Math.floor((this.last * (10000 - model.slippageBps)) / 10000);
      const amount = p * this.units,
        cost = fee(amount);
      this.cash += amount - cost;
      this.fills.push({
        at,
        side: "sell",
        quantity: this.units,
        priceSek: p / 100,
        feeSek: cost / 100,
        reason: stop ? "Förlustgräns" : "SMA 5 under SMA 20",
      });
      this.units = 0;
    } else if (!stop && !this.units && signal === "up" && this.fills.length < model.maxFills - 1) {
      const p = Math.ceil((this.last * (10000 + model.slippageBps)) / 10000);
      const budget = Math.min(this.cash, (this.capital * model.positionPct) / 100);
      let qty = Math.floor(budget / p);
      while (qty > 0 && qty * p + fee(qty * p) > budget) qty--;
      if (qty) {
        const cost = fee(qty * p);
        this.cash -= qty * p + cost;
        this.units = qty;
        this.fills.push({
          at,
          side: "buy",
          quantity: qty,
          priceSek: p / 100,
          feeSek: cost / 100,
          reason: "SMA 5 över SMA 20",
        });
      }
    }
    if (
      stop ||
      this.value() <= this.capital * (1 - model.stopPct / 100) ||
      this.fills.length >= model.maxFills
    )
      this.stopped = true;
  }
  result() {
    return {
      simulated: true,
      capitalSek: this.capital / 100,
      cashSek: this.cash / 100,
      quantity: this.units,
      markedAt: this.time || null,
      lastSek: this.last ? this.last / 100 : null,
      equitySek: this.value() / 100,
      pnlSek: (this.value() - this.capital) / 100,
      stopped: this.stopped,
      fills: [...this.fills],
    };
  }
}
// Signal från senast stängda stapel. Tidigaste simulerade avslut är nästa stapels öppning.
export function replay(s: Stock, minutes: number, capitalSek: number, now = Date.now()) {
  check(
    s.period === "today" && s.resolution === "minute" && s.currency === "SEK",
    "Historisk simulering kräver minutdata i SEK.",
  );
  check(Number.isInteger(minutes) && minutes > 0 && minutes <= 120, "Välj 1–120 minuter.");
  const bars = s.bars.filter((b) => b.timestamp + 60_000 <= now);
  check(bars.length >= 22, "För få avslutade minutstaplar.");
  const end = bars.at(-1)!.timestamp + 60_000,
    start = end - minutes * 60_000;
  const paper = new Paper(capitalSek);
  let count = 0;
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!;
    if (bar.timestamp < start) continue;
    count++;
    const contiguous = i >= 21 && contiguousMinutes(bars.slice(i - 21, i + 1));
    paper.observe(bar.timestamp, bar.open, contiguous ? cross(bars, i) : "wait");
  }
  if (!paper.stopped) paper.observe(end - 1, bars.at(-1)!.close, "wait");
  return {
    source: s.url,
    name: s.name,
    book: s.book,
    mode: "historical",
    start,
    end,
    observations: count,
    coverage: coverage(s, start, end),
    model,
    ...paper.result(),
  };
}
export function contiguousMinutes(bars: Candle[]) {
  return bars.every((b, i) => !i || b.timestamp - bars[i - 1]!.timestamp === 60000);
}
