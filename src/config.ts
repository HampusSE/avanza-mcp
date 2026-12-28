import { join } from "node:path";
import { parseArgs } from "node:util";
import { root } from "./local.ts";

const { values } = parseArgs({
  options: { live: { type: "boolean" }, bankid: { type: "boolean" }, market: { type: "boolean" } },
});
if ([values.bankid, values.live, values.market].filter(Boolean).length > 1) {
  console.error(
    "Välj ett läge. --market för analys, --bankid för portföljen eller --live för panelen.",
  );
  process.exit(1);
}
const name = values.market
  ? "avanza-market"
  : values.bankid
    ? "avanza-read"
    : values.live
      ? "avanza-live"
      : "avanza-demo";
const args = [
  join(root, "src", values.market ? "market.ts" : values.bankid ? "codex.ts" : "mcp.ts"),
  ...(values.live ? ["--live"] : []),
];
const command = ' "' + process.execPath + '" "' + args[0] + '"' + (values.live ? " --live" : "");
console.log("\nCodex\n");
console.log("codex mcp add " + name + " --" + command);
console.log("\nClaude Code\n");
console.log("claude mcp add --transport stdio " + name + " --" + command);
console.log("\nKlienter som använder mcpServers\n");
console.log(
  JSON.stringify({ mcpServers: { [name]: { command: process.execPath, args } } }, null, 2),
);
