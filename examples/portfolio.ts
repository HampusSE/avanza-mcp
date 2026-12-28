// En MCP-klient och ett nytt demokonto i samma process. Inga sessionsfiler eller bankanrop.
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { z } from "zod";
import { demo, demoLimits } from "../src/demo.ts";
import { Desk } from "../src/desk.ts";
import { Journal } from "../src/journal.ts";
import { createMcpServer } from "../src/server.ts";
import { invoke } from "../src/tools.ts";

export async function example() {
  const db = new Journal();
  const session = { environment: "demo", mode: "read" } as const;
  const desk = new Desk(demo(db), db, session.mode, demoLimits);
  const server = createMcpServer(
    session,
    async (name, args) => ({
      isError: false,
      result: { ...session, result: await invoke(desk, name, args) },
    }),
    ["account", "holdings"],
  );
  const client = new Client({ name: "avanza-example", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();

  async function read(name: "account" | "holdings") {
    const reply = await client.callTool({ name, arguments: {} });
    if (reply.isError) throw Error(name);
    return z
      .object({
        environment: z.literal("demo"),
        mode: z.literal("read"),
        result: z.unknown(),
      })
      .parse(reply.structuredContent).result;
  }

  try {
    await server.connect(a);
    await client.connect(b);
    const { cashOre, holdingsOre } = z
      .object({
        cashOre: z.int().nonnegative(),
        holdingsOre: z.int().positive(),
      })
      .parse(await read("account"));
    const { holdings } = z
      .object({
        holdings: z.array(z.object({ book: z.string(), name: z.string(), valueOre: z.int() })),
      })
      .parse(await read("holdings"));
    if (holdings.reduce((sum, h) => sum + h.valueOre, 0) !== holdingsOre)
      throw Error("Innehaven stämmer inte med kontot.");
    const stock = holdings.find((h) => h.book === "1001");
    if (!stock) throw Error("Fjällverk B saknas i demot.");
    return { ...stock, holdingsOre, cashOre, totalOre: holdingsOre + cashOre };
  } finally {
    await client.close();
    await server.close();
    db.close();
  }
}

if (import.meta.main) {
  const p = await example();
  const en = process.argv.includes("--en");
  const fmt = (n: number, d = 0) =>
    n
      .toLocaleString(en ? "en-US" : "sv-SE", {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      })
      .replaceAll("\u00a0", " ");
  const money = (ore: number) => fmt(ore / 100) + (en ? " SEK" : " kr");
  const share = (base: number) => fmt((100 * p.valueOre) / base, 1) + (en ? "%" : " %");
  console.log(p.name + " · " + money(p.valueOre));
  console.log(
    (en ? "Shares only" : "Bara aktier") +
      " · " +
      money(p.holdingsOre) +
      " · " +
      share(p.holdingsOre),
  );
  console.log(
    (en ? "Including cash" : "Med kassan") + " · " + money(p.totalOre) + " · " + share(p.totalOre),
  );
}
