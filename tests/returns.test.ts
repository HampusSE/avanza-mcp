import test from "node:test";
import assert from "node:assert/strict";
import {
  confirmScale,
  scaleOptions,
  scaleReadiness,
  timeWeighted,
  moneyWeighted,
  netGainOre,
} from "../src/returns.ts";
import { project, portfolioQuery } from "../src/portfolio.ts";
const points = [
  ["ONE_YEAR", 0.035],
  ["ONE_MONTH", -0.03],
  ["ONE_WEEK", 0.08],
].map(([period, relative]) => ({
  period: String(period),
  relative: Number(relative),
  unit: "percentage",
  absoluteSek: null,
}));
const base = { account: "demo", performance: points, holdings: [], availableOre: null, cashOre: 0 };
const choices = new Map([
  ["ONE_YEAR", "3,50 %"],
  ["ONE_MONTH", "−3,00 %"],
]);
const scaleReceipt = confirmScale("K1", points, choices)!;
test("A04 A05 · Orsaken till otillräckligt underlag kräver inga nya uppslag", () => {
  assert.equal(scaleReadiness([]), "no_values");
  for (const [relative, unit, expected] of [
    [0, "percentage", "zeros"],
    [2, "%", "explicit"],
    [3, "ratio", "other_unit"],
    [0.00001, "percentage", "below_precision"],
    [3, "percentage", "one_value"],
  ] as const) {
    const sample = points.map((p) => ({ ...p, relative, unit }));
    assert.equal(scaleReadiness(sample), expected);
    const quality = portfolioQuery(
      project([{ ...base, performance: sample }], { scaleProbe: "insufficient_points" }),
      "portfolio_quality",
      {},
    );
    assert.ok("scaleInputs" in quality && quality.scaleInputs === expected);
  }
  assert.equal(scaleReadiness(points), "ready");
});
test("A04 A05 A08 · Samma tal i två perioder får inte skymma ett tredje värde", () => {
  const seven = [
    "ONE_WEEK",
    "ONE_MONTH",
    "THREE_MONTHS",
    "THIS_YEAR",
    "ONE_YEAR",
    "THREE_YEARS",
    "ALL_TIME",
  ].map((period, i) => ({ ...points[0]!, period, relative: i === 6 ? -0.04 : 0.03 }));
  const displayed = new Map(seven.map((p) => [p.period, p.relative < 0 ? "-4,00 %" : "3,00 %"]));
  assert.equal(confirmScale("K1", seven, new Map([...displayed].slice(0, 6))), undefined);
  const receipt = confirmScale("K1", seven, displayed);
  assert.equal(receipt?.points.length, 7);
  const data = project([{ ...base, performance: seven }], { scaleReceipt: receipt });
  assert.deepEqual(
    data.performance[0]?.normalized.map((p) => p.returnPct),
    [3, 3, 3, 3, 3, 3, -4],
  );
  displayed.set("ONE_WEEK", "0,03 %");
  assert.equal(confirmScale("K1", seven, displayed), undefined);
});
function compare(data: ReturnType<typeof project>, input: Record<string, unknown>) {
  const result = portfolioQuery(data, "portfolio_compare", input);
  assert.ok("comparison" in result);
  return result;
}
const index = {
  period: "ONE_YEAR",
  indexBook: "123",
  indexChangePct: 2.1,
  indexAt: Date.parse("2026-02-01"),
};
test("A01 A04–08 A12 · Två separata val gäller enbart samma konto, format och datapunkter", () => {
  assert.equal(scaleOptions(points)[0]?.choices[1], "3,50 %");
  assert.equal(scaleOptions([{ ...points[0]!, relative: 0 }]).length, 0);
  assert.equal(confirmScale("K1", points, new Map([["ONE_YEAR", "3,5%"]])), undefined);
  assert.equal(
    confirmScale("K1", points, new Map([...choices, ["ONE_MONTH", "-0,03%"]])),
    undefined,
  );
  assert.equal(scaleReceipt.scale, "ratio");
  const data = project([base, base], { scaleReceipt });
  const original = JSON.stringify(data);
  for (let i = 0; i < 2; i++) {
    const v = compare(data, index);
    assert.deepEqual(
      v.comparison?.map((p) => p.differencePercentagePoints),
      [1.4, null],
    );
    assert.equal(
      compare(data, { ...index, period: "ONE_MONTH", indexChangePct: -5 }).comparison?.[0]
        ?.differencePercentagePoints,
      2,
    );
  }
  assert.equal(JSON.stringify(data), original);
  assert.equal(data.performance[0]?.normalized[2]?.returnPct, null);
  for (const changed of [{ unit: "basis" }, { relative: 0.2 }, { absoluteSek: 4 }]) {
    const p = project(
      [{ ...base, performance: points.map((v, i) => (i === 1 ? { ...v, ...changed } : v)) }],
      { scaleReceipt },
    );
    assert.equal(p.performance[0]?.normalized[0]?.basis, "unverified_scale");
  }
});
test("A10 A11 · Datumfel spärrar differensen och framtida indextid avvisas", () => {
  const data = project([base], { scaleReceipt });
  const bankDates = { from: "2025-01-01", to: "2026-01-01" };
  const result = compare(data, {
    ...index,
    bankDates,
    indexDates: { ...bankDates, to: "2026-01-02" },
  });
  assert.equal(result.comparison?.[0]?.comparisonStatus, "date_mismatch");
  assert.equal(result.comparison?.[0]?.differencePercentagePoints, null);
  assert.throws(() => compare(data, { ...index, indexAt: Date.now() + 10000 }));
  assert.throws(() => compare(data, { ...index, indexDates: { ...bankDates, to: "2026-03-01" } }));
});
test("A13–15 · Flöden och tids- och pengaviktad kontroll kräver fullständiga observationer", () => {
  assert.equal(netGainOre(10000, 15000, [5000], true), 0);
  assert.equal(netGainOre(10000, 15000, [], false), null);
  const from = "2025-01-01",
    mid = "2025-07-01",
    to = "2026-01-01";
  const parts = [
    { from, to: mid, rate: 0.1 },
    { from: mid, to, rate: -0.1 },
  ];
  assert.ok(Math.abs(timeWeighted({ from, to }, parts)! + 0.01) < 1e-10);
  assert.equal(timeWeighted({ from, to }, parts.slice(1)), null);
  const flows = [
    { date: from, ore: -10000 },
    { date: to, ore: 11000 },
  ];
  assert.ok(Math.abs(moneyWeighted(flows, true)! - 0.1) < 1e-10);
  assert.equal(moneyWeighted(flows, false), null);
  assert.equal(
    moneyWeighted([...flows, { date: mid, ore: 20 }, { date: "2025-09-10", ore: -50 }], true),
    null,
  );
});
