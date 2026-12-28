import { newChrome, marketPage, loadStock, searchPage, freshness } from "./stock.ts";
import { collect, ReadFailure } from "./read-check.ts";
import {
  parseAccounts,
  parsePositions,
  overviewPath,
  positionsPath,
  uniquePositions,
} from "./avanza.ts";
import { bookId, check } from "./domain.ts";
import { report } from "./report.ts";
import { inspectOrderPage } from "./form-check.ts";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser } from "playwright-core";

// Frivilligt anslutningstest. Inga kontonamn, saldon, innehav eller nycklar skrivs ut.
async function testSite() {
  const book = bookId.parse(process.argv[2] ?? "5247");
  check(
    process.argv[3] === "--tillstand",
    "Kör endast med tillstånd från Avanza. Ange orderboks-id och --tillstand.",
  );
  let browser: Browser | undefined;
  let step = "Chrome";
  try {
    browser = await newChrome(true);
    const page = await marketPage(browser, true);
    step = "BankID";
    console.log("Logga in själv hos Avanza. Testet sköter resten och avslutas automatiskt.");
    const api = await collect(page, 360000, (msg) => console.log(msg), page.context());
    step = "Kontokoppling";
    const accounts = parseAccounts(await api(overviewPath));
    const rows = parsePositions(await api(positionsPath));
    check(
      accounts.some((a) => a.owner !== false && a.isOwner !== false && a.balance?.unit === "SEK") &&
        new Set(accounts.map((a) => a.id)).size === accounts.length &&
        uniquePositions(rows) &&
        rows.every((r) => accounts.some((a) => a.id === r.account.id)),
      "Kopplingen kunde inte verifieras.",
    );
    console.log("✓ Konton och innehav har lästs automatiskt. Inga kontouppgifter har delats.");
    step = "Aktiesida";
    const src = await page.context().newPage();
    const stock = await loadStock(src, book);
    if (process.argv[4] === "--kontrollera-formular") {
      step = "Formulärkontroll";
      const { found } = await inspectOrderPage(src, book);
      console.log(
        "Kontroller som hittades",
        Object.keys(found).filter((k) => found[k]),
      );
      check(Object.values(found).every(Boolean), "Formulärets struktur stämmer inte.");
    }
    step = "Aktiesökning";
    const hits = await searchPage(src, stock.name);
    check(
      hits.some((h) => h.book === stock.book),
      "Sökningen gav ingen exakt träff.",
    );
    console.log(
      "✓ Aktiesökning och graf",
      stock.name,
      stock.bars.length,
      stock.resolution,
      freshness(stock),
      "Realtidsmarkering",
      stock.quote.isRealTime === true,
    );
    step = "Rapport";
    const local = await browser.newPage({ locale: "sv-SE", viewport: null });
    await local.setContent(report(stock));
    await local.waitForFunction(
      () => document.getElementById("cursor")?.textContent,
      {},
      { timeout: 3000 },
    );
    await local.bringToFront();
    console.log("✓ Klar. Logga gärna ut hos Avanza. Stäng grafen för att avsluta.");
    for (let i = 0; i < 180 && !local.isClosed() && browser.isConnected(); i++) await delay(1000);
  } catch (e) {
    console.error("Avbrutet vid", step, e instanceof ReadFailure ? e.code : "");
    process.exitCode = 1;
  } finally {
    await browser?.close().catch(() => {});
  }
}
testSite().catch(() => {
  console.error("Kör enbart med Avanzas tillstånd. Ange orderboks-id och --tillstand.");
  process.exitCode = 1;
});
