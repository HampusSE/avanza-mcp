import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createMcpServer } from "./server.ts";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { sessionPath, sessionSchema } from "./local.ts";
import { check } from "./domain.ts";

const { values } = parseArgs({ options: { live: { type: "boolean", default: false } } });
function load() {
  try {
    const s = sessionSchema.parse(JSON.parse(readFileSync(sessionPath(values.live), "utf8")));
    check(s.environment === (values.live ? "live" : "demo"), "Fel miljö.");
    return s;
  } catch {
    console.error("Starta först den lokala panelen i samma miljö. Anslut sedan MCP-klienten igen.");
    process.exit(1);
  }
}
const session = load();
serveStdio(() =>
  createMcpServer(session, async (name, args) => {
    try {
      const response = await fetch("http://127.0.0.1:" + session.port + "/tool", {
        method: "POST",
        headers: { authorization: "Bearer " + session.key, "content-type": "application/json" },
        body: JSON.stringify({ name, args }),
        redirect: "error",
        signal: AbortSignal.timeout(45_000),
      });
      const result = (await response.json()) as Record<string, unknown>;
      return { isError: !response.ok, result };
    } catch {
      return {
        isError: true,
        result: {
          error:
            "Panelen svarar inte. Kontrollera journalen innan du gör något mer. Efter omstart måste klienten anslutas igen.",
        },
      };
    }
  }),
);
