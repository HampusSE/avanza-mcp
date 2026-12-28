import assert from "node:assert/strict";
import test from "node:test";
import { loadQuote, marketPage, newChrome, stockUrl } from "../src/stock.ts";
import { compactQuote } from "../src/quote.ts";
test(
  "Kursverktyget läser rätt aktie i Chrome när graf och nyckeltal saknas",
  { timeout: 30000 },
  async (t) => {
    const b = await newChrome();
    t.after(() => b.close());
    const p = await marketPage(b);
    await p.context().setOffline(true);
    const replies: Record<string, unknown> = {
      "/_api/stock-guide/5678/quote": { last: 400, timeOfLast: Date.now() },
      "/_api/stock-guide/1234": {
        orderbookId: "1234",
        instrumentType: "STOCK",
        name: "Exempel",
        listing: { currency: "SEK", tickerSymbol: "EX", marketPlaceName: "Testbörs" },
      },
      "/_api/stock-guide/1234/quote": { last: 90, timeOfLast: Date.now(), isRealTime: false },
      "/_api/stock-guide/1234/marketplace": { marketOpen: true, currentStatus: "OPEN" },
    };
    await p.route("**/*", (route) => {
      const url = route.request().url();
      if (url === stockUrl("1234"))
        return route.fulfill({
          contentType: "text/html",
          body:
            '<button data-e2e="accept-necessary-cookies">OK</button><script>for(const url of ' +
            JSON.stringify(Object.keys(replies)) +
            ")fetch(url)</script>",
        });
      const data = replies[new URL(url).pathname];
      return data ? route.fulfill({ json: data }) : route.abort();
    });
    const s = await loadQuote(p, "1234");
    assert.equal(s.bars.length, 0);
    const r = compactQuote(s, "1234");
    assert.equal(r.quote.last, 90);
    assert.equal(r.freshness, "unverified");
  },
);
