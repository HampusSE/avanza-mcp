import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { join } from "node:path";
import { root } from "./local.ts";
import { check } from "./domain.ts";
import { tools, tradingTool } from "./tools.ts";

// Kör endast protokollförhandling och tools/list. Läs aldrig status på ett delat konto.
for (const [file, server, count, expected] of [
  [
    "market",
    "avanza-market",
    30,
    ["stock_quote", "stock_search", "stock_analysis", "stock_history", "watch_status"],
  ],
  [
    "codex",
    "avanza-read",
    15,
    ["connect", "status", "disconnect", "portfolio", "portfolio_quality"],
  ],
] as const) {
  const client = new Client({ name: "avanza-local-check", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(root, "src", file + ".ts")],
    cwd: root,
    stderr: "ignore",
  });
  try {
    await client.connect(transport);
    const version = client.getServerVersion();
    const { tools: list } = await client.listTools();
    const names = new Set(list.map((t) => t.name));
    check(version?.name === server && version.version === "0.10.0", "Oväntad server.");
    check(
      list.length === count && names.size === count && expected.every((t) => names.has(t)),
      "Verktyg saknas.",
    );
    check(
      list.every((t) => t.inputSchema && t.outputSchema && !/order/.test(t.name)),
      "Kontrollera behörigheterna.",
    );
    console.log(server + " · " + count + " verktyg · " + version.version + " · OK");
  } catch {
    console.error(
      server +
        " kunde inte verifieras. Kontrollera Node-versionen och kör npm ci --ignore-scripts i en ren projektmapp.",
    );
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}
const panel = Object.keys(tools) as Array<keyof typeof tools>;
console.log(
  "Separat session · " +
    panel.filter((n) => !tradingTool(n)).length +
    " läsverktyg, " +
    panel.filter(tradingTool).length +
    " orderverktyg kräver aktivering.",
);
console.log("Endast lokal kontroll. Chrome, bankkontakt och order har inte startats.");
