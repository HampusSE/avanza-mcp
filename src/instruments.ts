import type { Page, Response } from "playwright-core";
import { z } from "zod";
import { bookId, check } from "./domain.ts";
import { instrumentUrl, site, periodSchema } from "./stock.ts";
import { pool, snapshots } from "./public-data.ts";
import { analyze } from "./analysis.ts";

const text = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const money = z.string().regex(/^[A-Z]{3}$/);
const num = z.number().nullish().catch(null);
const instrument = z.enum(["FUND", "INDEX", "EXCHANGE_TRADED_FUND"]);
export const instrumentInput = z.strictObject({ book: bookId, type: instrument });
type Instrument = z.infer<typeof instrumentInput>;
const weights = z
  .array(
    z.object({
      name: text,
      y: z.number().min(0).max(100),
      isin: z
        .string()
        .regex(/^[A-Z]{2}[A-Z0-9]{9}\d$/)
        .nullish()
        .catch(null),
      orderbookId: bookId.nullish(),
      countryCode: text.nullish(),
    }),
  )
  .max(500)
  .nullish()
  .catch(null);
const portfolio = z.object({
  portfolioDate: z.iso.date().nullish(),
  holdingChartData: weights,
  countryChartData: weights,
  sectorChartData: weights,
});
const fund = z.object({
  name: text,
  isin: text,
  currency: money,
  nav: num,
  navDate: text.nullish(),
  primaryBenchmark: text.nullish(),
  riskLevel: z.object({ riskNumber: num }).nullish(),
  managementFee: num,
  sharpeRatio: num,
  standardDeviation: num,
});
const info = z.object({
  name: text,
  type: instrument,
  orderbookId: bookId,
  isin: text.nullish(),
  listing: z.object({ tickerSymbol: text, currency: money, marketPlaceCode: text.nullish() }),
  quote: z.object({
    last: z.number().positive(),
    timeOfLast: z.int().positive(),
    changePercent: num,
    isRealTime: z.boolean().nullish(),
  }),
  historicalClosingPrices: z
    .object({
      oneWeek: num,
      oneMonth: num,
      threeMonths: num,
      startOfYear: num,
      oneYear: num,
      threeYears: num,
    })
    .nullish(),
  constituents: z
    .array(
      z.object({
        name: text,
        orderbookId: bookId,
        countryCode: text.nullish(),
        changePercent: num,
      }),
    )
    .max(5000)
    .nullish()
    .catch(null),
});
const etf = z.object({
  category: text.nullish(),
  assetCategory: text.nullish(),
  issuer: text.nullish(),
  riskScore: text.nullish(),
  fee: z.object({ totalPercentageFee: num }).nullish(),
  portfolioDate: text.nullish(),
  countryExposures: z
    .object({
      updated: text.nullish(),
      exposures: z.array(z.object({ countryName: text, weight: z.number() })).max(200),
    })
    .nullish()
    .catch(null),
  sectorExposures: z
    .object({
      updated: text.nullish(),
      exposures: z.array(z.object({ sector: text, weight: z.number() })).max(200),
    })
    .nullish()
    .catch(null),
});
type Parts = Partial<Record<"main" | "extra" | "fee", unknown>>;
const weightsOut = (rows: z.infer<typeof weights>) =>
  rows?.map(({ name, y, orderbookId, isin, countryCode }) => ({
    name,
    weightPct: y,
    book: orderbookId ?? null,
    isin: isin ?? null,
    country: countryCode ?? null,
  })) ?? null;
