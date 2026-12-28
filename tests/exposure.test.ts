import test from "node:test";
import assert from "node:assert/strict";
import { calculate } from "../src/check-figures.ts";
import { positionChanges } from "../src/position-changes.ts";
import { duration } from "../src/access.ts";

const asOf = "2026-03-31";
const security = { book: "41", isin: "SE0000000001", weightPct: 10 };
const direct = [{ book: "41", weightPct: 10 }];
const fund = {
  book: "98",
  weightPct: 30,
  portfolioDate: "2026-02-28",
  holdings: [security, { weightPct: 90 }],
};
const input = {
  operation: "exposure",
  asOf,
  direct,
  funds: [
    fund,
    {
      ...fund,
      book: "99",
      weightPct: 40,
      portfolioDate: asOf,
      holdings: [{ isin: security.isin, weightPct: 20 }],
    },
  ],
};
test("P13 · Direktägande och två fondrapporter räknas en gång med synlig rest", () => {
  const result = calculate(input);
  assert.ok("groups" in result);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0]!.overlap, true);
  assert.deepEqual(
    result.groups[0]!.parts.map((s) => [s.fund, s.weightPct, s.date]),
    [
      [null, 10, asOf],
      ["98", 3, "2026-02-28"],
      ["99", 8, asOf],
    ],
  );
  assert.deepEqual([result.identifiedPct, result.unknownPct, result.outsidePct], [21, 59, 20]);
  assert.equal(result.original.fundPct, 70);
  assert.throws(() => calculate({ ...input, direct: [{ book: "98", weightPct: 5 }] }));
  assert.throws(() => calculate({ ...input, direct: [{ ...security, isin: "SE0000000002" }] }));
  assert.throws(() => calculate({ ...input, funds: [fund, fund] }));
  assert.throws(() => calculate({ ...input, direct: [{ ...security, weightPct: 50 }] }));
});
test("P13 · Saknade datum, framtida rapporter och för stora fondvikter förblir okända", () => {
  const v = calculate({
    ...input,
    funds: [
      { ...fund, portfolioDate: null },
      { ...fund, book: "99", portfolioDate: "2026-04-01" },
      { ...fund, book: "100", holdings: [security, { weightPct: 95 }] },
    ],
  });
  assert.ok("groups" in v);
  assert.deepEqual(
    v.reports.map((r) => r.status),
    ["undated", "future", "overweight"],
  );
  assert.equal(v.unknownPct, 90);
  assert.equal(v.identifiedPct, 10);
});
test("P16 · Bara två giltiga bilder för samma konto kan jämföras, oberoende av ordning", () => {
  const h = {
    book: "13",
    name: "privat",
    type: "STOCK",
    quantity: 15,
    sector: "",
    country: "",
    valueOre: 3100,
  };
  const other = { ...h, book: "5" };
  const a = { accountId: "40001", holdings: [h, other], observed: 1000, active: () => true };
  const b = { ...a, observed: 2000, holdings: [other, h] };
  assert.deepEqual(positionChanges(a, b, 2001).changes, []);
  const d = positionChanges(a, { ...b, holdings: [{ ...h, quantity: 10 }] }, 2001);
  assert.equal(d.changes.length, 2);
  assert.doesNotMatch(JSON.stringify(d), /40001|privat|buy|sell/i);
  for (const change of [
    { accountId: "40002" },
    { accountId: "K1" },
    { active: () => false },
    { holdings: [h, h] },
    { holdings: [{ ...h, book: null }] },
  ])
    assert.throws(() => positionChanges(a, { ...b, ...change }, 2001));
  assert.throws(() => positionChanges(a, b, 1000 + duration));
  assert.throws(() => positionChanges(b, a, 2001));
});
