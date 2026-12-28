import test from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { ReadSession, duration, publish, requestRead } from "../src/access.ts";
import { root } from "../src/local.ts";

test("Vid fel finns bara en felkod kvar och sessionen kan stängas", () => {
  const session = new ReadSession();
  session.share(p, Date.now());
  session.fail(30);
  assert.deepEqual(session.read("portfolio"), { mode: "read", state: "failed", code: 30 });
  assert.throws(() => session.share(p, Date.now()));
  session.read("disconnect");
  session.fail(31);
  assert.equal(session.read("status").state, "disconnected");
});

const p = {
  account: "ISK · …2345",
  cashOre: 10051,
  availableOre: 10000,
  holdings: [
    {
      book: "87654321",
      name: "Exempel AB",
      type: "STOCK",
      country: "SE",
      sector: "",
      quantity: 2,
      valueOre: 20670,
    },
  ],
};

test("Lika innehavsnamn kan spåras till rätt vald rad utan bankens id", () => {
  const session = new ReadSession();
  session.share([p, { ...p, account: "Annat konto" }], Date.now());
  const data = session.read("portfolio");
  assert.equal(data.totalSek, 614.42);
  assert.deepEqual(
    (data.holdings as { id: string }[]).map((h) => h.id),
    ["K1-P1", "K2-P1"],
  );
  assert.doesNotMatch(JSON.stringify(data), /2345|87654321|ISK|Annat konto/);
});

test("Ingen kontoinformation i status, inget konto-id i portföljen, automatisk utgång", () => {
  const session = new ReadSession();
  assert.equal(session.read("portfolio").state, "pending");
  const now = 1000;
  session.share(p, now, now);
  assert.throws(() => session.share(p, now, now));
  const status = session.read("status", now + 1);
  assert.equal(status.holdings, undefined);
  assert.equal(status.cashSek, undefined);
  const data = session.read("portfolio", now + duration - 1);
  assert.equal(data.totalSek, 307.21);
  assert.equal(data.cashSek, 100.51);
  assert.doesNotMatch(JSON.stringify(data), /2345|87654321|ISK/);
  assert.deepEqual(session.read("portfolio", now + duration), {
    mode: "read",
    state: "disconnected",
  });
  assert.equal(session.read("portfolio", now).holdings, undefined);
});

test("S08 En sen portfölj kan inte återöppna en avbruten delning", async () => {
  for (const step of ["consent", "bank", "overview", "holdings", "account", "extras"] as const) {
    const session = new ReadSession();
    session.waitFor(step);
    const pending = Promise.resolve().then(() => session.share(p, 1000, 1001));
    session.read("disconnect");
    await assert.rejects(pending, /inte längre aktiv/);
    session.fail(30);
    for (const action of ["status", "portfolio", "projection"] as const)
      assert.deepEqual(session.read(action), { mode: "read", state: "disconnected" });
  }
});

test("S09 Långsamma tillval förlänger inte delningen och bakåtflyttad klocka rensar den", () => {
  const session = new ReadSession();
  const start = 2000;
  assert.throws(() => session.share(p, start, start + duration));
  session.share(p, start, start + duration - 1);
  assert.equal(
    session.read("status", start + duration - 1).expires,
    new Date(start + duration).toISOString(),
  );
  assert.equal(session.read("projection", start + duration).projection, undefined);
  const other = new ReadSession();
  other.share(p, start, start);
  assert.deepEqual(other.read("portfolio", start - 1), { mode: "read", state: "disconnected" });
  assert.equal(other.read("projection", start).projection, undefined);
});

