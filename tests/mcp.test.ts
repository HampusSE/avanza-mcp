import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, cpSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Desk } from "../src/desk.ts";
import { demo, demoLimits } from "../src/demo.ts";
import { Journal } from "../src/journal.ts";
import { endpoint } from "../src/http.ts";
import { root } from "../src/local.ts";

for (const mode of ["read", "manual", "auto"] as const) {
  test("MCP via stdio, separat panel och behörigheter i " + mode, async (t) => {
    const temp = mkdtempSync(join(root, ".test-"));
    const j = new Journal();
    const app = endpoint();
    const desk = new Desk(demo(j), j, mode, demoLimits);
    const client = new Client({ name: "testklient", version: "1" });
    t.after(async () => {
      await client.close();
      app.server.close();
      j.close();
      rmSync(temp, { recursive: true, force: true });
    });
    app.attach(desk);
    app.server.listen(0, "127.0.0.1");
    await once(app.server, "listening");
    const address = app.server.address();
    assert.ok(address && typeof address !== "string");
    const port = address.port;
    cpSync(join(root, "src"), join(temp, "src"), { recursive: true });
    mkdirSync(join(temp, ".local"));
    writeFileSync(
      join(temp, ".local", "demo.json"),
      JSON.stringify({ environment: "demo", mode, port, key: app.agent }),
    );
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(temp, "src", "mcp.ts")],
        stderr: "pipe",
      }),
    );
    const list = (await client.listTools()).tools.map((t) => t.name);
    assert.equal(list.length, mode === "read" ? 9 : 11);
    assert.equal(list.includes("submit_order"), mode !== "read");
    assert.equal(list.includes("approve"), false);
    async function call(name: string, args: Record<string, unknown> = {}) {
      const response = await client.callTool({ name, arguments: args });
      assert.ok(!response.isError, JSON.stringify(response.content));
      const data = response.structuredContent as {
        environment: string;
        result: Record<string, unknown>;
      };
      assert.equal(data.environment, "demo");
      return data.result;
    }
    function post(path: string, key: string, data: object, origin?: string) {
      return fetch("http://127.0.0.1:" + port + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + key,
          ...(origin ? { origin } : {}),
        },
        body: JSON.stringify(data),
      });
    }
    assert.equal((await post("/decision", app.agent, {})).status, 403);
    assert.equal((await post("/view", app.admin, {}, "https://example.org")).status, 403);
    assert.equal((await post("/view", "", {})).status, 403);
    assert.equal((await post("/tool", app.agent, { name: "approve", args: {} })).status, 400);
    assert.equal((await post("/view", app.admin, {})).status, 200);
    assert.equal((await call("status")).mode, mode);
    assert.equal((await call("account")).cashOre, 2400000);
    assert.equal((await call("allocation", { by: "region" })).totalOre, 8602400);
    await call("search_stocks", { query: "Fjäll" });
    await call("transactions", { from: "2000-01-01", to: "2099-12-31" });
    assert.equal((await call("quote", { book: "1001" })).last, 248.5);
    const draft = { book: "1001", quantity: 2, limitSek: "248.50", side: "buy" };
    if (mode === "read") {
      assert.equal(
        (await post("/tool", app.agent, { name: "preview_order", args: draft })).status,
        400,
      );
      return;
    }
    const { id } = await call("preview_order", draft);
    const receipt = await call("submit_order", { id });
    if (mode === "manual") {
      assert.equal(receipt.state, "pending");
      assert.equal(j.fills().length, 0);
      assert.equal((await post("/decision", app.admin, { id, approve: true })).status, 200);
    }
    assert.equal((await call("order_status", { id })).state, "simulated");
    await call("submit_order", { id });
    assert.equal(j.fills().length, 1);
    assert.equal((await call("account")).cashOre, 2350300);
  });
}
