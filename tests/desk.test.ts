import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Desk } from "../src/desk.ts";
import { Journal } from "../src/journal.ts";
import { demo, demoLimits } from "../src/demo.ts";
import { allocation, day, parseOrder, type Mode } from "../src/domain.ts";

const draft = { book: "1001", side: "buy", quantity: 2, limitSek: "248,50" };
function create(mode: Mode = "manual", j = new Journal()) {
  let time = Date.parse("2026-01-02T13:00:00Z");
  const clock = () => time;
  const broker = demo(j, clock);
  const desk = new Desk(broker, j, mode, structuredClone(demoLimits), clock);
  return { desk, broker, j, advance: (ms: number) => (time += ms) };
}
test("Läsläge och strikt format", async () => {
  const { desk } = create("read");
  await assert.rejects(desk.preview(draft), /läsläge/);
  assert.equal(parseOrder(draft).priceOre, 24850);
  for (const limitSek of ["", "-2", "0", "0.001", "1e2", 50])
    assert.throws(() => parseOrder({ ...draft, limitSek }));
  for (const quantity of [0, 0.5, -1, NaN]) assert.throws(() => parseOrder({ ...draft, quantity }));
  assert.throws(() => parseOrder({ ...draft, mode: "auto" }));
});
test("Förslag och kö påverkar varken pengar eller innehav. Godkännande bokför bara en gång", async () => {
  const { desk, broker } = create();
  const t = await desk.preview(draft);
  assert.equal(t.valueOre, 49700);
  assert.equal((await desk.submit(t.id)).state, "pending");
  assert.equal(desk.status().usedOre, 0);
  assert.equal((await broker.portfolio()).cashOre, 2400000);
  assert.equal((await desk.decide(t.id, true)).state, "simulated");
  assert.equal((await desk.submit(t.id)).state, "simulated");
  await assert.rejects(desk.decide(t.id, true));
  assert.equal((await broker.portfolio()).cashOre, 2350300);
  assert.equal((await broker.portfolio()).holdings[0]?.quantity, 122);
  await assert.rejects(desk.preview(draft), /likadan/);
});
test("Avslag, paus och utgångna förslag stoppar nya försök", async () => {
  const { desk, advance } = create();
  const t = await desk.preview(draft);
  await desk.submit(t.id);
  await desk.decide(t.id, false);
  assert.equal((await desk.submit(t.id)).state, "declined");
  const q = await desk.preview(draft);
  advance(120_000);
  assert.equal((await desk.submit(q.id)).state, "expired");
  const p = await desk.preview(draft);
  desk.pause();
  assert.equal((await desk.submit(p.id)).state, "expired");
  await assert.rejects(desk.preview(draft), /pausad/);
});
test("Färska kurser, riktning, valuta och ordergränser kontrolleras på serversidan", async () => {
  const { desk, broker } = create();
  for (const part of [{ book: "9999" }, { limitSek: "225" }, { quantity: 21 }]) {
    await assert.rejects(desk.preview({ ...draft, ...part }));
  }
  const q = await broker.quote("1001");
  for (const part of [
    { at: q.at - 120001 },
    { at: q.at + 1 },
    { book: "1002" },
    { currency: "USD" },
    { type: "FUND" },
    { buyable: false },
    { last: 0 },
  ]) {
    broker.quote = async () => ({ ...q, ...part });
    await assert.rejects(desk.preview(draft));
  }
  desk.limits.sides = ["sell"];
  await assert.rejects(desk.preview(draft), /riktningen/);
});
test("Gränser för kassa, blankning och total dagsomsättning", async () => {
  const { desk } = create("auto");
  desk.limits.maxOrderSek = 100_000;
  await assert.rejects(desk.preview({ ...draft, quantity: 101 }), /kontanter/);
  await assert.rejects(desk.preview({ ...draft, side: "sell", quantity: 121 }), /aktieinnehav/);
  desk.limits.maxDaySek = 500;
  const a = await desk.preview(draft);
  const b = await desk.preview({ ...draft, quantity: 1, side: "sell" });
  await desk.submit(a.id);
  await assert.rejects(desk.submit(b.id), /Dagsgränsen/);
});
test("Kontroller körs på nytt efter godkännande. Stopp mitt i ett anrop respekteras", async () => {
  const { desk, broker, j } = create();
  const t = await desk.preview(draft);
  await desk.submit(t.id);
  const quote = broker.quote;
  broker.quote = async (book) => ({ ...(await quote(book)), last: 100 });
  await assert.rejects(desk.decide(t.id, true), /avviker/);
  broker.quote = async (book) => {
    desk.pause();
    return quote(book);
  };
  await assert.rejects(desk.decide(t.id, true), /pausad/);
  assert.equal(j.fills().length, 0);
});
test("Samtidiga anrop och tappat banksvar ger högst ett skickat anrop", async () => {
  const { desk, broker } = create("auto");
  let calls = 0;
  broker.send = async () => {
    calls++;
    throw Error("timeout");
  };
  const t = await desk.preview(draft);
  await Promise.allSettled([desk.submit(t.id), desk.submit(t.id)]);
  assert.equal((await desk.submit(t.id)).state, "unknown");
  assert.equal(calls, 1);
  assert.equal(desk.status().usedOre, 49700);
  await assert.rejects(desk.preview(draft), /Oklart/);
});
test("Omstart efter avbrott bevarar reservationen och stoppar fortsatt handel", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-"));
  try {
    const path = join(dir, "test.sqlite");
    const { desk, j } = create("auto", new Journal(path));
    const a = await desk.preview(draft);
    const b = await desk.preview(draft);
    j.set(a, "sending");
    j.close();
    const reopened = new Journal(path);
    assert.equal(reopened.get(a.id).state, "unknown");
    assert.equal(reopened.used(a.date), 49700);
    assert.equal(reopened.get(b.id).state, "expired");
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("Svensk handelsdag och grupper som summerar hela innehavet", async () => {
  assert.equal(day(Date.parse("2026-06-01T22:00Z")), "2026-06-02");
  const { broker } = create();
  const p = await broker.portfolio();
  const result = allocation(p.holdings, "region");
  assert.equal(
    result.groups.reduce((n, g) => n + g.valueOre, 0),
    result.totalOre,
  );
  assert.equal(result.groups[0]?.label, "Norden");
});
test("En försäljning frigör kassa, ändrar innehavet och registreras som transaktion", async () => {
  const { desk, broker } = create("auto");
  const t = await desk.preview({ ...draft, side: "sell" });
  const r = await desk.submit(t.id);
  assert.equal(r.state, "simulated");
  const p = await broker.portfolio();
  assert.equal(p.cashOre, 2449700);
  assert.equal(p.holdings[0]?.quantity, 118);
  const { rows } = await broker.transactions(t.date, t.date);
  assert.equal(rows[0]?.id, t.id);
  assert.equal(rows[0]?.amountOre, 49700);
});
test("Orderförslag kan inte flyttas över midnatt svensk tid", async () => {
  const { desk, advance } = create("auto");
  advance(10 * 3600000 - 10_000);
  const t = await desk.preview(draft);
  advance(15_000);
  assert.equal((await desk.submit(t.id)).state, "expired");
});
test("Markering efter avstämning bevarar förbrukat belopp", async () => {
  const { desk, broker, j } = create("auto");
  broker.send = async () => {
    throw Error("timeout");
  };
  const t = await desk.preview(draft);
  const unknown = await desk.submit(t.id);
  j.set(unknown, "reviewed");
  assert.equal(desk.status().uncertain, false);
  assert.equal(desk.status().usedOre, 49700);
  assert.equal((await desk.submit(t.id)).state, "reviewed");
});
