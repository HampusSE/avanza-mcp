import test from "node:test";
import assert from "node:assert/strict";
import { reportCheck, reportInput } from "../src/report-check.ts";
const key = {
  book: "41",
  field: "earningsPerShare",
  period: "QuarterQuarter",
  scope: "group",
  currency: "SEK",
  scale: "unit",
};
const point = {
  financialYear: 2025,
  reportPeriod: "Q3",
  date: "2025-09-30",
  onlyEstimate: false,
  value: 4.004,
};
const observed = { ...key, points: [point, { ...point, onlyEstimate: true, value: 12 }] };
const reference = {
  ...key,
  financialYear: 2025,
  quarter: 3,
  date: point.date,
  value: 4,
  decimals: 2,
};
const input = {
  operation: "reportCheck",
  observed,
  reference,
  sameDefinition: true,
  splitVerified: true,
};
const run = (obs: object = {}, ref: object = {}, change: object = {}) =>
  reportCheck(
    reportInput.parse({
      ...input,
      observed: { ...observed, ...obs },
      reference: { ...reference, ...ref },
      ...change,
    }),
  );
test("F03 F07 F13 · Rapportpunkt kräver rätt aktieslag och period innan avrundning", () => {
  assert.equal(run().status, "matched");
  for (const delta of [
    { unit: "MSEK" },
    { currency: "USD" },
    { unit: "%" },
    { scale: "million" },
  ]) {
    assert.equal(run({ points: [{ ...point, ...delta }] }).status, "unavailable");
  }
  for (const field of ["sales", "netProfit"])
    assert.equal(run({ field }, { field }).status, "matched");
  assert.equal(run({}, { value: 4.01 }).status, "mismatch");
  for (const delta of [
    { book: "42" },
    { period: "QuarterTTM" },
    { currency: "EUR" },
    { scope: "parent" },
    { scale: "million" },
    { financialYear: 2024 },
    { quarter: 2 },
    { date: "2025-09-29" },
  ])
    assert.equal(run({}, delta).status, "unavailable");
  assert.equal(run({ points: [point, point] }).status, "unavailable");
  assert.equal(run({ points: [{ ...point, onlyEstimate: true }] }).status, "unavailable");
  assert.equal(
    run(
      { points: [{ ...point, reportPeriod: "FY" }], period: "Year" },
      { period: "Year", quarter: null },
    ).status,
    "matched",
  );
});
test("F08 F09 · Numerisk likhet räcker inte för okänt datum, oklar enhet eller annan definition", () => {
  const v = run(
    { points: [{ ...point, date: null }], scale: null, currency: null, scope: null },
    {},
    { sameDefinition: false, splitVerified: false },
  );
  assert.ok("missing" in v);
  assert.equal(v.status, "unverified");
  assert.equal(v.value, null);
  assert.equal(v.rawWithinRounding, true);
  assert.deepEqual(v.missing, ["date", "currency", "scale", "scope", "definition", "split"]);
  assert.equal(run({ field: "totalAssets" }, { field: "totalLiabilities" }).status, "unavailable");
  assert.equal(
    run({ field: "operatingCashFlow" }, { field: "operatingCashFlow" }, { sameDefinition: false })
      .status,
    "unverified",
  );
});
test("F03 Publiceringsdag styrks separat och får aldrig ersätta balansdagen", () => {
  const published = "2025-10-24",
    points = [{ ...point, date: published }];
  assert.equal(run({ points }).status, "unavailable");
  assert.equal(run({ points }, { published: "2025-10-23" }).status, "unavailable");
  assert.equal(run({ points }, { published: "2025-09-10" }).status, "unavailable");
  const result = run({ points }, { published });
  assert.ok(result.status === "matched" && "dateBasis" in result);
  assert.equal(result.dateBasis, "publication");
  assert.equal(result.periodEnd, point.date);
  assert.equal(result.date, published);
  const year = run(
    { points: [{ ...points[0], reportPeriod: null }], period: "Year" },
    { period: "Year", quarter: null, published },
  );
  assert.ok(year.status === "unverified" && "missing" in year);
  assert.deepEqual(year.missing, ["year_label"]);
});
test("F07 F08 F09 Volvo B · inga antagna enheter eller gemensam definition för tre perioder", () => {
  // Publika referenser och perioder finns i docs/lasprov.md. Originaltal i
  // svaren jämförs med rapportens Mkr uttryckta i kronor som en hypotes.
  const eps = "earningsPerShare",
    flow = "operatingCashFlow";
  for (const [period, financialYear, quarter, date, published, raw, reference] of [
    [
      "Year",
      2025,
      null,
      "2025-12-31",
      "2026-01-28",
      [16.94, 648590000000, 470113000000, 28584000000],
      [16.94, 648590, 470113, 45595],
    ],
    [
      "QuarterQuarter",
      2026,
      3,
      "2026-09-30",
      "2026-10-23",
      [5.29, 706345000000, 514922000000, 10440000000],
      [5.29, 706345, 514922, 10440],
    ],
    [
      "QuarterTTM",
      2026,
      3,
      "2026-09-30",
      "2026-10-23",
      [19.21, 706345000000, 514922000000, 51467000000],
      [19.21, 706345, 514922, 24179 + 27288],
    ],
  ] as const) {
    for (const [i, field] of [eps, "totalAssets", "totalLiabilities", flow].entries()) {
      const points = [
        {
          financialYear,
          reportPeriod: quarter ? "Q3" : "FULL_YEAR",
          date: published,
          value: raw[i],
          onlyEstimate: false,
        },
      ];
      const result = run(
        { book: "5269", period, field, points, scope: null, scale: null, currency: null },
        {
          book: "5269",
          period,
          field,
          financialYear,
          quarter,
          date,
          published,
          value: reference[i]! * (field === eps ? 1 : 1e6),
          decimals: field === eps ? 2 : 0,
        },
        { sameDefinition: false, splitVerified: false },
      );
      assert.ok(result.status === "unverified" && "rawWithinRounding" in result);
      assert.equal(result.value, null);
      assert.equal(result.dateBasis, "publication");
      assert.equal(result.rawWithinRounding, !(field === flow && period === "Year"));
    }
  }
});
