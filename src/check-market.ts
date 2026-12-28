import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { bookId, day } from "./domain.ts";
import { freshness, stockUrl, type Stock } from "./stock.ts";
import { researchPage, type depthQuality } from "./research.ts";
import { tradingPhase, scheduledPhase, tradingDay } from "./trading-hours.ts";
import { visibleDepth } from "./visible-depth.ts";
import { PublicPool } from "./public-data.ts";

const selection = z
  .array(bookId)
  .min(1)
  .max(3)
  .refine((a) => new Set(a).size === a.length);
const rounds = 3,
  pauseMs = 10000;
type SampleStock = Stock & {
  depth?: { at: number } | null;
  depthQuality?: ReturnType<typeof depthQuality>;
  visibleTop?: Awaited<ReturnType<typeof visibleDepth>>;
};
type Load = (book: string) => Promise<SampleStock>;
// Räkna om åldern vid själva provet, oberoende av senaste avslut.
function depthAt(s: SampleStock, at: number) {
  const time = s.depth?.at ?? null;
  const age = time === null ? null : at - time;
  const quality = s.depthQuality;
  const timing =
    quality?.status === "future"
      ? "future"
      : age === null
        ? "unknown"
        : age < 0
          ? "future"
          : age > 30000
            ? "stale"
            : "recent_observation";
  return {
    at: time,
    ageMs: age,
    timing,
    quality: quality?.status ?? "missing",
    levels: quality?.observedLevels ?? null,
    visibleTop: s.visibleTop ?? "not_observed",
  };
}
// Jämför bara två redan godkända observationer. Funktionen öppnar ingen session.
export function compareQuotes(publicStock: Stock, signedStock: Stock, now = Date.now()) {
  const describe = (s: Stock) => ({
    book: s.book,
    at: s.quote.timeOfLast,
    retrieved: s.retrieved,
    status: freshness(s, now),
    phase: tradingPhase(s, now),
  });
  const left = describe(publicStock),
    right = describe(signedStock);
  const same =
    publicStock.book === signedStock.book &&
    publicStock.currency === "SEK" &&
    signedStock.currency === "SEK" &&
    publicStock.ticker.trim().length > 0 &&
    publicStock.ticker === signedStock.ticker &&
    publicStock.url === stockUrl(publicStock.book) &&
    signedStock.url === publicStock.url &&
    publicStock.mic === "XSTO" &&
    signedStock.mic === "XSTO" &&
    publicStock.period === "today" &&
    signedStock.period === "today";
  const open = tradingDay(day(now))?.open;
  const status = !same
    ? "instrument_mismatch"
    : publicStock === signedStock || publicStock.quote === signedStock.quote
      ? "same_observation"
      : left.at !== right.at
        ? "different_trade_times"
        : !open ||
            [left, right].some(
              (o) =>
                o.status !== "realtime" ||
                o.phase !== "continuous" ||
                o.at < open ||
                o.retrieved < o.at,
            )
          ? "not_realtime"
          : Math.abs(left.retrieved - right.retrieved) > pauseMs
            ? "observation_gap"
            : publicStock.quote.last === signedStock.quote.last
              ? "matched"
              : "different_price";
  return { public: left, signed: right, status };
}
type Reading = {
  tradeAt: number | null;
  last: number | null;
  status: string;
  phase: string | null;
};
// Tillfällig passagetest. Inga notifieringar, filer eller automatiska omstarter.
export function crossing(samples: Reading[], level: number, open: number) {
  z.number().positive().parse(level);
  let prior: Reading | undefined;
  for (const row of samples) {
    if (
      row.status !== "realtime" ||
      row.phase !== "continuous" ||
      row.tradeAt === null ||
      row.tradeAt < open ||
      row.last === null
    ) {
      prior = undefined;
      continue;
    }
    if (prior?.tradeAt != null && prior.last != null) {
      if (row.tradeAt < prior.tradeAt || (row.tradeAt === prior.tradeAt && row.last !== prior.last))
        return { status: "inconsistent", at: null };
      if (prior.last < level && row.last >= level) return { status: "crossed_up", at: row.tradeAt };
      if (prior.last > level && row.last <= level)
        return { status: "crossed_down", at: row.tradeAt };
    }
    prior = row;
  }
  return { status: "not_observed", at: null };
}
export async function marketCheck(
  books: string[],
  run: boolean,
  load: Load,
  now = Date.now,
  sleep: (ms: number) => Promise<void> = delay,
  level?: number,
  extended = false,
) {
  selection.parse(books);
  if (extended) z.tuple([bookId]).parse(books);
  if (level !== undefined) {
    z.number().positive().parse(level);
    z.tuple([bookId]).parse(books);
  }
  const started = now(),
    phase = scheduledPhase(started);
  const plan = {
    books,
    phase,
    session: tradingDay(day(started)) ?? null,
    rounds: extended ? rounds + 5 : rounds,
    ...(extended ? { additionalPauseMs: 60000, requiresShortCheck: true } : {}),
    pauseMs,
    started,
    ...(level === undefined ? {} : { level }),
  };
  if (!run || phase !== "continuous")
    return {
      ...plan,
      state: run ? "blocked" : "preview",
      stopReason: run ? "outside_window" : null,
      results: [],
    };
  const active = () => {
    const t = now();
    return (
      t >= started &&
      t - started < (extended ? 480000 : 120000) &&
      scheduledPhase(t) === "continuous" &&
      day(t) === day(started)
    );
  };
  async function sample(book: string) {
    const start = now();
    const failed = (status: string) => ({
      at: now(),
      status,
      phase: null,
      tradeAt: null,
      depth: null,
      last: null,
      delayMs: null,
      elapsedMs: now() - start,
    });
    if (!active()) return failed("outside_window");
    try {
      const s = await load(book);
      if (s.book !== book || s.mic !== "XSTO" || s.currency !== "SEK" || s.period !== "today")
        return failed("instrument_mismatch");
      const at = now(),
        phase = tradingPhase(s, at);
      if (!active()) return failed("outside_window");
      const age = at - s.quote.timeOfLast;
      const status = freshness(s, at);
      return {
        at,
        phase,
        status,
        tradeAt: s.quote.timeOfLast,
        depth: depthAt(s, at),
        last: s.quote.last,
        delayMs: age,
        elapsedMs: at - start,
      };
    } catch {
      return failed("read_failed");
    }
  }
  const groups = books.map((book) => ({
    book,
    source: stockUrl(book),
    samples: [] as Awaited<ReturnType<typeof sample>>[],
  }));
  const isFresh = (s: Awaited<ReturnType<typeof sample>>) =>
    s.phase === "continuous" &&
    s.status === "realtime" &&
    s.tradeAt !== null &&
    s.tradeAt >= plan.session!.open;
  const conflict = (samples: (typeof groups)[number]["samples"]) =>
    samples.some(
      (v, i) => i > 0 && v.tradeAt === samples[i - 1]!.tradeAt && v.last !== samples[i - 1]!.last,
    );
  let stopReason: string | null = null;
  for (let i = 0; i < plan.rounds; i++) {
    if (i === rounds && extended) {
      const short = groups[0]!.samples;
      if (
        now() - started >= 120000 ||
        !short.every(isFresh) ||
        new Set(short.map((v) => v.tradeAt)).size < 2 ||
        conflict(short) ||
        short.some((v, n) => n > 0 && v.tradeAt! < short[n - 1]!.tradeAt!)
      ) {
        stopReason = "short_check_incomplete";
        break;
      }
    }
    if (i) {
      const pause = i < rounds ? pauseMs : 60000;
      if (
        !active() ||
        scheduledPhase(now() + pause) !== "continuous" ||
        now() + pause - started >= (extended ? 480000 : 120000)
      ) {
        stopReason = "outside_window";
        break;
      }
      await sleep(pause);
    }
    await Promise.all(
      groups.map(async (g) => {
        g.samples.push(await sample(g.book));
      }),
    );
  }
  const finished = now();
  const results = groups.map((g) => {
    const fresh = g.samples.filter(isFresh);
    const distinct = new Set(fresh.map((s) => s.tradeAt)).size;
    const conflictingPrice = conflict(fresh);
    const goesBack = fresh.some((s, i) => i > 0 && s.tradeAt! < fresh[i - 1]!.tradeAt!);
    const stamps = [started, ...fresh.map((s) => s.at), finished];
    return {
      ...g,
      ...(level === undefined
        ? {}
        : {
            crossing:
              goesBack || conflictingPrice
                ? { status: "inconsistent", at: null }
                : crossing(g.samples, level, plan.session!.open),
          }),
      distinctFreshTrades: distinct,
      coveredMinutes: new Set(fresh.map((v) => Math.floor(v.at / 60000))).size,
      longestWithoutFreshSampleMs: Math.max(...stamps.slice(1).map((t, i) => t - stamps[i]!)),
      complete: fresh.length === plan.rounds && distinct >= 2 && !goesBack && !conflictingPrice,
      result: goesBack
        ? "time_regression"
        : conflictingPrice
          ? "price_conflict"
          : distinct >= 2
            ? "observed_realtime"
            : "insufficient",
    };
  });
  return { ...plan, state: "finished", finished, stopReason, results };
}
if (import.meta.main) {
  const args = process.argv.slice(2);
  const run = args.at(-1) === "--run";
  const pool = new PublicPool();
  try {
    const selection = run ? args.slice(0, -1) : args;
    const extended = selection.at(-1) === "--extended";
    if (extended) selection.pop();
    const option = selection.at(-1)?.startsWith("--level=") ? selection.pop() : undefined;
    const level = option ? Number(option.slice(8)) : undefined;
    const result = await marketCheck(
      selection,
      run,
      (book) =>
        pool.use(async (page) => {
          if (scheduledPhase(Date.now()) !== "continuous") throw Error();
          const stock = await researchPage(page, book, false, false);
          return {
            ...stock,
            visibleTop: await visibleDepth(page, stock).catch(() => "not_observed" as const),
          };
        }),
      Date.now,
      delay,
      level,
      extended,
    );
    console.log(JSON.stringify(result, null, 2));
  } catch {
    console.error(
      "Ange ett till tre olika orderboks-id. För en aktie finns --level=pris och --extended. Ange --run sist.",
    );
    process.exitCode = 1;
  } finally {
    await pool.close();
  }
}
