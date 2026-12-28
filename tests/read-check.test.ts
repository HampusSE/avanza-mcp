import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { ReadFailure } from "../src/read-check.ts";
import type { BrowserContext, Page } from "playwright-core";
import {
  checkPortfolio,
  collect,
  loginPage,
  origin,
  readPath,
  readTools,
  selectedPortfolio,
  snapshot,
} from "../src/read-check.ts";
import { avanza, overviewPath, positionsPath } from "../src/avanza.ts";

const first = { id: "1234567", type: "ISK", owner: true, balance: { unit: "SEK", value: 208.55 } };
const other = { ...first, id: "9999999", owner: false };
const accounts = { accounts: [first, other] };
test("Ett enda konto visas utan sifferfråga även när ägaruppgiften saknas", async () => {
  const absent = { ...first, owner: undefined };
  const api = snapshot({ accounts: [absent, other] }, positions);
  const result = await checkPortfolio(api, async () => {
    throw Error("Inget val behövs");
  });
  assert.equal(result.holdings.length, 1);
  assert.equal(result.account, "ISK · …4567");
  assert.throws(() => avanza(api, absent), /eget konto/);
});
test("Vid flera konton väljer användaren en rad. Nekade konton kan aldrig väljas.", async () => {
  const candidates = [first, { ...first, id: "3456789", owner: null }, other];
  const api = snapshot({ accounts: candidates }, positions);
  const result = await checkPortfolio(api, async (rows) => {
    assert.deepEqual(
      rows.map((a) => a.id),
      ["1234567", "3456789"],
    );
    return rows[1]!;
  });
  assert.equal(result.account, "ISK · …6789");
  assert.deepEqual(result.holdings, []);
  await assert.rejects(
    checkPortfolio(api, async () => other),
    /kontoval/,
  );
});
test("Tom lista och uttryckligt nej spärrar åtkomst", async () => {
  const denied = { ...first, isOwner: false };
  for (const rows of [[], [other], [denied]]) {
    const api = snapshot({ accounts: rows }, positions);
    await assert.rejects(
      checkPortfolio(api, async () => first),
      { code: rows.length ? 45 : 44 },
    );
  }
});
const positions = {
  withOrderbook: [first, other].map((a, i) => ({
    account: { id: a.id },
    instrument: { name: i ? "Privat" : "Exempel", type: "STOCK", orderbook: { id: "1001" } },
    volume: { value: 3 },
    value: { unit: "SEK", value: 718.2 },
  })),
};

