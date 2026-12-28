import test from "node:test";
import assert from "node:assert/strict";
import { financialSeries } from "../src/financials.ts";
import { calculate } from "../src/check-figures.ts";
import { statementCheck } from "../src/statements.ts";
test("F03 F04 F06 F16 · Utfall, estimat, luckor och revideringar hålls isär", () => {
  const p = { financialYear: 2026, reportPeriod: "Q1", onlyEstimate: false, value: 4 };
  const old = { ...p, financialYear: 2025, reportPeriod: "Q4" };
  const conflict = { ...old, reportPeriod: "Q3" };
  const v = financialSeries(
    {
      companyFinancialsByQuarterQuarter: {
        ebit: [
          old,
          p,
          p,
          { ...p, onlyEstimate: true },
          conflict,
          { ...conflict, value: 9 },
          { ...old, reportPeriod: "Q2" },
        ],
        netIncome: [{ ...p, onlyEstimate: undefined }],
      },
    },
    "QuarterQuarter",
    true,
  );
  const g = v.periodCoverage!.QuarterQuarter.financials;
  assert.equal(g.fields.netIncome, "invalid");
  assert.equal(v.conflictingPeriods, 1);
  assert.deepEqual(g.quality.ebit, {
    duplicates: 1,
    conflicts: 1,
    actual: 3,
    estimates: 1,
    missingValues: 0,
    missingActualDates: 3,
    unrecognizedQuarters: 0,
    quarterGaps: 1,
  });
  assert.deepEqual(
    v.financials?.ebit?.map((p) => p.reportPeriod),
    ["Q1", "Q1", "Q4", "Q2"],
  );
  assert.equal(v.financials?.ebit?.[0]?.onlyEstimate, false);
});
const q = (quarter: number) => ({
  book: "123",
  field: "netSales",
  year: 2025,
  quarter,
  onlyEstimate: false,
  date: "2025-0" + quarter + "-01",
  value: 10 * quarter,
  scope: "group",
  currency: "SEK",
  basis: "quarter",
  scale: "million",
});
const run = (operation: string, ...points: unknown[]) => statementCheck({ operation, points });
test("F11 · Årsresultat mot genomsnittligt kapital samt skulder och soliditet på balansdagen", () => {
  const end = { ...q(4), field: "totalEquity", basis: "instant", value: 120, date: "2025-12-31" };
  const start = { ...end, year: 2024, date: "2024-12-31", value: 80 };
  const income = { ...end, field: "netIncome", basis: "ttm", value: 15 };
  const roe = run("returnOnEquity", income, end, start);
  assert.equal(roe.value, 15);
  assert.deepEqual(roe.inputs, [income, end, start]);
  assert.equal(run("returnOnEquity", { ...income, value: -10 }, start, end).value, -10);
  assert.equal(
    run("returnOnEquity", income, end, { ...start, date: "2024-12-30" }).reason,
    "different_period",
  );
  assert.equal(
    run("returnOnEquity", { ...income, basis: "quarter" }, start, end).reason,
    "incomplete_year",
  );
  assert.equal(
    run("returnOnEquity", income, { ...start, value: -10 }, end).reason,
    "negative_base",
  );
  const debt = { ...end, field: "totalLiabilities", value: 180 },
    assets = { ...end, field: "totalAssets", value: 300 };
  assert.equal(run("liabilitiesToEquity", end, debt).value, 1.5);
  assert.equal(run("equityRatio", end, assets).value, 40);
  assert.equal(run("equityRatio", end, { ...assets, value: 0 }).reason, "zero_base");
  assert.equal(run("liabilitiesToEquity", { ...end, value: -1 }, debt).reason, "negative_base");
  assert.equal(run("equityRatio", start, assets).reason, "different_period");
});
test("F05–11 · Fristående kvartal, ackumulerade belopp, marginal och TTM", () => {
  const a = q(1),
    b = q(2),
    c = q(3),
    d = q(4);
  assert.equal(run("ttm", d, b, a, c).value, 100);
  assert.equal(run("ttm", a, b, d).reason, "incomplete_year");
  assert.equal(run("ttm", a, b, c, { ...d, onlyEstimate: true }).reason, "estimate");
  assert.equal(run("ttm", a, b, c, { ...d, scale: "unit" }).reason, "units");
  assert.equal(run("ttm", a, b, c, { ...d, scale: null }).value, null);
  assert.equal(
    run("ttm", ...[a, b, c, d].map((v) => ({ ...v, field: "totalAssets" }))).reason,
    "not_comparable_flow",
  );
  assert.equal(run("growth", a, b).reason, "missing_comparable_quarter");
  assert.equal(run("growth", a, { ...a, year: 2026, date: "2026-01-01", value: 15 }).value, 50);
  const half = { ...b, basis: "year_to_date", field: "operatingCashFlow" };
  assert.equal(run("quarter", half).reason, "missing_prior_ytd");
  assert.equal(run("quarter", half, { ...a, field: half.field }).value, 10);
  assert.equal(run("quarter", half, { ...a, field: "investingCashFlow" }).value, null);
  assert.equal(run("operatingMargin", a, { ...a, field: "ebit", value: 2 }).value, 20);
  for (const value of [0, -5])
    assert.equal(
      run("operatingMargin", { ...a, value }, { ...a, field: "ebit" }).reason,
      value ? "negative_base" : "zero_base",
    );
  const total = (field: string, value: number) => ({ ...a, field, value, basis: "instant" });
  const assets = total("totalAssets", 100),
    debt = total("totalLiabilities", 70);
  assert.equal(run("balanceResidual", assets, debt).reason, "incomplete_balance");
  assert.equal(run("balanceResidual", assets, debt, total("totalEquity", 29)).value, 1);
  assert.equal(
    run("balanceResidual", assets, debt, { ...total("totalEquity", 30), scope: "parent" }).value,
    null,
  );
});
test("F13 · Saab B har samma omräkningsfaktor för kurs och resultat per aktie 2023", () => {
  // Årsskifteskurs, rapporter och splitbeslut i docs/lasprov.md.
  const split = 4;
  assert.equal(60760 / split, 15190);
  assert.equal(2544 / split, 636);
  const price = {
    ...q(1),
    field: "price",
    value: 151.9,
    scale: "unit",
    basis: "instant",
    book: "5401",
    splitAdjusted: true,
  };
  const eps = { ...price, field: "earningsPerShare", basis: "ttm", value: 6.36 };
  assert.equal(run("pe", price, { ...eps, splitAdjusted: false }).reason, "split_unverified");
  assert.equal(run("pe", price, { ...eps, book: "5402" }).value, null);
});
test("F13–15 · Identitet, datum, valuta och split krävs för belopp per aktie", () => {
  const p = {
    ...q(1),
    field: "price",
    value: 90,
    scale: "unit",
    basis: "instant",
    splitAdjusted: true,
  };
  const nav = { ...p, field: "navPerShare", value: 100 };
  assert.equal(Math.round(run("navDiscount", p, nav).value!), 10);
  for (const change of [
    { date: "2025-02-01" },
    { currency: "USD" },
    { book: "124" },
    { splitAdjusted: false },
  ])
    assert.equal(run("navDiscount", p, { ...nav, ...change }).value, null);
  assert.equal(
    run("pe", p, { ...p, field: "earningsPerShare", basis: "ttm", value: -1 }).reason,
    "loss",
  );
  assert.equal(
    calculate({ operation: "gain", start: 100, end: 160, external: [50], complete: true }).value,
    10,
  );
  assert.throws(() =>
    calculate({ operation: "gain", start: 100, end: 160, external: [50], private: "x" }),
  );
});
