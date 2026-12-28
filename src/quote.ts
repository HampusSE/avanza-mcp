import { z } from "zod";
import { bookId, check } from "./domain.ts";
import { freshness, loadQuote, stockUrl, type Stock } from "./stock.ts";
import { pool } from "./public-data.ts";

const time = z.int().positive();
const price = z.number().positive().max(100_000_000);
export const quoteOutput = z.strictObject({
  source: z.literal("Avanza"),
  url: z.url(),
  book: bookId,
  name: z.string().min(1),
  ticker: z.string().min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  exchange: z.string(),
  mic: z.string().nullable(),
  retrieved: time,
  ageMs: z.int().nonnegative().nullable(),
  freshness: z.enum(["realtime", "closed", "unverified", "unknown", "stale"]),
  market: z.strictObject({ marketOpen: z.boolean(), currentStatus: z.string() }).nullable(),
  quote: z.strictObject({
    last: price,
    buy: price.nullable(),
    sell: price.nullable(),
    timeOfLast: time,
    updated: time.nullable(),
    isRealTime: z.boolean().nullable(),
  }),
  spread: z
    .strictObject({ value: z.number().nonnegative(), status: z.literal("available") })
    .nullable(),
});
// Avslut och prisbild har olika klockor. En giltig prisbild är ingen ordergaranti.
export function compactQuote(s: Stock, book: string, now = Date.now()) {
  check(s.book === book && s.url === stockUrl(book), "Fel instrument i kurssvaret.");
  const q = s.quote;
  const bid = price.safeParse(q.buy).data ?? null,
    ask = price.safeParse(q.sell).data ?? null;
  const valid =
    bid !== null &&
    ask !== null &&
    ask >= bid &&
    q.updated != null &&
    q.updated <= now &&
    now - q.updated <= 30000;
  return quoteOutput.parse({
    source: "Avanza",
    url: s.url,
    book,
    name: s.name,
    ticker: s.ticker,
    currency: s.currency,
    exchange: s.exchange,
    mic: s.mic ?? null,
    retrieved: s.retrieved,
    ageMs: now >= q.timeOfLast ? now - q.timeOfLast : null,
    freshness: freshness(s, now),
    market: s.market
      ? { marketOpen: s.market.marketOpen, currentStatus: s.market.currentStatus }
      : null,
    quote: {
      last: q.last,
      buy: valid ? bid : null,
      sell: valid ? ask : null,
      timeOfLast: q.timeOfLast,
      updated: q.updated ?? null,
      isRealTime: q.isRealTime ?? null,
    },
    spread: valid ? { value: Number((ask - bid).toFixed(8)), status: "available" } : null,
  });
}
export function quoteReader(
  fetcher: (book: string) => Promise<Stock> = (book) => pool.use((page) => loadQuote(page, book)),
) {
  const pending = new Map<string, Promise<Stock>>();
  return async (book: string) => {
    let job = pending.get(book);
    if (!job) {
      job = fetcher(book).finally(() => pending.delete(book));
      pending.set(book, job);
    }
    return compactQuote(await job, book);
  };
}
export const readQuote = quoteReader();
