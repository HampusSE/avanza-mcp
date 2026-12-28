import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { cpSync, mkdirSync, mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { companies, startTime } from "../src/opening.ts";
import { join } from "node:path";
import { root } from "../src/local.ts";

test("Marknadsservern kan inte skicka order eller starta en återkallad bevakning", async (t) => {
  const dir = mkdtempSync(join(root, ".test-market-"));
  const client = new Client({ name: "marknadstest", version: "1" });
  t.after(async () => {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  });
  cpSync(join(root, "src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "public"));
  cpSync(join(root, "public", "market.html"), join(dir, "public", "market.html"));
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(dir, "src", "market.ts")],
      stderr: "pipe",
    }),
  );
  const { tools } = await client.listTools();
  assert.equal(client.getServerVersion()?.name, "avanza-market");
  assert.equal(client.getServerVersion()?.version, "0.10.0");
  assert.ok(
    tools.find((t) => t.name === "stock_financials")?.inputSchema.properties?.includePeriodCoverage,
  );
  assert.ok(tools.every((t) => t.outputSchema));
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "fund_lookthrough",
    "instrument_details",
    "instrument_search",
    "opening_status",
    "paper_replay",
    "stock_analysis",
    "stock_chart",
    "stock_compare",
    "stock_depth",
    "stock_dividends",
    "stock_events",
    "stock_financials",
    "stock_history",
    "stock_insiders",
    "stock_nav",
    "stock_news",
    "stock_owners",
    "stock_quote",
    "stock_reports",
    "stock_research",
    "stock_screen",
    "stock_search",
    "watch_group_preview",
    "watch_group_start",
    "watch_group_status",
    "watch_group_stop",
    "watch_preview",
    "watch_start",
    "watch_status",
    "watch_stop",
  ]);
  const call = async (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: args });
  const day = "2026-12-28";
  assert.ok(
    tools.find((t) => t.name === "stock_financials")?.inputSchema.properties?.metricsByPeriod,
  );
  assert.ok((await call("opening_status", { day: "../" })).isError);
  const opening = async () => (await call("opening_status", { day })).structuredContent;
  assert.deepEqual(await opening(), { day, paper: true, state: "saknas" });
  const folder = join(dir, ".local", "opening-" + day);
  mkdirSync(folder, { recursive: true });
  const wallet = {
    net: null,
    cash: 10000,
    unclosed: [],
    fees: 0,
    slippage: 0,
    halfSpreads: 0,
    maxSampledDrawdownKr: null,
    fills: [],
  };
  const summary = {
    start: startTime(day),
    end: startTime(day) + 1800000,
    completed: false,
    complete: false,
    active: wallet,
    passive: wallet,
    cashNet: 0,
    coverage: companies.map(({ book }) => ({ book, quotes: 0, signalsChecked: 0 })),
  };
  writeFileSync(join(folder, "result.json"), JSON.stringify({ ...summary, html: "privat sökväg" }));
  const result = (await opening()) as Record<string, unknown>;
  assert.equal(result?.state, "avbruten");
  assert.equal(result?.html, undefined);
  assert.equal(result?.complete, false);
  const spec = { book: "1234", minutes: 30, mode: "paper", capitalSek: 5000, login: "public" };
  for (const extra of [
    { mode: "live" },
    { minutes: 121 },
    { book: "../other" },
    { mode: "observe" },
    { url: "https://invalid.example" },
  ]) {
    assert.ok((await call("watch_preview", { ...spec, ...extra })).isError);
  }
  const plan = (await call("watch_preview", spec)).structuredContent as { id: string };
  const id = plan.id;
  const state = async (name: string) =>
    ((await call(name, { id })).structuredContent as { state: string }).state;
  assert.equal(await state("watch_status"), "preview");
  assert.equal(await state("watch_stop"), "stopped");
  assert.equal(await state("watch_start"), "stopped");
  assert.equal(await state("watch_start"), "stopped");
  assert.equal(existsSync(join(dir, ".local", "market", id + ".run")), false);
  const group = await call("watch_group_preview", { books: ["121", "122"], minutes: 2 });
  const ids = (group.structuredContent as { items: { id: string }[] }).items.map((s) => s.id);
  assert.equal(ids.length, 2);
  const states = (await call("watch_group_status", { ids })).structuredContent as {
    items: { id: string; state: string }[];
  };
  assert.deepEqual(
    states.items.map((s) => s.id),
    ids,
  );
  assert.ok(states.items.every((s) => s.state === "preview"));
  await call("watch_group_stop", { ids });
  const resultGroup = (await call("watch_group_start", { ids })).structuredContent as {
    items: { state: string }[];
  };
  assert.ok(resultGroup.items.every((item) => item.state === "stopped"));
  assert.ok((await call("watch_group_start", { ids: [id] })).isError);
  assert.ok((await call("stock_financials", { book: "5247" })).isError);
  assert.ok((await call("stock_compare", { books: ["1", "1"] })).isError);
  assert.ok((await call("fund_lookthrough", { funds: [{ book: "1", weightPct: 101 }] })).isError);
  assert.ok((await call("instrument_details", { type: "FUND", book: "-1" })).isError);
});