export function normalizeInstrument(input: Instrument, parts: Parts, retrieved = Date.now()) {
  const { book, type } = input,
    source = instrumentUrl(type, book);
  if (type === "FUND") {
    const primary = fund.parse(parts.main);
    const extra = portfolio.safeParse(parts.extra).data;
    return {
      type,
      book,
      source,
      retrieved,
      freshness: "nav",
      ...primary,
      totalFeePct: z.number().nonnegative().safeParse(parts.fee).data ?? null,
      portfolioDate: extra?.portfolioDate ?? null,
      holdings: weightsOut(extra?.holdingChartData),
      countries: weightsOut(extra?.countryChartData),
      sectors: weightsOut(extra?.sectorChartData),
    };
  }
  const v = info.parse(parts.main);
  check(
    v.type === type && v.orderbookId === book && v.quote.timeOfLast <= retrieved,
    "Instrument eller tid stämmer inte.",
  );
  const past = v.historicalClosingPrices;
  const change = (x: number | null | undefined) =>
    x != null && x > 0 ? Number(((v.quote.last / x - 1) * 100).toFixed(5)) : null;
  return {
    type,
    book,
    source,
    retrieved,
    freshness: "unverified",
    name: v.name,
    isin: v.isin,
    listing: v.listing,
    quote: v.quote,
    changesPct: {
      ONE_WEEK: change(past?.oneWeek),
      ONE_MONTH: change(past?.oneMonth),
      THREE_MONTHS: change(past?.threeMonths),
      THIS_YEAR: change(past?.startOfYear),
      ONE_YEAR: change(past?.oneYear),
      THREE_YEARS: change(past?.threeYears),
    },
    constituents: v.constituents?.slice(0, 200) ?? null,
    constituentCount: v.constituents?.length ?? null,
    details: type === "EXCHANGE_TRADED_FUND" ? (etf.safeParse(parts.extra).data ?? null) : null,
  };
}
export async function instrumentPage(page: Page, input: Instrument) {
  const { book, type } = instrumentInput.parse(input);
  const url = instrumentUrl(type, book);
  const paths: Partial<Record<keyof Parts, string>> =
    type === "FUND"
      ? {
          main: "fund-reference/reference/" + book,
          extra: "fund-reference/portfolio-data/" + book,
          fee: "fund-guide/total-fee/" + book,
        }
      : type === "INDEX"
        ? { main: "market-index/" + book }
        : { main: "market-etf/" + book, extra: "market-etf/" + book + "/details" };
  const answers: Parts = {};
  const ready = Promise.withResolvers<void>();
  const collect = (r: Response) => {
    if (!r.ok() || r.request().method() !== "GET" || r.frame() !== page.mainFrame()) return;
    const key = (Object.keys(paths) as (keyof Parts)[]).find(
      (k) => r.url().split("?")[0] === site + "/_api/" + paths[k],
    );
    if (!key) return;
    void r
      .json()
      .then((data) => {
        answers[key] = data;
        if (Object.keys(paths).every((k) => Object.hasOwn(answers, k))) ready.resolve();
      })
      .catch(() => {});
  };
  page.on("response", collect);
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 18000 });
    check(result?.ok(), "Instrumentsidan saknas.");
    await page
      .locator('[data-e2e="accept-necessary-cookies"]')
      .first()
      .click({ timeout: 1700 })
      .catch(() => {});
    timer = setTimeout(ready.resolve, 12500);
    await ready.promise;
    const u = new URL(page.url());
    check(
      u.origin === site &&
        (u.pathname === new URL(url).pathname ||
          u.pathname.startsWith(new URL(url).pathname + "/")),
      "Fel instrumentsida.",
    );
    return normalizeInstrument(input, answers);
  } finally {
    clearTimeout(timer);
    page.off("response", collect);
  }
}

