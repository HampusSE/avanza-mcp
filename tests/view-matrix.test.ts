import test from "node:test";
import assert from "node:assert/strict";
import { parseAccounts, parsePositions } from "../src/avanza.ts";
import { historyRows } from "../src/history.ts";
import { parseLists } from "../src/lists.ts";
import { financialSeries } from "../src/financials.ts";
import { readCalendar, depthQuality } from "../src/research.ts";
import { normalizeInstrument } from "../src/instruments.ts";

const account = { id: "1", type: "ISK", owner: true };
const amount = { value: 1, unit: "SEK" };
const name = "Exempel";
const tx = { account, id: "abc", date: "2026-03-01", type: "DIVIDEND" };
const position = { account, volume: amount, value: amount, instrument: { type: "STOCK", name } };
const list = { orderbookIds: ["17"] };
test("K02 · Översikt, innehav och historik stoppar oläsbara rader. Listor får markeras delvis.", () => {
  for (const [field, row, parse] of [
    ["accounts", account, parseAccounts],
    ["withOrderbook", position, parsePositions],
    ["transactions", tx, (raw: unknown) => historyRows(raw, ["1"]).rows],
    ["watchlists", list, (raw: unknown) => parseLists(raw).lists],
  ] as const) {
    const read = (rows: unknown) => parse({ [field]: rows });
    assert.throws(() => parse({}), field);
    assert.throws(() => read("fel"), field);
    assert.equal(read([]).length, 0, field);
    assert.equal(read([row]).length, 1, field);
    if (field !== "watchlists") assert.throws(() => read([row, {}]), field);
    else assert.equal(parseLists([row, {}]).omitted, 1);
  }
});
test("K02 · Kalender, nyckeltal, fondfördelning och djup skiljer bortfall från tomt svar", () => {
  const point = { financialYear: 2026, reportPeriod: "Q1", value: 1, onlyEstimate: false };
  const period = (group: unknown) =>
    financialSeries(
      { companyFinancialsByYear: group, stockKeyRatiosByYear: { priceEarningsRatio: [point] } },
      "Year",
      true,
    ).periodCoverage!.Year.financials;
  assert.deepEqual(
    [undefined, {}, false, { ebit: 1 }, { ebit: [point], revenue: 1 }].map((g) => period(g).status),
    ["missing", "empty", "invalid", "invalid", "available"],
  );
  assert.equal(period({ ebit: [point], revenue: 1 }).fields.revenue, "invalid");
  const event = { date: tx.date, type: "REPORT" };
  assert.deepEqual(
    [undefined, [], false, [event, {}]].map(
      (companyEvents) => readCalendar({ companyEvents }).status,
    ),
    ["field_missing", "empty", "invalid", "partial"],
  );
  const now = Date.parse("2026-12-27");
  const depth = (levels: unknown) => depthQuality({ receivedTime: now, levels }, now).status;
  assert.deepEqual(
    [
      depthQuality(undefined, now).status,
      depth([]),
      depth(false),
      depth([{ buySide: { price: 1, volume: 1 } }]),
    ],
    ["missing", "empty", "invalid", "one_sided"],
  );
  const main = { name, isin: "SE0000000001", currency: "SEK", nav: 1 };
  const fund = (holdingChartData: unknown) => {
    const v = normalizeInstrument(
      { type: "FUND", book: "1" },
      { main, extra: { holdingChartData } },
    );
    assert.ok("holdings" in v);
    return v.holdings?.length ?? null;
  };
  assert.deepEqual([undefined, [], true, [{ name, y: 5 }, {}], [{ name, y: 5 }]].map(fund), [
    null,
    0,
    null,
    null,
    1,
  ]);
});
