import test from "node:test";
import assert from "node:assert/strict";
import { avanza, connection, login, type Connection } from "../src/avanza.ts";
import { Journal } from "../src/journal.ts";
import { Desk } from "../src/desk.ts";
import { demoLimits } from "../src/demo.ts";

const amount = { value: 12000, unit: "SEK" };
const account = {
  id: "1234567",
  owner: true,
  type: "ISK",
  balance: amount,
  buyingPowerWithoutCredit: amount,
};
const stock = {
  orderbookId: "1001",
  type: "STOCK",
  tradable: "BUYABLE_AND_SELLABLE",
  listing: { currency: "SEK" },
  name: "Test AB",
  marketPlace: { marketOpen: true, currentStatus: "OPEN" },
  quote: { last: 12.34, timeOfLast: Date.now(), isRealTime: true },
};
const draft = { book: "1001", side: "buy", quantity: 2, limitSek: "12.34" };
test("En ny bankorder mellan förslag och godkännande blockerar överlappande handel", async () => {
  let open = false;
  const b = avanza(async (path) => {
    if (open && path.endsWith("orders"))
      return { orders: [{ accountId: account.id, orderId: 12, orderbookId: "1001" }] };
    return mock(path);
  }, account);
  const desk = new Desk(b, new Journal(), "manual", { ...demoLimits, feeReserveSek: 1 });
  const ticket = await desk.preview(draft);
  await desk.submit(ticket.id);
  open = true;
  await assert.rejects(desk.decide(ticket.id, true), /Öppen order/);
  assert.equal(desk.status().usedOre, 0);
});
test("Inget nytt nätverksförsök när banken nekar ordern", async () => {
  let calls = 0;
  const api = connection(async () => {
    calls++;
    return new Response("internt meddelande", { status: 401 });
  });
  const b = avanza(api, account);
  await assert.rejects(
    b.send({ book: "1001", quantity: 1, side: "sell", priceOre: 1200 }, "2026-03-01"),
    /nekade anropet/,
  );
  assert.equal(calls, 1);
});
const mock: Connection = async (path) => {
  const who = [account, { ...account, id: "9876543" }];
  if (path.endsWith("categorizedAccounts")) return { accounts: who };
  if (path.endsWith("positions"))
    return {
      withOrderbook: who.map((a) => ({
        account: a,
        instrument: { name: "Test AB", type: "STOCK", orderbook: { id: "1001", flagCode: "SE" } },
        volume: { value: 5 },
        value: amount,
      })),
    };
  if (path.includes("transactions"))
    return {
      transactions: who.map((a) => ({
        account: a,
        id: "1",
        tradeDate: "2026-03-04",
        type: "BUY",
        amount,
      })),
    };
  if (path.endsWith("orders"))
    return { orders: who.map((a) => ({ accountId: a.id, orderId: 123, orderbookId: "1002" })) };
  if (path.endsWith("market-etf/1001"))
    return { ...stock, quote: { ...stock.quote, timeOfLast: Date.now() } };
  if (path.endsWith("filtered-search"))
    return { hits: [{ title: "Test AB", orderBookId: 1001, type: "STOCK" }] };
  throw Error("Oväntat anrop");
};
test("Inloggning använder engångskod och håller kakor och token i minnet", async () => {
  let n = 0;
  const api = connection(async (url, init) => {
    assert.equal(new URL(String(url)).origin, "https://www.avanza.se");
    assert.equal(init?.redirect, "error");
    n++;
    if (n === 1)
      return Response.json(
        { twoFactorLogin: { method: "TOTP" } },
        { headers: { "set-cookie": "login=fixture; Path=/; Secure" } },
      );
    if (n === 2) {
      assert.equal(new Headers(init?.headers).get("cookie"), "login=fixture");
      assert.deepEqual(JSON.parse(String(init?.body)), { method: "TOTP", totpCode: "123456" });
      return Response.json({}, { headers: { "X-SecurityToken": "fixture" } });
    }
    assert.equal(new Headers(init?.headers).get("X-SecurityToken"), "fixture");
    return Response.json({ accounts: [account, { ...account, id: "9876543", owner: false }] });
  });
  assert.equal((await login(api, "dummy", "test", async () => "123456")).length, 1);
  assert.equal(n, 3);
});
test("Visar bara valt konto och använder orderboks-id för branschkartan", async () => {
  const b = avanza(mock, account, { "1001": "Industri" });
  const p = await b.portfolio();
  assert.equal(p.holdings.length, 1);
  assert.equal(p.holdings[0]?.sector, "Industri");
  assert.ok(!JSON.stringify(p).includes(account.id));
  assert.equal((await b.transactions("2026-03-01", "2026-03-05")).rows.length, 1);
  assert.equal((await b.orders()).length, 1);
  assert.deepEqual(await b.search("Test"), [{ book: "1001", name: "Test AB" }]);
});
test("Motstridiga eller saknade id i öppna order stoppar förslaget", async () => {
  for (const extra of [
    { account: { id: "9876543" } },
    { orderbook: { id: "1001" } },
    { orderbookId: null },
    { orderbookId: " " },
  ]) {
    const b = avanza(
      async (path, body) =>
        path.endsWith("/orders")
          ? { orders: [{ accountId: account.id, orderbookId: "1002", orderId: 1, ...extra }] }
          : mock(path, body),
      account,
    );
    const desk = new Desk(b, new Journal(), "manual", { ...demoLimits, feeReserveSek: 1 });
    await assert.rejects(desk.preview(draft), /Oklart .*id på öppen order/);
  }
  const dup = avanza(async () => ({ accounts: [account, { ...account, owner: false }] }), account);
  await assert.rejects(dup.portfolio(), /Dubbla konto-id/);
});
test("Avanzas orderformat och positiv kvittens, avslag och tvetydiga svar", async () => {
  for (const [response, state] of [
    [{ orderRequestStatus: "SUCCESS", orderId: 4321 }, "submitted"],
    [{ orderRequestStatus: "SUCCESS", orderId: "4321" }, "submitted"],
    [{ orderRequestStatus: "SUCCESS", orderId: " " }, "unknown"],
    [{ orderRequestStatus: "SUCCESS", orderId: 0 }, "unknown"],
    [{ orderRequestStatus: "ERROR", orderId: "4321" }, "unknown"],
    [{ orderRequestStatus: "ERROR" }, "rejected"],
    [{ orderRequestStatus: "SUCCESS" }, "unknown"],
    [{ orderRequestStatus: "WAIT" }, "unknown"],
    [null, "unknown"],
  ] as const) {
    const calls: object[] = [];
    const b = avanza(async (path, body) => {
      if (path.endsWith("/order/new")) {
        calls.push(body!);
        if (!response) throw Error("timeout");
        return response;
      }
      return mock(path, body);
    }, account);
    const desk = new Desk(b, new Journal(), "manual", { ...demoLimits, feeReserveSek: 1 });
    const t = await desk.preview(draft);
    await desk.submit(t.id);
    assert.deepEqual(calls, []);
    const receipt = await desk.decide(t.id, true);
    assert.equal(receipt.state, state);
    assert.deepEqual(calls, [
      {
        accountId: account.id,
        orderbookId: "1001",
        side: "BUY",
        condition: "NORMAL",
        price: 12.34,
        validUntil: t.date,
        volume: 2,
      },
    ]);
  }
});
test("Okänd handelsstatus, ETF och saknat kreditfritt saldo blockerar köp", async () => {
  for (const delta of [{ type: "ETF" }, { tradable: "NOT_BUYABLE" }, { orderbookId: "1002" }, {}]) {
    const b = avanza(async (path) => {
      if (!Object.keys(delta).length && path.endsWith("categorizedAccounts"))
        return { accounts: [{ ...account, buyingPowerWithoutCredit: null }] };
      return path.endsWith("1001") ? { ...stock, ...delta } : mock(path);
    }, account);
    await assert.rejects(
      new Desk(b, new Journal(), "auto", { ...demoLimits, feeReserveSek: 1 }).preview(draft),
    );
  }
});