test("Ett tomt konto med negativ kassa skiljs från okända kontokopplingar", async () => {
  const cash = { ...first, balance: { value: -1.73, unit: "SEK" } };
  const otherAccount = { ...first, id: "1238888" };
  const choose = async () => cash;
  const empty = await selectedPortfolio(
    snapshot({ accounts: [cash] }, { withOrderbook: [] }),
    choose,
  );
  assert.equal(empty.cashOre, -173);
  assert.deepEqual(empty.holdings, []);
  const fund = { ...positions.withOrderbook[0], account: { id: Number(otherAccount.id) } };
  const onlyFund = { withOrderbook: [], withoutOrderbook: [fund] };
  await assert.rejects(selectedPortfolio(snapshot({ accounts: [cash] }, onlyFund), choose), {
    code: 46,
  });
  const one = await selectedPortfolio(
    snapshot({ accounts: [cash, otherAccount] }, onlyFund),
    async (options, counts) => {
      assert.equal(counts.get(otherAccount.id), 1);
      assert.equal(counts.has(cash.id), false);
      return options[0]!;
    },
  );
  assert.equal(one.holdings.length, 0);
});
test("Bara två kända lässvar från Avanzas exakta webbplats godtas", () => {
  for (const path of [overviewPath, positionsPath]) {
    const url = origin + path;
    assert.equal(readPath("GET", url + "?lang=sv", 200), path);
    for (const bad of [
      url + "/annat",
      url.replace("https:", "http:"),
      url.replace(".se/", ".se.example.org/"),
      origin + "/_api/authentication/sessions/totp",
      origin + "/_api/trading/rest/orders",
    ]) {
      assert.equal(readPath("GET", bad, 200), undefined);
    }
    assert.equal(readPath("GET", url, 401), undefined);
    assert.equal(readPath("POST", url, 200), undefined);
  }
});
test("Det lokala testet går genom MCP med valt konto utan att öppna någon port", async () => {
  const api = snapshot(accounts, positions);
  assert.deepEqual(readTools, ["status", "account", "holdings"]);
  const result = await checkPortfolio(api, async (options) => {
    assert.equal(options.length, 1);
    return options[0]!;
  });
  assert.deepEqual(result, {
    account: "ISK · …4567",
    cashOre: 20855,
    holdingsOre: 71820,
    holdings: [{ name: "Exempel", quantity: 3, valueOre: 71820 }],
  });
  await assert.rejects(
    checkPortfolio(snapshot(accounts, {}), async (list) => list[0]!),
    /Positionssvaret/,
  );
});
test("Testets bankadapter saknar möjlighet att skicka anrop för order eller transaktioner", async () => {
  const api = snapshot(accounts, positions);
  await assert.rejects(api(overviewPath, {}), /spärrat/);
  const broker = avanza(api, first);
  await assert.rejects(
    broker.send({ book: "1001", quantity: 1, side: "buy", priceOre: 100 }, "2026-01-02"),
    /spärrat/,
  );
  await assert.rejects(broker.transactions("2026-01-01", "2026-01-02"), /spärrat/);
});
test("Fliken läser aldrig innehållet i inloggningssvar och slutar lyssna direkt efter de två svaren", async () => {
  const events = new EventEmitter();
  let reads = 0;
  const frame = {};
  const page = Object.assign(events, {
    url: () => loginPage,
    mainFrame: () => frame,
    async goto(url: string) {
      assert.equal(url, loginPage);
      for (const [path, data] of [
        ["/_api/authentication/sessions", {}],
        [overviewPath, accounts],
        [positionsPath, positions],
      ] as const) {
        events.emit("response", {
          request: () => ({ method: () => "GET" }),
          status: () => 200,
          url: () => origin + path,
          frame: () => frame,
          json: async () => {
            reads++;
            return data;
          },
        });
      }
    },
  });
  const api = await collect(page as unknown as Page, 1000);
  assert.equal(reads, 2);
  assert.equal(events.listenerCount("response"), 0);
  assert.equal(events.listenerCount("close"), 0);
  assert.equal(await api(overviewPath), accounts);
});
test("En ny flik måste höra till samma bankfönster, ligga hos Avanza och vara en huvudram", async () => {
  const context = new EventEmitter();
  const reads: string[] = [];
  function answer(name: string, path: string, site = origin, owner = context, subframe = false) {
    const frame = {
      page: (): object => ({ mainFrame: () => (subframe ? {} : frame), context: () => owner }),
      url: () => site + "/sida",
    };
    context.emit("response", {
      request: () => ({ method: () => "GET" }),
      status: () => 200,
      url: () => origin + path,
      frame: () => frame,
      json: async () => {
        reads.push(name);
        return path === overviewPath ? accounts : positions;
      },
    });
  }
  const page = Object.assign(new EventEmitter(), {
    url: () => loginPage,
    context: () => context,
    getByRole: () => ({ first: () => ({ waitFor: async () => new Promise(() => {}) }) }),
    async goto() {
      answer("annan webbplats", positionsPath, "https://www.avanza.se.invalid");
      answer("annan session", positionsPath, origin, new EventEmitter());
      answer("underram", positionsPath, origin, context, true);
      answer("konton", overviewPath);
      answer("innehav", positionsPath);
    },
  });
  await collect(page as unknown as Page, 1000, undefined, context as unknown as BrowserContext);
  assert.deepEqual(reads, ["konton", "innehav"]);
  assert.equal(context.listenerCount("response"), 0);
});
test("Saknade svar stoppar testet och lämnar ingen lyssnare kvar", async () => {
  const page = Object.assign(new EventEmitter(), { url: () => loginPage, goto: async () => {} });
  await assert.rejects(collect(page as unknown as Page, 20), /Inga av de två/);
  assert.equal(page.listenerCount("response"), 0);
});
test("Felkoden visar vilket fält som inte kan läsas utan att avslöja värdet", async () => {
  const invalid = snapshot({ accounts: [{ ...first, id: "hemligt" }] }, positions);
  await assert.rejects(
    checkPortfolio(invalid, async (list) => list[0]!),
    (e) => e instanceof ReadFailure && e.code === 34 && !e.message.includes("hemligt"),
  );
  const invalidHolding = snapshot(accounts, {
    withOrderbook: [{ ...positions.withOrderbook[0], volume: null }],
  });
  await assert.rejects(
    checkPortfolio(invalidHolding, async (list) => list[0]!),
    (e) => e instanceof ReadFailure && e.code === 43,
  );
});
test("Ett saknat innehavssvar går att skilja från ett saknat kontosvar", async () => {
  for (const path of [overviewPath, positionsPath]) {
    const frame = {};
    const page = Object.assign(new EventEmitter(), {
      url: () => loginPage,
      mainFrame: () => frame,
      goto: async () => {
        page.emit("response", {
          request: () => ({ method: () => "GET" }),
          status: () => 200,
          url: () => origin + path,
          frame: () => frame,
          json: async () => ({}),
        });
      },
    });
    const log: string[] = [];
    await assert.rejects(
      collect(page as unknown as Page, 20, (_, waitingFor) => log.push(waitingFor ?? "done")),
      (e) => e instanceof ReadFailure && e.code === (path === overviewPath ? 24 : 23),
    );
    assert.deepEqual(log, [path === overviewPath ? "holdings" : "overview"]);
  }
});
