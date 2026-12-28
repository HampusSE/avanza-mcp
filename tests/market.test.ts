import test from "node:test";
import assert from "node:assert/strict";

import { parseStock, site, freshness, stockPath, type Stock, type Candle } from "../src/stock.ts";
import { Paper, indicators, replay, cross, analyze } from "../src/analysis.ts";
import { Monitor, plan } from "../src/watch.ts";
import { report } from "../src/report.ts";
import { formRequestAllowed } from "../src/form-check.ts";
const now = Date.UTC(2026, 1, 2, 12, 30, 0);
test("Formulärkontrollen nekar skrivningar och okända navigeringar", () => {
  const target = site + "/handla/order.html/kop/1234";
  assert.ok(formRequestAllowed("GET", target, true, target));
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(formRequestAllowed(method, target, false, target), false);
    assert.equal(
      formRequestAllowed(method, site + "/_api/trading/order-entry/order/new", false, target),
      false,
    );
  }
  assert.equal(formRequestAllowed("GET", target + "1", true, target), false);
  assert.equal(
    formRequestAllowed("GET", "https://www.avanza.se.invalid/data", false, target),
    false,
  );
});
function bar(timestamp: number, close: number): Candle {
  return { timestamp, open: close, high: close, low: close, close, totalVolumeTraded: 20 };
}
const bars = Array.from({ length: 60 }, (_, i) =>
  bar(now - 60000 * (60 - i), i === 59 ? 101 : 100),
);
function parts() {
  return {
    info: {
      orderbookId: "1234",
      name: "Exempel AB",
      instrumentType: "STOCK",
      listing: { tickerSymbol: "EX", currency: "SEK", marketPlaceName: "Testbörsen" },
    },
    quote: { last: 101, timeOfLast: now, isRealTime: true },
    marketplace: { marketOpen: true, currentStatus: "OPEN" },
    chart: { ohlc: bars, metadata: { resolution: { chartResolution: "minute" } } },
  };
}
function example(): Stock {
  return parseStock("1234", "today", parts(), now);
}
test("M03 Realtidsflagga, avslutstid, uppdateringstid och hämtningstid kontrolleras var för sig", () => {
  const s = example();
  assert.equal(freshness(s, now + 30_000), "realtime");
  assert.equal(freshness(s, now + 30_001), "stale");
  s.retrieved = now - 90_000;
  assert.equal(freshness(s, now), "realtime");
  s.retrieved -= 1;
  assert.equal(freshness(s, now), "stale");
  s.retrieved = now;
  s.quote.updated = now + 1;
  assert.equal(freshness(s, now), "stale");
  s.quote.updated = null;
  s.quote.timeOfLast = now + 1;
  assert.equal(freshness(s, now), "stale");
  s.quote.timeOfLast = now;
  delete s.quote.isRealTime;
  assert.equal(freshness(s, now), "unverified");
});
test("M06 Spread anges i instrumentets valuta och i procent av mittkursen", () => {
  const s = example();
  s.currency = "EUR";
  s.quote.buy = 99;
  s.quote.sell = 101;
  assert.deepEqual(analyze(s, now).spread, {
    currency: "EUR",
    quoteUpdated: null,
    status: "calculated",
    midpoint: 100,
    absolute: 2,
    percentOfMid: 2,
  });
  s.quote.updated = now - 5000;
  s.quote.buy = 101;
  assert.equal(analyze(s, now).spread.absolute, 0);
  assert.equal(analyze(s, now).spread.quoteUpdated, now - 5000);
  for (const [buy, reason] of [
    [102, "crossed"],
    [null, "missing_side"],
    [0, "invalid_price"],
  ] as const) {
    s.quote.buy = buy;
    const v = analyze(s, now).spread;
    assert.equal(v.status, reason);
    assert.equal(v.absolute, null);
    assert.equal(v.percentOfMid, null);
  }
});
const spec = {
  book: "1234",
  mode: "paper",
  minutes: 30,
  login: "public",
  capitalSek: 10000,
} as const;
test("M14 · Tidsglapp, okänd status, gammalt avslut och stopp följt av nytt prov", () => {
  const m = new Monitor(
    { book: spec.book, mode: "observe", login: "public", minutes: 10, aboveSek: 100 },
    now,
  );
  const s = example();
  assert.equal(m.sample(s, now).alerts.length, 1);
  assert.equal(m.sample({ ...s, market: null }, now + 1).state, "waiting");
  assert.equal(m.sample(s, now + 31000).state, "waiting");
  assert.equal(m.sample(s, now + 32000).alerts.length, 1);
  assert.equal(m.sample(s, now - 1).state, "finished");
  assert.equal(
    m.sample({ ...s, quote: { ...s.quote, timeOfLast: now + 1 } }, now + 1).state,
    "finished",
  );
});
test("M12 Samma avslut räknas en gång per larm och en ny passage kräver återgång", () => {
  for (const [limit, prices, event] of [
    [{ aboveSek: 100 }, [99, 100, 101, 99, 100], "above"],
    [{ belowSek: 100 }, [101, 100, 99, 101, 100], "below"],
  ] as const) {
    const m = new Monitor(
      { book: spec.book, mode: "observe", login: "public", minutes: 10, ...limit },
      now - 1000,
    );
    const s = example();
    for (const [i, last] of prices.entries()) {
      s.quote.timeOfLast = now + i;
      s.quote.last = last;
      m.sample(s, now + i);
      m.sample(s, now + i);
    }
    assert.deepEqual(m.alerts, [
      { at: now + 1, lastSek: 100, event },
      { at: now + 4, lastSek: 100, event },
    ]);
  }
});
test("Tröskelhändelser använder verifierade nya avslut i SEK och upprepas först efter återgång", () => {
  const m = new Monitor(
    { book: spec.book, mode: "observe", login: "public", minutes: 10, aboveSek: 101 },
    now - 1000,
  );
  const s = example();
  s.quote.isRealTime = false;
  assert.equal(m.sample(s, now).alerts.length, 0);
  s.quote.isRealTime = true;
  assert.equal(m.sample(s, now).alerts.length, 1);
  for (const [i, v] of [102, 100, 101].entries()) {
    s.quote.timeOfLast = now + i + 1;
    s.quote.last = v;
    m.sample(s, now + i + 1);
  }
  assert.equal(m.alerts.length, 2);
  assert.throws(() => m.sample({ ...s, currency: "USD" }, now + 4), /SEK/);
});
test("Aktiekurvan kan aldrig ersättas med jämförelseindex eller annan aktie", () => {
  const path = site + "/_api/price-chart/stock/1234";
  const read = (url: string) => stockPath("1234", "today", "GET", url, 200);
  assert.equal(read(path + "?timePeriod=today"), "chart");
  for (const bad of [
    path + "/compare/99?timePeriod=today",
    path + "?timePeriod=one_month",
    path.replace("1234", "12345") + "?timePeriod=today",
    site + "/_api/authentication/sessions",
    site + "/_api/stock-guide/1234/trades",
    "https://www.avanza.se.invalid/_api/stock-guide/1234/quote",
  ])
    assert.equal(read(bad), undefined);
  assert.equal(stockPath("1234", "today", "POST", site + "/_api/stock-guide/1234", 200), undefined);
  assert.throws(() => parseStock("4321", "today", parts(), now));
});
test("Fel tidsordning, dubbletter och omöjliga kurser stoppas", () => {
  for (const bad of [[bars[0], bars[0]], [...bars].reverse(), [{ ...bars[0], low: 111 }]]) {
    const p = parts();
    assert.throws(() =>
      parseStock("1234", "today", { ...p, chart: { ...p.chart, ohlc: bad } }, now),
    );
  }
});
test("Indikatorer för en jämn och en stigande serie redovisar även kort historik", () => {
  const steady = indicators(bars.slice(0, 59));
  assert.equal(steady.rsi14, 50);
  assert.equal(steady.sma20, 100);
  assert.equal(steady.atr14, 0);
  assert.equal(steady.macd?.histogram, 0);
  assert.equal(steady.sma200, null);
  const rising = indicators(bars.map((b, i) => bar(b.timestamp, i + 1)));
  assert.equal(rising.rsi14, 100);
  assert.equal(rising.atr14, 1);
  assert.equal(rising.sma5, 58);
  assert.equal(rising.macd?.line, 7);
  assert.equal(indicators([bars[0]!]).rsi14, null);
  assert.equal(indicators([bar(1, 100), bar(2, 70)]).maxDrawdownPct, -30);
});
test("Stängd, fördröjd, okänd eller gammal kurs kan inte utlösa köp", () => {
  for (const state of ["closed", "unverified", "unknown", "stale"]) {
    const s = example();
    if (state === "closed") s.market!.marketOpen = false;
    if (state === "unverified") s.quote.isRealTime = false;
    if (state === "unknown") s.market = null;
    if (state === "stale") s.quote.timeOfLast = now - 31000;
    assert.equal(freshness(s, now), state);
    const m = new Monitor(spec, now - 59000);
    assert.equal(m.sample(s, now).paper?.fills.length, 0);
  }
  assert.throws(() => plan.parse({ ...spec, mode: "live" }));
});
test("Bevakning använder bara nya avslut och stängda staplar inom tidsgränsen", () => {
  const m = new Monitor(spec, now - 30000),
    s = example();
  assert.equal(cross(s.bars), "up");
  s.bars = [...bars, bar(now, 80)];
  const first = m.sample(s, now).paper!;
  assert.equal(first.fills.length, 1);
  assert.equal(first.fills[0]!.side, "buy");
  assert.ok(first.capitalSek - first.cashSek <= 2500);
  assert.equal(m.sample(s, now).paper?.fills.length, 1);
  assert.equal(m.sample(s, m.end).state, "finished");
  assert.equal(m.sample(s, now).state, "finished");
  const gapped = example();
  gapped.bars = bars.filter((_, i) => i !== 57);
  assert.equal(new Monitor(spec, now - 30000).sample(gapped, now).paper?.fills.length, 0);
  assert.throws(() => new Monitor(spec, now).sample({ ...s, book: "999" }, now));
});
test("Simuleringen gör inte avslut i förväg eller efter utlöst förlustgräns", () => {
  const p = new Paper(10000);
  p.observe(1, 100, "up");
  p.observe(1, 90, "down");
  assert.equal(p.fills.length, 1);
  p.observe(2, 90, "wait");
  assert.equal(p.stopped, true);
  assert.equal(p.units, 0);
  p.observe(3, 110, "up");
  assert.equal(p.fills.length, 2);
  const s = example();
  s.bars = [...bars, bar(now, 105), bar(now + 60000, 109)];
  const r = replay(s, 30, 10000, now + 120000);
  assert.equal(r.fills[0]?.at, now);
  assert.ok(r.fills[0]!.priceSek > 105);
  assert.equal(r.observations, 30);
  assert.equal(replay(s, 30, 10000, now).fills.length, 0);
});
test("En stängning är inte ett nytt avslut och rapporten tolkar företagsnamn som text", () => {
  const stock = example();
  stock.name = "</script><script>window.secret=1</script>";
  assert.ok(!report(stock).includes(stock.name));
  const m = new Monitor({ ...spec, mode: "observe" }, now);
  assert.equal(m.sample(stock, now).paper, undefined);
  stock.market!.marketOpen = false;
  assert.equal(m.sample(stock, now).state, "closed");
});
