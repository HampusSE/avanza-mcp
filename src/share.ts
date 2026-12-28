import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { chromium, type Page, type Browser } from "playwright-core";
import { ReadSession, duration, publish, privateChannel } from "./access.ts";
import { collect, selectedPortfolios, ReadFailure } from "./read-check.ts";
import { collectExtras, observeLists, listSurface } from "./extra-views.ts";
import { accountPerformance, type Account } from "./avanza.ts";
import { visibleScale, scaleTableLayout } from "./automatic-views.ts";
import { independentOptions, scaleReadiness } from "./returns.ts";
import { overviewUrl, holdingsUrl } from "./bank-navigation.ts";
import { recheck } from "./recheck.ts";
import { visiblePositions } from "./visible-positions.ts";
import { readResource } from "./extra-views.ts";
import type { Extras } from "./portfolio.ts";
import { planHistory, type Interval } from "./history.ts";
import { historyView } from "./history-view.ts";

function listMessage({ watchlists, watchlistProbe: probe }: Extras) {
  if (watchlists === undefined) return "";
  if (watchlists && probe?.source === "visible")
    return "Ofullständig lista med enbart synliga instrument-id. ";
  if (watchlists) return "Listor lästa. ";
  if (probe?.manualStep === "skipped") return "Du fortsatte utan listor. ";
  if (probe?.manualStep === "expired") return "Inget verifierat listsvar kom i tid. ";
  if (!probe?.opened) return "Listvyn kunde inte öppnas. ";
  if (!probe.requestSeen) return "Vyn öppnades men inget känt listanrop syntes. ";
  if (!probe.responseSeen) return "Listanropet fick inget svar. ";
  if (probe.responseType === "denied") return "Åtkomst till listorna nekades. ";
  if (probe.responseType === "limited") return "Listanropet begränsades av banken. ";
  if (probe.responseType !== "ok") return "Listanropet fick ett felsvar. ";
  return "Svaret för listorna kunde inte läsas. ";
}

const markup = readFileSync(new URL("../public/connect.html", import.meta.url), "utf8");
const swedishTime = (ms: number) =>
  new Date(ms).toLocaleTimeString("sv-SE", {
    timeZone: "Europe/Stockholm",
    hour: "2-digit",
    minute: "2-digit",
  });
function label(account: Account) {
  const name = account.name?.userDefinedName || account.name?.defaultName || account.type;
  return (
    stripVTControlCharacters(name)
      .replace(/[\p{Cc}\p{Cf}]/gu, "")
      .slice(0, 72) +
    " · …" +
    account.id.slice(-4)
  );
}

// Den lokala kontrollvyn och banken körs i separata webbläsarkontexter.
// Ingen kod injiceras i bankens sida. Den lokala vyn visar inga belopp.
export async function screen(
  page: Page,
  title: string,
  lead: string,
  detail: string,
  actions: string[],
  cancel = "Avbryt",
) {
  if (page.url() !== "about:blank") throw Error("Kontrollvyn stängdes.");
  await page.evaluate(
    ({ title, lead, detail, actions, cancel }) => {
      const el = (id: string) => document.getElementById(id)!;
      if (title) el("title").textContent = title;
      if (lead) el("lead").textContent = lead;
      if (detail) el("detail").textContent = detail;
      el("cancel").textContent = cancel;
      document.title = el("title").textContent + " · Avanza MCP";
      el("options").replaceChildren(
        ...actions.map((text, i) => {
          const b = document.createElement("button");
          b.textContent = text;
          b.addEventListener("click", (event) => {
            if (!event.isTrusted) return;
            document
              .querySelectorAll<HTMLButtonElement>("#options button")
              .forEach((button) => (button.disabled = true));
            el("options").dataset.choice = String(i);
          });
          return b;
        }),
      );
      delete el("options").dataset.choice;
    },
    { title, lead, detail, actions, cancel },
  );
}

async function pick(page: Page, timeout = 0) {
  const chosen = await page.waitForFunction(
    () => document.getElementById("options")?.dataset.choice,
    {},
    { timeout },
  );
  return Number(await chosen.jsonValue());
}

