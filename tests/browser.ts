import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { localCheck } from "../src/check-portfolio.ts";
import { shareWindow } from "../src/share.ts";
import { observeLists, collectExtras, listSurface, listPageState } from "../src/extra-views.ts";
import { visibleDepth } from "../src/visible-depth.ts";
import { depthQuality } from "../src/research.ts";
import { visibleList } from "../src/visible-list.ts";
import { recheck } from "../src/recheck.ts";
import { visiblePositions } from "../src/visible-positions.ts";
import { listsView, listNavigation } from "../src/list-navigation.ts";
import { ReadSession } from "../src/access.ts";
import { visibleHistory } from "../src/visible-history.ts";
import { historyView } from "../src/history-view.ts";
import { visibleScale, chooseDates, scaleTableLayout } from "../src/automatic-views.ts";
import type { Extras } from "../src/portfolio.ts";
import { PublicPool } from "../src/public-data.ts";
test(
  "K07 K09 · Kö, avbrott och städning av samtidiga lokala flikar",
  // Första körningen omfattar även kallstart av Chrome på Windows.
  { timeout: 45000 },
  async (t) => {
    const group = new PublicPool();
    t.after(() => group.close());
    let active = 0,
      peak = 0;
    const both = Promise.withResolvers<void>();
    const pages: Page[] = [];
    const open = (i: number) =>
      group.use(async (page) => {
        pages.push(page);
        active++;
        peak = Math.max(peak, active);
        try {
          if (active === 2) both.resolve();
          await both.promise;
          if (i === 1) throw Error("fiktivt fel");
          return i;
        } finally {
          active--;
        }
      });
    const calls = await Promise.allSettled([open(1), open(2), open(3), open(4)]);
    assert.equal(peak, 2);
    assert.deepEqual(
      calls.map((r) => r.status),
      ["rejected", "fulfilled", "fulfilled", "fulfilled"],
    );
    assert.ok(pages.every((p) => p.isClosed()));
    await group.close();
    await assert.rejects(open(5));
  },
);
import { loginPage, origin } from "../src/read-check.ts";
import { overviewPath, positionsPath } from "../src/avanza.ts";
import { overviewUrl, holdingsUrl } from "../src/bank-navigation.ts";
import { stockUrl, loadStock, marketPage, searchPage, searchResults, site } from "../src/stock.ts";
import { report } from "../src/report.ts";
import { visiblePrice } from "../src/watch.ts";
import { financialViews, readFinancials } from "../src/financials.ts";

