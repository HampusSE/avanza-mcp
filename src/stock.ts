import { z } from "zod";
import { chromium, type Browser, type Page, type Response } from "playwright-core";
import { bookId, check } from "./domain.ts";

export const site = "https://www.avanza.se";
export const periods = {
  today: /^1\s*d\.$/,
  one_week: /^1\s*v\.$/,
  one_month: /^1\s*m\.$/,
  three_months: /^3\s*m\.$/,
  six_months: /^6\s*m\.$/,
  one_year: /^1\s*år$/,
  three_years: /^3\s*år$/,
  five_years: /^5\s*år$/,
} as const;
export type Period = keyof typeof periods;
export const periodSchema = z.enum(Object.keys(periods) as Period[]);
export const query = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\p{L}\p{M}0-9 .&'()+-]+$/u);
export const stockUrl = (book: string) => site + "/aktier/om-aktien.html/" + bookId.parse(book);
const label = z
  .string()
  .trim()
  .min(1)
  .max(140)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const price = z.number().positive().max(100_000_000);
const stamp = z.int().min(100_000_000_000);
const info = z.object({
  orderbookId: bookId,
  name: label,
  instrumentType: z.literal("STOCK"),
  listing: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    tickerSymbol: label,
    marketPlaceName: label,
    marketPlaceCode: label.nullish(),
  }),
});
const quote = z.object({
  last: price,
  changePercent: z.number().nullish(),
  timeOfLast: stamp,
  updated: stamp.nullish(),
  buy: z.number().nonnegative().nullish(),
  sell: z.number().nonnegative().nullish(),
  isRealTime: z.boolean().nullish(),
  totalVolumeTraded: z.number().nonnegative().nullish(),
  volumeWeightedAveragePrice: price.nullish(),
});
const market = z.object({
  marketOpen: z.boolean(),
  currentStatus: label,
  todayClosingTime: z.string().nullish(),
});
const optional = z.number().nullish().catch(null);
const financial = z
  .object({ value: z.number(), currency: z.string().regex(/^[A-Z]{3}$/) })
  .nullish()
  .catch(null);
const details = z.object({
  keyIndicators: z.object({
    priceEarningsRatio: optional,
    priceBookRatio: optional,
    priceSalesRatio: optional,
    ordinaryDirectYield: optional,
    returnOnEquity: optional,
    netDebtEbitdaRatio: optional,
    operatingProfitMargin: optional,
    volatility: optional,
    beta: optional,
    evEbitRatio: optional,
    equityRatio: optional,
    returnOnCapitalEmployed: optional,
    shortSellingRatio: optional,
    marketCapital: financial,
    earningsPerShare: financial,
    turnoverPerShare: financial,
    equityPerShare: financial,
    operatingCashFlow: financial,
    reportDate: z.iso.date().nullish().catch(null),
  }),
});
export const candle = z
  .object({
    timestamp: stamp,
    open: price,
    high: price,
    low: price,
    close: price,
    totalVolumeTraded: z.number().nonnegative().nullish(),
  })
  .refine((c) => c.low <= Math.min(c.open, c.close) && c.high >= Math.max(c.open, c.close));
