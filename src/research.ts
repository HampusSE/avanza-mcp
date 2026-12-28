import type { Page, Response } from "playwright-core";
import { z } from "zod";
import { loadOpeningStock, onStock, site } from "./stock.ts";
import { bookId, check, day } from "./domain.ts";
import { freshness } from "./stock.ts";
import { coverage } from "./coverage.ts";

const time = z.int().min(100_000_000_000).max(8_640_000_000_000_000);
const positive = z.number().positive();
const side = z.object({ price: positive, volume: positive });
const orderDepth = z.object({
  receivedTime: time,
  levels: z.array(z.object({ buySide: side.nullish(), sellSide: side.nullish() })).max(100),
});
export function depthQuality(raw: unknown, now: number) {
  const dp = orderDepth.safeParse(raw).data;
  if (!dp)
    return { status: raw == null ? "missing" : "invalid", ageMs: null, observedLevels: null };
  const ageMs = now - dp.receivedTime;
  const bids = dp.levels.flatMap((l) => (l.buySide ? [l.buySide.price] : []));
  const asks = dp.levels.flatMap((l) => (l.sellSide ? [l.sellSide.price] : []));
  const hole = dp.levels.some(
    (l, i) =>
      (i < bids.length && !l.buySide) ||
      (i < asks.length && !l.sellSide) ||
      (!l.buySide && !l.sellSide),
  );
  const invalid =
    hole ||
    bids.some((p, i) => i > 0 && p >= bids[i - 1]!) ||
    asks.some((p, i) => i > 0 && p <= asks[i - 1]!);
  const status =
    ageMs < 0
      ? "future"
      : !dp.levels.length
        ? "empty"
        : invalid
          ? "invalid_order"
          : !bids.length || !asks.length
            ? "one_sided"
            : bids[0]! >= asks[0]!
              ? "locked_or_crossed"
              : "ordered";
  return {
    status,
    ageMs,
    observedLevels: dp.levels.length,
    bids: bids.length,
    asks: asks.length,
    timing: ageMs < 0 ? "future" : ageMs > 30000 ? "stale" : "recent_observation",
    tickSize: "unverified",
  };
}
const plain = (s: string) => {
  const t = s
    .replace(/<sup[^>]*>.*?<\/sup>/gi, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length <= 320 ? t : t.slice(0, 319).replace(/\s+\S*$/, "") + "…";
};
const text = z.string().max(12000).transform(plain);
const payment = z.object({
  exDate: z.iso.date().nullish(),
  paymentDate: z.iso.date().nullish(),
  amount: z.number().nonnegative(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  dividendType: text.nullish(),
});
const company = z.object({
  dividends: z
    .object({
      events: z.array(payment).max(100).nullish(),
      pastEvents: z.array(payment).max(500).nullish(),
    })
    .nullish()
    .catch(null),
  companyOwners: z
    .object({
      updated: text.nullish(),
      owners: z
        .array(
          z.object({
            name: text,
            percentOfCapital: z.number().nullish(),
            percentOfVotes: z.number().nullish(),
          }),
        )
        .max(1000),
    })
    .nullish()
    .catch(null),
});
const eventRow = z.object({
  date: z.iso.date(),
  type: text.pipe(z.string().min(1)),
  isConfirmed: z.boolean().nullish(),
});
export const calendarStatus = z.enum([
  "details_missing",
  "details_invalid",
  "field_missing",
  "empty",
  "invalid",
  "partial",
  "available",
]);
export function readCalendar(raw: unknown) {
  const details = z.object({ companyEvents: z.unknown().optional() }).safeParse(raw).data;
  const fail = (status: z.infer<typeof calendarStatus>) => ({ status, rows: null, rejected: null });
  if (raw === undefined) return fail("details_missing");
  if (!details) return fail("details_invalid");
  if (details.companyEvents == null) return fail("field_missing");
  const source = z.array(z.unknown()).max(200).safeParse(details.companyEvents).data;
  if (!source) return fail("invalid");
  const rows = source
    .flatMap((v) => {
      const parsed = eventRow.safeParse(v).data;
      return parsed ? [parsed] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type, "sv"));
  const rejected = source.length - rows.length;
  const status = calendarStatus.parse(
    !source.length ? "empty" : !rows.length ? "invalid" : rejected ? "partial" : "available",
  );
  return { status, rows: status === "invalid" ? null : rows, rejected };
}
const insiders = z.object({
  transactions: z
    .array(
      z.object({
        orderbookId: bookId,
        transactionDate: text,
        reportedDate: text,
        transactionType: text,
        price: z.number().nullish(),
        quantity: z.number().nullish(),
        currency: text.nullish(),
        insiderPosition: text.nullish(),
      }),
    )
    .max(2000),
});
const nav = z.object({
  currency: text,
  holdingsObservedDate: time.nullish(),
  navPoints: z
    .array(
      z.object({ date: time, calculated: z.number().nullish(), reported: z.number().nullish() }),
    )
    .max(20000),
  holdings: z
    .array(
      z.object({
        name: text,
        orderbookId: bookId.nullish(),
        fractionOfNav: z.number().nullish(),
        category: text.nullish(),
      }),
    )
    .max(1000),
});
const report = z.object({
  reportPeriodAndYear: z.object({ financialYear: z.int(), reportPeriod: text }),
  companyReportSummary: z
    .object({
      highlights: z.array(text).max(100).catch([]),
      summary: text.optional().catch(undefined),
    })
    .nullish(),
  earningsCallEvent: z
    .object({ eventDate: z.iso.datetime({ offset: true }) })
    .nullish()
    .catch(null),
});
const details = z.object({
  sectors: z
    .array(z.object({ sectorName: text }))
    .max(20)
    .catch([]),
  companyEvents: z
    .array(z.object({ date: z.iso.date(), type: text, isConfirmed: z.boolean().nullish() }))
    .max(200)
    .catch([]),
  companyReports: z.array(z.unknown()).max(100).nullish().catch(null),
});
const headline = z.object({
  timePublishedMillis: time,
  headline: text,
  newsSource: text,
  vignette: text.nullish(),
  category: text.nullish(),
  fullArticleLink: z.string().optional().catch(undefined),
});
const daily = z
  .object({
    metadata: z.object({ resolution: z.object({ chartResolution: z.literal("day") }) }),
    ohlc: z
      .array(
        z.object({
          timestamp: time,
          open: positive,
          close: positive,
          totalVolumeTraded: z.number().nonnegative().nullish(),
        }),
      )
      .min(250)
      .max(1600),
  })
  .refine((d) => d.ohlc.every((b, i) => !i || d.ohlc[i - 1]!.timestamp < b.timestamp));

type Extra = "orderdepth" | "details" | "news" | "daily" | "nav" | "insiders";
export function researchPath(book: string, url: string) {
  const u = new URL(url);
  if (u.origin !== site || u.username || u.password) return;
  if (u.pathname === "/_api/stock-guide/" + book + "/orderdepth") return "orderdepth";
  if (u.pathname === "/_api/stock-guide/" + book + "/details") return "details";
  if (u.pathname === "/_api/stock-guide/news/" + book) return "news";
  if (u.pathname === "/_api/stock-guide/nav/" + book) return "nav";
  if (u.pathname === "/_api/market-insider-transactions/transactions/" + book) return "insiders";
  if (
    u.pathname === "/_api/price-chart/stock/" + book &&
    u.searchParams.get("timePeriod") === "five_years"
  )
    return "daily";
}
export function normalizeResearch(
  data: Partial<Record<Extra, unknown>>,
  now: number,
  book?: string,
) {
  const c = company.safeParse(data.details).data;
  const calendar = readCalendar(data.details);
  const owners = c?.companyOwners;
  const net = nav.safeParse(data.nav).data;
  const transactions = insiders.safeParse(data.insiders).data?.transactions;
  const d = details.safeParse(data.details).data;
  const dp = orderDepth.safeParse(data.orderdepth).data;
  const hist = daily.safeParse(data.daily).data;
  const items = z.array(z.unknown()).max(200).safeParse(data.news).data;
  const rawReports = d?.companyReports;
  const reports = rawReports?.flatMap((r) => {
    const parsed = report.safeParse(r).data;
    return parsed ? [parsed] : [];
  });
  let rejectedNews = 0;
  const news =
    items
      ?.flatMap((x) => {
        const t = headline.safeParse(x).data;
        if (!t) {
          rejectedNews++;
          return [];
        }
        if (t.timePublishedMillis > now) return [];
        const { fullArticleLink, ...rest } = t;
        let url: string | null = null;
        if (fullArticleLink && URL.canParse(fullArticleLink)) {
          const u = new URL(fullArticleLink);
          if (
            [
              "https://www.placera.se",
              "https://www.avanza.se",
              "https://www.mfn.se",
              "https://mfn.se",
            ].includes(u.origin) &&
            !u.username &&
            !u.password
          )
            url = u.origin + u.pathname;
        }
        return [{ ...rest, url }];
      })
      .sort((a, b) => b.timePublishedMillis - a.timePublishedMillis)
      .slice(0, 15) ?? null;
  return {
    availability: {
      reports: !!rawReports && (!rawReports.length || !!reports?.length),
      rejectedReports: rawReports ? rawReports.length - (reports?.length ?? 0) : null,
      news: !!items && (!items.length || rejectedNews < items.length),
      rejectedNews: items ? rejectedNews : null,
      depth: !!dp && dp.receivedTime <= now,
      calendar: calendar.rows != null,
      calendarStatus: calendar.status,
      rejectedEvents: calendar.rejected,
    },
    calendar: calendar.rows,
    dividends: c?.dividends
      ? {
          announced: c.dividends.events ?? null,
          historical: c.dividends.pastEvents?.slice(0, 100) ?? null,
        }
      : null,
    ownership: owners ? { updated: owners.updated, owners: owners.owners.slice(0, 30) } : null,
    insiders:
      book && transactions
        ? transactions
            .filter((v) => v.orderbookId === book)
            .sort((a, b) => b.reportedDate.localeCompare(a.reportedDate))
            .slice(0, 30)
        : null,
    nav:
      net &&
      /^[A-Z]{3}$/.test(net.currency) &&
      (net.holdings.length ||
        net.navPoints.some((p) => p.date <= now && (p.calculated != null || p.reported != null)))
        ? {
            currency: net.currency,
            holdingsObservedDate: net.holdingsObservedDate,
            holdings: net.holdings.slice(0, 50),
            recent: net.navPoints
              .filter((p) => p.date <= now)
              .sort((a, b) => b.date - a.date)
              .slice(0, 12),
          }
        : null,
    depthQuality: depthQuality(data.orderdepth, now),
    depth:
      dp && dp.receivedTime <= now ? { at: dp.receivedTime, levels: dp.levels.slice(0, 10) } : null,
    sectors: d?.sectors.map((x) => x.sectorName) ?? [],
    events:
      d?.companyEvents
        .filter((x) => x.type.endsWith("_REPORT"))
        .sort((a, b) => a.date.localeCompare(b.date)) ?? [],
    reports:
      reports
        ?.flatMap((r) => {
          if (!r?.companyReportSummary) return [];
          return [
            {
              ...r.reportPeriodAndYear,
              callAt: r.earningsCallEvent?.eventDate ?? null,
              publishedAt: null,
              highlights: r.companyReportSummary.highlights.slice(0, 5),
              summary: r.companyReportSummary.summary ?? null,
            },
          ];
        })
        .slice(0, 4) ?? [],
    news: items?.length && rejectedNews === items.length ? null : news,
    daily: hist && hist.ohlc.at(-1)!.timestamp <= now ? hist.ohlc : null,
  };
}

// Båda underlagen samlas för samma orderbok. En upprepad reported-punkt
// styrker inte rapportens ursprungliga datum. Använd bara calculated.
export function navComparison(
  stock: { book: string; currency: string; quote: { timeOfLast: number; last: number } },
  data: ReturnType<typeof normalizeResearch>["nav"],
  now: number,
) {
  const skip = (reason: string) => ({ discountPct: null, reason });
  const { timeOfLast, last } = stock.quote;
  if (!data) return skip("nav_missing");
  if (data.currency !== stock.currency) return skip("currency");
  if (timeOfLast > now || !time.safeParse(timeOfLast).success || !positive.safeParse(last).success)
    return skip("quote");
  const date = day(timeOfLast);
  const candidates = data.recent.filter((p) => p.date <= now && day(p.date) === date);
  if (candidates.length !== 1) return skip(candidates.length ? "ambiguous" : "different_date");
  const point = candidates[0]!;
  if (point.calculated == null || point.calculated <= 0) return skip("calculated_missing");
  const discountPct = (1 - last / point.calculated) * 100;
  if (!Number.isFinite(discountPct)) return skip("overflow");
  return {
    book: stock.book,
    date,
    currency: stock.currency,
    price: last,
    priceAt: timeOfLast,
    nav: point.calculated,
    navAt: point.date,
    basis: "calculated",
    alignment: "same_stockholm_day",
    discountPct,
    reason: null,
  };
}

// Samla bara svar som hör till rätt aktiesida. Separera hämtningstid från avslutstid.
export async function researchPage(page: Page, book: string, history = false, includeNews = true) {
  const data: Partial<Record<Extra, unknown>> = {};
  const gotDaily = Promise.withResolvers<void>(),
    gotNews = Promise.withResolvers<void>();
  const gotDetails = Promise.withResolvers<void>(),
    gotDepth = Promise.withResolvers<void>();
  function read(r: Response) {
    if (r.request().method() !== "GET" || !r.ok() || r.frame() !== page.mainFrame()) return;
    const key = researchPath(book, r.url());
    if (!key || (key === "daily" && !history) || (key === "news" && !includeNews)) return;
    void r
      .json()
      .then((x: unknown) => {
        if (key === "daily" && !daily.safeParse(x).success) return;
        data[key] = x;
        if (key === "daily") gotDaily.resolve();
        if (key === "news") gotNews.resolve();
        if (key === "details") gotDetails.resolve();
        if (key === "orderdepth") gotDepth.resolve();
      })
      .catch(() => {});
  }
  page.on("response", read);
  try {
    const s = await loadOpeningStock(page, book);
    await Promise.race([
      Promise.all([gotDetails.promise, gotDepth.promise]),
      page.waitForTimeout(2200),
    ]);
    if (includeNews && !data.news) {
      await page
        .getByRole("tab", { name: "Nyheter & Forum", exact: true })
        .first()
        .click({ timeout: 1800 })
        .catch(() => {});
      await Promise.race([gotNews.promise, page.waitForTimeout(1600)]);
    }
    if (history) {
      try {
        await page
          .locator('[data-e2e="tbs-chart-period-picker"]')
          .getByText(/^5\s*år$/)
          .first()
          .click({ timeout: 2700 });
        await Promise.race([gotDaily.promise, page.waitForTimeout(1200)]);
        if (!data.daily) {
          await page.locator('[data-e2e="tbs-resolution-picker-button"]').click({ timeout: 2200 });
          const day = page.getByText("Dag", { exact: true }).filter({ visible: true }).first();
          await day.waitFor({ state: "visible", timeout: 2600 });
          const option = day.locator("xpath=ancestor::button[1]");
          if (await option.count()) await option.press("Enter");
          else {
            const rect = await day.boundingBox();
            if (rect && onStock(page, book))
              await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
          }
          await Promise.race([gotDaily.promise, page.waitForTimeout(4500)]);
        }
      } catch {
        /* En otillgänglig valbar serie redovisas som null. */
      }
    }
    check(onStock(page, book), "Aktiesidan ändrades.");
    const observed = Date.now();
    const research = normalizeResearch(data, observed, book);
    return {
      ...s,
      observed,
      freshness: freshness(s, observed),
      coverage: coverage(s),
      ...research,
      navComparison: navComparison(s, research.nav, observed),
    };
  } finally {
    page.off("response", read);
  }
}
