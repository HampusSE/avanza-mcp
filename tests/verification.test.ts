import test from "node:test";
import assert from "node:assert/strict";
import { historyWindows, returnScale } from "../src/verification.ts";
import { historyRows, listRows, portfolioQuery, project } from "../src/portfolio.ts";
import { EventEmitter } from "node:events";
import type { BrowserContext } from "playwright-core";
import { observeLists } from "../src/extra-views.ts";
import { bankOrigin } from "../src/bank-navigation.ts";

test("B09 Dubbletter tas bara bort inom varje lista och ordningen bevaras", () => {
  assert.deepEqual(listRows([{ orderbookIds: [3, "3", 7] }, { orderbookIds: [3] }]), [
    { id: "L1", books: ["3", "7"] },
    { id: "L2", books: ["3"] },
  ]);
  assert.deepEqual(listRows([]), []);
  assert.deepEqual(listRows([{ orderbookIds: [] }]), [{ id: "L1", books: [] }]);
  assert.throws(() => listRows([{ name: "privat" }]));
});

test("B07 Långsam tolkning får inte ersätta en nyare lista eller återställa en avslutad delning", async () => {
  const events = new EventEmitter();
  const frame = {
    url: () => bankOrigin,
    page: () => ({ context: () => events, mainFrame: () => frame }),
  };
  const watch = observeLists(events as unknown as BrowserContext);
  const send = (json: Promise<unknown>, resourceType = "fetch") => {
    const url = () => bankOrigin + "/_api/watchlist/watchlist";
    events.emit("response", {
      url,
      frame: () => frame,
      status: () => 200,
      headers: () => ({ "content-type": "application/json" }),
      json: () => json,
      request: () => ({
        frame: () => frame,
        method: () => "GET",
        url,
        resourceType: () => resourceType,
      }),
    });
  };
  const first = Promise.withResolvers<unknown>();
  const last = Promise.withResolvers<unknown>();
  send(first.promise);
  send(Promise.resolve([{ orderbookIds: ["222"] }]));
  send(Promise.resolve([{ orderbookIds: ["333"] }]), "image");
  await Promise.resolve();
  first.resolve([{ orderbookIds: ["111"] }]);
  await Promise.resolve();
  assert.deepEqual(watch.current(), [{ id: "L1", books: ["222"] }]);
  send(last.promise);
  watch.stop();
  last.resolve([{ orderbookIds: ["444"] }]);
  await Promise.resolve();
  assert.equal(watch.current(), undefined);
  assert.equal(events.listenerCount("response"), 0);
});

test("A02–A03 Skilj kvot och procent utan att dra slutsatser av noll eller okänd enhet", () => {
  for (const [raw, text, expected] of [
    [0.0123, "1,23 %", "ratio"],
    [1.23, "1,23 %", "percent"],
    [-0.012302, "−1,23 %", "ratio"],
    [-1.23, "-1.23%", "percent"],
    [0, "0,00 %", "ambiguous"],
    [0.00001, "0,00 %", "ambiguous"],
    [0.0123, "1,22 %", "mismatch"],
    [0.0123, "1,23", "unknown"],
    [null, "1,23 %", "unknown"],
    [Infinity, "1,23 %", "unknown"],
  ] as const)
    assert.equal(returnScale(raw, "percentage", text), expected);
  assert.equal(returnScale(0.0123, "annan", "1,23 %"), "unknown");
});