test(
  "Nyckeltal läser via CDN och bortser från en annan aktie som svarar först",
  { timeout: 15000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const ctx = await browser.newContext({ offline: true, serviceWorkers: "block" });
    const page = await ctx.newPage();
    const book = "123";
    const path = "/_api/market-stock-analysis/analysis/";
    const fetched: string[] = [];
    await ctx.route("**/*", (route) => {
      const url = route.request().url();
      if (url === stockUrl(book))
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: '<button role="tab">Nyckeltal</button><h2>Vinst per aktie (SEK)</h2><h3>Operativt kassaflöde, Mkr</h3><h3 hidden>Operativt kassaflöde, EUR</h3><h3>Nettoomsättning (MSEK)</h3><h3>Nettoresultat, Mkr</h3><h2>Resultat efter skatt, USD</h2><script src="https://cdn.avanza.se/frontend/resources/tab.js"></script>',
        });
      if (url === "https://cdn.avanza.se/frontend/resources/tab.js")
        return route.fulfill({
          contentType: "application/javascript",
          body: `document.querySelector("button").onclick=async()=>{
        await fetch("${path}1234");
        await fetch("${path}123");
      }`,
        });
      if (!url.startsWith(site + path)) return route.abort();
      const id = url.substring((site + path).length);
      fetched.push(id);
      const point = {
        financialYear: 2026,
        reportPeriod: "Q1",
        date: "2026-03-31",
        value: id === book ? 10 : 99,
        onlyEstimate: false,
      };
      return route.fulfill({
        json: {
          companyKeyRatiosByQuarterTTM: { earningsPerShare: [point] },
          stockKeyRatiosByYear: { priceEarningsRatio: [point] },
        },
      });
    });
    const data = await readFinancials(page, {
      book,
      period: "QuarterTTM",
      login: "bankid",
      includePeriodCoverage: true,
      metricsByPeriod: ["earningsPerShare", "priceEarningsRatio", "operatingCashFlow"],
    });
    assert.deepEqual(fetched, ["1234", "123"]);
    assert.deepEqual(data.displayUnits, {
      earningsPerShare: "SEK",
      operatingCashFlow: "MSEK",
      sales: "MSEK",
      netProfit: "ambiguous",
    });
    assert.deepEqual(data.cashFlowChecks, []);
    assert.equal(data.periodSeries?.Year.stock.priceEarningsRatio?.[0]?.value, 10);
    assert.equal(data.periodSeries?.QuarterQuarter.company.earningsPerShare, null);
    assert.equal(data.periodSeries?.QuarterTTM.company.earningsPerShare?.[0]?.value, 10);
    assert.equal(data.periodCoverage?.Year.stock.fields.priceEarningsRatio, "available");
    assert.equal(data.periodCoverage?.QuarterQuarter.company.status, "missing");
    assert.equal(data.periodCoverage?.QuarterTTM.company.fields.earningsPerShare, "available");
    assert.equal(data.company?.earningsPerShare?.[0]?.value, 10);
    assert.equal(data.stock, null);
    await assert.rejects(
      financialViews(page, { book, compareBook: book, period: "Year", login: "bankid" }),
    );
    await ctx.route(stockUrl("456"), (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<button role="tab" onclick="fetch('${path}456')">Nyckeltal</button>`,
      }),
    );
    const batch = await financialViews(await ctx.newPage(), {
      book,
      compareBook: "456",
      period: "Year",
      login: "bankid",
    });
    assert.ok("comparison" in batch);
    assert.equal(batch.stock?.priceEarningsRatio?.[0]?.value, 10);
    assert.equal(batch.comparison.data?.book, "456");
    assert.equal(batch.comparison.data?.stock?.priceEarningsRatio?.[0]?.value, 99);
    assert.equal(ctx.pages().length, 2);
  },
);

test(
  "En äldre sökning som svarar först ersätter inte rätt instrument",
  { timeout: 15000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const page = await marketPage(browser);
    await page.context().setOffline(true);
    const terms: string[] = [];
    await page.route("**/*", (route) => {
      const r = route.request();
      if (r.url() === site + "/")
        return route.fulfill({
          contentType: "text/html",
          body: `
      <button data-e2e="accept-necessary-cookies">OK</button>
      <button data-e2e="menuSearchButton">Sök</button>
      <input data-e2e="search-query" oninput="lookup('Tidigare').then(()=>lookup(this.value))">
      <script>
        function lookup(query){
          return fetch('/_api/search/filtered-search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query})})
        }
      </script>`,
        });
      if (r.url() !== site + "/_api/search/filtered-search") return route.abort();
      const term = r.postDataJSON().query;
      terms.push(term);
      return route.fulfill({
        json: {
          hits: [{ title: term, type: "STOCK", orderBookId: term === "Aktuell" ? "123" : "456" }],
        },
      });
    });
    const data = await searchPage(page, "Aktuell");
    assert.deepEqual(terms, ["Tidigare", "Aktuell"]);
    assert.deepEqual(
      data.map((x) => x.book),
      ["123"],
    );
  },
);

test(
  "Avanzas typfilter hittar ETF:er utanför första sidan och redovisar bortfall",
  { timeout: 15000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const page = await marketPage(browser);
    await page.context().setOffline(true);
    const type = "EXCHANGE_TRADED_FUND";
    let total = 2;
    await page.route("**/*", (route) => {
      const req = route.request();
      if (req.url() === site + "/")
        return route.fulfill({
          contentType: "text/html",
          body: `
      <button data-e2e="accept-necessary-cookies">OK</button>
      <button data-e2e="menuSearchButton">Sök</button>
      <input data-e2e="search-query" oninput="lookup([])">
      <button onclick="lookup(['INDEX']).then(()=>lookup(['EXCHANGE_TRADED_FUND']))">ETF:er (2)</button>
      <script>
        function lookup(types){
          return fetch('/_api/search/filtered-search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:'DAX',searchFilter:{types}})})
        }
      </script>`,
        });
      if (req.url() !== site + "/_api/search/filtered-search") return route.abort();
      const selected = req.postDataJSON().searchFilter.types[0];
      return route.fulfill({
        json: {
          searchQuery: "DAX",
          facets: { types: [{ type, count: total }] },
          hits:
            selected === type
              ? [
                  { type, title: "Test A", orderBookId: "123" },
                  { type, title: "Test B", orderBookId: "456" },
                ]
              : [{ type: "INDEX", title: "Test", orderBookId: "789" }],
        },
      });
    });
    const result = await searchResults(page, "DAX", type);
    assert.deepEqual(
      result.instruments.map((i) => i.book),
      ["123", "456"],
    );
    assert.equal(result.complete, true);
    assert.equal(result.filtered, true);
    total = 15;
    const partial = await searchResults(page, "DAX", type);
    assert.equal(partial.matchingCount, 15);
    assert.equal(partial.complete, false);
    assert.equal(partial.instruments.length, 2);
  },
);

test(
  "Tidiga bevakningslistor kräver tillval och rätt huvudram, värd och läsväg",
  { timeout: 15000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const bank = await browser.newContext({ offline: true, serviceWorkers: "block" });
    const page = await bank.newPage();
    const early = observeLists(bank);
    const listPath = "/_api/watchlist/watchlist";
    const seen: string[] = [];
    await bank.route("**/*", (route) => {
      const url = new URL(route.request().url());
      seen.push(url.pathname);
      if (url.pathname === listPath)
        return route.fulfill({
          json: [
            {
              name: "privat",
              orderbookIds: [
                route.request().method() === "GET" && url.search === "?good" ? "123" : "456",
              ],
            },
          ],
        });
      if (url.pathname === "/min-ekonomi/bevakningslistor.html")
        return route.fulfill({
          contentType: "text/html",
          body: `<script>fetch('${listPath}?good')</script>`,
        });
      if (url.pathname === "/test")
        return route.fulfill({
          contentType: "text/html",
          body: `<script>fetch('${listPath}')</script>`,
        });
      if (url.href === overviewUrl)
        return route.fulfill({
          contentType: "text/html",
          body: `<a href="https://invalid.example/bevakningslistor.html">Fel värd</a><a href="/min-ekonomi/bevakningslistor.html">Listor</a><iframe src="/test"></iframe><script>fetch('${listPath}',{method:'POST'})</script>`,
        });
      return route.abort();
    });
    await page.goto(overviewUrl);
    await page.waitForLoadState("networkidle");
    assert.equal(early.current(), undefined);
    assert.equal(await listSurface(page), "direct_link");
    const other = await browser.newContext({ offline: true, serviceWorkers: "block" });
    await other.route("**/*", (route) =>
      route.request().url().endsWith(listPath)
        ? route.fulfill({ json: [{ orderbookIds: ["888"] }] })
        : route.fulfill({ contentType: "text/html", body: "<button>Bevakningslistor</button>" }),
    );
    const separate = await other.newPage();
    await separate.goto(overviewUrl);
    assert.equal(await listSurface(separate), "menu");
    await separate.evaluate(async (path) => {
      await (await fetch(path)).json();
    }, listPath);
    await separate.setContent("<h1>Mina bevakningslistor</h1>");
    assert.equal(await listSurface(separate), "heading");
    await separate.goto("https://invalid.example/list");
    assert.equal(await listSurface(separate), "unknown");
    await other.close();
    assert.equal(early.current(), undefined);
    early.phase("selection");
    await page.evaluate(async (path) => {
      await (await fetch(path + "?good")).json();
    }, listPath);
    for (let n = 0; n < 100 && !early.current(); n++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(early.current());
    const firstAfterMs = early.observation().firstAfterMs;
    assert.ok(typeof firstAfterMs === "number" && firstAfterMs >= 0);
    assert.ok(["frame", "method"].includes(early.observation().rejected ?? ""));
    assert.deepEqual(early.observation(), {
      firstAfterMs,
      rejected: early.observation().rejected,
      first: "selection",
      result: "accepted",
      surface: "unknown",
    });
    const before = seen.length;
    assert.deepEqual(await collectExtras(page, [], { history: false, lists: false }, early), {});
    const allowed = { history: false, lists: true };
    const watchlists = [{ id: "L1", books: ["123"] }];
    const ok = { requestSeen: true, responseSeen: true, responseType: "ok", parsed: true };
    assert.deepEqual(await collectExtras(page, [], allowed, early), {
      watchlists,
      watchlistProbe: {
        ...ok,
        view: "early",
        opened: null,
        source: "early",
        responseAfterMs: null,
      },
    });
    assert.equal(seen.length, before);
    early.stop();
    assert.equal(early.current(), undefined);
    const probe = {
      ...ok,
      view: "link",
      opened: true,
      source: "view",
      destination: "loaded",
      pageState: "other",
      visibleMembership: "not_observed",
    };
    const lists = await collectExtras(page, [], allowed);
    const ms = lists.watchlistProbe?.responseAfterMs;
    assert.ok(ms != null && ms >= 0 && Number.isInteger(ms));
    assert.deepEqual(lists, { watchlists, watchlistProbe: { ...probe, responseAfterMs: ms } });
    assert.ok(seen.includes("/min-ekonomi/bevakningslistor.html"));
    await bank.route("**/_api/watchlist/watchlist*", (route) =>
      route.fulfill({ json: [{ name: "privat", orderbookIds: ["?"] }] }),
    );
    const broken = await collectExtras(page, [], allowed);
    const { visibleMembership: _unused, ...brokenProbe } = probe;
    assert.deepEqual(broken, {
      watchlists: null,
      watchlistsError: "format",
      watchlistProbe: {
        ...brokenProbe,
        parsed: false,
        source: null,
        responseAfterMs: broken.watchlistProbe?.responseAfterMs,
      },
    });
  },
);

test(
  "B01 Listdiagnos skiljer på stängd vy, uteblivet anrop, avbrutet anrop och felaktigt svar",
  { timeout: 20000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const bank = await browser.newContext({ offline: true, serviceWorkers: "block" });
    const page = await bank.newPage();
    let step = 0;
    await bank.route("**/*", (route) => {
      const url = route.request().url();
      if (url === overviewUrl)
        return route.fulfill({
          status: step === 0 ? 404 : 200,
          contentType: "text/html",
          body:
            step < 2
              ? "<p>Ingen lista</p>"
              : "<script>fetch('/_api/watchlist/watchlist?secret=privat')</script>",
        });
      if (step === 2) return route.abort();
      return route.fulfill({
        status: [403, 401, 429, 500][step - 3]!,
        json: { private: "privat" },
      });
    });
    const observer = observeLists(bank);
    t.after(() => observer.stop());
    for (step = 0; step < 7; step++) {
      const extras = await collectExtras(page, [], { lists: true, history: false }, observer, 1200);
      assert.deepEqual(extras, {
        watchlists: null,
        watchlistsError: step === 0 || step > 2 ? "read_failed" : "timeout",
        watchlistProbe: {
          view: "overview",
          opened: step > 0,
          ...(step === 1 ? { automaticStep: "no_target" } : {}),
          ...(step === 1 && extras.watchlistProbe?.navigation
            ? { navigation: "no_navigation" }
            : {}),
          requestSeen: step > 1,
          responseSeen: step > 2,
          responseType: [null, null, null, "denied", "denied", "limited", "error"][step],
          responseAfterMs: step > 2 ? extras.watchlistProbe?.responseAfterMs : null,
          parsed: false,
          source: null,
        },
      });
      assert.equal(observer.current(), undefined);
    }
  },
);

test(
  "B02 B03 B04 · Automatisk navigering via meny, synlig knapp eller bankens egen länk",
  { timeout: 20000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const bank = await browser.newContext({ offline: true, serviceWorkers: "block" }),
      source = await bank.newPage();
    const observer = observeLists(bank);
    t.after(() => observer.stop());
    const calls: string[] = [];
    let html = "";
    const path = "/_api/watchlist/watchlist";
    const link = "/marknad/mina-bevakningar.html";
    await bank.route("**/*", (route) => {
      const u = new URL(route.request().url());
      calls.push(u.pathname);
      if (u.href === overviewUrl)
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
      if (u.pathname === "/marknad/oversikt.html")
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: '<main><a href="' + link + '">Mina bevakningar</a></main>',
        });
      if (u.pathname === link)
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body:
            "<main><h1>Bevakningslistor</h1><table><tbody><tr><td><a href='/aktier/om-aktien.html/17'>Fiktiv</a></td></tr></tbody></table></main><script>fetch('" +
            path +
            "')</script>",
        });
      if (u.pathname === path)
        return route.fulfill({ json: [{ name: "privat", orderbookIds: ["17"] }] });
      return route.abort();
    });
    const listButton = "<button onclick=\"fetch('" + path + "')\">Bevakningslistor</button>";
    const menu =
      "<header><button onclick=\"document.querySelector('main').hidden=false\">Mina sidor</button></header>";
    const anchor = '<a href="' + link + '">Mina bevakningslistor</a>';
    for (const [layout, step] of [
      [menu + "<main hidden>" + listButton + "</main>", "menu_control"],
      [listButton, "list_control"],
      [anchor, "link"],
      [
        `<header><a href="#" aria-haspopup="menu" onfocus="document.querySelector('main').innerHTML=document.querySelector('template').innerHTML">Marknad</a></header><main></main><template>${anchor}</template>`,
        "menu_link",
      ],
      ['<header><a href="/marknad/oversikt.html">Marknad</a></header>', "menu_link"],
      [
        `<aza-header><span onmouseenter="document.querySelector('main').innerHTML=document.querySelector('template').innerHTML">Marknad</span></aza-header><main></main><template>${anchor}</template>`,
        "menu_link",
      ],
      [
        `<header><a href="/fel" onmouseenter="document.querySelector('main').innerHTML=document.querySelector('template').innerHTML">Marknad</a></header><main></main><template>${anchor}</template>`,
        "menu_link",
      ],
      [
        "<header><button>Min ekonomi</button><button onclick=\"document.querySelector('main').innerHTML=document.querySelector('template').innerHTML\">Marknad</button></header><main></main><template><a href=\"" +
          link +
          '">Mina bevakningar</a></template>',
        "menu_link",
      ],
      [anchor + '<a href="/bevakningslistor.html">Bevakningslistor</a>', "ambiguous"],
      [
        "<header><button onclick=\"document.querySelector('main').innerHTML=document.querySelector('template').innerHTML\">Min ekonomi</button></header><main></main><template>" +
          anchor +
          "</template>",
        "menu_link",
      ],
      [listButton + listButton, "ambiguous"],
      ["<form>" + listButton + "</form>", "blocked"],
      [
        '<button onclick="fetch(\'/fel\')">Lägg till i bevakningslista</button><a href="https://invalid.example/bevakningslistor.html">Bevakningslistor</a>',
        "missing",
      ],
    ]) {
      calls.length = 0;
      html = layout!;
      const data = await collectExtras(
        source,
        [],
        { lists: true, history: false },
        observer,
        step === "missing" ? 650 : 2800,
      );
      if (["blocked", "ambiguous", "missing"].includes(step!)) {
        assert.equal(data.watchlists, null);
        assert.equal(calls.includes(path), false);
      } else {
        assert.deepEqual(data.watchlists, [{ id: "L1", books: ["17"] }]);
        assert.equal(calls.filter((v) => v === path).length, 1);
      }
      assert.equal(data.watchlistProbe?.automaticStep, step === "missing" ? "no_target" : step);
      if (layout?.includes("onfocus"))
        assert.equal(data.watchlistProbe?.menuAction, "focus_market");
      if (layout?.includes("/marknad/oversikt.html")) {
        assert.equal(data.watchlistProbe?.marketTarget, "recognized");
        assert.equal(data.watchlistProbe?.menuAction, "market_link");
        assert.equal(calls.filter((v) => v === "/marknad/oversikt.html").length, 1);
      }
      if (step === "link" || step === "menu_link") {
        assert.equal(data.watchlistProbe?.destination, "loaded");
        assert.equal(data.watchlistProbe.visibleMembership, "same_visible_ids");
        assert.equal(calls.filter((v) => v === link).length, 1);
      }
      assert.equal(calls.includes("/fel"), false);
      assert.equal(bank.pages().length, 1);
      assert.doesNotMatch(JSON.stringify(data), /privat|\.html/);
    }
  },
);

test("B04 B11 · En synlig tabell kräver eget val och får aldrig ersätta ett felsvar", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const bank = await browser.newContext({ offline: true, serviceWorkers: "block" }),
    source = await bank.newPage();
  const target = "/marknad/mina-bevakningar.html",
    path = "/_api/watchlist/watchlist";
  const table =
    '<table><tbody><tr hidden><td><a href="/aktier/om-aktien.html/22">Dold</a></td></tr><tr><td><a href="/aktier/om-aktien.html/17">Privat</a></td></tr></tbody></table>';
  let html = "",
    status = 200;
  await bank.route("**/*", (route) => {
    const url = route.request().url();
    if (url === overviewUrl)
      return route.fulfill({
        contentType: "text/html",
        body: '<a href="' + target + '">Mina bevakningar</a>',
      });
    if (url === origin + target) return route.fulfill({ contentType: "text/html", body: html });
    if (url === origin + path) return route.fulfill({ status, json: { wrong: "Privat" } });
    return route.abort();
  });
  await source.goto(overviewUrl);
  const main = "<main><h1>Mina bevakningar</h1>" + table + "</main>";
  const read = (enabled = true) =>
    collectExtras(
      source,
      [],
      { lists: true, history: false, visibleList: enabled },
      undefined,
      650,
    );
  html = main;
  assert.equal((await read(false)).watchlists, null);
  const result = await read();
  assert.deepEqual(result.watchlists, [{ id: "L1", books: ["17"] }]);
  assert.equal(result.watchlistProbe?.source, "visible");
  assert.equal(result.watchlistProbe?.parsed, false);
  assert.equal(result.watchlistProbe?.visibleMembership, "partial");
  assert.doesNotMatch(JSON.stringify(result), /Privat|Dold|\.html/);
  for (html of [
    main.replace(table, table + table),
    main.replace("17", "0"),
    main.replace("Mina bevakningar", "Översikt"),
    "<title>Sidan hittades inte</title>" + main,
    main.replace("/17", "/17?secret=1"),
    main.replace("/aktier/om-aktien.html/17", "https://example.test/aktier/om-aktien.html/17"),
  ]) {
    assert.equal((await read()).watchlists, null);
  }
  html = main + "<script>fetch('" + path + "')</script>";
  for (status of [200, 401, 403, 429, 500]) {
    const denied = await read();
    assert.equal(denied.watchlists, null);
    assert.equal(denied.watchlistProbe?.source, null);
    assert.equal(denied.watchlistProbe?.responseSeen, true);
  }
});

test("B02 B11 · Synliga instrument i en listvy styrker aldrig fler rader än de som visas", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Demo</p>" }),
  );
  await page.goto(origin + "/marknad/mina-bevakningar.html");
  await page.setContent("<title>Sidan hittades inte - Avanza</title><h1>Nu blev något fel</h1>");
  assert.equal(await listPageState(page), "not_found");
  await page.setContent(
    '<a href="/mina-sidor/bevakningslistor.html">Bevakningslistor</a><a href="/marknad/mina-bevakningar.html?secret=fake">Mina bevakningar</a><a href="/handla/bevakningar">Mina bevakningar</a>',
  );
  assert.equal(await listsView(page), new URL(overviewUrl).pathname);
  await page.goto(overviewUrl);
  await page.setContent('<nav><a href="/privat?exempel=1">Mina bevakningar</a></nav>');
  assert.equal(await listNavigation(page), "other_target");
  await page.setContent("<nav><span>Marknad</span></nav>");
  assert.equal(await listNavigation(page), "market");
  await page.goto(origin + "/marknad/mina-bevakningar.html");
  const lists = [{ id: "L1", books: ["17", "18"] }];
  const show = async (body: string, head = "Bevakningslistor") =>
    page.setContent("<main><h1>" + head + "</h1><table><tbody>" + body + "</tbody></table></main>");
  const row = (id: string) =>
    '<tr><td><a href="/aktier/om-aktien.html/' + id + '">Test</a></td></tr>';
  await show(row("17"));
  await page
    .locator("main")
    .evaluate((n) => n.insertAdjacentHTML("afterbegin", "<h2>Andra aktier</h2>"));
  assert.equal(await visibleList(page, lists), "ambiguous");
  await show(row("17"));
  assert.equal(await listPageState(page), "list_heading");
  assert.equal(await visibleList(page, lists), "partial");
  assert.equal(await visibleList(page, [...lists, { id: "L2", books: ["17"] }]), "ambiguous");
  await show(row("18") + row("17"));
  assert.equal(await visibleList(page, lists), "same_visible_ids");
  await page
    .locator("main")
    .evaluate((n) => n.insertAdjacentHTML("beforeend", "<button>Visa fler</button>"));
  assert.equal(await visibleList(page, lists), "partial");
  await show(row("18") + row("17"));
  await page.locator("table").evaluate((n) => n.setAttribute("aria-rowcount", "8"));
  assert.equal(await visibleList(page, lists), "partial");
  await show(row("27"));
  assert.equal(await visibleList(page, lists), "mismatch");
  await show(row("18"), "Sidan finns inte");
  assert.equal(await listPageState(page), "not_found");
  await show("", "Logga in");
  assert.equal(await listPageState(page), "sign_in");
});
test("H02 · Två märkta ISO-fält tillåts. Motstridiga etiketter och fritext stoppas", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Demo</p>" }),
  );
  await page.goto(origin + "/min-ekonomi/transaktioner.html");
  const range = { from: "2026-01-01", to: "2026-01-31" };
  const run = async (content: string) => {
    await page.setContent(content);
    const probe: NonNullable<Extras["historyProbe"]> = {
      openedFilter: false,
      controls: "not_needed",
      response: "none",
      matched: 0,
    };
    await chooseDates(page, range, () => false, probe);
    return probe.controls;
  };
  const form =
    '<input formcontrolname="fromDate" value="2025-01-01"><input name="to-date" placeholder="YYYY-MM-DD">';
  assert.equal(await run(form), "edited");
  const action = '<button type="button" onclick="this.dataset.pressed=1">Tillämpa</button>';
  assert.equal(await run("<fieldset>" + form + action + "</fieldset>"), "applied");
  assert.equal(
    await run(
      '<fieldset id="dates">' +
        form +
        "</fieldset>" +
        action.replace("type=", 'aria-controls="dates" type='),
    ),
    "applied",
  );
  assert.equal(
    await run(
      '<fieldset id="dates">' +
        form +
        "</fieldset>" +
        action.replace("type=", 'aria-controls="wrong" type='),
    ),
    "edited",
  );
  assert.equal(await run("<fieldset>" + form + action + "</fieldset>"), "applied");
  assert.equal(await page.locator("[data-pressed]").count(), 1);
  const controlled =
    '<button aria-controls="periodPanel" onclick="document.querySelector(\'section\').hidden=false">Anpassad period</button><section id="periodPanel" hidden>' +
    form +
    action +
    "</section>";
  const confirm =
    '<div role="dialog" aria-label="Datumintervall">' +
    form +
    action.replace("Tillämpa", "Klar") +
    "</div>";
  const calendar =
    "<fieldset>" +
    form +
    '<table role="grid"><tbody><tr>' +
    Array.from({ length: 28 }, (_, i) => "<td>" + (i + 1) + "</td>").join("") +
    "</tr></tbody></table>" +
    action +
    "</fieldset>";
  assert.equal(await run(calendar), "applied");
  assert.equal(await page.locator("[data-pressed]").count(), 1);
  assert.equal(await run(confirm), "applied");
  assert.equal(await page.locator("[data-pressed]").count(), 1);
  assert.equal(await run(controlled), "applied");
  assert.equal(await page.locator("[data-pressed]").count(), 1);
  for (const body of [
    calendar.replace('role="grid"', 'role="table"'),
    calendar.replace("28</td>", "29</td>").replace("27</td>", "29</td>"),
    calendar.replace("</fieldset>", "<input name=amount></fieldset>"),
    confirm.replace("Datumintervall", "Spara"),
    confirm.replace("</div>", "<input type=password></div>"),
    confirm.replace("Klar", "Köp"),
    controlled.replace('id="periodPanel"', 'id="other"'),
    controlled.replace("</section>", "<input type=password></section>"),
    controlled.replace("Tillämpa", "Sök"),
    "<fieldset>" + form + "</fieldset><fieldset>" + action + "</fieldset>",
    "<fieldset>" + form + action + action + "</fieldset>",
    "<form>" + form + action.replace('type="button"', 'type="submit"') + "</form>",
    "<fieldset>" + form + action.replace("Tillämpa", "Köp") + "</fieldset>",
  ]) {
    assert.equal(await run(body), "edited");
    assert.equal(await page.locator("[data-pressed]").count(), 0);
  }
  assert.equal(await run(form), "edited");
  assert.deepEqual(
    await page
      .locator("input")
      .evaluateAll((items) => items.map((i) => (i as HTMLInputElement).value)),
    Object.values(range),
  );
  assert.equal(await run(form.replace("2025-01-01", "Fri text")), "not_editable");
  assert.equal(
    await run(form.replace('name="to-date"', 'name="to-date" aria-label="Från"')),
    "ambiguous",
  );
});
test("H02 · Ofullständig standardsida kräver separat tillval och uteblir efter stopp", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ offline: true, serviceWorkers: "block" }),
    source = await ctx.newPage();
  await ctx.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/min-ekonomi/transaktioner.html")
      return route.fulfill({
        contentType: "text/html",
        body: "<script>fetch('/_api/transactions/list')</script>",
      });
    if (path === "/_api/transactions/list")
      return route.fulfill({
        json: {
          transactionsFilter: { dateRange: { from: "2025-03-04", to: "2025-04-04" } },
          transactions: [],
        },
      });
    return route.abort();
  });
  const read = (partial: boolean, stopped = false) =>
    historyView(
      source,
      ["12"],
      { from: "2025-03-01", to: "2025-03-31" },
      async () => {},
      async () => stopped,
      1250,
      partial,
    );
  assert.equal((await read(false)).transactions, null);
  const result = await read(true);
  assert.equal(result.transactions?.scope, "partial_page");
  assert.equal(result.historyProbe?.matched, 0);
  assert.equal(result.historyProbe?.response, "different_dates");
  assert.equal((await read(true, true)).transactions, null);
  assert.equal(ctx.pages().length, 1);
});
test("H02 · Datumknappen måste vara en meny eller återge exakt rätt källintervall", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Demo</p>" }),
  );
  await page.goto(origin + "/min-ekonomi/transaktioner.html");
  const range = { from: "2026-03-01", to: "2026-03-31" };
  const source = { from: "2026-02-01", to: "2026-02-28" };
  const run = async (label: string, attr = "", allowed = true) => {
    await page.setContent(`<button ${attr} onclick="document.querySelector('section').hidden=false">${label}</button>
    <section role="dialog" hidden><button onclick="this.hidden=true;document.querySelector('fieldset').hidden=false">Eget intervall</button>
    <fieldset hidden><label>Från <input type=date></label><label>Till <input type=date></label></fieldset></section>`);
    const probe: NonNullable<Extras["historyProbe"]> = {
      openedFilter: false,
      controls: "not_needed",
      response: "none",
      matched: 0,
    };
    const deadline = performance.now() + 450;
    await chooseDates(
      page,
      range,
      () => !allowed && performance.now() > deadline,
      probe,
      () => source,
    );
    if (!allowed) assert.equal(await page.locator("section").isVisible(), false);
    return probe.controls;
  };
  assert.equal(await run("Datum: 2026-02-01 – 2026-02-28"), "edited");
  assert.equal(await run("Från 1 feb. 2026 till 28 februari 2026"), "edited");
  assert.equal(await run("Period: 01 feb 2026 – 28 feb 2026"), "edited");
  assert.equal(await run("1 februari 2025 – 28 februari 2026", "", false), "not_needed");
  assert.equal(await run("Period", 'aria-haspopup="dialog"'), "edited");
  await page.setContent(
    `<main><button aria-expanded="false" onclick="this.setAttribute('aria-expanded','true'); document.querySelector('fieldset').hidden=false">Visa filter</button><fieldset hidden><legend>Datumintervall</legend><input type=date value="2026-02-01"><input type=date value="2026-02-28"></fieldset></main>`,
  );
  const pair: NonNullable<Extras["historyProbe"]> = {
    openedFilter: false,
    controls: "not_needed",
    response: "none",
    matched: 0,
  };
  await chooseDates(
    page,
    range,
    () => false,
    pair,
    () => source,
  );
  assert.equal(pair.controls, "edited");
  assert.deepEqual(
    await page
      .locator("input")
      .evaluateAll((nodes) => nodes.map((el) => (el as HTMLInputElement).value)),
    [range.from, range.to],
  );
  const stop = performance.now() + 360;
  await chooseDates(
    page,
    { from: "2026-01-01", to: "2026-01-31" },
    () => performance.now() > stop,
    pair,
    () => source,
  );
  assert.deepEqual(
    await page
      .locator("input")
      .evaluateAll((nodes) => nodes.map((el) => (el as HTMLInputElement).value)),
    [range.from, range.to],
  );
  assert.equal(await run("Datum: 2026-02-01 – 2026-02-27", "", false), "not_needed");
  assert.equal(await run("Datum", "", false), "not_needed");
  assert.equal(await run("Ändra orderdatum", 'aria-haspopup="dialog"', false), "not_needed");
  await page.setContent(
    '<table><thead><tr><th><button aria-haspopup="dialog" onclick="this.remove()">Datum</button></th></tr></thead></table>',
  );
  const diagnostic: NonNullable<Extras["historyProbe"]> = {
    openedFilter: false,
    controls: "not_needed",
    response: "none",
    matched: 0,
  };
  await chooseDates(
    page,
    range,
    () => false,
    diagnostic,
    () => source,
  );
  assert.equal(diagnostic.layout, "date_button");
  assert.equal(diagnostic.dateControl, "column");
  assert.equal(diagnostic.openedFilter, false);
  assert.equal(await page.locator("th button").count(), 1);
});
test("P04 P05 · En synlig rad kräver samma konto, instrument och uttrycklig valuta", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Demo</p>" }),
  );
  const h = {
    book: "41",
    quantity: 2.5,
    valueOre: 123450,
    averageCostSek: 401.003,
    costOre: 100251,
    name: "fiktiv",
    type: "STOCK",
    country: "SE",
    sector: "",
  };
  const row =
    '<tr><td>12-345</td><td><a href="/aktier/om-aktien.html/41">X</a></td><td>2,5</td><td>1 234,50</td><td>401,00 SEK</td><td>1 002,51 SEK</td></tr>';
  const show = async (body: string, unit = "SEK") => {
    await page.setContent(
      "<table><thead><tr><th>Konto</th><th>Namn</th><th>Antal</th><th>Värde (" +
        unit +
        ")</th><th>GAV</th><th>Inköpsvärde</th></tr></thead><tbody>" +
        body +
        "</tbody></table>",
    );
    return visiblePositions(page, "12345", [h]);
  };
  await page.goto(overviewUrl);
  assert.equal((await show(row)).status, "not_observed");
  await page.goto(origin + "/min-ekonomi/innehav.html");
  assert.deepEqual(await show(row), {
    status: "matched",
    average: "matches_display",
    cost: "matches_display",
  });
  assert.equal((await show(row + row)).status, "ambiguous");
  assert.equal((await show(row + row.replace("/41", "/44"))).status, "partial");
  assert.equal((await show(row.replace("1 234,50", "1 234,50 kr"))).status, "matched");
  assert.equal((await show(row.replace("401,00 SEK", "401,00 kr"))).average, "unavailable");
  assert.equal((await show(row.replace("<tr>", '<tr aria-rowindex="2">'))).status, "partial");
  assert.equal((await show(row.replace("12-345", "99-999"))).status, "no_account");
  assert.equal((await show(row.replace("/41", "/44"))).status, "no_instrument");
  assert.equal((await show(row.replace("2,5", "3,5"))).status, "different");
  assert.equal((await show(row.replace("401,00", "404,00"))).average, "different");
  assert.equal((await show(row.replace("1 234,50", "1 234,50 USD"))).status, "missing_amount");
  assert.equal((await show(row, "USD")).status, "no_table");
  assert.equal((await show(row.replace("1 234,50", "1 234,60"))).status, "different");
  assert.equal((await show(row.replace("<tr>", "<tr hidden>"))).status, "no_account");
});
test("A04 A05 · Automatisk procentkontroll kräver rätt konto, entydig rad och synliga perioder", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: "<p>Demo</p>" }),
  );
  await page.goto(overviewUrl);
  const points = [
    { period: "ONE_MONTH", relative: -0.03, unit: "percentage", absoluteSek: null },
    { period: "ONE_YEAR", relative: 0.035, unit: "percentage", absoluteSek: null },
  ];
  const header = "<thead><tr><th>Konto</th><th>En månad</th><th>Ett år</th></tr></thead>";
  const row = "<tr><td>12-345</td><td>−3,00 %</td><td>3,50 %</td></tr>";
  const render = async (rows: string, head = header) => {
    await page.setContent("<table>" + head + "<tbody>" + rows + "</tbody></table>");
    return visibleScale(page, "12345", points, (reason) => {
      result = reason;
    });
  };
  let result = "";
  assert.equal(await scaleTableLayout(page), "no_table");
  await render(row, header.replace("Konto", "Id").replace("En månad", "Period"));
  assert.equal(await scaleTableLayout(page), "period_labels");
  assert.equal((await render(row))?.scale, "ratio");
  assert.equal(await scaleTableLayout(page), "account_label");
  assert.equal(result, "confirmed");
  assert.equal(
    (await render(row, header.replace("En månad", "1 mån.").replace("Ett år", "1 år")))?.scale,
    "ratio",
  );
  assert.equal(await render(row + row), undefined);
  assert.equal(result, "ambiguous");
  assert.equal(await render(row.replace("12-345", "99999")), undefined);
  assert.equal(result, "no_matching_row");
  assert.equal(await render(row.replace("−3,00 %", "−0,03 %")), undefined);
  assert.equal(result, "inconsistent");
  assert.equal(await render(row.replace("<td>3,50", "<td hidden>3,50")), undefined);
  assert.equal(result, "missing_periods");
  assert.equal(await render(row, header.replace("Ett år", "Sedan start")), undefined);
  const vertical =
    "<table><caption>Kontonummer: 12-345</caption><thead><tr><th>Period</th><th>Utveckling (%)</th></tr></thead><tbody><tr><th>1 mån</th><td>−3,00 %</td></tr><tr><th>1 år</th><td>3,50 %</td></tr></tbody></table>";
  await page.setContent(vertical);
  assert.equal((await visibleScale(page, "12345", points))?.scale, "ratio");
  for (const sample of [
    vertical + vertical,
    vertical.replace("12-345", "**-345"),
    vertical.replace("<caption>", "<caption hidden>"),
    vertical.replace("1 mån", "1 år"),
    vertical.replace("Utveckling", "Saldo"),
  ]) {
    await page.setContent(sample);
    assert.equal(await visibleScale(page, "12345", points), undefined);
  }
});
test(
  "H02 · Två bankintervall hämtas automatiskt med synliga datumfilter i en isolerad flik",
  { timeout: 15000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const context = await browser.newContext({ offline: true, serviceWorkers: "block" }),
      source = await context.newPage();
    const reads: string[] = [];
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === "/min-ekonomi/transaktioner.html")
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<button onclick="document.querySelector('section').hidden=false">Anpassad period</button>
 <section hidden><label>Från <input type=date id="begin"></label><label>Till <input type=date id="end"></label></section>
 <button onclick="fetch('/_api/transactions/list?f='+begin.value+'&amp;t='+end.value)">Visa transaktioner</button>
 <button onclick="fetch('/fel')">Skapa transaktion</button>`,
        });
      if (u.pathname !== "/_api/transactions/list") {
        reads.push("wrong");
        return route.abort();
      }
      const from = u.searchParams.get("f"),
        to = u.searchParams.get("t");
      reads.push(from + "_" + to);
      return route.fulfill({
        json: { transactionsFilter: { dateRange: { from, to } }, transactions: [] },
      });
    });
    const data = await historyView(
      source,
      ["123"],
      { from: "2026-11-26", to: "2026-12-27" },
      async () => {},
      async () => false,
      6500,
    );
    assert.deepEqual(reads, ["2026-11-26_2026-12-26", "2026-12-27_2026-12-27"]);
    assert.equal(data.transactions?.scope, "selected_windows");
    assert.equal(data.transactions?.possiblyTruncated, false);
    assert.deepEqual(data.historyProbe, {
      openedFilter: true,
      matched: 2,
      displays: Array(2).fill({
        coverage: "not_observed",
        sourceCount: "unknown",
        selectedRows: "not_checked",
      }),
      controls: "applied",
      response: "matched",
    });
    assert.equal(context.pages().length, 1);
  },
);
test(
  "H01 H02 Två bekräftade intervall i samma flik. Ett orelaterat svar och fel datum ignoreras.",
  { timeout: 15000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const bank = await browser.newContext({ offline: true, serviceWorkers: "block" }),
      source = await bank.newPage();
    const target = origin + "/min-ekonomi/transaktioner.html",
      path = "/_api/transactions/list";
    const range = { from: "2024-01-01", to: "2024-02-29" };
    let desired = range,
      views = 0;
    await bank.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.href === target) {
        views++;
        return route.fulfill({
          contentType: "text/html",
          body: `<script>fetch('${path}?bad').then(()=>fetch('${path}?right'))</script>`,
        });
      }
      if (u.pathname !== path) return route.abort();
      const dateRange = u.search === "?bad" ? range : desired;
      return route.fulfill({
        json: {
          transactionsFilter: { dateRange },
          transactions: [
            {
              id: "id" + dateRange.from,
              account: { id: "101" },
              date: dateRange.from,
              type: "DIVIDEND",
            },
          ],
        },
      });
    });
    const data = await historyView(
      source,
      ["101"],
      range,
      async (window, n) => {
        desired = window;
        if (n === 2)
          await bank
            .pages()
            .find((p) => p.url() === target)!
            .evaluate(() => fetch("/_api/transactions/list?right").then(() => {}));
      },
      async () => false,
      4000,
    );
    assert.equal(data.transactions?.scope, "selected_windows");
    assert.deepEqual(
      data.transactions?.rows.map((r) => r.date),
      ["2024-02-01", "2024-01-01"],
    );
    assert.equal(data.transactions?.possiblyTruncated, false);
    assert.equal(views, 1);
    assert.equal(bank.pages().length, 1);
  },
);
const first = {
  id: "1234567",
  owner: true,
  type: "ISK",
  name: { defaultName: "Mitt konto" },
  balance: { value: 250, unit: "SEK" },
};
test(
  "Aktievyn visar rätt serie, läser synlig kurs och håller datan lokal",
  { timeout: 20_000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const page = await marketPage(browser);
    await page.context().setOffline(true);
    const parts: Record<string, unknown> = {
      "/_api/stock-guide/1234": {
        orderbookId: "1234",
        name: "Exempel AB",
        instrumentType: "STOCK",
        listing: { tickerSymbol: "EX", currency: "SEK", marketPlaceName: "Testbörsen" },
      },
      "/_api/stock-guide/1234/quote": {
        last: 90,
        timeOfLast: Date.now(),
        isRealTime: true,
        changePercent: 1.2,
      },
      "/_api/stock-guide/1234/marketplace": { marketOpen: true, currentStatus: "OPEN" },
      "/_api/stock-guide/1234/details": { keyIndicators: { priceEarningsRatio: 10 } },
      "/_api/price-chart/stock/1234/compare/99?timePeriod=today": { ohlc: [] },
      "/_api/price-chart/stock/1234?timePeriod=today": {
        metadata: { resolution: { chartResolution: "minute" } },
        ohlc: Array.from({ length: 45 }, (_, i) => ({
          open: 90,
          close: 90,
          low: 88,
          high: 92,
          timestamp: Date.now() - (45 - i) * 60000,
        })),
      },
    };
    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.href === stockUrl("1234"))
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><button data-e2e="accept-necessary-cookies">OK</button><div data-e2e="tbs-quote-latest-value">90,00 SEK</div><script>for(const url of ${JSON.stringify(Object.keys(parts))})fetch(url)</script>`,
        });
      const data = parts[u.pathname + u.search];
      return data ? route.fulfill({ json: data }) : route.abort();
    });
    const s = await loadStock(page, "1234");
    assert.equal(s.bars.length, 45);
    assert.equal((await visiblePrice(page, s))?.last, 90);
    const view = await browser.newPage({ offline: true });
    const isolated = await browser.newPage({ offline: true });
    const calls: string[] = [];
    isolated.on("request", (r) => calls.push(r.url()));
    const untrusted = 'Öppna en ny flik </script><img src="https://invalid.example/test">';
    await isolated.setContent(report({ ...s, name: untrusted }));
    assert.equal(await isolated.locator("#name").textContent(), untrusted);
    assert.equal(await isolated.locator("img").count(), 0);
    assert.deepEqual(calls, []);
    assert.equal(isolated.url(), "about:blank");
    await isolated.close();
    await view.setContent(report(s));
    for (const width of [360, 1280]) {
      await view.setViewportSize({ width, height: 800 });
      assert.equal(
        await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      await view.getByRole("button", { name: "Staplar" }).click();
      assert.equal(await view.locator("#candle").getAttribute("aria-pressed"), "true");
      const latest = await view.locator("#cursor").textContent();
      await view.locator("canvas").press("ArrowLeft");
      assert.notEqual(await view.locator("#cursor").textContent(), latest);
    }
  },
);
const second = { ...first, id: "3456789", balance: { value: 8, unit: "SEK" } };
const holding = {
  account: { id: first.id },
  volume: { value: 9 },
  value: { value: 10, unit: "SEK" },
  instrument: { type: "STOCK", name: "Exempel" },
};

for (const flow of [
  "avbryt förvalt läsprov",
  "avbryt",
  "ett konto",
  "flera konton",
  "många konton",
  "lokal procentskala",
  "ägarflagga saknas",
  "två valda konton med extra läsvyer",
  "saknad valuta",
  "fördröjda innehav",
  "innehav i ny flik",
  "Just nu efter BankID",
]) {
  test("Delningsfönstret i Chrome, " + flow, { timeout: 15_000 }, async (t) => {
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const session = new ReadSession();
    const local = Promise.withResolvers<Page>();
    const stop = Promise.withResolvers<void>();
    const showHoldings = Promise.withResolvers<void>();
    let opened = false;
    const visited: string[] = [];
    const mock: Pick<Browser, "newContext"> = {
      async newContext(options) {
        const context = await browser.newContext({ ...options, offline: true });
        context.setDefaultTimeout(4_000);
        if (!options?.serviceWorkers) {
          context.once("page", local.resolve);
          return context;
        }
        opened = true;
        await context.route("**/*", async (route) => {
          const url = route.request().url();
          if (flow === "två valda konton med extra läsvyer") {
            if (url === origin + "/min-ekonomi/transaktioner.html")
              return route.fulfill({
                contentType: "text/html",
                body: '<script src="https://cdn.avanza.se/frontend/resources/history.js"></script>',
              });
            if (url === overviewUrl)
              return route.fulfill({
                contentType: "text/html",
                body: '<script src="https://cdn.avanza.se/frontend/resources/lists.js"></script>',
              });
            if (url === "https://cdn.avanza.se/frontend/resources/history.js") {
              assert.equal(session.read("status").waitingFor, "extras");
              return route.fulfill({
                contentType: "application/javascript",
                body: "fetch('/_api/transactions/list?maxElements=100')",
              });
            }
            if (url === "https://cdn.avanza.se/frontend/resources/lists.js")
              return route.fulfill({
                contentType: "application/javascript",
                body: "fetch('/_api/watchlist/watchlist')",
              });
            if (url === origin + "/_api/watchlist/watchlist")
              return route.fulfill({ json: [{ name: "testnamn", orderbookIds: ["789"] }] });
            if (url === origin + "/_api/transactions/list?maxElements=100")
              return route.fulfill({
                json: {
                  transactions: [
                    {
                      id: "private",
                      type: "DIVIDEND",
                      account: { id: second.id },
                      date: "2026-01-02",
                      amount: { value: 8, unit: "SEK" },
                    },
                  ],
                },
              });
          }
          if (flow === "Just nu efter BankID" && route.request().isNavigationRequest()) {
            visited.push(url);
            const body =
              url === loginPage
                ? "<button>Logga ut</button>Just nu"
                : url === overviewUrl
                  ? `<script>fetch('${overviewPath}')</script>`
                  : url === holdingsUrl
                    ? `<script>fetch('${positionsPath}')</script>`
                    : "";
            return route.fulfill({ contentType: "text/html", body: "<!doctype html>" + body });
          }
          if (flow === "lokal procentskala" && url === overviewUrl) {
            assert.equal(session.read("status").waitingFor, "performance");
            return route.fulfill({
              contentType: "text/html; charset=utf-8",
              body: "<table><thead><tr><th>Kontonummer</th><th>Ett år</th><th>En månad</th></tr></thead><tbody><tr><td>1234567</td><td>3,50 %</td><td>−3,00 %</td></tr></tbody></table>",
            });
          }
          if (flow === "innehav i ny flik" && url === loginPage)
            return route.fulfill({
              contentType: "text/html",
              body: `<!doctype html><script>fetch('${overviewPath}')</script><a target="_blank" href="/test-innehav">Innehav</a>`,
            });
          if (url === origin + "/test-innehav")
            return route.fulfill({
              contentType: "text/html",
              body: `<!doctype html><script>fetch('${positionsPath}')</script>`,
            });
          if (url === loginPage)
            return route.fulfill({
              contentType: "text/html",
              body: `<!doctype html><script>fetch('${overviewPath}');fetch('${positionsPath}')</script>`,
            });
          if (url === origin + overviewPath) {
            const accounts =
              flow === "många konton"
                ? [
                    first,
                    ...Array.from({ length: 11 }, (_, i) => ({
                      ...second,
                      id: String(9000000 + i),
                    })),
                    { ...first, id: "9999999", owner: false },
                  ]
                : flow === "lokal procentskala"
                  ? [
                      {
                        ...first,
                        performance: {
                          ONE_YEAR: { relative: { value: 0.035, unit: "percentage" } },
                          ONE_MONTH: { relative: { value: -0.03, unit: "percentage" } },
                        },
                      },
                    ]
                  : flow === "flera konton" || flow === "två valda konton med extra läsvyer"
                    ? [first, second, { ...first, id: "5678901", owner: false }]
                    : flow === "ägarflagga saknas"
                      ? [{ ...first, owner: null }]
                      : flow === "saknad valuta"
                        ? [{ ...first, balance: { value: 250 } }]
                        : [first];
            return route.fulfill({ json: { accounts } });
          }
          if (url === origin + positionsPath) {
            if (flow === "fördröjda innehav") await showHoldings.promise;
            return route.fulfill({
              json: {
                withOrderbook:
                  flow === "flera konton" || flow === "två valda konton med extra läsvyer"
                    ? [holding, { ...holding, account: { id: second.id } }]
                    : [holding],
              },
            });
          }
          return route.abort();
        });
        return context;
      },
    };
    let sessionEnded = false;
    const preset = flow === "avbryt förvalt läsprov";
    const running = shareWindow(mock, session, stop.resolve, {
      preset,
      partial: preset,
      visibleList: preset,
      positions: preset,
      repeatPositions: preset,
    }).catch((err) => {
      if (!sessionEnded) throw err;
    });
    const page = await local.promise;
    await page.setViewportSize({
      width: flow === "ett konto" || flow === "många konton" ? 360 : 1024,
      height: 740,
    });
    const button = page.getByText(/Jag har tillstånd/);
    await button.waitFor();
    assert.equal(opened, false);
    assert.equal(await page.locator("#scope input:checked").count(), preset ? 7 : 0);
    if (preset) {
      await page.locator("#visibleList").uncheck();
      await page.locator("#positions").uncheck();
      await page.locator("#repeatPositions").uncheck();
      await page.locator("#partial").uncheck();
    }
    assert.match(await page.locator("#lead").innerText(), /15 minuter/);
    assert.match(await page.locator("#detail").innerText(), /AI-tjänsten/);
    if (!process.env.AVANZA_READ_CHANNEL)
      assert.match(await page.locator("#audience").innerText(), /alla lokala klienter/);
    assert.equal(session.read("portfolio").state, "pending");
    assert.equal(session.read("status").waitingFor, "consent");
    if (flow === "avbryt" || preset) {
      if (!preset) await page.locator("#readChecks").click();
      else assert.match(await page.locator("#scope legend").innerText(), /förvalt/);
      assert.equal(await page.locator("#scope input:checked").count(), 3);
      assert.equal(await page.locator("#multiple").isChecked(), false);
      const start = await page.locator("#from").inputValue(),
        end = await page.locator("#to").inputValue();
      assert.equal((Date.parse(end) - Date.parse(start)) / 86400000, 31);
      assert.equal(opened, false);
      await page.locator("#history").check();
      await page.locator("#from").fill("2025-05-01");
      await page.locator("#to").fill("2025-01-01");
      await button.click();
      await page.getByText(/Välj båda/).waitFor();
      assert.equal(opened, false);
      await page.getByText("Avbryt").click();
      await stop.promise;
      sessionEnded = true;
      await page.close();
      await running;
      assert.equal(opened, false);
      return;
    }
    if (flow === "två valda konton med extra läsvyer")
      for (const id of ["history", "lists", "multiple"]) await page.locator("#" + id).check();
    if (flow === "många konton") await page.locator("#multiple").check();
    if (flow === "lokal procentskala") await page.locator("#scale").check();
    await button.click();
    if (flow === "många konton") {
      const account = page.getByText(/Mitt konto.*4567/);
      await account.waitFor();
      assert.equal(await page.locator("#options button").count(), 12);
      assert.equal(await page.getByText(/9999/).count(), 0);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
      );
      for (const width of [360, 1280]) {
        await page.setViewportSize({ width, height: 740 });
        for (const selected of [true, false]) {
          for (let index = 1; index <= 10; index++) {
            const item = page.locator("#options button").nth(index);
            await item.press("Enter");
            await page.locator('#options button[aria-pressed="' + selected + '"]:focus').waitFor();
            assert.equal(await item.getAttribute("aria-pressed"), String(selected));
          }
          assert.equal(
            await page.locator('#options button[aria-pressed="true"]').count(),
            selected ? 10 : 0,
          );
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
      }
      await account.click();
      await page.getByText("Dela valda konton (1)").click();
    }
    if (flow === "lokal procentskala") {
      await page.getByText(/Mitt konto.*4567.*Procent kan prövas/).click();
    }
    if (flow === "ägarflagga saknas") await page.getByText(/Ägare ej verifierad/).click();
    if (flow === "två valda konton med extra läsvyer") {
      await page.getByText(/Mitt konto.*6789/).click();
      await page.getByText(/6789.*K1/).waitFor();
      await page.getByText(/Mitt konto.*4567/).click();
      await page.getByText(/4567.*K2/).waitFor();
      await page.getByText(/Dela valda konton/).click();
    }
    if (flow === "innehav i ny flik") {
      await page.getByRole("heading", { name: "Hämtar innehav" }).waitFor();
      const bankPage = browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url() === loginPage)!;
      await bankPage.getByRole("link", { name: "Innehav" }).click();
      await page.getByText("Portföljen är ansluten").waitFor();
    }
    if (flow === "fördröjda innehav") {
      await page.getByRole("heading", { name: "Hämtar innehav" }).waitFor();
      assert.deepEqual(session.read("portfolio"), {
        mode: "read",
        state: "pending",
        waitingFor: "holdings",
      });
      showHoldings.resolve();
    }
    if (flow === "flera konton") {
      const account = page.getByText(/Mitt konto.*4567.*1 innehav/);
      await account.waitFor();
      assert.equal(await page.locator("#options button").count(), 2);
      assert.equal(session.read("portfolio").state, "pending");
      assert.deepEqual(session.read("status"), {
        mode: "read",
        state: "pending",
        waitingFor: "account",
      });
      await account.click();
    }
    await running;
    if (flow === "Just nu efter BankID")
      assert.deepEqual(visited, [loginPage, overviewUrl, holdingsUrl]);
    if (flow === "saknad valuta") {
      assert.deepEqual(session.read("portfolio"), { mode: "read", state: "failed", code: 30 });
      await page.getByText("Ingen portfölj delades").waitFor();
      await page.getByText("Avsluta", { exact: true }).click();
    } else {
      await page.getByText("Portföljen är ansluten").waitFor();
      assert.equal(session.read("status").waitingFor, undefined);
      if (flow === "lokal procentskala")
        assert.match(JSON.stringify(session.read("projection")), /local_ratio/);
      assert.equal(
        session.read("portfolio").totalSek,
        flow === "två valda konton med extra läsvyer" ? 278 : 260,
      );
      if (flow === "två valda konton med extra läsvyer") {
        const projection = JSON.stringify(session.read("projection"));
        assert.match(await page.locator("#detail").innerText(), /Listor lästa/);
        assert.match(projection, /"view":"overview"/);
        assert.match(projection, /DIVIDEND/);
        assert.equal(JSON.parse(projection).projection.transactions.rows[0].account, "K1");
        assert.match(projection, /"books":\["789"\]/);
        assert.doesNotMatch(projection, /testnamn|private|1234567|3456789/);
      }
      await page.getByText("Koppla från", { exact: true }).click();
    }
    await stop.promise;
  });
}
test("H02 H03 H16 · kopplad datumknapp och multiset per konto med separata täckningssignaler", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: "<p>Demo</p>" }),
  );
  await page.goto(origin + "/min-ekonomi/transaktioner.html");
  const range = { from: "2026-01-01", to: "2026-01-31" };
  const form =
    '<form id="filter"><input name="fromDate" type="date"><input name="toDate" type="date"></form><button type="button" form="filter" onclick="this.dataset.pressed=1">Tillämpa</button>';
  for (const [html, applied] of [
    [form, 1],
    [form.replace('form="filter"', 'form="annan"'), 0],
    [form.replace('type="button"', 'type="submit"'), 0],
  ] as const) {
    await page.setContent(html);
    await chooseDates(page, range, () => false, {
      controls: "not_needed",
      response: "none",
      openedFilter: false,
      matched: 0,
    });
    assert.equal(await page.locator("[data-pressed]").count(), applied);
  }
  const doc =
    "<main><table><thead><tr><th>Konto</th><th>Bokföringsdag</th><th>Belopp (SEK)</th></tr></thead><tbody><tr><td>12-345</td><td>2026-01-01</td><td>−15,00</td></tr><tr><td>678</td><td>2026-01-02</td><td>100</td></tr></tbody></table></main>";
  const raw = {
    transactions: [
      {
        id: "A",
        type: "TAX",
        amount: { value: -15, unit: "SEK" },
        date: range.from,
        account: { id: "12345" },
      },
      { account: { id: "678" } },
    ],
    transactionsFilter: { dateRange: range },
  };
  const check = async (html: string) => {
    await page.setContent(html);
    return visibleHistory(page, raw, ["12345"], range, false);
  };
  assert.deepEqual(await check(doc), {
    coverage: "table",
    sourceCount: "equal",
    selectedRows: "same_dates_and_amounts",
  });
  assert.equal((await check(doc.replace("15,00", "15,01")))?.selectedRows, "different");
  assert.equal(
    (await check(doc.replace("</main>", "<button>Nästa sida</button></main>")))?.coverage,
    "paged",
  );
  assert.equal(
    (await check(doc.replace("<table>", "<table aria-rowcount=9>")))?.coverage,
    "virtual",
  );
  assert.equal((await check(doc.replace("12-345", "…2345")))?.selectedRows, "not_checked");
  assert.equal(
    (await check(doc.replace("<tr><td>678", "<tr hidden><td>678")))?.sourceCount,
    "fewer",
  );
  assert.equal((await check(doc.replace("12-345", "…2345")))?.blocker, "account");
  assert.equal((await check(doc.replace("Bokföringsdag", "Datum")))?.blocker, "basis");
  assert.equal((await check(doc.replace("Konto", "Alias")))?.blocker, "account_column");
  assert.equal(
    (await check(doc.replace("Belopp (SEK)", "Belopp (EUR)")))?.blocker,
    "amount_column",
  );
  assert.equal((await check(doc + doc))?.coverage, "ambiguous");
});
test("A04 A05 A08 · sju periodknappar, seriella byten och fördröjda rubriker", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: "<p>Demo</p>" }),
  );
  await page.goto(overviewUrl);
  const labels = ["1 v", "1 mån", "3 mån", "I år", "1 år", "3 år", "Sedan start"];
  const points = [
    "ONE_WEEK",
    "ONE_MONTH",
    "THREE_MONTHS",
    "THIS_YEAR",
    "ONE_YEAR",
    "THREE_YEARS",
    "ALL_TIME",
  ].map((period, i) => ({
    period,
    relative: (i + 1) / 100,
    unit: "percentage",
    absoluteSek: null,
  }));
  const html =
    '<div role="group" aria-label="Utveckling">' +
    labels
      .map(
        (n, i) =>
          '<button type="button" aria-controls="data" aria-pressed="' +
          (i === 0) +
          '" onclick="selectPeriod(this,' +
          i +
          ')">' +
          n +
          "</button>",
      )
      .join("") +
    "</div>" +
    '<table id="data"><thead><tr><th>Konto</th><th id="period">1 v</th></tr></thead><tbody><tr><td>12-345</td><td id="ret">1,00 %</td></tr></tbody></table>' +
    '<script>function selectPeriod(node,i){document.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",b===node));setTimeout(()=>{period.innerText=node.innerText;ret.innerText=(i+1)+",00 %"},60)}</script>';
  await page.setContent(html);
  let statuses: string[] = [];
  const read = () =>
    visibleScale(
      page,
      "12345",
      points,
      undefined,
      (checks) => {
        statuses = checks.map((c) => c.result);
      },
      true,
    );
  assert.equal((await read())?.points.length, 7);
  assert.deepEqual(statuses, Array(7).fill("unique"));
  for (const bad of [
    html.replaceAll('aria-controls="data"', 'aria-controls="wrong"'),
    html.replace("Utveckling", "Köp"),
    html.replace("period.innerText=node.innerText;", ""),
    html.replace("ret.innerText=(i+1)", "ret.innerText=1"),
  ]) {
    await page.setContent(bad);
    assert.equal(await read(), undefined);
    assert.equal(statuses.filter((v) => v === "unique").length, 1);
  }
});
test("P04 P05 P16 · två godkända bilder, separat innehavsflik och samma konto", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ offline: true, serviceWorkers: "block" });
  const source = await ctx.newPage();
  const first = {
    book: "42",
    name: "Exempel",
    type: "STOCK",
    quantity: 2,
    valueOre: 6000,
    sector: "",
    country: "",
  };
  let qty = 2,
    account = "12345",
    reads = 0,
    live = true,
    code = 200;
  await ctx.route("**/*", (route) => {
    if (route.request().url() === origin + "/min-ekonomi/innehav.html")
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: '<table><thead><tr><th>Konto</th><th>Namn</th><th>Antal</th><th>Värde SEK</th><th>GAV SEK</th><th>Inköpsvärde SEK</th></tr></thead><tbody><tr><td>12-345</td><td><a href="/aktier/om-aktien.html/42">Exempel</a></td><td>2</td><td>60</td><td>20</td><td>40</td></tr></tbody></table><script>fetch("/_api/position-data/positions")</script>',
      });
    if (route.request().url() !== origin + "/_api/position-data/positions") return route.abort();
    reads++;
    const money = (value: number) => ({ unit: "SEK", value });
    return route.fulfill({
      status: code,
      json: {
        withOrderbook: [
          {
            account: { id: account },
            volume: { value: qty },
            instrument: { orderbook: { id: "42" }, type: "STOCK", name: "Exempel" },
            value: money(60),
            averageAcquiredPrice: money(20),
            acquiredValue: money(40),
          },
        ],
      },
    });
  });
  const read = (rows = [first]) =>
    recheck(source, "12345", rows, Date.now() - 50, () => live, true);
  assert.deepEqual(await read([]), { repeatProbe: "no_positions" });
  live = false;
  assert.equal((await read()).repeatProbe, "expired");
  assert.equal(reads, 0);
  live = true;
  assert.deepEqual(await read(), {
    repeatProbe: "same",
    positionProbe: { status: "matched", average: "matches_display", cost: "matches_display" },
  });
  assert.equal((await read([first, { ...first, book: "43" }])).repeatProbe, "changed_membership");
  qty = 1;
  assert.equal((await read()).repeatProbe, "different");
  account = "99";
  assert.deepEqual(await read(), { repeatProbe: "not_comparable" });
  code = 403;
  assert.deepEqual(await read(), { repeatProbe: "unavailable" });
  assert.equal(ctx.pages().length, 1);
  assert.equal(reads, 5);
});
test("B02 B03 B04 B11 B16 · två oberoende listvyer och spärr mot felaktig svarstyp", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  for (const mode of ["first", "second", "wrong_type", "wrong_method", "denied"]) {
    const bank = await browser.newContext({ offline: true, serviceWorkers: "block" }),
      source = await bank.newPage();
    const observer = observeLists(bank);
    try {
      const path = "/_api/watchlist/watchlist",
        view = "/marknad/mina-bevakningar.html";
      await bank.route("**/*", (route) => {
        const url = route.request().url();
        if (url === overviewUrl)
          return route.fulfill({
            contentType: "text/html",
            body: '<a href="' + view + '">Mina bevakningar</a>',
          });
        if (url === origin + view)
          return route.fulfill({
            contentType: "text/html",
            body:
              '<main><h1>Mina bevakningar</h1><table><tbody><tr><td><a href="/aktier/om-aktien.html/19">Demo</a></td></tr></tbody></table></main><script>fetch("' +
              path +
              '",{method:"' +
              (mode === "wrong_method" ? "POST" : "GET") +
              '"})</script>',
          });
        if (url === origin + path)
          return route.fulfill({
            status: mode === "denied" ? 403 : 200,
            contentType: mode === "wrong_type" ? "text/plain" : "application/json",
            body: JSON.stringify([{ orderbookIds: ["19"] }]),
          });
        return route.abort();
      });
      await source.goto(overviewUrl);
      observer.phase("extras");
      const data = await collectExtras(
        source,
        [],
        { history: false, lists: true, visibleList: true },
        observer,
        1200,
      );
      if (mode === "first" || mode === "second") {
        assert.equal(data.watchlistProbe?.visibleMembership, "same_visible_ids");
        assert.deepEqual(data.watchlists, [{ id: "L1", books: ["19"] }]);
        assert.equal(observer.observation().first, "extras");
        assert.ok(Number.isInteger(observer.observation().firstAfterMs));
      } else {
        assert.equal(data.watchlists, null);
        assert.equal(data.watchlistsError, mode === "wrong_type" ? "format" : "read_failed");
        if (mode === "wrong_method") assert.equal(data.watchlistProbe?.rejected, "method");
      }
    } finally {
      observer.stop();
      await bank.close();
    }
    assert.equal(observer.current(), undefined);
    assert.equal(browser.contexts().length, 0);
  }
});
test("B02 B04 · blockerad meny rapporteras utan försök att klicka genom ett överlägg", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const bank = await browser.newContext({ offline: true, serviceWorkers: "block" }),
    source = await bank.newPage();
  let requests = 0;
  await bank.route("**/*", (route) => {
    requests++;
    return route.fulfill({
      contentType: "text/html",
      body: '<header><a href="/marknad/oversikt.html">Marknad</a></header><div style="position:fixed;inset:0;background:white"></div>',
    });
  });
  const result = await collectExtras(
    source,
    [],
    { history: false, lists: true, visibleList: true },
    undefined,
    4800,
  );
  assert.equal(requests, 1);
  assert.equal(result.watchlistProbe?.menuAction, "hover_blocked");
  assert.equal(result.watchlistProbe?.hoverObstacle, "overlay");
  assert.equal(result.watchlistProbe?.marketTarget, "recognized");
  assert.equal(result.watchlistProbe?.automaticStep, "blocked");
  assert.equal(result.watchlists, null);
});
test("H13 H14 H16 · synlig typ, brutto och avgift jämförs separat för valt konto", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: "<p>Prov</p>" }),
  );
  await page.goto(origin + "/min-ekonomi/transaktioner.html");
  const range = { from: "2026-01-01", to: "2026-01-31" };
  const amount = (value: number) => ({ unit: "SEK", value });
  const base = { date: range.from, account: { id: "101" } };
  const source = {
    transactionsFilter: { dateRange: range },
    transactions: [
      { ...base, id: "a", type: "SELL", amount: amount(95), commission: amount(5) },
      { ...base, id: "b", type: "DIVIDEND", amount: amount(10) },
    ],
  };
  const html =
    "<table><thead><tr><th>Konto</th><th>Bokföringsdag</th><th>Typ</th><th>Belopp SEK</th><th>Bruttobelopp SEK</th><th>Courtage SEK</th></tr></thead><tbody><tr><td>101</td><td>2026-01-01</td><td>Utdelning</td><td>10</td><td></td><td></td></tr><tr><td>101</td><td>2026-01-01</td><td>Sälj</td><td>95</td><td>100</td><td>−5</td></tr></tbody></table>";
  const read = async (doc: string) => {
    await page.setContent(doc);
    return await visibleHistory(page, source, ["101"], range, false);
  };
  const exact = await read(html);
  assert.equal(exact?.dividendRows, "same");
  assert.equal(exact?.saleFees, "included");
  assert.equal((await read(html.replace(">100<", ">95<")))?.saleFees, "separate");
  assert.equal((await read(html.replace(">100<", ">99<")))?.saleFees, "inconsistent");
  assert.equal((await read(html.replace("−5", "−9")))?.saleFees, "inconsistent");
  assert.equal((await read(html.replace("Utdelning", "Skatt")))?.dividendRows, "different");
  assert.equal(
    (await read(html.replace("Bruttobelopp SEK", "Bruttobelopp EUR")))?.saleFees,
    "ambiguous",
  );
  assert.equal((await read(html.replace("Utdelning", "")))?.dividendRows, "ambiguous");
  assert.equal((await read(html.replace("101", "102")))?.saleFees, "ambiguous");
  assert.doesNotMatch(JSON.stringify(exact), /101|2026|95|Sälj|Utdelning/);
});
test("H02 H03 H16 · ett fördröjt svar från förra fönstret får inte verifiera nästa period", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" }),
    source = await context.newPage();
  const next = Promise.withResolvers<void>();
  const path = "/_api/transactions/list";
  const first = { from: "2026-01-01", to: "2026-01-31" },
    last = { from: "2026-02-01", to: "2026-02-01" };
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/min-ekonomi/transaktioner.html")
      return route.fulfill({
        contentType: "text/html",
        body: '<script>fetch("' + path + '?old");fetch("' + path + '?first")</script>',
      });
    if (url.pathname !== path) return route.abort();
    if (url.search === "?old") await next.promise;
    return route.fulfill({
      json: {
        transactionsFilter: { dateRange: url.search === "?old" ? last : first },
        transactions: [],
      },
    });
  });
  const result = await historyView(
    source,
    ["101"],
    { from: first.from, to: last.to },
    async (_, i) => {
      if (i === 2) next.resolve();
    },
    async () => false,
    1600,
  );
  assert.equal(result.historyProbe?.matched, 1);
  assert.equal(result.transactions?.scope, "selected_windows");
  if (result.transactions?.scope === "selected_windows")
    assert.equal(result.transactions.windowCoverage.gaps.length, 1);
});
test("B02 B11 B16 · tidigt svar jämförs i rätt listvy utan nytt anrop i två sessioner", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  for (const id of ["17", "17", "18"]) {
    const bank = await browser.newContext({ offline: true, serviceWorkers: "block" }),
      source = await bank.newPage();
    const observer = observeLists(bank);
    let requests = 0;
    try {
      const path = "/_api/watchlist/watchlist",
        view = "/marknad/mina-bevakningar.html";
      await bank.route("**/*", (route) => {
        const url = route.request().url();
        if (url === origin + view)
          return route.fulfill({
            contentType: "text/html",
            body:
              '<main><h1>Mina bevakningar</h1><table><tbody><tr><td><a href="/aktier/om-aktien.html/' +
              id +
              '">Test</a></td></tr></tbody></table></main>',
          });
        if (url === origin + path) {
          requests++;
          return route.fulfill({ json: [{ orderbookIds: ["17"] }] });
        }
        return route.abort();
      });
      await source.goto(origin + view);
      await source.evaluate(async (path) => {
        await (await fetch(path)).json();
      }, path);
      await observer.settle();
      const result = await collectExtras(source, [], { history: false, lists: true }, observer);
      assert.equal(result.watchlistProbe?.source, "early");
      assert.equal(
        result.watchlistProbe?.visibleMembership,
        id === "17" ? "same_visible_ids" : "mismatch",
      );
      assert.equal(requests, 1);
    } finally {
      observer.stop();
      await bank.close();
    }
  }
});
test("A04 A05 A08 P04 P05 P16 H02 · helt lokalt prov med stängning, avbrott och utan publicerad portfölj", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  for (const mode of ["cancel", "ok"]) {
    const window = Promise.withResolvers<Page>();
    const controller = new AbortController();
    const seen: string[] = [];
    const account = {
      id: "7135743",
      type: "Testkonto",
      owner: true,
      balance: { unit: "SEK", value: 1130 },
      performance: {
        ONE_YEAR: { relative: { unit: "percentage", value: 0 } },
        THREE_YEARS: { relative: { unit: "percentage", value: 0 } },
      },
    };
    const mock: Pick<Browser, "newContext"> = {
      async newContext(options) {
        const ctx = await browser.newContext({ ...options, offline: true });
        ctx.setDefaultTimeout(4500);
        if (!options?.serviceWorkers) {
          ctx.once("page", window.resolve);
          return ctx;
        }
        await ctx.route("**/*", (route) => {
          const url = route.request().url();
          seen.push(url);
          if (url === loginPage)
            return route.fulfill({
              contentType: "text/html",
              body: '<script>fetch("' + overviewPath + '");fetch("' + positionsPath + '")</script>',
            });
          if (url === origin + overviewPath)
            return route.fulfill({ json: { accounts: [account] } });
          if (url === origin + positionsPath) return route.fulfill({ json: { withOrderbook: [] } });
          return route.abort();
        });
        return ctx;
      },
    };
    const work = localCheck(mock, false, controller.signal);
    const page = await window.promise;
    await page.getByText(/Jag har tillstånd/).waitFor();
    assert.match(await page.locator("#title").innerText(), /Lokalt läsprov/);
    assert.match(await page.locator("#detail").innerText(), /Ingen portfölj delas/);
    assert.equal(await page.locator("#scope input:checked").count(), 7);
    if (mode === "cancel") {
      await page.getByText("Avbryt").click();
      assert.equal(await work, null);
      assert.equal(seen.length, 0);
    } else {
      for (const field of ["history", "lists"]) await page.locator("#" + field).uncheck();
      await page.getByText(/Jag har tillstånd/).click();
      await page.getByText(/Otillräckligt procentunderlag/).click();
      const output = await work;
      assert.equal(output?.disconnected, true);
      assert.equal(output?.result.P16, "no_positions");
      assert.equal(output?.result.A08?.length, 7);
      assert.equal(output?.result.H16.scope, "not_requested");
      assert.doesNotMatch(JSON.stringify(output), /Testkonto|7135743|1130/);
      assert.equal(seen.filter((x) => x === origin + positionsPath).length, 1);
    }
    await Promise.all(browser.contexts().map((c) => c.close()));
  }
});
test("B02 · Marknad kan ha en egen träffyta direkt runt länken", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const bank = await browser.newContext({ offline: true, serviceWorkers: "block" }),
    source = await bank.newPage();
  const requests: string[] = [];
  await bank.route("**/*", (route) => {
    requests.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      contentType: "text/html",
      body: '<header><span onmouseenter="document.querySelector(\'aside\').innerHTML=\'<a href=/marknad/mina-bevakningar.html>Mina bevakningar</a>\'"><a href="/annan" style="pointer-events:none">Marknad</a></span></header><aside></aside>',
    });
  });
  const result = await collectExtras(
    source,
    [],
    { history: false, lists: true, visibleList: true },
    undefined,
    3200,
  );
  assert.equal(result.watchlistProbe?.menuAction, "hover_parent");
  assert.deepEqual(requests, ["/min-ekonomi/oversikt.html", "/marknad/mina-bevakningar.html"]);
});

test("M07 · Båda synliga priserna och volymerna ska stämma på samma aktiesida", async (t) => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (r) => r.fulfill({ contentType: "text/html", body: "<p>Demo</p>" }));
  await page.goto(origin + "/aktier/om-aktien.html/5247");
  const levels = [
    { buySide: { price: 123.45, volume: 1234 }, sellSide: { price: 124.6, volume: 90 } },
  ];
  const at = Date.now() - 40000;
  const stock = {
    book: "5247",
    mic: "XSTO",
    currency: "SEK",
    depth: { levels, at },
    depthQuality: depthQuality({ levels, receivedTime: at }, Date.now()),
  };
  const card =
    "<mint-card><h2>Orderdjup</h2><div>" +
    ["Antal", "Köp", "Sälj", "Antal", "1 234", "123,45", "124,60", "90"]
      .map((v) => "<div>" + v + "</div>")
      .join("") +
    "</div></mint-card>";
  for (const [html, want] of [
    [card, "same_top"],
    [card + card, "ambiguous"],
    [card.replace("90", "91"), "different"],
    [card.replace("123,45", "123,46"), "different"],
    [card.replace("Sälj", "Pris"), "unrecognized"],
    [card.replace("1 234", "12 34"), "unrecognized"],
    [card.replace("<mint-card>", "<mint-card hidden>"), "not_observed"],
  ] as const) {
    await page.setContent(html);
    assert.equal(await visibleDepth(page, stock), want);
  }
  assert.equal(await visibleDepth(page, { ...stock, book: "1234" }), "not_comparable");
  assert.equal(await visibleDepth(page, { ...stock, currency: "USD" }), "not_comparable");
});
