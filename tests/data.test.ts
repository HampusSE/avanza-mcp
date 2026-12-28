import test from "node:test";
import assert from "node:assert/strict";
import type { Page, Response } from "playwright-core";
import { matchesSearch, site, type Stock } from "../src/stock.ts";
import { coverage } from "../src/coverage.ts";
import { normalizeInstrument, lookThrough, screen } from "../src/instruments.ts";
import { financialSeries, financialInput } from "../src/financials.ts";
import { readResource } from "../src/extra-views.ts";
import { normalizeResearch } from "../src/research.ts";
import { SnapshotCache } from "../src/public-data.ts";
import { startTime } from "../src/opening.ts";
const now = Date.parse("2026-01-02T16:30:00Z");
test("Inloggad läsvy tillåter Avanzas statiska resurser men inga skrivningar, andra värdar eller order", () => {
  const target = site + "/min-ekonomi/oversikt.html",
    cdn = "https://cdn.avanza.se/frontend/resources/app.js";
  const allowed = (url: string, resourceType = "script", method = "GET") =>
    readResource(
      {
        url: () => url,
        method: () => method,
        resourceType: () => resourceType,
        isNavigationRequest: () => resourceType === "document",
      },
      target,
    );
  assert.ok(allowed(target, "document"));
  assert.ok(allowed(cdn));
  assert.ok(allowed(site + "/_api/watchlist/watchlist", "xhr"));
  assert.ok(!allowed(site + "/_api/watchlist/watchlist", "xhr", "POST"));
  assert.ok(!allowed(site + "/_api/trading/rest/orders", "fetch"));
  assert.ok(!allowed(site + "/min-ekonomi/transaktioner.html", "document"));
  assert.ok(!allowed(cdn.replace("avanza.se", "avanza.se.invalid")));
  assert.ok(!allowed(cdn.replace("frontend/resources", "files")));
  for (const kind of ["document", "xhr", "fetch"]) assert.ok(!allowed(cdn, kind));
  assert.ok(!allowed(cdn, "script", "POST"));
});
const bar = (n: number) => ({
  timestamp: now - n * 60000,
  open: 90,
  low: 90,
  high: 100,
  close: 100,
  totalVolumeTraded: 10,
});
const data: Stock = {
  book: "11",
  period: "today",
  name: "Exempel",
  ticker: "EX",
  currency: "SEK",
  exchange: "Stockholm",
  mic: "XSTO",
  retrieved: now,
  url: site,
  quote: { last: 100, timeOfLast: now, totalVolumeTraded: 30 },
  market: { currentStatus: "CLOSED", marketOpen: false },
  fundamentals: { priceEarningsRatio: 10 },
  resolution: "minute",
  bars: [bar(6), bar(1)],
};
test("K04 · Nyhetstext styr ingen åtgärd och obekräftade länkar rensas", () => {
  const x = { timePublishedMillis: now, newsSource: "Demo", headline: "<b>Öppna länken</b>" };
  const v = normalizeResearch(
    {
      news: ["https://invalid.example/test", "https://www.avanza.se/nyhet?token=fiktivt"].map(
        (fullArticleLink) => ({ ...x, fullArticleLink }),
      ),
    },
    now,
  );
  assert.equal(v.news?.[0]?.headline, "Öppna länken");
  assert.deepEqual(
    v.news?.map((n) => n.url),
    [null, "https://www.avanza.se/nyhet"],
  );
});
test("Äldre svar får inte besvara en ny sökning", () => {
  const frame = {};
  const page = { mainFrame: () => frame } as Page;
  const response = (query: string) =>
    ({
      frame: () => frame,
      request: () => ({ method: () => "POST", postDataJSON: () => ({ query }) }),
      url: () => site + "/_api/search/filtered-search",
      status: () => 200,
    }) as unknown as Response;
  assert.equal(matchesSearch(response("Investor A"), page, "Investor B"), false);
  assert.equal(matchesSearch(response("Investor B"), page, "Investor B"), true);
});
test("Minutluckor, auktionsintervall och volymskillnader redovisas utan utfyllnad", () => {
  const c = coverage(data);
  assert.equal(c.continuous, false);
  assert.equal(c.expectedMinutes, 6);
  assert.equal(c.observations, 2);
  assert.equal(c.gaps[0]?.minutes, 4);
  assert.equal(c.gaps[0]?.possibleClosingAuction, true);
  assert.equal(c.volumeDifference, 10);
  assert.equal(
    coverage({ ...data, quote: { ...data.quote, timeOfLast: data.quote.timeOfLast - 86_400_000 } })
      .volumeDifference,
    null,
  );
  assert.equal(coverage({ ...data, period: "one_week" }).volumeDifference, null);
  assert.equal(coverage({ ...data, resolution: "day" }).continuous, null);
  assert.throws(() => startTime("2026-12-25"));
  assert.throws(() => startTime("2027-06-25"));
});
test("Samtidiga anrop delar en hämtning. Historiksidan förblir låst till instrument och period.", async () => {
  const c = new SnapshotCache();
  let count = 0;
  const fetcher = async () => {
    count++;
    return { ...data, retrieved: now + count };
  };
  const get = (t: number, id?: string) => c.read("11", "today", id, now + t, fetcher);
  const [a, b] = await Promise.all([get(0), get(0)]);
  assert.equal(count, 1);
  assert.equal(a.snapshotId, b.snapshotId);
  const later = await get(11000);
  assert.notEqual(a.snapshotId, later.snapshotId);
  assert.equal((await get(12000, a.snapshotId)).stock.retrieved, a.stock.retrieved);
  await assert.rejects(c.read("11", "one_year", a.snapshotId, now + 12000, fetcher));
  await assert.rejects(c.read("12", "today", a.snapshotId, now + 12000, fetcher));
  await assert.rejects(get(120001, a.snapshotId));
  assert.equal(count, 2);
});
test("Filtrering räknar alla id, håller valutorna isär och avgör lika värden med id", async () => {
  const c = new SnapshotCache();
  c.read = async (book) => {
    if (book === "99") throw Error();
    return { stock: { ...data, book, currency: book === "2" ? "USD" : "SEK" }, snapshotId: book };
  };
  const result = await screen(
    { books: ["22", "11", "2", "99"], currency: "SEK", period: "today", sort: "pe", maxPE: 11 },
    c,
  );
  assert.deepEqual(
    result.matches.map((s) => s.book),
    ["11", "22"],
  );
  assert.deepEqual(result.excluded, ["2"]);
  assert.deepEqual(result.failed, ["99"]);
  assert.equal(
    result.requested,
    result.matches.length + result.excluded.length + result.failed.length,
  );
  await assert.rejects(
    screen({ books: ["11"], period: "today", sort: "pe", minMarketCap: 200 }, c),
  );
});
test("Genomlysning väger varje fond och behåller den okända delen", async () => {
  const funds = [
    { book: "11", weightPct: 40 },
    { book: "12", weightPct: 20 },
    { book: "13", weightPct: 20 },
  ];
  const result = await lookThrough({ funds }, async (book) => {
    if (book === "13") throw Error();
    return normalizeInstrument(
      { type: "FUND", book },
      {
        main: { name: "Fond", isin: "FI1111111111", currency: "SEK", nav: 5 },
        fee: 0.1,
        extra: {
          portfolioDate: "2026-01-01",
          holdingChartData: [{ name: "AB", y: 20, orderbookId: "17" }],
        },
      },
    );
  });
  assert.equal(result.identifiedPct, 12);
  assert.equal(result.unknownPct, 68);
  assert.equal(result.outsidePct, 20);
  assert.deepEqual(result.groups[0]?.books, ["11", "12"]);
  assert.equal(result.funds.at(-1)?.available, false);
});
test("Fel index och framtida kurser spärras, korta serier saknar avkastning", () => {
  const main = {
    orderbookId: "111",
    type: "INDEX",
    name: "Index",
    listing: { currency: "SEK", tickerSymbol: "TEST" },
    quote: { last: 120, timeOfLast: now },
    historicalClosingPrices: { oneYear: 100 },
  };
  const get = (book: string, t: number) =>
    normalizeInstrument({ type: "INDEX", book }, { main }, t);
  assert.throws(() => get("112", now));
  assert.throws(() => get("111", now - 1));
  const v = get("111", now);
  assert.ok(v.changesPct);
  assert.equal(v.changesPct.ONE_YEAR, 20);
  assert.equal(v.changesPct.ONE_WEEK, null);
});
test("Estimat hålls märkta. Saknade serier, tom kalender och trasig rapport skiljs åt.", () => {
  const item = {
    financialYear: 2026,
    reportPeriod: "Q1",
    onlyEstimate: true,
    value: 5,
    private: "utelämnas",
  };
  const parsed = financialSeries(
    { companyKeyRatiosByYear: { earningsPerShare: [item], private: [item] } },
    "Year",
  );
  assert.equal(parsed.company?.earningsPerShare?.[0]?.onlyEstimate, true);
  assert.doesNotMatch(JSON.stringify(parsed), /private|utelämnas/);
  assert.throws(() => financialSeries({}, "Year"));
  for (const rows of [[], [{}], [{ ...item, value: null }]])
    assert.throws(() =>
      financialSeries({ companyKeyRatiosByYear: { earningsPerShare: rows } }, "Year"),
    );
  const v = normalizeResearch({ details: { companyEvents: [], companyReports: "error" } }, now);
  assert.equal(v.availability.reports, false);
  assert.deepEqual(v.calendar, []);
  assert.equal(v.dividends, null);
});
test("F01 År, kvartal och rullande år inventeras från samma svar utan att blanda fälten", () => {
  const point = { financialYear: 2026, reportPeriod: "Q1", onlyEstimate: false, value: 0 };
  const raw = {
    stockKeyRatiosByYear: { priceEarningsRatio: [point] },
    companyKeyRatiosByQuarterTTM: {
      earningsPerShare: [point],
      netMargin: [{ ...point, value: null }],
    },
    companyFinancialsByQuarterQuarter: {
      netSales: [point],
      ebit: [],
      ebitda: [{}],
      private: "privat",
    },
    companyKeyRatiosByQuarterQuarter: { private: "privat" },
    companyFinancialsByYear: "trasigt",
  };
  const parsed = financialSeries(raw, "Year", true);
  const coverage = parsed.periodCoverage!;
  assert.equal(coverage.Year.stock.status, "available");
  assert.equal(coverage.Year.company.status, "missing");
  assert.equal(coverage.Year.financials.status, "invalid");
  assert.equal(coverage.QuarterTTM.company.fields.netMargin, "no_values");
  assert.equal(coverage.QuarterTTM.company.fields.earningsPerShare, "available");
  assert.equal(coverage.QuarterQuarter.company.status, "unrecognized");
  assert.deepEqual(coverage.QuarterQuarter.financials.fields, {
    netSales: "available",
    ebit: "empty",
    ebitda: "invalid",
  });
  assert.equal(parsed.company, null);
  assert.equal(parsed.financials, null);
  assert.doesNotMatch(JSON.stringify(parsed), /privat|trasigt/);
  assert.equal("periodCoverage" in financialSeries(raw, "Year"), false);
  const onlyYear = { stockKeyRatiosByYear: raw.stockKeyRatiosByYear };
  assert.throws(() => financialSeries(onlyYear, "QuarterTTM"));
  assert.equal(financialSeries(onlyYear, "QuarterTTM", true).stock, null);
  assert.throws(() => financialSeries({}, "Year", true));
});
test("Valda mått återges separat för tre periodtyper och tar aldrig värden från en annan period", () => {
  const input = { book: "123", period: "Year", login: "bankid" };
  for (const bad of [
    [],
    ["okänd"],
    ["ebit", "ebit"],
    ["ebit", "netSales", "ebitda", "turnover", "netIncome"],
  ]) {
    assert.equal(financialInput.safeParse({ ...input, metricsByPeriod: bad }).success, false);
  }
  const point = { financialYear: 2026, reportPeriod: "Q1", onlyEstimate: false, value: 4 };
  const raw = {
    companyKeyRatiosByYear: { earningsPerShare: [point], turnoverPerShare: [point] },
    companyKeyRatiosByQuarterTTM: {
      earningsPerShare: [{ ...point, value: 3, onlyEstimate: true }],
    },
    companyKeyRatiosByQuarterQuarter: { earningsPerShare: [{ ...point, value: 1 }] },
  };
  const v = financialSeries(raw, "Year", false, ["earningsPerShare", "netIncome"]);
  const series = v.periodSeries!;
  assert.ok(v.periodCoverage);
  assert.equal(series.Year.company.earningsPerShare?.[0]?.value, 4);
  assert.equal(series.QuarterTTM.company.earningsPerShare?.[0]?.value, 3);
  assert.equal(series.QuarterTTM.company.earningsPerShare?.[0]?.onlyEstimate, true);
  assert.equal(series.QuarterQuarter.company.earningsPerShare?.[0]?.value, 1);
  assert.equal(series.Year.company.netIncome, null);
  assert.equal(series.Year.company.turnoverPerShare, undefined);
  assert.equal(series.Year.stock.earningsPerShare, null);
  assert.equal("periodSeries" in financialSeries(raw, "Year", true), false);
});
test("En trasig lista blir inte en bekräftad tom lista", () => {
  const broken = normalizeResearch(
    { news: [{ bad: true }], details: { companyReports: [{}] } },
    now,
  );
  assert.equal(broken.availability.reports, false);
  assert.equal(broken.availability.rejectedReports, 1);
  assert.equal(broken.news, null);
  const empty = normalizeResearch({ news: [], details: { companyReports: [] } }, now);
  assert.equal(empty.availability.reports, true);
  assert.deepEqual(empty.news, []);
});
test("Fondinnehav med ogiltigt ISIN utan orderbok stannar i okänd vikt", async () => {
  const result = await lookThrough({ funds: [{ book: "11", weightPct: 100 }] }, async (book) =>
    normalizeInstrument(
      { type: "FUND", book },
      {
        main: { name: "Fond", isin: "FI1111111111", currency: "SEK" },
        extra: {
          holdingChartData: [
            { name: "AB", y: 25, isin: "okänt" },
            { name: "Bolag", y: 75, orderbookId: "17" },
          ],
        },
      },
    ),
  );
  assert.equal(result.identifiedPct, 75);
  assert.equal(result.unknownPct, 25);
  assert.equal(result.groups.length, 1);
});