export async function shareWindow(
  browser: Pick<Browser, "newContext">,
  session: ReadSession,
  done: () => void,
  options: {
    preset?: boolean;
    partial?: boolean;
    visibleList?: boolean;
    positions?: boolean;
    viewsOnly?: boolean;
    repeatPositions?: boolean;
    localTest?: boolean;
  } = {},
) {
  const {
    preset = false,
    partial = false,
    visibleList = false,
    positions = false,
    viewsOnly = false,
    repeatPositions = false,
    localTest = false,
  } = options;
  const local = await browser.newContext({ locale: "sv-SE", viewport: null });
  const page = await local.newPage();
  page.once("close", done);
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && frame.url() !== "about:blank") done();
  });
  await page.setContent(markup);
  await page.locator("#readChecks").evaluate(
    (button, { prefill, viewsOnly }) => {
      if (viewsOnly) button.textContent = "Välj läsprov · 32 dagar och listor";
      function prepare() {
        const field = (id: string) => document.getElementById(id) as HTMLInputElement;
        const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
        for (const id of ["history", "lists"]) field(id).checked = true;
        if (!viewsOnly) field("scale").checked = true;
        field("to").value = today;
        field("from").value = new Date(Date.parse(today) - 31 * 86400000)
          .toISOString()
          .slice(0, 10);
        document.getElementById("dateError")!.textContent = "";
      }
      if (prefill) {
        prepare();
        document.querySelector("#scope legend")!.textContent =
          "Läsprov förvalt · Granska och ändra tillvalen före anslutning";
      }
      button.addEventListener("click", (event) => {
        if (event.isTrusted) prepare();
      });
    },
    { prefill: preset, viewsOnly },
  );
  if (preset && partial)
    await page.locator("#partial").evaluate((el) => {
      (el as HTMLInputElement).checked = true;
    });
  if (preset && visibleList) await page.locator("#visibleList").check();
  if (preset && repeatPositions && !viewsOnly) await page.locator("#repeatPositions").check();
  if (preset && positions && !viewsOnly) await page.locator("#positions").check();
  await page.locator("#audience").evaluate((node, scoped) => {
    node.textContent = scoped
      ? "Chattar med samma MCP-process kan läsa delningen."
      : "Manuell delning gäller alla lokala klienter med åtkomst till installationsmappen.";
  }, Boolean(process.env.AVANZA_READ_CHANNEL));
  if (localTest) {
    await page.evaluate(() => {
      document.querySelector("#title")!.textContent = "Lokalt läsprov";
      document.querySelector("#lead")!.textContent =
        "Logga in själv med BankID. Välj sedan egna konton för ett automatiskt prov av översikt, innehav och valda tillval. Inga order kan läggas av provet.";
      document.querySelector("#detail")!.textContent =
        "Du behöver särskilt tillstånd för automatisk läsning. Endast resultatkoder visas i terminalen. Ingen portfölj delas med AI-tjänsten eller andra lokala klienter. Provet stänger sina fönster automatiskt.";
      document.querySelector("#scope legend")!.textContent =
        "Granska tillvalen för det lokala provet";
    });
  }
  void page
    .evaluate(
      () =>
        new Promise<void>((resolve) => {
          document.getElementById("cancel")!.addEventListener("click", (event) => {
            if (event.isTrusted) resolve();
          });
        }),
    )
    .then(done, done);
  await screen(page, "", "", "", ["Jag har tillstånd · Anslut med BankID"]);
  let interval: Interval | undefined;
  for (;;) {
    await pick(page);
    const dates = await page.evaluate(() => {
      const field = (id: string) => document.getElementById(id) as HTMLInputElement;
      return {
        checked: field("history").checked,
        from: field("from").value,
        to: field("to").value,
        invalid: !field("from").validity.valid || !field("to").validity.valid,
      };
    });
    if (!dates.checked || (!dates.invalid && !dates.from && !dates.to)) break;
    try {
      planHistory(dates.from, dates.to);
      if (dates.to > new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" }))
        throw Error();
      interval = { from: dates.from, to: dates.to };
      break;
    } catch {
      await screen(page, "Kontrollera datumvalet", "", "", [
        "Jag har tillstånd · Anslut med BankID",
      ]);
      await page.locator("#dateError").evaluate((el) => {
        el.textContent =
          "Välj båda datumen i rätt ordning, högst 186 dagar till och med i dag. Eller lämna båda tomma.";
      });
    }
  }
  await page.locator("#dateError").evaluate((el) => {
    el.textContent = "";
  });
  const scope = await page.evaluate(() => {
    const checked = (id: string) => (document.getElementById(id) as HTMLInputElement).checked;
    document.getElementById("scope")!.hidden = true;
    return {
      scale: checked("scale"),
      positions: checked("positions"),
      repeatPositions: checked("repeatPositions"),
      history: checked("history"),
      partial: checked("partial"),
      lists: checked("lists"),
      visibleList: checked("lists") && checked("visibleList"),
      multiple: checked("multiple"),
    };
  });
  session.waitFor("bank");
  await screen(
    page,
    "Logga in hos Avanza",
    "Logga in med BankID i det nya Chrome-fönstret. Översikten och innehaven hämtas automatiskt.",
    "Kontrollera att det står www.avanza.se i adressfältet och att BankID gäller din egen inloggning. Återvänd hit för att välja konto om du har flera.",
    [],
  );
  const bank = await browser.newContext({
    locale: "sv-SE",
    serviceWorkers: "block",
    acceptDownloads: false,
    viewport: null,
  });
  await bank.route(/\/(_api\/trading[^/]*|order-entry)\//i, (route) =>
    ["GET", "HEAD", "OPTIONS"].includes(route.request().method())
      ? route.continue()
      : route.abort(),
  );
  const lists = scope.lists ? observeLists(bank) : undefined;
  try {
    let progress = Promise.resolve();
    const source = await bank.newPage();
    const api = await collect(
      source,
      240_000,
      (_, waitingFor) => {
        if (!waitingFor) return;
        session.waitFor(waitingFor);
        progress = screen(
          page,
          waitingFor === "holdings" ? "Hämtar innehav" : "Hämtar kontoöversikt",
          waitingFor === "holdings"
            ? "Kontoöversikten har kommit fram. Vi väntar på uppgifterna om dina innehav."
            : "Vi väntar på kontolistan från Avanza.",
          "Låt fönstret stå öppet. Om du har flera konton får du välja ett här.",
          [],
        ).catch(done);
      },
      bank,
    );
    const observed = Date.now();
    lists?.phase("selection");
    await progress;
    const chosen = await selectedPortfolios(
      api,
      async (accounts, counts) => {
        session.waitFor("account");
        const selected = new Set<Account>();
        const scaleHints = new Map(
          accounts.map((a) => [a, scope.scale ? scaleReadiness(accountPerformance(a)) : null]),
        );
        const hint = (a: Account) => {
          const state = scaleHints.get(a);
          if (!state) return "";
          if (state === "ready") return " · Procent kan prövas";
          if (state === "explicit") return " · Procent redan angiven";
          return " · Otillräckligt procentunderlag";
        };
        let focus = 0;
        for (;;) {
          const options = accounts.map(
            (a) =>
              (selected.has(a) ? "✓ " : "") +
              label(a) +
              " · " +
              (counts.get(a.id) ?? 0) +
              " innehav" +
              hint(a) +
              (selected.has(a) ? " · K" + ([...selected].indexOf(a) + 1) : "") +
              (a.owner !== true && a.isOwner !== true ? " · Ägare ej verifierad" : ""),
          );
          if (scope.multiple && selected.size)
            options.push(
              (localTest ? "Prova valda konton (" : "Dela valda konton (") + selected.size + ")",
            );
          await screen(
            page,
            "Välj konto",
            scope.multiple
              ? "Markera egna konton i önskad ordning. Första valet blir K1 och används vid tillval för innehav och procent."
              : localTest
                ? "Vilket eget konto vill du använda för det lokala provet?"
                : "Vilket av dina egna konton vill du dela med Codex?",
            "Välj bara egna konton. Kontonumren stannar i detta fönster.",
            options,
          );
          if (scope.multiple)
            await page.locator("#options").evaluate(
              (root, { focus, count }) => {
                const buttons = root.querySelectorAll("button");
                buttons.forEach((b, i) => {
                  if (i === count) b.dataset.confirm = "yes";
                  else b.setAttribute("aria-pressed", String(b.textContent?.startsWith("✓ ")));
                });
                buttons[focus]?.focus();
              },
              { focus, count: accounts.length },
            );
          await page.bringToFront();
          const index = await pick(page);
          focus = index;
          if (scope.multiple && index === accounts.length && selected.size) return [...selected];
          const item = accounts[index]!;
          if (!scope.multiple) return [item];
          if (selected.has(item)) selected.delete(item);
          else selected.add(item);
        }
      },
      scope.scale ||
        scope.multiple ||
        scope.history ||
        scope.lists ||
        scope.positions ||
        scope.repeatPositions,
      true,
    );
    if (scope.history || scope.lists || scope.repeatPositions) {
      lists?.phase("extras");
      session.waitFor("extras");
      await screen(
        page,
        "Hämtar tillval",
        "Läser bara de extra vyer du godkänt.",
        "Om uppgifter saknas markeras de som otillgängliga.",
        [],
      );
    }
    const ids = chosen.map((c) => c.id);
    let positionProbe: Extras["positionProbe"];
    if (scope.positions && session.read("status").state === "pending") {
      const current = chosen[0]!;
      positionProbe = {
        status: current.portfolio.holdings.length ? "not_observed" : "no_positions",
        average: "unavailable",
        cost: "unavailable",
      };
      const views = bank.pages().filter((p) => p.url() === holdingsUrl);
      if (views.length === 1 && current.portfolio.holdings.length) {
        const view = views[0]!;
        await view
          .locator("table tbody tr")
          .first()
          .waitFor({ state: "visible", timeout: 1800 })
          .catch(() => {});
        positionProbe = await visiblePositions(view, current.id, current.portfolio.holdings).catch(
          () => positionProbe,
        );
      }
    }
    const ranged = interval
      ? await historyView(
          source,
          ids,
          interval,
          async ({ from, to }, attempt) => {
            session.waitFor("dates");
            await screen(
              page,
              "Kontrollerar period i Avanza",
              from + " – " + to,
              "Vy " +
                attempt +
                " av högst 8. Datumfiltren ställs in automatiskt. Bara bekräftade intervall räknas.",
              ["Avsluta historikläsningen"],
            );
          },
          async () =>
            session.read("status").state !== "pending" ||
            (await page.locator("#options").getAttribute("data-choice")) === "0",
          Math.min(240000, observed + duration - Date.now() - 5000),
          scope.partial,
        )
      : undefined;
    if (interval) {
      session.waitFor("extras");
      await screen(
        page,
        "Hämtar tillval",
        "Historikläsningen är klar.",
        "Kontrollerar övriga tillval.",
        [],
      );
    }
    if (scope.lists && !scope.history) session.waitFor("lists");
    const extras = await collectExtras(
      source,
      ids,
      { ...scope, history: scope.history && !interval },
      lists,
    );
    if (ranged) Object.assign(extras, ranged);
    if (positionProbe) extras.positionProbe = positionProbe;
    if (lists) {
      if (extras.watchlistProbe?.source === "early" && extras.watchlists)
        extras.listIssues = lists.issues();
      const observations = await Promise.all(bank.pages().map(listSurface));
      const seen = lists.observation(),
        probe = extras.watchlistProbe;
      if (probe?.source === "view") {
        seen.result = "accepted";
        seen.first ??= "extras";
      } else if (seen.result === "none" && probe?.responseSeen)
        seen.result = probe.responseType === "ok" ? "format" : (probe.responseType ?? "error");
      extras.listObservation = {
        ...seen,
        surface:
          probe?.pageState === "not_found" ||
          probe?.pageState === "changed" ||
          probe?.pageState === "sign_in"
            ? "unknown"
            : probe?.automaticStep === "link" ||
                (probe?.view === "link" && probe?.destination === "loaded")
              ? "direct_link"
              : probe?.automaticStep?.includes("menu") || probe?.automaticStep === "list_control"
                ? "menu"
                : (observations.find((v) => v !== "unknown") ?? "unknown"),
      };
    }
    if (scope.repeatPositions) {
      const current = chosen[0]!;
      const repeat = await recheck(
        source,
        current.id,
        current.portfolio.holdings,
        observed,
        () => session.read("status").state === "pending",
        scope.positions,
      );
      extras.repeatProbe = repeat.repeatProbe;
      if (
        repeat.positionProbe &&
        (!positionProbe ||
          ["not_observed", "no_table", "no_account", "no_instrument"].includes(
            positionProbe.status,
          ))
      )
        extras.positionProbe = repeat.positionProbe;
    }
    if (scope.scale) {
      const first = chosen[0]!.portfolio,
        points = first.performance ?? [];
      extras.scaleProbe = "insufficient_points";
      if (independentOptions(points) && session.read("status").state === "pending") {
        extras.scaleProbe = "unavailable";
        session.waitFor("performance");
        let probe: Page | undefined;
        try {
          const view = (probe = await bank.newPage());
          await view.route("**/*", (route) =>
            readResource(route.request(), overviewUrl) ? route.fallback() : route.abort(),
          );
          const res = await view.goto(overviewUrl, {
            waitUntil: "domcontentloaded",
            timeout: 10000,
          });
          if (!res?.ok()) throw Error();
          await view
            .locator("table tbody tr")
            .first()
            .waitFor({ state: "visible", timeout: 3500 })
            .catch(() => {});
          const verified = await visibleScale(
            view,
            chosen[0]!.id,
            points,
            (result) => {
              extras.scaleProbe = result;
            },
            (periods) => {
              extras.scalePeriods = periods;
            },
            true,
          );
          if (verified) extras.scaleReceipt = verified;
          else if (
            (extras as Extras).scaleProbe === "no_account_header" &&
            view.url() === overviewUrl
          )
            extras.scaleLayout = await scaleTableLayout(view);
        } catch {
          /* Ett oklart tabellformat får aldrig påverka grunddelningen. */
        } finally {
          await probe?.close().catch(() => {});
        }
      }
    }
    session.share(
      chosen.map((c) => c.portfolio),
      observed,
      Date.now(),
      extras,
    );
    if (localTest) return;
    await screen(
      page,
      "Portföljen är ansluten",
      "Fråga Codex ”Hur ser min portfölj ut?” Uppgifterna hämtades kl. " +
        swedishTime(observed) +
        " och delas till kl. " +
        swedishTime(observed + duration) +
        " svensk tid.",
      (chosen.length === 1 ? "Ett konto delas. " : chosen.length + " konton delas. ") +
        (scope.history
          ? extras.transactions
            ? extras.transactions.scope === "selected_windows"
              ? extras.transactions.windowCoverage.gaps.length
                ? "Det finns luckor i valda perioder. "
                : "Datumintervallen är avstämda. Antalet rader är inte verifierat. "
              : extras.transactions.scope === "partial_page"
                ? "Endast delhistorik inom det gemensamma datumintervallet. "
                : "Transaktionssida läst. "
            : "Transaktioner saknas. "
          : "") +
        (extras.listIssues?.omitted ? "Vissa listor kunde inte läsas. " : listMessage(extras)) +
        (scope.scale
          ? extras.scaleReceipt
            ? "Två procentsatser avstämda lokalt. "
            : "Ingen ny procentskala bekräftad. "
          : "") +
        "Logga ut hos Avanza i andra fönstret. Stäng den här fliken för att avsluta delningen.",
      [],
      "Koppla från",
    );
    await page.bringToFront();
  } catch (error) {
    session.fail(error instanceof ReadFailure ? error.code : 31);
    if (page.isClosed()) return;
    const detail =
      error instanceof ReadFailure
        ? "Lästest " + error.code + " · " + error.message
        : "Ingen portfölj kunde läsas. Kontrollera att inloggningen slutfördes och att både översikten och innehaven visades.";
    await screen(
      page,
      "Ingen portfölj delades",
      detail,
      "Logga ut hos Avanza innan du stänger fönstret. Dela inga bankuppgifter eller skärmbilder i chatten.",
      [],
      "Avsluta",
    );
    await page.bringToFront();
  } finally {
    lists?.stop();
  }
}

