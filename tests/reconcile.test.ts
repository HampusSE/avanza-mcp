import test from "node:test";
import assert from "node:assert/strict";
import { parsePortfolio } from "../src/avanza.ts";
import { project, portfolioQuery } from "../src/portfolio.ts";
import { lookThrough, normalizeInstrument } from "../src/instruments.ts";

const money = (value: number) => ({ unit: "SEK", value });
const a = {
  id: "1001",
  type: "Test",
  owner: true,
  balance: money(1.03),
  buyingPowerWithoutCredit: money(0.5),
};
const b = { ...a, id: "1002", buyingPowerWithoutCredit: null };
function row(id: string, book: string, isin: string, value: number) {
  return {
    account: { id },
    volume: { value: 0.12345 },
    value: money(value),
    averageAcquiredPrice: { value: 8, unit: "USD" },
    acquiredValue: money(90),
    instrument: { name: "Exempel", type: "FUND", isin, orderbook: { id: book } },
  };
}
const x = row(a.id, "1", "SE0000001111", 120),
  y = row(a.id, "2", "SE0000002222", 120.11),
  z = row(b.id, "1", "SE0000001111", 0.11);
test("P01 P05–08 · Tomt svar, saknade fält, bråkdelar, valuta och separat köputrymme", () => {
  assert.throws(() => parsePortfolio(a, {}));
  const empty = project([parsePortfolio(b, { withOrderbook: [] })]);
  assert.equal(empty.accounts[0]?.availableWithoutCreditSek, null);
  assert.equal(empty.positions.length, 0);
  const d = project([parsePortfolio(a, { withOrderbook: [x, { ...y, acquiredValue: null }] })]);
  assert.equal(d.accounts[0]?.availableWithoutCreditSek, 0.5);
  assert.equal(d.accounts[0]?.totalSek, 241.14);
  assert.equal(d.positions[0]?.quantity, 0.12345);
  assert.equal(d.positions[0]?.averageCostSek, null);
  assert.equal(d.positions[0]?.unrealizedSek, 30);
  const overview = portfolioQuery(d, "portfolio_overview", {});
  assert.ok("unrealizedSek" in overview);
  assert.equal(overview.unrealizedSek, null);
  const zero = project([parsePortfolio(b, { withOrderbook: [{ ...z, value: money(0) }] })]);
  const r = portfolioQuery(zero, "portfolio_risk", {});
  assert.ok("groups" in r);
  assert.equal(r.groups[0]?.percent, null);
});
test("P02 P09 P10 K11 · Samma namn, två ISIN och två konton. Värden och alla rad-id bevaras", () => {
  const d = project([
    parsePortfolio(a, { withOrderbook: [y, x] }),
    parsePortfolio(b, { withOrderbook: [z] }),
  ]);
  for (const tool of ["portfolio_risk", "portfolio_allocation"] as const) {
    const r = portfolioQuery(d, tool, tool === "portfolio_risk" ? {} : { by: "sector" });
    assert.ok("groups" in r);
    assert.equal(r.totalSek, 240.22);
    assert.equal(
      r.groups.reduce((n, g) => n + Math.round(g.valueSek * 100), 0),
      24022,
    );
    assert.deepEqual(
      r.groups.flatMap((g) => g.ids).sort(),
      d.positions.map((p) => p.id),
    );
    if (tool === "portfolio_risk") {
      assert.deepEqual(
        r.groups.map((g) => g.label),
        [x.instrument.isin, y.instrument.isin],
      );
      assert.equal(r.groups[0]?.ids.length, 2);
    }
  }
});
test("P11–13 · Fondens datum, avgift, partiell genomlysning och gemensam exponering", async () => {
  const get = async (book: string) =>
    normalizeInstrument(
      { book, type: "FUND" },
      {
        main: { name: "Demo", isin: "FI1111111111", currency: "SEK", nav: 5, managementFee: 0.25 },
        extra: {
          portfolioDate: "2026-01-02",
          holdingChartData: [{ name: "AB", y: 60, orderbookId: "17" }],
        },
      },
    );
  const fund = await get("11");
  assert.ok("holdings" in fund);
  assert.equal(fund.freshness, "nav");
  assert.equal(fund.totalFeePct, null);
  const one = await lookThrough({ funds: [{ book: "11", weightPct: 20 }] }, get);
  assert.deepEqual([one.identifiedPct, one.unknownPct, one.outsidePct], [12, 8, 80]);
  const two = await lookThrough(
    {
      funds: [
        { book: "11", weightPct: 20 },
        { book: "12", weightPct: 30 },
      ],
    },
    get,
  );
  assert.equal(two.groups.length, 1);
  assert.equal(two.groups[0]?.weightPct, 30);
  assert.deepEqual(two.groups[0]?.books, ["11", "12"]);
  assert.equal(two.identifiedPct + two.unknownPct + two.outsidePct, 100);
});
