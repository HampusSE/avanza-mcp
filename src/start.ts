import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { parseArgs } from "node:util";
import { z } from "zod";
import { input, password, select } from "@inquirer/prompts";
import { avanza, connection, login } from "./avanza.ts";
import {
  check,
  modeSchema,
  limitsSchema,
  bookId,
  message,
  type Mode,
  type Limits,
  Problem,
} from "./domain.ts";
import { Desk } from "./desk.ts";
import { demo, demoLimits } from "./demo.ts";
import { Journal } from "./journal.ts";
import { endpoint } from "./http.ts";
import { directory, root, sessionPath } from "./local.ts";

const disabled: Limits = { books: [], sides: [], maxOrderSek: 0, maxDaySek: 0, deviationBps: 0 };
function settings(mode: Mode) {
  const path = join(root, "avanza.local.json");
  if (mode !== "read") check(existsSync(path), "Ange dina handelsgränser i avanza.local.json.");
  const data = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const config = z
    .strictObject({
      limits: limitsSchema.optional(),
      sectors: z.record(bookId, z.string().trim().min(1).max(60)).default({}),
    })
    .parse(data);
  check(mode === "read" || config.limits, "Handelsgränser saknas.");
  check(mode === "read" || config.limits?.feeReserveSek, "Ange feeReserveSek för handel.");
  return { limits: mode === "read" ? disabled : config.limits!, sectors: config.sectors };
}
async function bank(mode: Mode) {
  check(process.stdin.isTTY && process.stdout.isTTY, "Bankläge kräver en egen terminal.");
  const { limits, sectors } = settings(mode);
  console.log(
    "Automatiska verktyg kräver att du själv har kontrollerat villkoren och ditt tillstånd. Avbryt om du saknar särskilt tillstånd. Uppgifter från valt konto kan skickas till din AI-tjänst.",
  );
  console.log(
    "Du ansvarar för dina beslut, dina anslutningar och alla kostnader. Inga garantier lämnas. Läs ANSVAR.md och SECURITY.md.",
  );
  const api = connection();
  const accounts = await login(
    api,
    await input({ message: "Användarnamn" }),
    await password({ message: "Lösenord" }),
    () => password({ message: "Engångskod från autentiseringsappen" }),
  );
  check(accounts.length, "Inget eget konto hittades.");
  const account = await select({
    message: "Dela ett konto under den här sessionen",
    choices: accounts.map((a) => ({ name: a.type + " · …" + a.id.slice(-4), value: a })),
  });
  if (mode !== "read") {
    console.log("Riktiga order på " + account.type + " …" + account.id.slice(-4), limits);
    const phrase = mode === "manual" ? "MANUELL HANDEL" : "AUTOMATISK HANDEL";
    check(
      (await input({ message: "Skriv " + phrase + " för att aktivera riktiga order" })) === phrase,
      "Handeln aktiverades inte.",
    );
  }
  return { broker: avanza(api, account, sectors), limits, db: "live-" + account.id + ".sqlite" };
}
async function start() {
  const { values } = parseArgs({
    options: {
      live: { type: "boolean", default: false },
      open: { type: "boolean", default: false },
      mode: { type: "string", default: "read" },
    },
  });
  const mode = modeSchema.parse(values.mode);
  const live = values.live;
  if (values.open && live) throw new Problem("Automatisk öppning är bara tillgänglig i demot.");
  const port = live ? 14172 : 14171;
  const app = endpoint();
  app.server.listen(port, "127.0.0.1");
  try {
    await once(app.server, "listening");
  } catch {
    throw new Problem("Porten är upptagen. Stäng den tidigare panelen först.");
  }
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const connected = live ? await bank(mode) : null;
    const journal = new Journal(join(directory, connected?.db ?? "demo.sqlite"));
    const desk = new Desk(
      connected?.broker ?? demo(journal),
      journal,
      mode,
      connected?.limits ?? demoLimits,
    );
    app.attach(desk);
    const path = sessionPath(live);
    writeFileSync(
      path,
      JSON.stringify({ port, key: app.agent, environment: desk.broker.kind, mode }),
      { mode: 0o600 },
    );
    let closing = false;
    function stop() {
      if (closing) return;
      closing = true;
      desk.pause();
      rmSync(path, { force: true });
      app.server.close(() => {
        journal.close();
        process.exit(0);
      });
    }
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    console.log(live ? "BANK · valt konto" : "DEMO · fiktiva innehav", mode);
    console.log("\nÖppna din privata panel i webbläsaren. Dela inte länken.\n");
    const url = "http://127.0.0.1:" + port + "/#" + app.admin;
    console.log(url);
    console.log("\nLåt terminalen vara öppen. Avsluta med Ctrl+C.");
    if (values.open && !live) {
      // En tillfällig profil håller länken borta från vanlig webbhistorik.
      const { chromium } = await import("playwright-core");
      const chrome = await chromium
        .launch({ channel: "chrome", headless: false, chromiumSandbox: true })
        .catch(() => null);
      if (chrome) {
        try {
          const page = await chrome.newPage({ serviceWorkers: "block" });
          await page.goto(url, { waitUntil: "domcontentloaded", timeout: 8000 });
          chrome.once("disconnected", stop);
        } catch {
          await chrome.close().catch(() => {});
          console.log("Öppna länken ovan i din webbläsare.");
        }
      } else console.log("Chrome hittades inte. Öppna länken ovan i din webbläsare.");
    }
  } catch (error) {
    app.server.close();
    throw error;
  }
}
start().catch((e) => {
  console.error(message(e));
  process.exitCode = 1;
});
