import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { z } from "zod";
import type { BrowserContext, Page, Response } from "playwright-core";
import {
  parsePositions,
  uniquePositions,
  portfolioFromPositions,
  parseAccounts,
  overviewPath,
  positionsPath,
  type Connection,
  type Account,
} from "./avanza.ts";
import { check, Problem } from "./domain.ts";
import { Journal } from "./journal.ts";
import { Desk } from "./desk.ts";
import { invoke } from "./tools.ts";
import { createMcpServer } from "./server.ts";
import { bankOrigin, bankLogin, openViews } from "./bank-navigation.ts";

export const origin = bankOrigin;
export const loginPage = bankLogin;
export const readTools = ["status", "account", "holdings"] as const;
const paths = [overviewPath, positionsPath] as const;
type Path = (typeof paths)[number];
const errors = {
  20: "Chrome kunde inte starta testet.",
  21: "Inloggningssidan kunde inte öppnas.",
  22: "Fönstret stängdes innan något av de två svaren lästes.",
  23: "Kontosvaret saknades. Innehavssvaret kom fram.",
  24: "Innehavssvaret saknades. Kontosvaret kom fram.",
  25: "Inga av de två förväntade svaren kom fram.",
  26: "Ett svar gick inte att läsa som JSON.",
  27: "Inget eget konto identifierades.",
  28: "Kontots format har ändrats.",
  29: "Innehavens format har ändrats.",
  30: "Kassan saknas eller valutan är inte verifierad som SEK.",
  31: "MCP kunde inte läsa uppgifterna.",
  32: "Kontovalet avbröts.",
  33: "Jämförelsen avbröts.",
  34: "Kontots id har oväntat format.",
  35: "Orderboks-id saknas eller har oväntat format.",
  36: "Positionens värde eller valuta saknas.",
  37: "Innehavens koppling till kontot saknas.",
  38: "Instrumenttypen eller namnet saknas.",
  39: "Kontoöversikten saknar lista över konton.",
  40: "Positionssvaret saknar lista över innehav.",
  41: "Kontoägarens behörighet saknas.",
  42: "Kontots saldo har oväntat format.",
  43: "Antalet har oväntat format.",
  44: "Kontoöversikten innehöll en tom lista. Inget konto valdes.",
  45: "Inga konton kan väljas. Banken markerar att de inte är egna.",
  46: "Minst ett innehav saknar motsvarande konto i översikten. Kontrollera hos Avanza.",
  47: "Möjlig dubblett bland innehaven. Kontrollera banken.",
  48: "Det valda kontots id finns flera gånger. Testet avbryts.",
} as const;
export class ReadFailure extends Problem {
  readonly code: keyof typeof errors;
  constructor(code: keyof typeof errors) {
    super(errors[code]);
    this.code = code;
  }
}
// Skicka aldrig vidare Zod-fel eller råa banksvar.
function invalidData(error: unknown, kind: "account" | "holdings"): ReadFailure {
  if (!(error instanceof z.ZodError)) return new ReadFailure(kind === "account" ? 28 : 36);
  const path = error.issues[0]?.path ?? [];
  if (kind === "account") {
    if (path.length <= 1) return new ReadFailure(39);
    if (path.includes("id")) return new ReadFailure(34);
    if (path.includes("owner")) return new ReadFailure(41);
    if (path.includes("balance") || path.includes("buyingPowerWithoutCredit"))
      return new ReadFailure(42);
    return new ReadFailure(28);
  }
  if (path.length <= 1) return new ReadFailure(40);
  if (path.includes("orderbook")) return new ReadFailure(35);
  if (path.includes("account")) return new ReadFailure(37);
  if (path.includes("volume")) return new ReadFailure(43);
  if (path.includes("value")) return new ReadFailure(36);
  if (path.includes("instrument")) return new ReadFailure(38);
  return new ReadFailure(29);
}

// Exakt två läsvägar. Ingen läsning av inloggningsanrop eller headers.
export function readPath(method: string, url: string, status: number): Path | undefined {
  if (method !== "GET" || status !== 200) return;
  const target = new URL(url);
  if (target.origin !== origin || target.username || target.password) return;
  return paths.find((path) => target.pathname === path);
}

