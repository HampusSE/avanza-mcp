import { select } from "@inquirer/prompts";
import { chromium } from "playwright-core";
import { stripVTControlCharacters } from "node:util";
import { check, Problem } from "./domain.ts";
import { checkPortfolio, collect, ReadFailure } from "./read-check.ts";

function clean(value: string) {
  return stripVTControlCharacters(value)
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .slice(0, 90);
}
const kr = (n: number) =>
  (n / 100).toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " kr";

function report(e: unknown) {
  const code = e instanceof ReadFailure ? e.code : 12;
  console.error(
    "\nLästest " +
      code +
      " · " +
      (e instanceof Problem ? e.message : "Avbrutet eller oväntat svar."),
  );
  console.error("Dela bara felkoden, inga kontouppgifter.");
  return code;
}

async function run() {
  check(
    process.stdin.isTTY && process.stdout.isTTY && process.argv.length === 2,
    "Starta lästestet i en egen terminal utan argument.",
  );
  process.title = "Avanza MCP - lokalt lästest";
  console.log("\nAVANZA MCP    /    LÄSTEST MED BANKID\n");
  console.log("Fristående test av valt konto, kassa och innehav. Inga orderverktyg.");
  console.log(
    "Automatiska verktyg kräver att du själv har kontrollerat villkoren och ditt tillstånd.",
  );
  console.log("https://www.avanza.se/sakerhet-villkor/anvandarvillkor.html");
  console.log("Saknar du särskilt tillstånd från Avanza? Välj Nej och avbryt.\n");
  const permitted = await select({
    message: "Välj med piltangenterna och tryck Enter",
    choices: [
      { name: "Nej, avsluta utan att ansluta", value: false },
      { name: "Jag har tillstånd från Avanza och vill öppna lästestet", value: true },
    ],
  });
  if (!permitted) {
    console.log("Avbrutet före anslutning.");
    return 10;
  }
  console.log("\nLogga själv in på www.avanza.se i det nya Chrome-fönstret.");
  console.log(
    "Kontrollera att BankID gäller din egen inloggning hos Avanza. Avbryt vid minsta tvekan.",
  );
  console.log(
    "Vi öppnar översikten och innehaven automatiskt. Växla sedan tillbaka hit med Alt+Tab.",
  );
  console.log("Vänta på två bockar i terminalen. Låt Chrome vara öppet medan du väljer konto här.");
  console.log("Stäng fönstret för att avbryta. Testet väntar i högst fyra minuter på svaren.\n");
  const browser = await chromium
    .launch({ channel: "chrome", headless: false, chromiumSandbox: true })
    .catch(() => {
      throw new ReadFailure(20);
    });
  try {
    const context = await browser.newContext({
      locale: "sv-SE",
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    // Extra skydd för kända ordervägar i det tillfälliga fönstret.
    await context.route(/\/(_api\/trading[^/]*|order-entry)\//i, (route) =>
      ["GET", "HEAD", "OPTIONS"].includes(route.request().method())
        ? route.continue()
        : route.abort(),
    );
    const api = await collect(
      await context.newPage(),
      240_000,
      (message) => console.log(message),
      context,
    );
    console.log("Båda svaren kom fram. Läser kontouppgifter lokalt.");
    const result = await checkPortfolio(api, (accounts) =>
      select({
        message: "Välj ditt eget konto med piltangenterna och Enter",
        choices: accounts.map((a) => ({
          name:
            clean(a.name?.userDefinedName || a.name?.defaultName || a.type) +
            " · …" +
            a.id.slice(-4),
          value: a,
        })),
      }),
    );
    console.log("\nMCP   ✓ läsläge   ✓ konto   ✓ innehav   ✓ inga orderverktyg");
    console.log("\n" + clean(result.account) + "    Kassa " + kr(result.cashOre));
    console.log(result.holdings.length + " innehav    Värde " + kr(result.holdingsOre));
    for (const h of result.holdings.slice(0, 5))
      console.log(
        "  " +
          clean(h.name) +
          "    " +
          h.quantity.toLocaleString("sv-SE", { maximumFractionDigits: 8 }) +
          " st",
      );
    if (result.holdings.length > 5)
      console.log("  … ytterligare " + (result.holdings.length - 5) + " innehav");
    console.log("\nJämför med samma konto hos Avanza. Logga sedan ut i webbläsaren.");
    const verified = await select({
      message: "Stämmer kontot, kassan och antalen ovan med Avanza?",
      choices: [
        { name: "Nej eller osäker", value: false },
        { name: "Ja, uppgifterna stämmer", value: true },
      ],
    }).catch(() => {
      throw new ReadFailure(33);
    });
    console.clear();
    console.log(
      verified
        ? "Lästest godkänt och jämförelsen bekräftad."
        : "Läsning genomförd. Jämförelsen är inte bekräftad.",
    );
    return verified ? 0 : 11;
  } catch (e) {
    const code = report(e);
    if (browser.isConnected()) {
      console.log("Chrome står kvar. Logga ut hos Avanza och stäng testfönstret när du är klar.");
      await select({
        message: "När du har loggat ut",
        choices: [{ name: "Stäng testfönstret och avsluta", value: true }],
      }).catch(() => {});
    }
    return code;
  } finally {
    await browser.close();
  }
}
run()
  .then((status) => {
    process.exitCode = status;
  })
  .catch((e) => {
    process.exitCode = report(e);
  });
