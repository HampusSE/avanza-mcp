import test from "node:test";
import assert from "node:assert/strict";
import { listRows, parseLists, queryLists } from "../src/lists.ts";
import { portfolioQuery, project, historyRows, type Extras } from "../src/portfolio.ts";
const p = { account: "not_in_output", holdings: [], cashOre: 100, availableOre: null };
const a = { orderbookIds: [1, 2], name: "private_name" },
  b = { orderbookIds: [2, 3] };
test("S12 B08 B10 B13 Fel isoleras och olika läsutfall går att skilja åt", () => {
  const mixed = parseLists([
    a,
    { orderbookIds: ["?"] },
    b,
    { ...b, watchListItems: [{ orderbookId: 9 }] },
  ]);
  assert.deepEqual(mixed, {
    lists: [
      { id: "L1", books: ["1", "2"] },
      { id: "L3", books: ["2", "3"] },
    ],
    omitted: 2,
    conflicts: 1,
  });
  assert.throws(() => listRows([{ watchListItems: [{ orderbookId: 3 }] }]));
  assert.deepEqual(listRows([{ ...a, watchListItems: [{ orderbookId: 2 }, { orderbookId: 1 }] }]), [
    mixed.lists[0],
  ]);
  for (const [extra, status] of [
    [{}, "not_requested"],
    [{ watchlists: null, watchlistsError: "format" }, "unavailable"],
    [{ watchlists: [] }, "empty"],
    [{ watchlists: mixed.lists, listIssues: { omitted: 2, conflicts: 1 } }, "partial"],
    [{ watchlists: [{ id: "L1", books: [] }] }, "complete"],
  ] as [Extras, string][]) {
    const data = project([p], { ...extra, transactions: historyRows({ transactions: [] }, ["1"]) });
    const q = portfolioQuery(data, "portfolio_quality", {});
    assert.ok("listStatus" in q && q.listStatus === status);
    assert.match(JSON.stringify(portfolioQuery(data, "portfolio_overview", {})), /"totalSek":1/);
    assert.match(JSON.stringify(portfolioQuery(data, "portfolio_transactions", {})), /"total":0/);
    assert.doesNotMatch(JSON.stringify(data), /private_name|not_in_output/);
  }
});
test("B11 Synliga rader förblir ofullständiga i både kvalitet och verktygssvar", () => {
  const data = project([p], {
    watchlists: [{ id: "L1", books: ["17"] }],
    watchlistProbe: {
      view: "link",
      opened: true,
      requestSeen: false,
      responseSeen: false,
      responseType: null,
      responseAfterMs: null,
      parsed: false,
      source: "visible",
      visibleMembership: "partial",
    },
  });
  const quality = portfolioQuery(data, "portfolio_quality", {});
  assert.ok("listStatus" in quality && quality.listStatus === "partial");
  const result = portfolioQuery(data, "watchlists", {});
  assert.ok("partial" in result && result.partial && result.source === "visible");
});
test("B12 B14 B15 Jämför två listor och dela upp valda aktier utan att göra uppslag", () => {
  const lists = listRows([a, b, { orderbookIds: [4, 5, 6, 7, 8, 9, 10, 11] }]);
  const preview = Array.from({ length: 11 }, (_, n) => ({
    book: String(n + 1),
    type: ["FUND", "INDEX", "EXCHANGE_TRADED_FUND", "UNKNOWN"][n] ?? "STOCK",
  }));
  const result = queryLists(lists, { compare: ["L1", "L2"], preview });
  assert.deepEqual(result.overlap, {
    aliases: ["L1", "L2"],
    union: ["1", "2", "3"],
    common: ["2"],
    onlyFirst: ["1"],
    onlySecond: ["3"],
  });
  assert.deepEqual(result.preview?.stockGroups, [["5", "6", "7", "8", "9", "10"], ["11"]]);
  assert.deepEqual(result.preview?.other, preview.slice(0, 4));
  assert.equal(result.preview?.lookupPerformed, false);
  assert.equal(queryLists(lists, {}).preview, undefined);
  for (const args of [
    { compare: ["L1", "L1"] },
    { compare: ["L1", "L4"] },
    { preview: [{ book: "999" }] },
    { preview: [{ book: "1" }, { book: "1" }] },
  ])
    assert.throws(() => queryLists(lists, args));
});