export async function collect(
  page: Page,
  timeoutMs = 240_000,
  progress?: (message: string, waitingFor?: "overview" | "holdings") => void,
  isolatedBank?: BrowserContext,
): Promise<Connection> {
  if (isolatedBank && isolatedBank !== page.context()) throw new ReadFailure(21);
  const answers = new Map<Path, unknown>();
  const complete = Promise.withResolvers<void>();
  let listening = true;
  let emptyOverview = false;
  function missing(closed = false) {
    complete.reject(
      new ReadFailure(
        answers.has(overviewPath)
          ? 24
          : emptyOverview
            ? 44
            : answers.has(positionsPath)
              ? 23
              : closed
                ? 22
                : 25,
      ),
    );
  }
  function closed() {
    missing(true);
  }
  function response(r: Response) {
    const path = readPath(r.request().method(), r.url(), r.status());
    if (!path || answers.has(path)) return;
    // Innehav kan öppnas i en ny flik. Tillåt bara huvudramar hos Avanza i samma tillfälliga bankfönster.
    if (isolatedBank) {
      try {
        const frame = r.frame();
        if (
          frame !== frame.page().mainFrame() ||
          frame.page().context() !== isolatedBank ||
          new URL(frame.url()).origin !== origin
        )
          return;
      } catch {
        return;
      }
    } else if (r.frame() !== page.mainFrame()) return;
    void r
      .json()
      .then((data: unknown) => {
        if (!listening || answers.has(path)) return;
        if (
          path === overviewPath &&
          z.object({ accounts: z.array(z.unknown()).length(0) }).safeParse(data).success
        ) {
          emptyOverview = true;
          progress?.("Kontolistan var tom. Väntar på en uppdaterad översikt.", "overview");
          return;
        }
        answers.set(path, data);
        progress?.(
          path === overviewPath ? "✓ Kontosvar mottaget" : "✓ Innehavssvar mottaget",
          answers.size === paths.length
            ? undefined
            : path === overviewPath
              ? "holdings"
              : "overview",
        );
        if (answers.size === paths.length) complete.resolve();
      })
      .catch(() => {
        if (listening && !answers.has(path)) complete.reject(new ReadFailure(26));
      });
  }
  const timer = setTimeout(() => missing(), timeoutMs);
  if (isolatedBank) isolatedBank.on("response", response);
  else page.on("response", response);
  page.once("close", closed);
  try {
    await Promise.all([
      page
        .goto(loginPage, { waitUntil: "domcontentloaded", timeout: 20000 })
        .then(() => {
          check(new URL(page.url()).origin === origin, "Fel webbplats. Avbryter.");
          if (isolatedBank) {
            void openViews(
              page,
              timeoutMs,
              (path) => listening && !answers.has(path as Path),
            ).catch(() => {
              if (listening) missing();
            });
          }
        })
        .catch(() => {
          throw new ReadFailure(21);
        }),
      complete.promise,
    ]);
  } finally {
    listening = false;
    clearTimeout(timer);
    if (isolatedBank) isolatedBank.off("response", response);
    else page.off("response", response);
    page.off("close", closed);
  }
  // Den här anslutningen kan bara lämna tillbaka redan lästa data.
  return snapshot(answers.get(overviewPath), answers.get(positionsPath));
}

export function snapshot(accounts: unknown, positions: unknown): Connection {
  return async (path, body) => {
    if (body === undefined && path === overviewPath) return accounts;
    if (body === undefined && path === positionsPath) return positions;
    throw new Problem("Anropet är spärrat i lästestet.");
  };
}

