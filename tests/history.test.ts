import test from "node:test";
import assert from "node:assert/strict";
import {
  collectHistory,
  historyRows,
  partialPage,
  HistoryIssue,
  planHistory,
  type Interval,
} from "../src/history.ts";
import { portfolioQuery, project } from "../src/portfolio.ts";
import { calculate } from "../src/check-figures.ts";
const ids = ["101", "102"];
const tx = (id: string, date: string, value = 1, account = "101") => ({
  id,
  date,
  type: "DIVIDEND",
  account: { id: account },
  amount: { unit: "SEK", value },
});
const reply = (range: Interval, transactions: unknown[], count = transactions.length) => ({
  raw: {
    transactionsFilter: { dateRange: range },
    transactions,
    transactionsAfterFiltering: count,
  },
});
const from = "2024-01-01",
  to = "2024-03-01";
const dummy = { account: "namn", cashOre: 100, holdings: [], availableOre: null };
test("H02 H16 · Delhistorik kräver överlapp och begränsar båda datumen före utdelningssumma", () => {
  const range = { from: "2024-01-02", to: "2024-01-10" };
  const raw = reply({ from: "2024-01-04", to: "2024-01-15" }, [
    tx("a", "2024-01-04"),
    tx("b", "2024-01-02"),
    tx("c", "2024-01-11"),
    { ...tx("d", "2024-01-11"), tradeDate: "2024-01-05" },
    { ...tx("e", "2024-01-08"), tradeDate: "2024-01-01" },
    tx("f", "2024-01-08", 100, "102"),
  ]).raw;
  assert.equal(partialPage(raw, ids, { from, to: from }), undefined);
  assert.equal(partialPage({ transactions: [] }, ids, range), undefined);
  const transactions = partialPage(raw, ["101"], range);
  assert.deepEqual(transactions?.overlap, { from: "2024-01-04", to: "2024-01-10" });
  const data = project([dummy], { transactions });
  const d = portfolioQuery(data, "portfolio_dividends", range);
  assert.ok("observedDividendSek" in d);
  assert.equal(d.observedDividendSek, 1);
  assert.equal(d.total, 1);
  assert.equal(d.scope, "partial_page");
  assert.equal(d.windowCoverage, null);
  assert.equal(d.withinSourceRange, null);
  assert.equal(d.complete, false);
  assert.equal(d.possiblyTruncated, true);
});
test("H11 · Styrkt återföring spåras med lokala referenser och får aldrig dras två gånger", () => {
  const original = { id: "T1", account: "K1", date: from, ore: 10000, cancelled: false };
  const c = { ...original, id: "T2", date: to, ore: -6000, refersTo: "T1" };
  const run = (...corrections: unknown[]) =>
    calculate({ operation: "reversal", currency: "SEK", original, corrections });
  assert.deepEqual(run(c, { ...c, id: "T3", cancelled: true }), {
    value: 4000,
    unit: "ore",
    original: "T1",
    applied: ["T2"],
  });
  assert.equal(run(c, { ...c, id: "T3", ore: -4000 }).value, 0);
  assert.equal(run(c, c).value, null);
  assert.equal(run(c, { ...c, id: "T3" }).value, null);
  for (const delta of [{ account: "K2" }, { refersTo: "T3" }, { date: "2023-12-01" }, { ore: 3 }])
    assert.equal(run({ ...c, ...delta }).value, null);
});
test("H03 H11 · Samma id med motstridig annullering stoppas oavsett ordning", async () => {
  const active = tx("a", from),
    cancelled = { ...active, cancelled: true };
  for (const rows of [
    [active, cancelled],
    [cancelled, active],
  ]) {
    assert.throws(() => historyRows({ transactions: rows }, ids), { code: "conflicting_rows" });
    await assert.rejects(
      collectHistory({ from, to: from }, ids, async (w) => reply(w, rows)),
      { code: "conflicting_rows" },
    );
  }
  const read = (n?: number) =>
    historyRows(
      { transactions: [active, tx("other", from, 10, "103")], transactionsAfterFiltering: n },
      ids,
    );
  assert.deepEqual(
    [read(), read(1), read(2), read(3)].map((r) => r.countCheck),
    ["unknown", "inconsistent", "equal", "more"],
  );
  assert.equal(read(1).possiblyTruncated, true);
  assert.equal(read(2).rows.length, 1);
});
test("H11 · Typkoder, okänd typ och negativa poster bevaras separat", () => {
  const codes = [
    "BUY",
    "SELL",
    "DEPOSIT",
    "WITHDRAWAL",
    "DIVIDEND",
    "TAX",
    "WITHHOLDING_TAX",
    "INTEREST",
    "FEE",
    "COMMISSION",
    "REVERSAL",
    "OTHER_NEW",
  ];
  const rows = historyRows(
    { transactions: codes.map((type, i) => ({ ...tx(String(i), from, -1), type })) },
    ids,
  ).rows;
  for (const type of codes)
    assert.equal(
      rows.find((r) => r.type === type)?.category,
      type === "OTHER_NEW" ? "unknown" : type.toLowerCase(),
    );
  assert.ok(rows.every((v) => v.amountSek === -1));
});
test("H11 H13 H14 · Rättelse över två vyer, styrkt skatt och kostnadsbas", async () => {
  await assert.rejects(
    collectHistory({ from, to }, ids, async (w, n) =>
      reply(w, [{ ...tx("1", w.from), cancelled: n === 2 }]),
    ),
    { code: "conflicting_rows" },
  );
  const d = {
    operation: "dividendNet",
    currency: "SEK",
    gross: 10000,
    withheld: 1500,
    linked: true,
  };
  assert.equal(calculate(d).value, 8500);
  assert.equal(calculate({ ...d, linked: false }).value, null);
  const sale = {
    operation: "saleGain",
    currency: "SEK",
    proceeds: 10000,
    cost: 9000,
    fee: 100,
    feeIncluded: false,
  };
  assert.equal(calculate(sale).value, 900);
  assert.equal(calculate({ ...sale, feeIncluded: true }).value, 1000);
  assert.equal(calculate({ ...sale, cost: null }).value, null);
  assert.equal(calculate({ ...sale, feeIncluded: null }).value, null);
});
test("H01 H05 Exakt datum, högst åtta vyer, inget obegränsat försök på en överfull dag", async () => {
  assert.throws(() => planHistory(from, "2025-01-01"));
  const d = await collectHistory({ from, to: from }, ids, async (w) =>
    reply(w, [tx("1", from)], 2),
  );
  assert.deepEqual(
    d.windowCoverage.gaps.map((g) => g.status),
    ["truncated"],
  );
  assert.equal(d.range, null);
  const split = await collectHistory({ from, to: "2024-01-04" }, ids, async (w, n) =>
    reply(w, [tx("x" + n, w.from)], n === 1 ? 10 : 1),
  );
  assert.equal(split.rows.length, 2);
  assert.deepEqual(
    split.windowCoverage.details.map((d) => d.status),
    ["split", "matched", "matched"],
  );
  const capped = await collectHistory({ from, to }, ids, async (w) => reply(w, [], 300));
  assert.ok(capped.windowCoverage.details.length <= 8 && capped.windowCoverage.gaps.length > 0);
  const mismatch = await collectHistory({ from, to: from }, ids, async () =>
    reply({ from, to }, [tx("1", from)]),
  );
  assert.equal(mismatch.rows.length, 0);
  assert.equal(mismatch.windowCoverage.gaps[0]?.status, "mismatch");
});
test("H07 H08 H09 Samma konto och referens över flera perioder avstäms före utdelning av lokala id", async () => {
  const x = tx("privat", from),
    y = tx("annan", from),
    other = tx("privat", from, 1, "102");
  const read = (transactions: unknown[]) => historyRows({ transactions }, ids);
  assert.deepEqual(read([x, y, other]), read([other, y, x]));
  assert.throws(() => read([{}]), HistoryIssue);
  const same = await collectHistory({ from, to }, ids, async (w) => reply(w, [x, other]));
  assert.equal(same.rows.length, 2);
  assert.equal(same.windowCoverage.duplicates, 2);
  assert.equal(same.windowCoverage.gaps[0]?.status, "outside");
  assert.doesNotMatch(JSON.stringify(same), /privat|annan|"101"|"102"|values|\.key/);
  await assert.rejects(
    collectHistory({ from, to }, ids, async (w, n) => reply(w, [tx("x", from, n)])),
    { code: "conflicting_rows" },
  );
});
test("H10 H11 H12 Handel, källdatum, annulleringar, återföring, valutagräns och ören", () => {
  const prior = { ...tx("A", from), tradeDate: "2023-12-29" };
  const cancelled = { ...prior, id: "X", cancelled: true };
  const rows = Array.from({ length: 100 }, (_, i) => tx(String(i), from, 0.01));
  const read = (ts: unknown[], args: object) => {
    const data = project([dummy], { transactions: historyRows({ transactions: ts }, ids) });
    const v = portfolioQuery(data, "portfolio_dividends", args);
    assert.ok("observedDividendSek" in v);
    return v;
  };
  assert.equal(read([prior, cancelled], { from, dateBasis: "trade" }).total, 0);
  assert.equal(read([prior, cancelled], { from, dateBasis: "record" }).total, 1);
  assert.equal(read([prior, tx("B", from, -1)], {}).observedDividendSek, 0);
  assert.equal(read(rows, { limit: 1 }).observedDividendSek, 1);
  assert.equal(
    read([prior, { ...prior, id: "b", amount: { unit: "EUR", value: 1 } }], {}).observedDividendSek,
    null,
  );
  assert.equal(read(rows, { dateBasis: "trade" }).missingDate, 100);
});
test("H15 Avbrott på andra sidan skapar ett hål och förstör inte övriga intervall", async () => {
  const r = await collectHistory({ from, to: "2024-03-03" }, ids, async (w, n) => {
    if (n === 2) throw Error("hemligt");
    return reply(w, [tx("x" + n, w.from)]);
  });
  assert.equal(r.rows.length, 2);
  assert.equal(r.range, null);
  assert.equal(r.windowCoverage.gaps.length, 1);
  assert.equal(r.windowCoverage.gaps[0]?.status, "read_failed");
  assert.doesNotMatch(JSON.stringify(r), /hemligt/);
  const exit = await collectHistory({ from, to: "2024-03-03" }, ids, async (w, n) =>
    n === 1 ? reply(w, [tx("x", from)]) : { miss: "skipped" },
  );
  assert.equal(exit.windowCoverage.gaps.length, 2);
  assert.equal(exit.rows.length, 1);
});
test("H13 H14 H16 A16 · samma summering oavsett sida, kontoavgränsade signaler utan tillskriven orsak", () => {
  const move = (id: string, type: string, n: number) => ({ ...tx(id, from, n), type });
  const raw = reply({ from, to }, [
    tx("1", from, 100),
    move("2", "WITHHOLDING_TAX", -15),
    {
      ...move("3", "SELL", 210),
      commission: { unit: "SEK", value: 5 },
      result: { unit: "SEK", value: 70 },
    },
    move("4", "COMMISSION", -2),
    { ...move("5", "DEPOSIT", 20), account: { id: "102" } },
  ]).raw;
  const account = {
    ...dummy,
    performance: [{ period: "ONE_YEAR", unit: "%", relative: 5, absoluteSek: null }],
  };
  const data = project([account, account], { transactions: historyRows(raw, ids) });
  const review = (limit: number, offset: number) => {
    const v = portfolioQuery(data, "portfolio_transactions", { limit, offset, account: "K1" });
    assert.ok("review" in v && v.review);
    return v.review;
  };
  assert.deepEqual(review(1, 2), review(100, 0));
  assert.deepEqual(review(1, 0), {
    basis: "filtered_rows",
    amountSek: 293,
    dividendSek: 100,
    withholdingTaxSek: -15,
    dividendNetSek: null,
    saleAmountSek: 210,
    saleCommissionSek: 5,
    separateCommissionSek: -2,
    reportedSaleResultSek: 70,
    feeIncluded: null,
    calculatedSaleResultSek: null,
  });
  const compare = (end = to, start = from) => {
    const result = portfolioQuery(data, "portfolio_compare", {
      period: "ONE_YEAR",
      indexBook: "7",
      indexAt: Date.now(),
      indexChangePct: 1,
      bankDates: { from: start, to: end },
      indexDates: { from: start, to },
    });
    assert.ok("differenceReview" in result && result.differenceReview);
    assert.ok(result.differenceReview.every((v) => v.confirmedCause === null));
    return result.differenceReview.map((v) => v.evidence?.signals ?? null);
  };
  assert.deepEqual(compare(), [["dividends", "fees", "tax"], ["cash_flows"]]);
  assert.deepEqual(compare("2024-01-02"), [null, null]);
  assert.deepEqual(compare(to, "2023-01-01"), [null, null]);
  assert.deepEqual(compare(to, "2024-02-01"), [null, null]);
});
test("H13 H14 · saknade belopp och annan valuta förblir okända", () => {
  const data = project([dummy], {
    transactions: historyRows(
      reply({ from, to }, [
        { ...tx("A", from), amount: { unit: "EUR", value: 100 } },
        { ...tx("B", from), type: "SELL" },
      ]).raw,
      ids,
    ),
  });
  const t = portfolioQuery(data, "portfolio_transactions", {});
  assert.ok("review" in t && t.review);
  for (const key of [
    "dividendSek",
    "withholdingTaxSek",
    "reportedSaleResultSek",
    "saleCommissionSek",
    "amountSek",
  ] as const)
    assert.equal(t.review[key], null);
});
