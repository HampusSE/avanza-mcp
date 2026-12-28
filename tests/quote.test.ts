import test from "node:test";
import assert from "node:assert/strict";
import { compactQuote, quoteReader } from "../src/quote.ts";
import { parseOpeningStock } from "../src/stock.ts";

const now = Date.now(),
  book = "1234";
const stock = parseOpeningStock(
  book,
  {
    info: {
      orderbookId: book,
      instrumentType: "STOCK",
      name: "Testbolaget B",
      listing: { currency: "SEK", tickerSymbol: "TEST B", marketPlaceName: "Testbörs" },
    },
    quote: {
      last: 101,
      timeOfLast: now - 1000,
      isRealTime: true,
      updated: now - 2000,
      buy: 100.1,
      sell: 100.15,
    },
    marketplace: { marketOpen: true, currentStatus: "OPEN" },
  },
  now,
);

test("Kurs utan diagram har exakt identitet och separata tidpunkter", () => {
  const r = compactQuote(stock, book, now);
  assert.equal(r.freshness, "realtime");
  assert.equal(r.quote.timeOfLast, now - 1000);
  assert.equal(r.ageMs, 1000);
  assert.equal(r.spread?.value, 0.05);
  assert.ok(!("bars" in r) && !("fundamentals" in r));
  assert.throws(() => compactQuote(stock, "987", now));
  assert.throws(() => compactQuote({ ...stock, url: "https://example.test/" }, book, now));
});
test("Ett nytt avslut styrker aldrig en gammal, korsad eller ofullständig spread", () => {
  for (const bad of [
    { updated: null },
    { updated: now - 30001 },
    { updated: now + 1 },
    { buy: 0 },
    { sell: null },
    { sell: 1 },
    { buy: Infinity },
  ]) {
    const r = compactQuote({ ...stock, quote: { ...stock.quote, ...bad } }, book, now);
    assert.deepEqual([r.spread, r.quote.buy, r.quote.sell], [null, null, null]);
  }
});
test("Klockfel, okänd status, stängd marknad och fördröjning förblir skilda", () => {
  assert.equal(compactQuote(stock, book, now + 29000).freshness, "realtime");
  assert.equal(compactQuote(stock, book, now + 29001).freshness, "stale");
  assert.equal(compactQuote({ ...stock, market: null }, book, now).freshness, "unknown");
  assert.equal(
    compactQuote({ ...stock, market: { marketOpen: false, currentStatus: "CLOSED" } }, book, now)
      .freshness,
    "closed",
  );
  assert.equal(
    compactQuote({ ...stock, quote: { ...stock.quote, isRealTime: false } }, book, now).freshness,
    "unverified",
  );
  const future = compactQuote(
    { ...stock, quote: { ...stock.quote, timeOfLast: now + 1 } },
    book,
    now,
  );
  assert.equal(future.ageMs, null);
  assert.equal(future.freshness, "stale");
});
test("Samtidiga kursfrågor delar hämtning men ett tidigare fel eller pris återanvänds aldrig", async () => {
  let runs = 0;
  const read = quoteReader(async () => {
    if (++runs === 1) throw Error("test");
    return stock;
  });
  const attempts = await Promise.allSettled([read(book), read(book)]);
  assert.equal(runs, 1);
  assert.ok(attempts.every((r) => r.status === "rejected"));
  const [a, b] = await Promise.all([read(book), read(book)]);
  assert.equal(runs, 2);
  assert.equal(a.book, b.book);
  await read(book);
  assert.equal(runs, 3);
});
