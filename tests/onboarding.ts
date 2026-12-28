import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";

import { chromium } from "playwright-core";
import { Desk } from "../src/desk.ts";
import { Journal } from "../src/journal.ts";
import { demo, demoLimits } from "../src/demo.ts";
import { endpoint } from "../src/http.ts";

test(
  "K01 · MCP-panelen låter användaren granska och bekräfta en fiktiv order",
  { timeout: 18000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const expected = "23503kr";
    const clock = () => Date.parse("2026-01-02T13:00:00Z");
    const journal = new Journal();
    const app = endpoint(),
      broker = demo(journal, clock);
    app.attach(new Desk(broker, journal, "manual", structuredClone(demoLimits), clock));
    app.server.listen(0, "127.0.0.1");
    await once(app.server, "listening");
    const address = app.server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    const panel = await browser.newPage();
    t.after(() => {
      app.server.close();
      app.server.closeAllConnections();
      journal.close();
    });
    await panel.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await panel.goto(origin + "/#" + app.admin);
    assert.equal(new URL(panel.url()).hash, "");
    await panel.getByRole("button", { name: "Skapa testorder" }).click();
    await panel.getByRole("button", { name: "Granska order" }).click();
    assert.match(await panel.locator("#question").innerText(), /497\s*kr/);
    await panel.getByRole("button", { name: "Godkänn testorder" }).click();
    await panel.waitForFunction(
      () => document.querySelector("#cash")?.textContent.replace(/\s/g, "") === "23503kr",
      undefined,
      { timeout: 3500 },
    );
    assert.equal((await panel.locator("#cash").innerText()).replace(/\s/g, ""), expected);
    assert.equal((await broker.portfolio()).holdings.find((h) => h.book === "1001")?.quantity, 122);
  },
);