test(
  "S10 Privat kanal stannar i en MCP-process och byter inte automatiskt till manuell delning",
  { timeout: 15000 },
  async (t) => {
    const dir = mkdtempSync(join(root, ".test-codex-"));
    const clients = [
      new Client({ name: "A", version: "1" }),
      new Client({ name: "B", version: "1" }),
    ] as const;
    const [a, b] = clients;
    let close: (() => void) | undefined;
    t.after(async () => {
      close?.();
      await Promise.all(clients.map((client) => client.close()));
      rmSync(dir, { recursive: true, force: true });
    });
    cpSync(join(root, "src"), join(dir, "src"), { recursive: true });
    // Ersätt enbart testkopians delningsfönster. Öppna aldrig Chrome eller en riktig kanal.
    writeFileSync(
      join(dir, "src", "share.ts"),
      `
    import { ReadSession, privateChannel, publish } from "./access.ts";
    import {appendFileSync} from "node:fs";
    appendFileSync(new URL("../starts",import.meta.url),"1");
    const shared = new ReadSession();
    shared.share({account:"lokalt",cashOre:100,availableOre:null,holdings:[]},Date.now());
    const done = Promise.withResolvers();
    const end = await publish(shared, done.resolve, privateChannel(process.env.AVANZA_READ_CHANNEL), 0);
    const limit = setTimeout(done.resolve,10000);
    await done.promise;
    clearTimeout(limit);
    end();
  `,
    );
    for (const client of clients)
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [join(dir, "src", "codex.ts")],
          stderr: "pipe",
        }),
      );
    const call = async (client: Client, name: string) => {
      const result = await client.callTool({ name, arguments: {} });
      return {
        isError: result.isError,
        structuredContent: result.structuredContent as Record<string, unknown> | undefined,
      };
    };
    const simultaneous = await Promise.all([
      call(a, "connect"),
      call(a, "connect"),
      call(a, "connect"),
    ]);
    assert.ok(simultaneous.every((r) => r.structuredContent?.state === "shared"));
    assert.equal(readFileSync(join(dir, "starts"), "utf8"), "1");
    assert.equal((await call(a, "portfolio")).structuredContent?.cashSek, 1);
    assert.equal((await call(b, "status")).structuredContent?.state, "disconnected");
    assert.equal((await call(b, "portfolio")).isError, true);
    assert.equal((await call(a, "disconnect")).structuredContent?.state, "disconnected");
    const manual = new ReadSession();
    manual.share(p, Date.now());
    close = await publish(manual, () => {}, join(dir, ".local", "codex-read.json"), 0);
    // En process som redan valt privat kanal byter aldrig tyst till manuell delning.
    assert.equal((await call(a, "portfolio")).isError, true);
    assert.equal((await call(b, "portfolio")).structuredContent?.cashSek, 100.51);
  },
);