export type Candle = z.infer<typeof candle>;
const chart = z.object({
  ohlc: z
    .array(candle)
    .min(1)
    .max(10000)
    .refine((rows) => rows.every((r, i) => !i || rows[i - 1]!.timestamp < r.timestamp)),
  metadata: z.object({ resolution: z.object({ chartResolution: label }) }),
});
export type Stock = {
  book: string;
  url: string;
  name: string;
  ticker: string;
  currency: string;
  exchange: string;
  mic?: string | null;
  period: Period;
  resolution: string;
  bars: Candle[];
  quote: z.infer<typeof quote>;
  market: z.infer<typeof market> | null;
  fundamentals: z.infer<typeof details>["keyIndicators"] | null;
  retrieved: number;
};
export function freshness(s: Stock, now = Date.now()) {
  const age = now - s.quote.timeOfLast;
  if (!s.market) return "unknown";
  if (!s.market.marketOpen || s.market.currentStatus !== "OPEN") return "closed";
  if (s.quote.isRealTime !== true) return "unverified";
  if (s.quote.updated != null && s.quote.updated > now) return "stale";
  if (age < 0 || age > 30_000 || now < s.retrieved || now - s.retrieved > 90_000) return "stale";
  return "realtime";
}
export function stockPath(
  book: string,
  period: Period,
  method: string,
  url: string,
  status: number,
) {
  if (method !== "GET" || status !== 200) return;
  const u = new URL(url);
  if (u.origin !== site || u.username || u.password) return;
  const root = "/_api/stock-guide/" + book;
  if (u.pathname === root) return "info";
  for (const field of ["quote", "marketplace", "details"] as const)
    if (u.pathname === root + "/" + field) return field;
  if (
    u.pathname === "/_api/price-chart/stock/" + book &&
    u.searchParams.get("timePeriod") === period
  )
    return "chart";
}
type Part = NonNullable<ReturnType<typeof stockPath>>;
export function parseStock(
  book: string,
  period: Period,
  parts: Partial<Record<Part, unknown>>,
  now = Date.now(),
): Stock {
  const b = chart.parse(parts.chart);
  check(b.ohlc.at(-1)!.timestamp <= now + 2000, "Ogiltig kurstid från Avanza.");
  return assembleStock(book, period, parts, now, b);
}
// En separat kurs får användas för värdering och utträde. Skapa aldrig ersättningsstaplar.
export function parseOpeningStock(
  book: string,
  parts: Partial<Record<Part, unknown>>,
  now = Date.now(),
): Stock {
  const b = chart.safeParse(parts.chart);
  const usable = b.success && b.data.ohlc.at(-1)!.timestamp <= now + 2000 ? b.data : null;
  return assembleStock(book, "today", parts, now, usable);
}
function assembleStock(
  book: string,
  period: Period,
  parts: Partial<Record<Part, unknown>>,
  now: number,
  b: z.infer<typeof chart> | null,
): Stock {
  const a = info.parse(parts.info);
  check(a.orderbookId === book, "Avanza visade en annan aktie.");
  const q = quote.parse(parts.quote);
  check(q.timeOfLast <= now + 2000, "Ogiltig kurstid från Avanza.");
  return {
    book,
    url: stockUrl(book),
    name: a.name,
    ticker: a.listing.tickerSymbol,
    currency: a.listing.currency,
    exchange: a.listing.marketPlaceName,
    mic: a.listing.marketPlaceCode,
    period,
    resolution: b?.metadata.resolution.chartResolution ?? "missing",
    bars: b?.ohlc ?? [],
    quote: q,
    market: market.safeParse(parts.marketplace).data ?? null,
    fundamentals: details.safeParse(parts.details).data?.keyIndicators ?? null,
    retrieved: now,
  };
}
export function newChrome(visible = false) {
  return chromium.launch({ channel: "chrome", headless: !visible, chromiumSandbox: true });
}
export async function marketPage(browser: Browser, login = false) {
  const context = await browser.newContext({
    locale: "sv-SE",
    viewport: { width: 1440, height: 940 },
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  // Inga orderformulär. Inloggning kräver en separat, synlig webbläsare.
  await context.route("**/*", (route) => {
    const req = route.request(),
      u = new URL(req.url());
    const method = req.method();
    if (
      u.origin === site &&
      (/^\/handla\/order|^\/_api\/(trading|order-entry)/i.test(u.pathname) ||
        (!login && /^\/_api\/authentication/i.test(u.pathname)) ||
        (!login &&
          !["GET", "HEAD", "OPTIONS"].includes(method) &&
          !(method === "POST" && u.pathname === "/_api/search/filtered-search")))
    )
      return route.abort();
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  return page;
}
async function navigate(page: Page, url: string) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 18000 });
  check(response?.ok() && new URL(page.url()).origin === site, "Aktiesidan kunde inte öppnas.");
  const necessary = page.locator('[data-e2e="accept-necessary-cookies"]').first();
  try {
    await necessary.click({ timeout: 1800 });
  } catch {
    /* Valet kan redan vara gjort. */
  }
}
export const instrumentType = z.enum(["STOCK", "FUND", "INDEX", "EXCHANGE_TRADED_FUND"]);
type InstrumentType = z.infer<typeof instrumentType>;
const categories = {
  STOCK: "Aktier",
  INDEX: "Index",
  FUND: "Fonder",
  EXCHANGE_TRADED_FUND: "ETF:er",
} as const;
const searchResponse = z.object({
  hits: z.array(z.unknown()).max(1000),
  facets: z
    .object({ types: z.array(z.object({ type: z.string(), count: z.int().nonnegative() })) })
    .optional()
    .catch(undefined),
  searchQuery: z.string().optional(),
});
export function matchesSearch(r: Response, page: Page, term: string, filter?: InstrumentType) {
  try {
    const req = r.request();
    return (
      r.frame() === page.mainFrame() &&
      req.method() === "POST" &&
      r.status() === 200 &&
      r.url().split("?")[0] === site + "/_api/search/filtered-search" &&
      req.postDataJSON()?.query === term &&
      (filter === undefined ||
        (req.postDataJSON()?.searchFilter?.types?.length === 1 &&
          req.postDataJSON()?.searchFilter?.types?.[0] === filter))
    );
  } catch {
    return false;
  }
}
export async function searchPage(
  page: Page,
  term: string,
  type: z.infer<typeof instrumentType> | "all" = "STOCK",
) {
  return (await searchResults(page, term, type)).instruments;
}
export async function searchResults(
  page: Page,
  term: string,
  type: InstrumentType | "all" = "STOCK",
) {
  const text = query.parse(term);
  await navigate(page, site + "/");
  await page.locator('[data-e2e="menuSearchButton"]').first().click();
  const answer = page.waitForResponse((r) => matchesSearch(r, page, text));
  const [r] = await Promise.all([answer, page.locator('[data-e2e="search-query"]').fill(text)]);
  const data = searchResponse.parse(await r.json());
  check(data.searchQuery == null || data.searchQuery === text, "Fel sökfras i svaret.");
  const item = z.object({
    type: instrumentType,
    orderBookId: bookId,
    title: label,
    flagCode: z.string().max(3).nullish(),
    price: z
      .object({
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .nullish(),
      })
      .nullish()
      .catch(null),
  });
  const parseHits = (hits: unknown[]) =>
    hits
      .flatMap((row) => {
        const x = item.safeParse(row).data;
        return x && (type === "all" || x.type === type)
          ? [
              {
                book: x.orderBookId,
                title: x.title,
                country: x.flagCode,
                type: x.type,
                currency: x.price?.currency ?? null,
                url: instrumentUrl(x.type, x.orderBookId),
              },
            ]
          : [];
      })
      .slice(0, 12);
  let instruments = parseHits(data.hits);
  const facets = data.facets?.types;
  const matchingCount =
    facets
      ?.filter(
        (f) => instrumentType.safeParse(f.type).success && (type === "all" || f.type === type),
      )
      .reduce((n, f) => n + f.count, 0) ?? null;
  let filtered = false;
  // Avanza blandar instrument på första sidan. Det valda slaget kan ligga utanför den.
  if (type !== "all" && matchingCount != null && instruments.length < Math.min(12, matchingCount)) {
    const category = page
      .getByRole("button", { name: new RegExp("^" + categories[type] + "\\s*\\(") })
      .first();
    try {
      await category.waitFor({ state: "visible", timeout: 2500 });
      const [reply] = await Promise.all([
        page.waitForResponse((r) => matchesSearch(r, page, text, type), { timeout: 6500 }),
        category.click({ timeout: 2500 }),
      ]);
      const response = searchResponse.parse(await reply.json());
      if (response.searchQuery == null || response.searchQuery === text) {
        const selected = parseHits(response.hits);
        if (selected.length >= instruments.length) {
          instruments = selected;
          filtered = true;
        }
      }
    } catch {
      /* Behåll verifierade träffar och visa att listan är ofullständig. */
    }
  }
  return {
    instruments,
    matchingCount,
    filtered,
    complete:
      matchingCount !== null &&
      instruments.length === matchingCount &&
      new Set(instruments.map((i) => i.type + "/" + i.book)).size === matchingCount,
  };
}
export function instrumentUrl(type: z.infer<typeof instrumentType>, book: string) {
  const paths = {
    STOCK: "aktier/om-aktien",
    FUND: "fonder/om-fonden",
    INDEX: "index/om-indexet",
    EXCHANGE_TRADED_FUND: "borshandlade-produkter/etf-torg/om-fonden",
  };
  return site + "/" + paths[instrumentType.parse(type)] + ".html/" + bookId.parse(book);
}
export function onStock(page: Page, book: string) {
  const u = new URL(page.url());
  return (
    u.origin === site &&
    u.pathname.split("/").slice(0, 4).join("/") === new URL(stockUrl(book)).pathname
  );
}
export async function loadStock(
  page: Page,
  book: string,
  period: Period = "today",
): Promise<Stock> {
  return readPage(page, book, period, false);
}
export async function loadOpeningStock(page: Page, book: string) {
  return readPage(page, book, "today", true);
}
export async function loadQuote(page: Page, book: string) {
  return readPage(page, book, "today", "quote");
}
async function readPage(
  page: Page,
  book: string,
  period: Period,
  opening: boolean | "quote",
): Promise<Stock> {
  const parts: Partial<Record<Part, unknown>> = {};
  const done = Promise.withResolvers<void>();
  let grace: NodeJS.Timeout | undefined;
  function read(r: Response) {
    const key = stockPath(book, period, r.request().method(), r.url(), r.status());
    if (!key || r.frame() !== page.mainFrame() || parts[key]) return;
    void r
      .json()
      .then((data: unknown) => {
        parts[key] = data;
        if (parts.info && parts.quote && (opening === "quote" || parts.chart)) {
          if ((opening === "quote" || parts.details) && parts.marketplace) done.resolve();
          else grace ??= setTimeout(done.resolve, 900);
        }
      })
      .catch(() => {});
  }
  page.on("response", read);
  let timeout: NodeJS.Timeout | undefined;
  try {
    await navigate(page, stockUrl(book));
    if (period !== "today")
      await page
        .locator('[data-e2e="tbs-chart-period-picker"]')
        .getByText(periods[period])
        .first()
        .click();
    timeout = setTimeout(done.resolve, 9000);
    await done.promise;
    check(onStock(page, book), "Aktiesidan ändrades.");
    if (opening === "quote") {
      check(parts.info && parts.quote, "Avanza visade ingen identifierbar kurs.");
      return assembleStock(book, "today", parts, Date.now(), null);
    }
    if (opening) return parseOpeningStock(book, parts);
    check(
      parts.chart && parts.quote && parts.info,
      "Avanza visade ingen komplett kursgraf för den valda perioden.",
    );
    return parseStock(book, period, parts);
  } finally {
    clearTimeout(timeout);
    clearTimeout(grace);
    page.off("response", read);
  }
}
