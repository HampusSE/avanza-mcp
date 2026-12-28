import test from "node:test";
import assert from "node:assert/strict";
import { tradingPhase, scheduledPhase, auctionGap, tradingDay } from "../src/trading-hours.ts";
import { marketCheck, crossing, compareQuotes } from "../src/check-market.ts";
import { depthQuality } from "../src/research.ts";
import { type Stock, stockUrl } from "../src/stock.ts";
const at = Date.parse("2026-04-30T08:30:00Z");
test("M05 M13 · Två kurskällor och en passage utan sparad bevakning", async () => {
  const first = stock("1", at),
    other = stock("1", at + 1);
  assert.equal(compareQuotes(first, other, at + 1).status, "different_trade_times");
  assert.equal(compareQuotes(first, stock("2", at), at).status, "instrument_mismatch");
  assert.equal(compareQuotes(first, stock("1", at), at).status, "matched");
  assert.equal(compareQuotes(first, stock("1", at), at + 31000).status, "not_realtime");
  const point = { tradeAt: at, last: 8, status: "realtime", phase: "continuous" };
  const next = { ...point, tradeAt: at + 10, last: 12 };
  assert.deepEqual(crossing([point, next, next], 10, at), { status: "crossed_up", at: at + 10 });
  assert.equal(
    crossing([point, { ...point, status: "closed" }, next], 10, at).status,
    "not_observed",
  );
  assert.equal(crossing([point, { ...next, tradeAt: at }], 10, at).status, "inconsistent");
  let time = at;
  const r = await marketCheck(
    ["1"],
    true,
    async (book) => {
      const s = stock(book, time);
      s.quote.last = time === at ? 9 : 11;
      return s;
    },
    () => time,
    async (ms) => {
      time += ms;
    },
    10,
  );
  assert.equal(r.results[0]?.crossing?.at, at + 10000);
});
function stock(book: string, time: number): Stock {
  return {
    book,
    period: "today",
    name: "Exempel",
    ticker: "EX",
    url: stockUrl(book),
    mic: "XSTO",
    currency: "SEK",
    exchange: "Stockholm",
    market: { marketOpen: true, currentStatus: "OPEN" },
    bars: [],
    resolution: "minute",
    fundamentals: null,
    retrieved: time,
    quote: { last: 10, timeOfLast: time, isRealTime: true },
  };
}
test("M05 · Samma observation, olika instrument, äldre avslut och för långt mellan avläsningar avvisas", () => {
  const a = stock("1", at),
    b = stock("1", at);
  for (const copy of [a, { ...a }])
    assert.equal(compareQuotes(a, copy, at).status, "same_observation");
  for (const changed of [{ ticker: "B" }, { url: stockUrl("2") }, { currency: "USD" }])
    assert.equal(compareQuotes(a, { ...b, ...changed }, at).status, "instrument_mismatch");
  assert.equal(
    compareQuotes({ ...a, currency: "EUR" }, { ...b, currency: "EUR" }, at).status,
    "instrument_mismatch",
  );
  assert.equal(compareQuotes(a, { ...b, retrieved: at - 1 }, at).status, "not_realtime");
  assert.equal(
    compareQuotes(a, { ...b, retrieved: at + 10001 }, at + 10001).status,
    "observation_gap",
  );
  assert.equal(compareQuotes(a, { ...b, retrieved: at + 10000 }, at + 10000).status, "matched");
  const open = tradingDay("2026-04-30")!.open;
  assert.equal(
    compareQuotes(stock("1", open - 1), stock("1", open - 1), open + 1).status,
    "not_realtime",
  );
});
test("M01 M02 M09 · Halvdag, sommartid, auktion och okänd eller stängd marknad", () => {
  const t = Date.parse;
  assert.equal(tradingDay("2027-01-05")?.close, t("2027-01-05T12:00Z"));
  assert.equal(tradingDay("2026-04-30")?.close, t("2026-04-30T11:00Z"));
  assert.equal(tradingDay("2026-04-29")?.close, t("2026-04-29T15:30Z"));
  assert.equal(scheduledPhase(t("2028-04-03T08:00Z")), "unknown");
  assert.equal(scheduledPhase(t("2026-04-30T10:55Z")), "possible_closing_auction");
  assert.equal(scheduledPhase(t("2026-04-30T11:00Z")), "closed");
  assert.equal(scheduledPhase(t("2026-05-01T10:00Z")), "closed");
  assert.ok(auctionGap(t("2026-04-30T10:55Z"), t("2026-04-30T11:00Z")));
  assert.equal(auctionGap(t("2026-04-30T15:25Z"), t("2026-04-30T15:30Z")), false);
  assert.equal(tradingPhase({ ...stock("1", at), market: null }, at), "unknown");
  assert.equal(
    tradingPhase({ ...stock("1", at), market: { marketOpen: false, currentStatus: "CLOSED" } }, at),
    "closed",
  );
});
test("M04 M15 M16 · Förhandsvisning, helg och okänd kalender gör inga anrop", async () => {
  let calls = 0;
  const read = async () => {
    calls++;
    return stock("1", at);
  };
  for (const date of ["2026-12-27", "2026-12-24", "2028-01-03"]) {
    const v = await marketCheck(["1"], true, read, () => Date.parse(date + "T10:00Z"));
    assert.equal(v.state, "blocked");
  }
  assert.equal((await marketCheck(["1"], false, read, () => at)).state, "preview");
  await assert.rejects(marketCheck(["1", "1"], true, read));
  assert.equal(calls, 0);
});
test("M04 M14–16 · Separata tider och fel, färska dubbletter räknas bara en gång", async () => {
  let time = at;
  const read = async (book: string) => {
    const s = stock(book, time);
    if (book === "2") {
      s.market = { marketOpen: false, currentStatus: "CLOSED" };
    }
    if (book === "3") throw Error("fiktivt fel");
    if (book === "4") s.quote.timeOfLast = at;
    if (book === "5" && time === at + 10000) throw Error();
    return s;
  };
  const run = (books: string[]) =>
    marketCheck(
      books,
      true,
      read,
      () => time,
      async (ms) => {
        time += ms;
      },
    );
  const v = await run(["1", "2", "3"]);
  assert.equal(v.results[0]?.result, "observed_realtime");
  assert.equal(v.results[0]?.distinctFreshTrades, 3);
  assert.equal(v.results[1]?.samples[0]?.status, "closed");
  assert.equal(v.results[2]?.samples[1]?.status, "read_failed");
  assert.equal(v.results[2]?.longestWithoutFreshSampleMs, 20000);
  time = at;
  const w = await run(["4", "5"]);
  assert.equal(w.results[0]?.result, "insufficient");
  assert.equal(w.results[0]?.complete, false);
  assert.equal(w.results[1]?.result, "observed_realtime");
  assert.equal(w.results[1]?.complete, false);
});
test("M04 M13 · Olika pris på samma tidsstämpel stoppar förlängning och passage", async () => {
  let time = at;
  const result = await marketCheck(
    ["1"],
    true,
    async (book) => {
      const s = stock(book, Math.min(time, at + 10000));
      s.quote.last = 99 + (time - at) / 10000;
      return s;
    },
    () => time,
    async (ms) => {
      time += ms;
    },
    100,
    true,
  );
  assert.equal(result.stopReason, "short_check_incomplete");
  assert.equal(result.results[0]?.result, "price_conflict");
  assert.equal(result.results[0]?.complete, false);
  assert.equal(result.results[0]?.crossing?.status, "inconsistent");
});
test("M07 M16 · Förlängning kräver godkänt kortprov och djupet har alltid egen ålder", async () => {
  let time = at;
  const old = at - 32000;
  const run = (fixed: boolean, start = true) =>
    marketCheck(
      ["1"],
      start,
      async (book) => ({
        ...stock(book, fixed ? at : time),
        depth: { at: old },
        depthQuality: depthQuality(
          { receivedTime: old, levels: [{ buySide: { price: 1, volume: 1 } }] },
          time,
        ),
      }),
      () => time,
      async (ms) => {
        time += ms;
      },
      undefined,
      true,
    );
  assert.equal((await run(false, false)).state, "preview");
  assert.equal(time, at);
  const blocked = await run(true);
  assert.equal(blocked.results[0]?.samples.length, 3);
  assert.equal(blocked.stopReason, "short_check_incomplete");
  time = at;
  const ok = await run(false);
  assert.equal(ok.results[0]?.samples.length, 8);
  assert.equal(ok.results[0]?.complete, true);
  assert.equal(time - at, 320000);
  assert.equal(ok.results[0]?.longestWithoutFreshSampleMs, 60000);
  assert.equal(ok.results[0]?.samples.at(-1)?.depth?.ageMs, 352000);
  assert.equal(ok.results[0]?.samples[0]?.depth?.timing, "stale");
  assert.equal(ok.results[0]?.samples[0]?.depth?.levels, 1);
  assert.equal(ok.results[0]?.samples[0]?.status, "realtime");
});
test("M07 M08 · Djupets egen tid, ordning, volymer och båda sidor", () => {
  const level = (p: number) => ({ price: p, volume: 2 });
  const row = { buySide: level(99), sellSide: level(101) };
  const inspect = (levels: unknown[]) => depthQuality({ levels, receivedTime: at - 30001 }, at);
  assert.equal(inspect([row]).timing, "stale");
  assert.equal(inspect([row]).observedLevels, 1);
  assert.equal(inspect([row, { buySide: level(100) }]).status, "invalid_order");
  assert.equal(inspect([{ buySide: level(99) }]).status, "one_sided");
  assert.equal(inspect([{ ...row, sellSide: level(98) }]).status, "locked_or_crossed");
  assert.equal(inspect([{ buySide: { price: 1, volume: 0 } }]).status, "invalid");
  assert.equal(depthQuality({ levels: [row], receivedTime: at + 1 }, at).status, "future");
});
