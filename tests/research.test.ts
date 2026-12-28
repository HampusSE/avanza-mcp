import test from "node:test";
import assert from "node:assert/strict";
import { researchPath, normalizeResearch, navComparison } from "../src/research.ts";
import { site } from "../src/stock.ts";
const now = Date.parse("2026-03-04T10:00:00Z");
test("F15 · Bara samma svenska dag, valuta och en unik beräknad substanspunkt", () => {
  for (const currency of ["", "SEK"])
    assert.equal(
      normalizeResearch({ nav: { currency, holdings: [], navPoints: [] } }, now).nav,
      null,
    );
  const stock = { book: "41", currency: "SEK", quote: { timeOfLast: now, last: 90 } };
  const point = { date: Date.parse("2026-03-03T23:00:00Z"), reported: 110, calculated: 100 };
  const data = { currency: "SEK", holdingsObservedDate: null, holdings: [], recent: [point] };
  assert.equal(Math.round(navComparison(stock, data, now).discountPct!), 10);
  assert.equal(navComparison(stock, { ...data, currency: "DKK" }, now).reason, "currency");
  assert.equal(navComparison(stock, { ...data, recent: [point, point] }, now).reason, "ambiguous");
  assert.equal(
    navComparison(stock, { ...data, recent: [{ ...point, date: point.date - 1 }] }, now).reason,
    "different_date",
  );
  assert.equal(
    navComparison(stock, { ...data, recent: [{ ...point, calculated: null }] }, now).reason,
    "calculated_missing",
  );
});
test("K10 · Saknat, tomt, felaktigt och delvis läsbart kalendersvar hålls isär vid nya försök", () => {
  const event = { date: "2026-01-03", type: "REPORT", unwanted: "privat" };
  const attempts = [
    undefined,
    1,
    {},
    { companyEvents: [] },
    { companyEvents: 4 },
    { companyEvents: [{}] },
    { companyEvents: [{}, event] },
    { companyEvents: [event] },
  ].map((details) => normalizeResearch({ details }, now));
  assert.deepEqual(
    attempts.map((a) => a.availability.calendarStatus),
    [
      "details_missing",
      "details_invalid",
      "field_missing",
      "empty",
      "invalid",
      "invalid",
      "partial",
      "available",
    ],
  );
  assert.deepEqual(
    attempts.map((a) => a.calendar?.length ?? null),
    [null, null, null, 0, null, null, 1, 1],
  );
  assert.equal(attempts[6]!.availability.rejectedEvents, 1);
  assert.doesNotMatch(JSON.stringify(attempts), /privat/);
});
test("Rapportvyn tar bara emot rätt bolag från Avanza", () => {
  const get = (path: string) => researchPath("1234", site + path);
  assert.equal(get("/_api/stock-guide/1234/orderdepth"), "orderdepth");
  assert.equal(get("/_api/stock-guide/news/1234"), "news");
  assert.equal(get("/_api/stock-guide/1234/details"), "details");
  for (const bad of [
    "/_api/stock-guide/12345/details",
    "/_api/stock-guide/news/9999",
    "/_api/price-chart/stock/1234/compare/1?timePeriod=five_years",
    "/_api/stock-guide/1234/trades",
    "/_api/authentication/sessions",
  ])
    assert.equal(get(bad), undefined);
  assert.equal(
    researchPath("1234", "https://invalid.example/_api/stock-guide/news/1234"),
    undefined,
  );
});
test("Publika utdrag är begränsade. Framtida rubriker och obetrodda länkar utelämnas", () => {
  const base = {
    newsSource: "Byrån",
    timePublishedMillis: now,
    headline: "<b>Rapport</b><sup>3</sup>",
    privateField: "hemligt",
  };
  const r = normalizeResearch(
    {
      news: [
        { ...base, fullArticleLink: "javascript:alert(1)" },
        { ...base, timePublishedMillis: now + 1 },
        { ...base, fullArticleLink: "https://www.placera.se/nyhet?detail=123" },
      ],
      details: {
        companyReports: [
          {
            reportPeriodAndYear: { financialYear: 2025, reportPeriod: "Q4" },
            companyReportSummary: { summary: "Text ".repeat(120), highlights: ["<i>Resultat</i>"] },
          },
        ],
      },
    },
    now,
  );
  assert.equal(r.news?.length, 2);
  assert.equal(r.news?.[0]?.url, null);
  assert.equal(r.news?.[1]?.url, "https://www.placera.se/nyhet");
  assert.equal(r.news?.[0]?.headline, "Rapport");
  assert.doesNotMatch(JSON.stringify(r), /hemligt|alert/);
  assert.equal(r.reports[0]?.highlights[0], "Resultat");
  assert.ok(r.reports[0]?.summary?.endsWith("…"));
});
test("Orderdjup, nyheter och dagshistorik faller bort var för sig vid formatfel", () => {
  const orderdepth = {
    receivedTime: now,
    levels: [{ buySide: { price: 10, volume: 15 }, sellSide: { price: 10.1, volume: 3 } }],
  };
  const history = {
    metadata: { resolution: { chartResolution: "day" } },
    ohlc: Array.from({ length: 260 }, (_, i) => ({
      open: 10,
      close: 12,
      timestamp: now - (260 - i) * 86400000,
    })),
  };
  const a = normalizeResearch({ orderdepth, daily: history }, now);
  assert.equal(a.depth?.levels.length, 1);
  assert.equal(a.news, null);
  assert.equal(a.daily?.length, 260);
  const b = normalizeResearch(
    {
      orderdepth: { ...orderdepth, receivedTime: now + 1 },
      daily: { ...history, ohlc: history.ohlc.reverse() },
      news: [],
    },
    now,
  );
  assert.equal(b.depth, null);
  assert.equal(b.daily, null);
  assert.deepEqual(b.news, []);
});