test("H01 och H04 Datumplanen är begränsad och täcker skottdag och sommartidsbyte utan luckor", () => {
  assert.deepEqual(historyWindows("2024-02-28", "2024-03-01", 2, 2), [
    { from: "2024-02-28", to: "2024-02-29" },
    { from: "2024-03-01", to: "2024-03-01" },
  ]);
  assert.deepEqual(historyWindows("2026-03-28", "2026-04-01", 3, 2), [
    { from: "2026-03-28", to: "2026-03-30" },
    { from: "2026-03-31", to: "2026-04-01" },
  ]);
  assert.equal(historyWindows("2026-10-24", "2026-10-26", 1, 3).length, 3);
  assert.throws(() => historyWindows("2025-02-29", "2025-03-01", 1, 2));
  assert.throws(() => historyWindows("2026-03-01", "2026-02-28", 1, 2));
  assert.throws(() => historyWindows("2026-01-01", "2026-01-02", 1, 1));
  assert.throws(() => historyWindows("2026-01-01", "2026-01-02", 0, 2));
  assert.throws(() => historyWindows("2026-01-01", "2026-01-02", 1, 13));
});

const tx = { id: "privat", account: { id: "101" }, type: "DIVIDEND", date: "2024-02-29" };
test("H07 En trasig rad på ett bortvalt konto ignoreras medan oklar tillhörighet stoppas", () => {
  const read = (other: unknown) => historyRows({ transactions: [tx, other] }, ["101"]);
  assert.equal(read({ account: { id: "102" }, type: null }).rows.length, 1);
  assert.throws(() => read({ account: { id: "101" }, type: null }));
  assert.throws(() => read({ type: null }));
});

test("H06 Tre lokala sidor ger samma källintervall och aldrig bevis på fullständig historik", () => {
  const range = { from: "2024-02-01", to: "2024-02-29" };
  const items = Array.from({ length: 245 }, (_, id) => ({ ...tx, id }));
  const transactions = historyRows(
    { transactions: items, transactionsFilter: { dateRange: range } },
    ["101"],
  );
  const data = project([{ account: "lokalt", cashOre: 0, availableOre: null, holdings: [] }], {
    transactions,
  });
  const read = (input: unknown) => {
    const v = portfolioQuery(data, "portfolio_transactions", input);
    assert.ok("withinSourceRange" in v && v.range);
    return v;
  };
  const ids = new Set<string>();
  for (const [offset, next] of [
    [0, 100],
    [100, 200],
    [200, null],
  ] as const) {
    const page = read({ ...range, offset, limit: 100 });
    assert.equal(page.nextOffset, next);
    assert.deepEqual(page.range, range);
    assert.deepEqual(page.requestedRange, range);
    assert.equal(page.withinSourceRange, true);
    assert.equal(page.complete, false);
    for (const entry of page.rows) ids.add(entry.id);
  }
  assert.equal(ids.size, 245);
  assert.equal(read({ ...range, from: "2024-01-30" }).withinSourceRange, false);
  assert.equal(read({ from: range.from }).withinSourceRange, null);
  assert.equal(
    historyRows(
      { transactions: [], transactionsFilter: { dateRange: { from: range.to, to: range.from } } },
      [],
    ).range,
    null,
  );
});
test("B03 B04 · ett senare avslag får inte ersättas av en långsam tidigare tolkning", async () => {
  const events = new EventEmitter();
  const frame = {
    url: () => bankOrigin,
    page: () => ({ context: () => events, mainFrame: () => frame }),
  };
  const watch = observeLists(events as unknown as BrowserContext);
  const pending = Promise.withResolvers<unknown>();
  let reads = 0;
  const url = () => bankOrigin + "/_api/watchlist/watchlist";
  const send = (status: number, mime = "application/json") =>
    events.emit("response", {
      url,
      frame: () => frame,
      status: () => status,
      headers: () => ({ "content-type": mime }),
      json: () => {
        reads++;
        return pending.promise;
      },
      request: () => ({
        url,
        frame: () => frame,
        method: () => "GET",
        resourceType: () => "fetch",
      }),
    });
  send(200, "text/html");
  assert.equal(watch.observation().rejected, "format");
  send(200);
  send(403);
  pending.resolve([{ orderbookIds: ["17"] }]);
  await watch.settle();
  assert.equal(reads, 1);
  assert.equal(watch.observation().result, "denied");
  assert.equal(watch.observation().first, null);
  assert.equal(watch.current(), undefined);
  watch.stop();
});