export async function selectedPortfolios(
  api: Connection,
  choose: (accounts: Account[], counts: ReadonlyMap<string, number>) => Promise<Account[]>,
  alwaysChoose = false,
  requireOwnerConfirmation = false,
) {
  const all = await api(overviewPath)
    .then(parseAccounts)
    .catch((e) => {
      throw invalidData(e, "account");
    });
  if (!all.length) throw new ReadFailure(44);
  const eligible = all.filter((a) => a.isOwner !== false && a.owner !== false);
  if (!eligible.length) throw new ReadFailure(45);
  const rows = await api(positionsPath)
    .then(parsePositions)
    .catch((e) => {
      throw invalidData(e, "holdings");
    });
  const counts = new Map<string, number>();
  for (const { account } of rows) counts.set(account.id, (counts.get(account.id) ?? 0) + 1);
  if (rows.some((row) => !all.some((a) => a.id === row.account.id))) throw new ReadFailure(46);
  // Ett entydigt konto visas direkt. Vid flera konton väljs en maskerad rad lokalt.
  // En saknad ägarflagga accepteras enbart för den isolerade avläsningen.
  const choices =
    eligible.length === 1 &&
    !alwaysChoose &&
    (!requireOwnerConfirmation || eligible[0]?.owner === true || eligible[0]?.isOwner === true)
      ? [eligible[0]!]
      : await choose(eligible, counts).catch(() => {
          throw new ReadFailure(32);
        });
  check(choices.length > 0 && new Set(choices).size === choices.length, "Okänt kontoval.");
  return choices.map((selected) => {
    check(eligible.includes(selected), "Okänt kontoval.");
    if (all.filter((a) => a.id === selected.id).length !== 1) throw new ReadFailure(48);
    if (selected.balance?.unit !== "SEK") throw new ReadFailure(30);
    if (!uniquePositions(rows.filter((r) => r.account.id === selected.id)))
      throw new ReadFailure(47);
    try {
      return { portfolio: portfolioFromPositions(selected, rows), id: selected.id };
    } catch (e) {
      throw invalidData(e, "holdings");
    }
  });
}
export async function selectedPortfolio(
  api: Connection,
  choose: (accounts: Account[], counts: ReadonlyMap<string, number>) => Promise<Account>,
) {
  return (await selectedPortfolios(api, async (a, c) => [await choose(a, c)]))[0]!.portfolio;
}

export async function checkPortfolio(
  api: Connection,
  choose: (accounts: Account[]) => Promise<Account>,
) {
  const portfolio = await selectedPortfolio(api, choose);
  // En isolerad ögonblicksbild. Inget konto får handelsbehörighet, inte ens efter manuell matchning.
  const blocked = async (): Promise<never> => {
    throw new Problem("Spärrat i lästestet.");
  };
  const journal = new Journal();
  const desk = new Desk(
    {
      kind: "live",
      portfolio: async () => portfolio,
      send: blocked,
      quote: blocked,
      search: blocked,
      orders: blocked,
      transactions: blocked,
    },
    journal,
    "read",
    {
      books: [],
      sides: [],
      maxOrderSek: 0,
      maxDaySek: 0,
      deviationBps: 0,
    },
  );
  const session = { environment: "live", mode: "read" } as const;
  const server = createMcpServer(
    session,
    async (name, args) => ({
      isError: false,
      result: { ...session, result: await invoke(desk, name, args) },
    }),
    readTools,
  );
  const client = new Client({ name: "lokalt-lastest", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(a);
    await client.connect(b);
    const { tools } = await client.listTools();
    check(
      tools.length === readTools.length &&
        readTools.every((name) =>
          tools.some(
            (t) =>
              t.name === name &&
              t.annotations?.readOnlyHint === true &&
              !t.annotations.destructiveHint,
          ),
        ),
      "Fel verktyg eller behörighet.",
    );
    async function read(name: (typeof readTools)[number]) {
      const r = await client.callTool({ name, arguments: {} });
      check(!r.isError, "MCP kunde inte läsa " + name + ". Kontrollera konto och svarsformat.");
      return z
        .object({ environment: z.literal("live"), mode: z.literal("read"), result: z.unknown() })
        .parse(r.structuredContent).result;
    }
    z.object({ environment: z.literal("live"), mode: z.literal("read") }).parse(
      await read("status"),
    );
    const account = z
      .object({ account: z.string(), cashOre: z.int(), holdingsOre: z.int() })
      .parse(await read("account"));
    const { holdings } = z
      .object({
        holdings: z.array(z.object({ name: z.string(), quantity: z.number(), valueOre: z.int() })),
      })
      .parse(await read("holdings"));
    check(account.account === portfolio.account, "Kontot stämmer inte.");
    check(
      holdings.reduce((n, h) => n + h.valueOre, 0) === account.holdingsOre,
      "Innehavssumman stämmer inte.",
    );
    return { ...account, holdings };
  } catch {
    throw new ReadFailure(31);
  } finally {
    await client.close();
    await server.close();
    journal.close();
  }
}
