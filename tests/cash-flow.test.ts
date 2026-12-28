import test from "node:test";
import assert from "node:assert/strict";
import { financialSeries } from "../src/financials.ts";
import { calculate } from "../src/check-figures.ts";

test("F09 · Samma årssumma kan innehålla olika mått i kvartalen", () => {
  const keys = [1, 2, 3, 4].map((quarter) => ({ financialYear: 2025, quarter }));
  const quarters = keys.map((p, i) => ({
    ...p,
    raw: [506, 403, 3496, 24179][i]! * 1e6,
    onlyEstimate: false,
  }));
  const facts = keys.map((p, i) => ({
    ...p,
    fromOperations: [6457, 6146, 8814, 24179][i]!,
    afterInvestment: [506, 403, 3496, 15730][i]!,
  }));
  const check = (actual = quarters, reference = facts, book = "5269") =>
    calculate({
      operation: "flowBasis",
      observed: { book: "5269", quarters: actual },
      reference: { book, quarters: reference, decimals: 0, currency: "SEK" },
      rawPerReportedUnit: 1000000,
    });
  const v = check(quarters.toReversed());
  assert.ok("matches" in v && v.status === "mixed_basis");
  assert.deepEqual(
    v.matches.map((p) => p.match),
    ["after_investment", "after_investment", "after_investment", "from_operations"],
  );
  assert.equal(v.value, null);
  assert.equal(v.verified, false);
  const same = check(quarters.map((p, i) => ({ ...p, raw: facts[i]!.fromOperations * 1e6 })));
  assert.ok("status" in same && same.status === "consistent_pattern");
  const unclear = check(
    quarters,
    facts.map((p) => ({ ...p, afterInvestment: p.fromOperations })),
  );
  assert.ok("status" in unclear && unclear.status === "inconclusive");
  for (const bad of [
    check(quarters, facts, "41"),
    check([...quarters.slice(1), quarters[2]!]),
    check(quarters.map((p) => ({ ...p, onlyEstimate: true }))),
  ])
    assert.ok("status" in bad && bad.status === "unavailable");
});

const p = (financialYear: number, q: number, value: number | null, onlyEstimate = false) => ({
  financialYear,
  reportPeriod: q ? "Q" + q : "Helår",
  value,
  onlyEstimate,
});
const quarters = [p(2025, 1, 1), p(2025, 2, 2), p(2025, 3, -3), p(2025, 4, 8), p(2026, 1, 6)];
const run = (
  q: (ReturnType<typeof p> & { unit?: string })[] = quarters,
  year = [p(2025, 0, 9)],
  ttm = [p(2025, 4, 8), p(2026, 1, 13)],
) =>
  financialSeries(
    {
      companyFinancialsByYear: { operatingCashFlow: year },
      companyFinancialsByQuarterQuarter: { operatingCashFlow: q },
      companyFinancialsByQuarterTTM: { operatingCashFlow: ttm },
      companyKeyRatiosByQuarterQuarter: { operatingCashFlow: [p(2025, 1, 555)] },
    },
    "Year",
    true,
    ["operatingCashFlow"],
  );
test("F09 · Helår, kvartal och rullande år jämförs inom samma grupp i rätt ordning", () => {
  const [fy, last] = run([...quarters].reverse()).cashFlowChecks!;
  assert.equal(fy?.group, "financials");
  assert.equal(fy?.status, "raw_difference");
  assert.equal(fy?.yearMinusQuarters, 1);
  assert.equal(fy?.yearMinusTtm, 1);
  assert.equal(fy?.ttmMinusQuarters, 0);
  assert.equal(last?.yearRaw, null);
  assert.equal(last?.quarterSumRaw, 13);
  assert.equal(last?.status, "raw_equal");
  assert.equal(last?.verified, false);
  assert.equal(run(quarters, [], [p(2026, 1, 13)]).cashFlowChecks?.length, 1);
});
test("F09 · Luckor, konflikter och estimat ger ingen bekräftad summa", () => {
  for (const bad of [p(2025, 1, 1, true), p(2025, 1, null), p(2024, 1, 1)]) {
    const r = run([bad, ...quarters.slice(1)]).cashFlowChecks![0]!;
    assert.equal(r.status, "incomplete");
    assert.equal(r.quarterCount, 3);
    assert.equal(r.quarterSumRaw, null);
  }
  const conflict = run([...quarters, p(2025, 1, 2)]).cashFlowChecks![0]!;
  assert.equal(conflict.status, "ambiguous");
  assert.equal(conflict.yearMinusQuarters, null);
  const dup = run([...quarters, p(2025, 1, 1)]);
  assert.equal(dup.cashFlowChecks?.[0]?.quarterCount, 4);
});
test("F07 F08 · Bara godkända enhetskoder och uttryckliga fält följer med", () => {
  const raw = {
    companyFinancialsByYear: {
      operatingCashFlow: [
        { ...p(2025, 0, 1), currency: "SEK", scale: "million", unit: "MSEK", secret: "dold" },
      ],
      operatingIncome: [{ ...p(2025, 0, 2), unit: "dold" }],
      extra: [p(2025, 0, 3)],
    },
  };
  const data = financialSeries(raw, "Year", true);
  assert.equal(data.financials?.operatingCashFlow?.[0]?.unit, "MSEK");
  assert.equal(data.financials?.operatingIncome?.[0]?.value, 2);
  assert.equal(data.financials?.ebit, undefined);
  assert.doesNotMatch(JSON.stringify(data), /dold|extra/);
  assert.equal("cashFlowChecks" in data, false);
  const altered = run([...quarters, { ...p(2025, 1, 1), unit: "MSEK" }]);
  assert.equal(altered.cashFlowChecks?.[0]?.status, "ambiguous");
});