async function main() {
  const session = new ReadSession();
  const stopped = Promise.withResolvers<void>();
  const done = () => stopped.resolve();
  const id = process.env.AVANZA_READ_CHANNEL;
  const shutdown = id
    ? await publish(session, done, privateChannel(id), 0)
    : await publish(session, done);
  let browser: Browser | undefined;
  // Tid i bekräftelsevyn ska inte förkorta inloggningen eller stänga en nyss visad felkod.
  let step = "consent";
  let since = Date.now();
  const monitor = setInterval(() => {
    const { state, waitingFor } = session.read("status");
    const current = String(waitingFor ?? state);
    if (step !== current) {
      step = current;
      since = Date.now();
    }
    if (state === "disconnected" || (state !== "shared" && Date.now() - since > 10 * 60_000))
      done();
  }, 1000);
  process.once("SIGINT", done);
  process.once("SIGTERM", done);
  try {
    browser = await chromium.launch({ channel: "chrome", headless: false, chromiumSandbox: true });
    browser.once("disconnected", done);
    void shareWindow(browser, session, done, {
      preset: process.argv.slice(2).includes("--read-checks"),
      partial: process.argv.slice(2).includes("--allow-partial"),
      visibleList: process.argv.slice(2).includes("--allow-visible-list"),
      positions: process.argv.slice(2).includes("--check-positions"),
      viewsOnly: process.argv.slice(2).includes("--views-only"),
      repeatPositions: process.argv.slice(2).includes("--repeat-positions"),
    }).catch(done);
    await stopped.promise;
  } finally {
    clearInterval(monitor);
    shutdown();
    await browser?.close();
  }
}
if (import.meta.main)
  main().catch(() => {
    console.error(
      "Läsläget kunde inte öppnas. Kontrollera Chrome och om en delning redan är öppen.",
    );
    process.exitCode = 1;
  });