test("Bankläget kräver öppen handel, färsk realtid och utrymme för avgifter även vid beslut", async () => {
  for (const change of [
    { marketPlace: undefined },
    { marketPlace: { marketOpen: false, currentStatus: "CLOSED" } },
    { quote: { ...stock.quote, isRealTime: false } },
    { quote: { ...stock.quote, timeOfLast: Date.now() - 31000 } },
  ]) {
    let changed = false,
      sends = 0;
    const b = avanza(async (path, body) => {
      if (path.endsWith("order/new")) sends++;
      if (changed && path.endsWith("1001")) return { ...stock, ...change };
      return mock(path, body);
    }, account);
    const j = new Journal();
    try {
      const desk = new Desk(b, j, "manual", { ...demoLimits, feeReserveSek: 1 });
      const id = (await desk.preview(draft)).id;
      await desk.submit(id);
      changed = true;
      await assert.rejects(desk.decide(id, true), /realtid|30 sekunder/);
      assert.equal(sends, 0);
    } finally {
      j.close();
    }
  }
  const j = new Journal();
  try {
    const b = avanza(mock, account);
    await assert.rejects(new Desk(b, j, "auto", demoLimits).preview(draft), /Avgiftsreserv/);
    await assert.rejects(
      new Desk(b, j, "manual", { ...demoLimits, feeReserveSek: 12000 }).preview(draft),
      /kontanter/,
    );
  } finally {
    j.close();
  }
});
