import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { root } from "../src/local.ts";

// Kör utan SDK-klient så att ett byte av klientens standardversion inte döljer regressioner.
for (const [file, count] of [
  ["market", 30],
  ["codex", 15],
] as const) {
  for (const version of ["2025-11-25", "2026-07-28"]) {
    test(file + " stöder MCP " + version + " över stdio", { timeout: 15000 }, async (t) => {
      const dir = mkdtempSync(join(root, ".test-codex-"));
      cpSync(join(root, "src"), join(dir, "src"), { recursive: true });
      cpSync(join(root, "public"), join(dir, "public"), { recursive: true });
      const server = spawn(process.execPath, [join(dir, "src", file + ".ts")], {
        windowsHide: true,
      });
      const lines = createInterface({ input: server.stdout });
      const replies = lines[Symbol.asyncIterator]();
      t.after(async () => {
        lines.close();
        server.stdin.end();
        if (server.exitCode === null && server.signalCode === null) {
          const exited = once(server, "exit");
          server.kill();
          await exited;
        }
        rmSync(dir, { recursive: true, force: true });
      });
      const send = (request: object) =>
        server.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...request }) + "\n");
      const ask = async (id: number, method: string, params: object) => {
        send({ id, method, params });
        const line = await replies.next();
        assert.equal(line.done, false);
        const reply = JSON.parse(line.value);
        assert.equal(reply.id, id);
        assert.equal(reply.error, undefined);
        return reply.result;
      };
      const modern = version === "2026-07-28";
      const params = modern
        ? {
            _meta: {
              "io.modelcontextprotocol/protocolVersion": version,
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          }
        : {};
      if (modern) {
        const info = await ask(1, "server/discover", params);
        assert.ok(info.supportedVersions.includes(version));
      } else {
        const info = await ask(1, "initialize", {
          protocolVersion: version,
          clientInfo: { name: "test", version: "1" },
          capabilities: {},
        });
        assert.equal(info.protocolVersion, version);
        send({ method: "notifications/initialized" });
      }
      const { tools } = await ask(2, "tools/list", params);
      assert.equal(
        tools.length,
        count,
        "Fel verktygsuppsättning. Kontrollera servern och starta om klienten före BankID.",
      );
      const docs = readFileSync(join(root, "docs", "verktyg.md"), "utf8");
      for (const tool of tools) {
        assert.ok(tool.outputSchema);
        assert.ok(docs.includes("`" + tool.name + "`"), "Saknas i verktyg.md " + tool.name);
        assert.doesNotMatch(tool.name, /order/);
      }
      send({
        id: 3,
        method: "tools/call",
        params: { ...params, name: "unknown_probe", arguments: {} },
      });
      const line = await replies.next();
      assert.equal(line.done, false);
      const rejected = JSON.parse(line.value);
      assert.equal(rejected.id, 3);
      assert.ok(rejected.error || rejected.result?.isError === true);
      assert.equal(rejected.result?.structuredContent, undefined);
      const spec =
        file === "codex"
          ? { name: "status", arguments: {} }
          : {
              name: "watch_preview",
              arguments: { book: "123", minutes: 1, login: "public", mode: "observe" },
            };
      const ok = await ask(4, "tools/call", { ...params, ...spec });
      assert.ok(!ok.isError);
      if (file === "codex") assert.equal(ok.structuredContent.state, "disconnected");
      else assert.equal(ok.structuredContent.spec.book, "123");
    });
  }
}