export const fundsInput = z.strictObject({
  funds: z
    .array(z.strictObject({ book: bookId, weightPct: z.number().positive().max(100) }))
    .min(1)
    .max(6),
});
export async function lookThrough(
  { funds }: z.infer<typeof fundsInput>,
  fetchFund = (book: string) => pool.use((p) => instrumentPage(p, { book, type: "FUND" })),
) {
  check(new Set(funds.map((x) => x.book)).size === funds.length, "Dubbel fond.");
  const weight = funds.reduce((s, x) => s + x.weightPct, 0);
  check(weight <= 100 + 1e-12, "Fondvikterna överstiger 100 procent.");
  const results = await Promise.all(
    funds.map(async (f) => {
      const data = await fetchFund(f.book).catch(() => null);
      if (!data || data.book !== f.book || !("holdings" in data) || !data.holdings)
        return { ...f, data: null };
      const reported = data.holdings.reduce((n, r) => n + r.weightPct, 0);
      return { ...f, data: reported <= 100 + 1e-12 ? data : null };
    }),
  );
  const exposure = new Map<string, { name: string; weightPct: number; books: string[] }>();
  let identified = 0;
  for (const { book, weightPct, data } of results) {
    for (const h of data?.holdings ?? []) {
      const key = h.isin ?? (h.book ? "book:" + h.book : null);
      if (!key) continue;
      const entry = exposure.get(key) ?? { name: h.name, weightPct: 0, books: [] };
      const pct = (weightPct * h.weightPct) / 100;
      identified += pct;
      entry.weightPct += pct;
      if (!entry.books.includes(book)) entry.books.push(book);
      exposure.set(key, entry);
    }
  }
  const groups = [...exposure]
    .map(([id, x]) => ({ id, ...x }))
    .sort((a, b) => b.weightPct - a.weightPct || a.id.localeCompare(b.id, "sv"));
  return {
    funds: results.map(({ book, weightPct, data }) => ({
      book,
      weightPct,
      source: data?.source ?? null,
      portfolioDate: data?.portfolioDate ?? null,
      retrieved: data?.retrieved ?? null,
      available: !!data,
    })),
    weightPct: weight,
    identifiedPct: identified,
    unknownPct: Math.max(0, weight - identified),
    outsidePct: Math.max(0, 100 - weight),
    groups,
  };
}
export const compareInput = z.strictObject({
  books: z.array(bookId).min(1).max(6),
  period: periodSchema.default("one_year"),
});
export const screenInput = compareInput.extend({
  currency: money.optional(),
  mic: text.optional(),
  maxPE: z.number().positive().optional(),
  minYieldPct: z.number().nonnegative().optional(),
  minVolume: z.number().nonnegative().optional(),
  minChangePct: z.number().optional(),
  maxNetDebtEbitda: z.number().optional(),
  minMarketCap: z.number().nonnegative().optional(),
  sort: z.enum(["changePct", "pe", "yieldPct", "volume"]).default("changePct"),
});
export async function screen(args: z.infer<typeof screenInput>, cache = snapshots) {
  const { books, period } = args;
  check(new Set(books).size === books.length, "Dubbel orderbok.");
  check(args.minMarketCap == null || !!args.currency, "Ange valuta för börsvärdet.");
  const all = await Promise.all(
    books.map(async (book) => {
      try {
        const { stock } = await cache.read(book, period);
        const s = analyze(stock);
        const f = s.fundamentals;
        const cap = f?.marketCapital;
        return {
          book,
          name: s.name,
          ticker: s.ticker,
          currency: s.currency,
          mic: s.mic,
          resolution: s.resolution,
          firstAt: s.indicators.firstAt,
          lastAt: s.indicators.lastAt,
          source: s.url,
          retrieved: s.retrieved,
          freshness: s.freshness,
          pe: f?.priceEarningsRatio ?? null,
          yieldPct: f?.ordinaryDirectYield == null ? null : 100 * f.ordinaryDirectYield,
          marketCap: cap,
          netDebtEbitda: f?.netDebtEbitdaRatio ?? null,
          changePct: s.indicators.changePct,
          volume: s.indicators.volume,
          coverage: s.coverage,
        };
      } catch {
        return null;
      }
    }),
  );
  const failed = books.filter((_, i) => !all[i]);
  const available = all.filter((x) => x !== null);
  const matches = available.filter(
    (s) =>
      (!args.currency || s.currency === args.currency) &&
      (!args.mic || s.mic === args.mic) &&
      (args.maxPE == null || (s.pe != null && s.pe > 0 && s.pe <= args.maxPE)) &&
      (args.minYieldPct == null || (s.yieldPct != null && s.yieldPct >= args.minYieldPct)) &&
      (args.minChangePct == null || s.changePct >= args.minChangePct) &&
      (args.minVolume == null || (s.volume != null && s.volume >= args.minVolume)) &&
      (args.maxNetDebtEbitda == null ||
        (s.netDebtEbitda != null && s.netDebtEbitda <= args.maxNetDebtEbitda)) &&
      (args.minMarketCap == null ||
        (s.marketCap != null &&
          s.marketCap.currency === args.currency &&
          s.marketCap.value >= args.minMarketCap)),
  );
  const k = args.sort;
  matches.sort((a, b) => {
    const x = a[k],
      y = b[k];
    return (
      (x == null || y == null
        ? Number(x == null) - Number(y == null)
        : k === "pe"
          ? x - y
          : y - x) || a.book.localeCompare(b.book, "sv", { numeric: true })
    );
  });
  return {
    period,
    requested: books.length,
    matches,
    excluded: available.filter((a) => !matches.includes(a)).map((a) => a.book),
    failed,
    aligned:
      matches.length > 0 &&
      matches.every(
        (s) =>
          s.firstAt === matches[0]?.firstAt &&
          s.lastAt === matches[0]?.lastAt &&
          s.resolution === matches[0]?.resolution,
      ),
  };
}
