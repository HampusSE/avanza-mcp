import test from "node:test";
import assert from "node:assert/strict";
import { historyRows, listRows, portfolioQuery, project } from "../src/portfolio.ts";
import { selectedPortfolios, selectedPortfolio, snapshot } from "../src/read-check.ts";
import { ReadSession, duration } from "../src/access.ts";

const money = (value: number) => ({ unit: "SEK", value });
const a = {
  id: "8888888",
  type: "ISK",
  owner: true,
  balance: money(1),
  totalValue: money(21),
  performance: { ONE_YEAR: { absolute: money(2), relative: { value: 10, unit: "%" } } },
};
const b = { ...a, id: "7777777" };
const h = {
  account: { id: a.id },
  instrument: { name: "Exempel", type: "STOCK", orderbook: { id: "1001", flagCode: "SE" } },
  volume: { value: 2 },
  value: money(20),
  averageAcquiredPrice: money(8),
  acquiredValue: money(16),
};
const other = { ...h, account: { id: b.id } };
const api = (rows: unknown[], accounts = [a, b]) => snapshot({ accounts }, { withOrderbook: rows });
test("Samma aktie tillåts på två konton. Dubblett inom ett konto eller oklar kontokoppling spärras.", async () => {
  const both = await selectedPortfolios(api([h, other]), async (options) => options);
  assert.equal(both.length, 2);
  await assert.rejects(
    selectedPortfolio(api([h, h]), async (x) => x[0]!),
    { code: 47 },
  );
  await assert.rejects(
    selectedPortfolio(api([h, other], [a]), async (x) => x[0]!),
    { code: 46 },
  );
  await assert.rejects(
    selectedPortfolios(api([h]), async (x) => [x[0]!, x[0]!]),
    /kontoval/,
  );
  await assert.rejects(
    selectedPortfolio(api([h], [a, a]), async (x) => x[0]!),
    { code: 48 },
  );
});
test("Alias, offentliga instrument och sammanräkning av värden i hela ören", async () => {
  const selected = await selectedPortfolios(api([h, other]), async (accounts) => accounts);
  const data = project(selected.map((v) => v.portfolio));
  assert.doesNotMatch(JSON.stringify(data), /8888888|7777777|ISK/);
  assert.equal(data.accounts[0]?.differenceSek, 0);
  assert.equal(data.positions[0]?.book, "1001");
  assert.equal(data.positions[0]?.averageCostSek, 8);
  assert.equal(data.positions[0]?.costCheck, "equal_to_ore");
  assert.equal(data.positions[0]?.unrealizedSek, 4);
  assert.deepEqual(portfolioQuery(data, "portfolio_overview", {}), {
    cashSek: 2,
    accountCount: 2,
    positionCount: 2,
    holdingsSek: 40,
    totalSek: 42,
    unrealizedSek: 8,
  });
  assert.deepEqual(portfolioQuery(data, "portfolio_positions", { account: "K2" }), {
    rows: [data.positions[1]],
    total: 1,
    nextOffset: null,
  });
  assert.deepEqual(portfolioQuery(data, "portfolio_allocation", { by: "sector" }), {
    by: "sector",
    totalSek: 40,
    groups: [{ label: "Okänd", ids: ["K1-P1", "K2-P1"], valueSek: 40, percent: 100 }],
  });
  assert.match(JSON.stringify(portfolioQuery(data, "portfolio_risk", {})), /"largestPct":100/);
  assert.match(
    JSON.stringify(
      portfolioQuery(data, "portfolio_compare", {
        period: "ONE_YEAR",
        indexBook: "123",
        indexChangePct: 8,
        indexAt: Date.now(),
      }),
    ),
    /"differencePercentagePoints":2/,
  );
  assert.throws(() => portfolioQuery(data, "portfolio_positions", { account: "K3" }));
  const s = new ReadSession();
  s.share(
    selected.map((v) => v.portfolio),
    1000,
    1000,
  );
  assert.equal(s.read("status", 1000).projection, undefined);
  assert.equal(s.read("portfolio", 1000).totalSek, 42);
  assert.equal(s.read("projection", 1000 + duration).projection, undefined);
});
test("P05 · Avrundat GAV och annan valuta ersätter aldrig anskaffningsvärdet", async () => {
  const check = async (row: unknown) => {
    const selected = await selectedPortfolios(api([row], [a]), async (accounts) => accounts);
    return project(selected.map((v) => v.portfolio)).positions[0]!;
  };
  const different = await check({ ...h, averageAcquiredPrice: money(8.02) });
  assert.equal(different.costCheck, "different");
  assert.equal(different.unrealizedSek, 4);
  assert.equal(
    (await check({ ...h, averageAcquiredPrice: { value: 8, unit: "USD" } })).costCheck,
    "missing_average",
  );
  assert.equal((await check({ ...h, acquiredValue: null })).costCheck, "missing_cost");
});
test("Indexjämförelsen skalar inte om okända enheter eller saknade resultat", () => {
  const data = project(
    [
      ["%", 5],
      ["percentage", 0],
      ["percentage", 0.05],
      ["percentage", null],
      ["unknown", 0],
    ].map(([unit, relative]) => ({
      account: "lokalt",
      cashOre: 0,
      availableOre: null,
      holdings: [],
      performance: [
        {
          period: "ONE_YEAR",
          absoluteSek: null,
          relative: relative as number | null,
          unit: unit as string,
        },
      ],
    })),
  );
  const out = portfolioQuery(data, "portfolio_compare", {
    period: "ONE_YEAR",
    indexBook: "123",
    indexChangePct: 1,
    indexAt: Date.now(),
  });
  assert.ok("comparison" in out && out.comparison);
  assert.equal(out.differenceReview[0]?.status, "unexplained");
  assert.ok(out.differenceReview[0]?.checks.includes("tax"));
  assert.ok(out.differenceReview.every((v) => v.confirmedCause === null));
  assert.equal(out.differenceReview[2]?.status, "insufficient_data");
  assert.deepEqual(
    out.comparison.map((c) => c.differencePercentagePoints),
    [4, -1, null, null, null],
  );
  assert.deepEqual(
    out.comparison.map((c) => c.comparisonStatus),
    ["calculated", "calculated", "unverified_scale", "missing_return", "unverified_scale"],
  );
});
test("Okänd kostnad får inte förvandlas till vinst. Samma namn kan avse två aktier.", async () => {
  const second = {
    ...h,
    acquiredValue: { value: 6, unit: "USD" },
    instrument: { ...h.instrument, orderbook: { id: "1002" } },
  };
  const data = project([await selectedPortfolio(api([h, second]), async (x) => x[0]!)]);
  assert.equal(data.positions[1]?.unrealizedSek, null);
  assert.equal(data.positions[1]?.book, "1002");
  assert.match(
    JSON.stringify(portfolioQuery(data, "portfolio_overview", {})),
    /"unrealizedSek":null/,
  );
});
test("Extra vyer tar bort nekade konton, avbrutna poster, listnamn, fritext och interna id", () => {
  const tx = {
    id: "privat-id",
    account: a,
    description: "privat text",
    type: "DIVIDEND",
    amount: money(10),
    tradeDate: "2026-03-01",
  };
  const transactions = historyRows(
    {
      transactions: [tx, { ...tx, account: b }, { ...tx, id: "annat-id", cancelled: true }],
      transactionsAfterFiltering: 1001,
    },
    [a.id],
  );
  assert.equal(transactions.rows.length, 1);
  assert.equal(transactions.possiblyTruncated, true);
  assert.throws(() => historyRows({ transactions: [tx, tx] }, [a.id]));
  const watchlists = listRows([
    { name: "privat", watchListId: "hemlig", orderbookIds: [123, "123", "456"] },
  ]);
  assert.deepEqual(watchlists, [{ id: "L1", books: ["123", "456"] }]);
  const v = project([{ account: "lokalt", cashOre: 0, availableOre: null, holdings: [] }], {
    watchlists,
    transactions,
  });
  assert.doesNotMatch(JSON.stringify(v), /privat|hemlig|lokalt|8888888|7777777/);
  const dividends = portfolioQuery(v, "portfolio_dividends", {});
  assert.match(JSON.stringify(dividends), /"observedDividendSek":10/);
  assert.throws(() =>
    portfolioQuery(v, "portfolio_transactions", { from: "2026-01-02", to: "2026-01-01" }),
  );
});
test("A04 A05 A08 · blandade perioder och okända konton ger inga lånade bekräftelser", () => {
  const base = { account: "demo", cashOre: 100, availableOre: null, holdings: [] };
  const point = (period: string, relative: number | null, unit = "percentage") => ({
    period,
    relative,
    unit,
    absoluteSek: null,
  });
  const performance = [
    point("ONE_WEEK", null),
    point("ONE_MONTH", 0),
    point("THREE_MONTHS", 1, "%"),
    point("THIS_YEAR", 1, "unknown"),
    point("ONE_YEAR", 0.3),
    point("ONE_YEAR", 0.1),
    point("THREE_YEARS", 0.6),
  ];
  const data = project([{ ...base, performance }, base], { scaleProbe: "insufficient_points" });
  const quality = (account: string) => {
    const v = portfolioQuery(data, "portfolio_quality", { account });
    assert.ok("scalePeriods" in v);
    return v;
  };
  assert.deepEqual(
    quality("K1").scalePeriods?.map((c) => c.result),
    ["missing", "zero", "explicit", "unusable", "duplicate", "not_visible", "missing"],
  );
  assert.equal(quality("K2").scalePeriods, null);
  assert.equal(quality("K2").scaleInputs, null);
});
test("P05 · avrunda en gång efter exakt decimalprodukt utan att ersätta bokförd kostnad", async () => {
  const check = async (price: number, volume: number, cost: number) => {
    const p = await selectedPortfolio(
      api(
        [
          {
            ...h,
            volume: { value: volume },
            averageAcquiredPrice: money(price),
            acquiredValue: money(cost),
          },
        ],
        [a],
      ),
      async (options) => options[0]!,
    );
    return project([p]).positions[0]!;
  };
  assert.equal((await check(1.005, 1, 1.01)).costCheck, "equal_to_ore");
  assert.equal((await check(10.05, 0.1, 1.01)).costCheck, "equal_to_ore");
  assert.equal((await check(1e-6, 1e6, 1)).costCheck, "equal_to_ore");
  const exact = await check(1.005, 1, 1);
  assert.equal(exact.costCheck, "different");
  assert.equal(exact.unrealizedSek, 19);
});
