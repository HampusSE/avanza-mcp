import test from "node:test";
import assert from "node:assert/strict";
import { preview, receipt, checks } from "../src/check-portfolio.ts";
import { project } from "../src/portfolio.ts";
import { collectHistory, historyRows } from "../src/history.ts";
const account = { account: "Dolt namn", cashOre: 900, holdings: [], availableOre: null };
const range = { from: "2026-01-01", to: "2026-01-02" };
const items = Array.from({ length: 101 }, (_, i) => ({
  id: "hemlig" + i,
  date: range.from,
  type: "DIVIDEND",
  account: { id: "98765" },
  amount: { unit: "SEK", value: 423.15 },
}));
const source = {
  transactions: items,
  transactionsFilter: { dateRange: range },
  transactionsAfterFiltering: items.length,
};
test("B16 P16 · lokal förhandsvisning öppnar ingenting och kräver en entydig start", () => {
  assert.equal(preview([]).run, false);
  assert.equal(preview(["--views-only"]).run, false);
  assert.equal(preview(["--views-only", "--run"]).positionReads, 1);
  assert.equal(preview(["--run"]).run, true);
  for (const args of [
    ["--run", "--run"],
    ["--run", "--views-only"],
    ["okänd", "--run"],
  ])
    assert.throws(() => preview(args));
  assert.equal(new Set(checks).size, 14);
});
test("H03 H13 H14 H16 · kategorier för flera lokala sidor utan konto, belopp, datum eller instrument", async () => {
  const data = project([account], {
    transactions: historyRows(source, ["98765"]),
    watchlists: [{ id: "L1", books: ["737373"] }],
  });
  const r = receipt(data);
  assert.deepEqual(Object.keys(r).sort(), [...checks].sort());
  assert.equal(r.H13.totalsAgree, true);
  assert.equal(r.H14.hasSale, false);
  assert.equal(r.H16.sameSummary, true);
  assert.equal(r.H16.matchedWindowsAndRows, false);
  assert.equal(r.H16.complete, false);
  assert.doesNotMatch(JSON.stringify(r), /98765|737373|423|2026|hemlig|Dolt|101|L1|K1/);
  const transactions = await collectHistory(range, ["98765"], async () => ({ raw: source }));
  const sample = project([account], {
    transactions,
    historyProbe: {
      openedFilter: true,
      controls: "applied",
      response: "matched",
      matched: 1,
      displays: [
        { coverage: "table", sourceCount: "equal", selectedRows: "same_dates_and_amounts" },
      ],
    },
  });
  assert.equal(receipt(sample).H16.matchedWindowsAndRows, true);
  assert.equal(receipt(sample).H02?.changed, false);
  sample.historyProbe!.displays![0]!.coverage = "virtual";
  assert.equal(receipt(sample).H16.matchedWindowsAndRows, false);
});
test("B02 B11 B16 · ett godkänt prov får aldrig ensamt ge stabil status och fri text stoppas", () => {
  const data = project([account], {
    watchlistProbe: {
      view: "link",
      opened: true,
      requestSeen: true,
      responseSeen: true,
      responseType: "ok",
      responseAfterMs: 143,
      parsed: true,
      source: "view",
      visibleMembership: "same_visible_ids",
    },
  });
  assert.equal(receipt(data).B16, "one_observation");
  Object.assign(data.watchlistProbe!, { menuAction: "fel-hemligt" });
  assert.throws(() => receipt(data));
});