test("Codex läser bara ett godkänt konto över stdio, även när klienten startar före BankID", async (t) => {
  const dir = mkdtempSync(join(root, ".test-codex-"));
  const file = join(dir, ".local", "codex-read.json");
  const session = new ReadSession();
  const client = new Client({ name: "testklient", version: "1" });
  let close: (() => void) | undefined;
  t.after(async () => {
    await client.close();
    close?.();
    rmSync(dir, { recursive: true, force: true });
  });
  cpSync(join(root, "src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, ".local"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(dir, "src", "codex.ts")],
    stderr: "pipe",
  });
  let errors = "";
  transport.stderr?.on("data", (chunk) => {
    errors += String(chunk);
  });
  await client.connect(transport);
  assert.equal(client.getServerVersion()?.name, "avanza-read");
  assert.equal(client.getServerVersion()?.version, "0.10.0");
  const { tools } = await client.listTools();
  const fields = tools.find((t) => t.name === "portfolio_quality")?.outputSchema?.properties;
  assert.ok(fields && typeof fields === "object" && "watchlistProbe" in fields);
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "accounts",
    "connect",
    "disconnect",
    "portfolio",
    "portfolio_allocation",
    "portfolio_compare",
    "portfolio_dividends",
    "portfolio_overview",
    "portfolio_performance",
    "portfolio_positions",
    "portfolio_quality",
    "portfolio_risk",
    "portfolio_transactions",
    "status",
    "watchlists",
  ]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return {
      isError: r.isError,
      structuredContent: r.structuredContent as Record<string, unknown> | undefined,
    };
  };
  assert.equal((await call("status")).structuredContent?.state, "disconnected");
  assert.ok((await call("portfolio")).isError);
  const stopped = Promise.withResolvers<void>();
  close = await publish(session, stopped.resolve, file, 0);
  assert.equal((await call("connect")).structuredContent?.state, "pending");
  session.waitFor("holdings");
  assert.deepEqual((await call("status")).structuredContent, {
    mode: "read",
    state: "pending",
    waitingFor: "holdings",
  });
  assert.ok((await call("portfolio")).isError);
  const link = JSON.parse(readFileSync(file, "utf8"));
  const request = (path: string, key: string, origin?: string) =>
    fetch("http://127.0.0.1:" + link.port + path, {
      method: "POST",
      headers: { authorization: "Bearer " + key, ...(origin ? { origin } : {}) },
    });
  session.share(
    {
      ...p,
      performance: [{ period: "ONE_YEAR", relative: 0.03, unit: "percentage", absoluteSek: 5 }],
    },
    Date.now(),
  );
  assert.equal((await request("/portfolio", "bad")).status, 403);
  assert.equal((await request("/portfolio", link.key, "https://invalid.example")).status, 403);
  assert.equal((await request("/submit_order", link.key)).status, 403);
  assert.ok((await call("portfolio", { account: "other" })).isError);
  assert.equal((await call("portfolio")).structuredContent?.cashSek, 100.51);
  assert.equal((await call("portfolio_overview")).structuredContent?.totalSek, 307.21);
  const quality = (await call("portfolio_quality")).structuredContent;
  assert.equal(quality?.history, "not_requested");
  assert.equal(quality?.watchlistsError, null);
  assert.equal(quality?.watchlistProbe, null);
  const projection = session.read("projection").projection as Record<string, unknown>;
  projection.watchlistProbe = { unexpected: "privat-id?token=fiktivt" };
  const rejected = await client.callTool({ name: "portfolio_quality", arguments: {} });
  assert.equal(rejected.isError, true);
  assert.doesNotMatch(JSON.stringify(rejected), /privat-id|token|fiktivt|unexpected/);
  delete projection.watchlistProbe;
  for (const marker of [
    "privat-id",
    "fiktivt namn",
    "https://invalid.example/?token=test",
    "fritext123",
  ]) {
    projection.listObservation = { surface: marker, result: "accepted", first: "initial" };
    const error = await client.callTool({ name: "portfolio_quality", arguments: {} });
    assert.equal(error.isError, true);
    assert.equal(JSON.stringify(error).includes(marker), false);
    delete projection.listObservation;
  }
  const invalid = await client.callTool({
    name: "portfolio_transactions",
    arguments: { account: "K999999", limit: 999 },
  });
  assert.equal(invalid.isError, true);
  assert.doesNotMatch(JSON.stringify(invalid), /K999999|87654321/);
  const comparison = await call("portfolio_compare", {
    period: "ONE_YEAR",
    indexBook: "123",
    indexChangePct: 5,
    indexAt: Date.now(),
  });
  assert.deepEqual(comparison.structuredContent?.comparison, [
    {
      account: "K1",
      unit: "percentage",
      returnPct: null,
      comparisonStatus: "unverified_scale",
      differencePercentagePoints: null,
    },
  ]);
  assert.ok((await call("portfolio_transactions")).isError);
  assert.ok((await call("portfolio_positions", { account: "K2" })).isError);
  assert.doesNotMatch(JSON.stringify((await call("accounts")).structuredContent), /2345|ISK/);
  assert.equal((await call("status")).structuredContent?.cashSek, undefined);
  const invalidFile = join(dir, "invalid.json");
  writeFileSync(invalidFile, JSON.stringify({ ...link, key: "0".repeat(64) }));
  assert.equal((await requestRead("disconnect", invalidFile)).state, "unreachable");
  assert.equal((await call("status")).structuredContent?.state, "shared");
  assert.equal((await call("disconnect")).structuredContent?.state, "disconnected");
  assert.equal(existsSync(file), false);
  assert.equal((await call("status")).structuredContent?.state, "disconnected");
  await stopped.promise;
  for (const name of names.filter((n) => !["status", "connect", "disconnect"].includes(n))) {
    const args =
      name === "portfolio_allocation"
        ? { by: "type" }
        : name === "portfolio_compare"
          ? { period: "ONE_YEAR", indexBook: "123", indexChangePct: 0, indexAt: 1 }
          : {};
    assert.ok((await call(name, args)).isError);
  }
  close();
  assert.equal(existsSync(file), false);
  assert.equal((await requestRead("portfolio", file)).state, "disconnected");
  assert.doesNotMatch(errors, /privat-id|token|fiktivt|unexpected|ISK|87654321|fritext123|K999999/);
});
