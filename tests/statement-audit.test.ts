import { test } from "node:test";
import assert from "node:assert/strict";
import { statementAudit } from "../src/statement-audit.ts";
import { calculate } from "../src/check-figures.ts";

// Volvo Group, rapport Q3 2026 s. 19–20, 23–24. Q2 s. 19, 24. Belopp i Mkr.
const column = {
  book: "5269",
  scope: "group",
  currency: "SEK",
  scale: "million",
  date: "2026-09-30",
  onlyEstimate: false,
} as const;
const balance = {
  ...column,
  assets: 706345,
  equity: 191423,
  cash: 54551,
  noncurrentLiabilities: 206043,
  noncurrentProvisions: 18307,
  currentLiabilities: 275247,
  currentProvisions: 15325,
};
const flow = {
  ...column,
  from: "2026-07-01",
  opening: 46971,
  closing: 54551,
  operating: 10440,
  afterNetInvestments: 5401,
  changeBeforeFx: 6817,
  fx: 773,
  reclassification: -10,
  financingItems: [181304, -179876, -13, -1],
};
const audit = { operation: "statementAudit" as const, balance, flow };
test("F08 · balans med självständiga delposter och kassa för två balansdagar", () => {
  const annual = statementAudit({
    ...audit,
    balance: {
      ...column,
      date: "2025-12-31",
      assets: 648590,
      equity: 178477,
      cash: 73361,
      noncurrentLiabilities: 185309,
      noncurrentProvisions: 18891,
      currentLiabilities: 250874,
      currentProvisions: 15039,
    },
    flow: null,
  });
  assert.equal(annual.liabilities, 470113);
  assert.equal(annual.balanceResidual, 0);
  assert.equal(annual.flowStatus, "incomplete");
  const latest = statementAudit(audit);
  assert.equal(latest.liabilities, 514922);
  assert.equal(latest.balanceStatus, "balanced");
  assert.deepEqual(calculate(audit), latest);
  assert.equal(
    statementAudit({ ...audit, balance: { ...balance, currentProvisions: null } }).balanceResidual,
    null,
  );
  assert.equal(
    statementAudit({ ...audit, balance: { ...balance, cash: null } }).balanceStatus,
    "incomplete",
  );
  assert.equal(
    statementAudit({ ...audit, balance: { ...balance, equity: 191422 } }).balanceStatus,
    "mismatch",
  );
});
test("F09 · Q3, delposter och oberoende kassabrygga bevarar avvikelsen", () => {
  const v = statementAudit(audit);
  assert.equal(v.flowStatus, "mismatch");
  assert.deepEqual(v.flow, {
    from: flow.from,
    operating: 27288 - 16848,
    investing: 5401 - 10440,
    financing: 1416,
    financingReported: 1414,
    financingResidual: 2,
    closingResidual: 0,
    balanceCashResidual: 0,
  });
  // Kontrollera delbeloppet också mot de två ackumulerade rapporterna.
  assert.equal(2459 - -2942, flow.afterNetInvestments);
  const cumulative = statementAudit({
    ...audit,
    flow: {
      ...flow,
      from: "2026-01-01",
      opening: 73361,
      operating: 27288,
      afterNetInvestments: 2459,
      changeBeforeFx: -20982,
      fx: 2247,
      reclassification: -76,
      financingItems: [408861, -405836, -26435, -14, -17],
    },
  });
  assert.equal(cumulative.flowStatus, "mismatch");
  assert.equal(cumulative.flow?.closingResidual, 1);
  assert.equal(cumulative.flow?.financingResidual, 0);
  assert.equal(cumulative.flow?.balanceCashResidual, 0);
  assert.equal(cumulative.flow?.investing, -24829);
  assert.equal(cumulative.flow?.financing, -23441);
});
test("F08 F09 · okänd delpost, annan enhet eller period ger ingen bekräftelse", () => {
  for (const item of [
    { scope: "parent" as const },
    { date: "2026-06-30" },
    { currency: "EUR" },
    { scale: "unit" as const },
    { book: "2" },
    { from: "2026-10-01" },
  ])
    assert.equal(statementAudit({ ...audit, flow: { ...flow, ...item } }).flow, null);
  assert.equal(
    statementAudit({ ...audit, flow: { ...flow, financingItems: [null] } }).flowStatus,
    "incomplete",
  );
  assert.equal(
    statementAudit({ ...audit, flow: { ...flow, fx: null } }).flow?.closingResidual,
    null,
  );
  assert.throws(() => calculate({ ...audit, flow: { ...flow, onlyEstimate: true } }));
});
