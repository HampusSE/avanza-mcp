import type { BrowserContext, Page, Request, Response } from "playwright-core";
import { z } from "zod";
import { bankOrigin } from "./bank-navigation.ts";
import { HistoryIssue } from "./history.ts";
import { historyRows, type Extras } from "./portfolio.ts";
import {
  navigateLists,
  hoverObstacle,
  listsView,
  listName,
  overview,
  listLocation,
  listNavigation,
  marketTarget,
} from "./list-navigation.ts";
import { visibleList, visibleBooks } from "./visible-list.ts";
import { parseLists } from "./lists.ts";
type Observation = NonNullable<Extras["listObservation"]>;
export async function listSurface(page: Page): Promise<Observation["surface"]> {
  try {
    if (new URL(page.url()).origin !== bankOrigin) return "unknown";
    const name = listName;
    if (await page.getByRole("heading", { name }).first().isVisible()) return "heading";
    const path = await listsView(page);
    if (path && path !== overview) return "direct_link";
    for (const role of ["button", "menuitem", "tab"] as const) {
      if (await page.getByRole(role, { name }).first().isVisible()) return "menu";
    }
  } catch {
    /* Stängd eller utbytt vy. */
  }
  return "unknown";
}

const listPath = "/_api/watchlist/watchlist";
type Probe = NonNullable<Extras["watchlistProbe"]>;
const jsonResponse = (r: Response) =>
  /^application\/json(?:\s*;|$)/i.test(r.headers()["content-type"] ?? "");

// Vissa sessioner läser listorna redan när de första bankvyerna öppnas.
// Lyssnaren skapas enbart vid aktivt tillval. Spara bara alias och publika id.
export function observeLists(bank: BrowserContext) {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  let latest: ReturnType<typeof parseLists> | undefined;
  let phase: NonNullable<Observation["first"]> = "initial";
  const observation: Observation = { surface: "unknown", first: null, result: "none" };
  let stopped = false;
  let received = 0,
    accepted = 0;
  const dedicated = new WeakSet<Page>();
  const pending = new Set<Promise<void>>();
  function read(r: Response) {
    try {
      if (new URL(r.url()).pathname !== listPath) return;
      const frame = r.frame();
      if (
        frame.page().context() !== bank ||
        dedicated.has(frame.page()) ||
        new URL(frame.url()).origin !== bankOrigin
      )
        return;
      const rejected = sourceRejection(r.request(), frame.page(), listPath);
      if (rejected) {
        observation.rejected ??= rejected;
        return;
      }
      const seq = ++received;
      const afterMs = elapsed();
      const at = phase;
      if (r.status() !== 200) {
        latest = undefined;
        accepted = seq;
        observation.result = [401, 403].includes(r.status())
          ? "denied"
          : r.status() === 429
            ? "limited"
            : "error";
        return;
      }
      if (!jsonResponse(r)) {
        latest = undefined;
        accepted = seq;
        observation.rejected = "format";
        observation.result = "format";
        return;
      }
      const task = r
        .json()
        .then((raw) => {
          if (stopped || seq < accepted) return;
          latest = parseLists(raw);
          observation.first ??= at;
          observation.firstAfterMs ??= afterMs;
          observation.result = "accepted";
          accepted = seq;
        })
        .catch(() => {
          if (!stopped && seq === received) {
            latest = undefined;
            accepted = seq;
            observation.result = "format";
          }
        });
      pending.add(task);
      void task.finally(() => pending.delete(task));
    } catch {
      /* En stängd flik får inte bryta delningen. */
    }
  }
  bank.on("response", read);
  return {
    elapsed,
    markView: (afterMs: number) => {
      if (observation.firstAfterMs === undefined || afterMs < observation.firstAfterMs) {
        observation.first = "extras";
        observation.firstAfterMs = afterMs;
      }
    },
    current: () => latest?.lists,
    async settle() {
      if (!pending.size) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all([...pending]),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 1200);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    seen: () => received > 0 || observation.rejected !== undefined,
    issues: () =>
      latest?.omitted ? { omitted: latest.omitted, conflicts: latest.conflicts } : undefined,
    phase: (next: NonNullable<Observation["first"]>) => {
      phase = next;
    },
    observation: () => ({ ...observation }),
    exclude: (page: Page) => dedicated.add(page),
    stop: () => {
      stopped = true;
      bank.off("response", read);
      pending.clear();
      latest = undefined;
    },
  };
}

function sourceRejection(req: Request, page: Page, path: string): Probe["rejected"] {
  try {
    const u = new URL(req.url());
    if (u.origin !== bankOrigin || u.username || u.password || u.pathname !== path) return "origin";
    if (req.frame() !== page.mainFrame()) return "frame";
    if (req.method() !== "GET") return "method";
    if (!["fetch", "xhr"].includes(req.resourceType())) return "resource";
    return undefined;
  } catch {
    return "frame";
  }
}
export function viewRequest(req: Request, page: Page, path: string) {
  return !sourceRejection(req, page, path);
}
export function viewPath(r: Response, page: Page, path: string) {
  return r.status() === 200 && viewRequest(r.request(), page, path);
}

// Avanzas läsvyer hämtar programkod och stilmallar från en separat värd.
// CDN får bara leverera statiska resurser, aldrig dokument eller datasvar.
export function readResource(
  req: Pick<Request, "url" | "method" | "isNavigationRequest" | "resourceType">,
  target: string,
  allowSlug = false,
) {
  const u = new URL(req.url());
  if (u.username || u.password || !["GET", "HEAD", "OPTIONS"].includes(req.method())) return false;
  if (req.isNavigationRequest())
    return (
      u.origin === bankOrigin &&
      (req.url() === target || (allowSlug && u.pathname.startsWith(new URL(target).pathname + "/")))
    );
  if (u.origin === bankOrigin)
    return !/^\/(?:handla\/order|_api\/(?:trading|order-entry))/i.test(u.pathname);
  if (u.origin !== "https://cdn.avanza.se" || req.method() !== "GET") return false;
  if (req.resourceType() === "font") return u.pathname.startsWith("/versioned-assets/mint-fonts/");
  return (
    ["script", "stylesheet"].includes(req.resourceType()) &&
    u.pathname.startsWith("/frontend/resources/")
  );
}

// Läs bara det som den särskilt valda vyn laddar i en ny flik. Ingen återanvändning av cookies utanför Chrome.
class ListTargetMissing extends Error {}
async function capture(
  source: Page,
  view: string,
  path: string,
  probe?: Probe,
  early?: ReturnType<typeof observeLists>,
  timeout = 18000,
  onVisible?: (books: string[]) => void,
) {
  const page = await source.context().newPage();
  let firstMs: number | undefined;
  try {
    // Håll den särskilda flikens svar åtskilda från den tidiga lyssnaren.
    early?.exclude(page);
    const start = performance.now();
    if (probe) {
      page.on("request", (req) => {
        if (viewRequest(req, page, path)) probe.requestSeen = true;
        else if (new URL(req.url()).pathname === path)
          probe.rejected ??= sourceRejection(req, page, path);
        // Ingen läsning av nya sökvägar. Diagnosen skiljer en annan listvy
        // från en sida helt utan kända listrelaterade GET-anrop.
        else if (
          req.method() === "GET" &&
          ["xhr", "fetch"].includes(req.resourceType()) &&
          /^https:\/\/www\.avanza\.se\/_api\/(?:[a-z-]+\/)?watch-?lists?(?:[/?-]|$)/i.test(
            req.url(),
          )
        ) {
          try {
            if (req.frame() === page.mainFrame()) probe.otherListRead = true;
          } catch {
            /* Ingen åtkomlig ram. */
          }
        }
      });
    }
    // Ett matchande felsvar avbryter listprovet. Läs aldrig dess innehåll.
    const matches = (r: Response) => {
      if (!probe) return viewPath(r, page, path);
      if (!viewRequest(r.request(), page, path)) return false;
      firstMs ??= early?.elapsed();
      probe.responseSeen = true;
      probe.responseAfterMs = Math.round(performance.now() - start);
      const status = r.status();
      if (status === 200) probe.responseType = "ok";
      else if (status === 401 || status === 403) probe.responseType = "denied";
      else if (status === 429) probe.responseType = "limited";
      else probe.responseType = "error";
      return true;
    };
    let target = bankOrigin + view;
    await page.route("**/*", (route) => {
      return readResource(route.request(), target) ? route.fallback() : route.abort();
    });
    let responseTimeout: Error | undefined;
    const [r] = await Promise.all([
      page.waitForResponse(matches, { timeout }).catch((e: unknown) => {
        if (!onVisible || !(e instanceof Error) || e.name !== "TimeoutError") throw e;
        responseTimeout = e;
        return null;
      }),
      (async () => {
        const go = async (path: string) => {
          target = bankOrigin + path;
          if (probe && listLocation(path)) probe.destination = "blocked";
          const response = await page.goto(target, {
            waitUntil: "domcontentloaded",
            timeout: Math.max(1, timeout - (performance.now() - start)),
          });
          if (probe && listLocation(path) && response && page.url() === target) {
            probe.destination = response.ok()
              ? "loaded"
              : [401, 403].includes(response.status())
                ? "denied"
                : response.status() === 429
                  ? "limited"
                  : "error";
          }
          if (!response?.ok() || page.url() !== target) throw Error();
        };
        await go(view);
        if (!probe) return;
        probe.opened = true;
        if (view !== overview || probe.requestSeen) return;
        const kind = await marketTarget(page).catch(() => undefined);
        if (kind) probe.marketTarget = kind;
        const step = await navigateLists(
          page,
          () => probe.requestSeen || !!early?.seen(),
          go,
          timeout - (performance.now() - start),
          (action) => {
            probe.menuAction = action;
          },
        );
        if (step !== "page_response") probe.automaticStep = step;
        if (step === "blocked" && probe.menuAction === "hover_blocked")
          probe.hoverObstacle = await hoverObstacle(page).catch(() => undefined);
        if (step === "blocked" || step === "ambiguous") throw Error();
        if (step === "no_target") {
          probe.navigation = await listNavigation(page).catch(() => "unrecognized" as const);
          if (!probe.marketTarget) {
            const after = await marketTarget(page).catch(() => undefined);
            if (after) probe.marketTarget = after;
          }
          if (!probe.requestSeen && !early?.seen()) throw new ListTargetMissing();
        }
      })(),
    ]);
    if (!r) {
      const eligible = () =>
        page.url() === target &&
        probe?.destination === "loaded" &&
        !probe.requestSeen &&
        !probe.rejected &&
        !probe.otherListRead &&
        !early?.seen();
      if (onVisible && eligible() && (await listPageState(page)) === "list_heading") {
        const result = await visibleBooks(page);
        if (
          typeof result !== "string" &&
          (await listPageState(page)) === "list_heading" &&
          eligible()
        )
          onVisible(result.books);
      }
      throw responseTimeout;
    }
    if (page.url() !== target || !viewPath(r, page, path)) throw Error();
    if (
      probe?.destination === "loaded" &&
      ["not_found", "sign_in", "changed"].includes(await listPageState(page))
    )
      throw Error();
    if (probe && !jsonResponse(r)) {
      probe.rejected = "format";
      throw new SyntaxError();
    }
    const raw: unknown = await r.json();
    if (probe?.destination === "loaded") {
      const { lists, omitted } = parseLists(raw);
      probe.visibleMembership = omitted
        ? "partial"
        : await visibleList(page, lists).catch(() => "not_observed" as const);
    }
    if (probe && firstMs !== undefined) {
      parseLists(raw);
      early?.markView(firstMs);
    }
    return raw;
  } finally {
    if (
      probe?.opened &&
      probe.view === "overview" &&
      !probe.requestSeen &&
      !probe.navigation &&
      !probe.destination &&
      !page.isClosed()
    ) {
      probe.navigation = await listNavigation(page).catch(() => "unrecognized" as const);
      if (!probe.marketTarget) {
        const kind = await marketTarget(page).catch(() => undefined);
        if (kind) probe.marketTarget = kind;
      }
    }
    if (probe?.destination === "loaded" && !page.isClosed()) {
      probe.pageState = await listPageState(page).catch(() => "changed" as const);
    }
    await page.close().catch(() => {});
  }
}
export async function listPageState(page: Page) {
  if (
    !page.url().startsWith(bankOrigin + "/") ||
    !listLocation(page.url().slice(bankOrigin.length))
  )
    return "changed";
  const heading = (name: RegExp) => page.getByRole("heading", { name }).first().isVisible();
  if (
    /^(?:Sidan hittades inte|404)(?:\s*[-–|]|$)/i.test(await page.title()) ||
    (await heading(
      /(?:sidan (?:kunde inte hittas|finns inte|hittades inte)|404|hittar inte sidan|nu blev något fel)/i,
    ))
  )
    return "not_found";
  if (await heading(/^Logga in(?: på Avanza)?$/i)) return "sign_in";
  if (await heading(listName)) return "list_heading";
  for (const role of ["button", "tab", "menuitem"] as const)
    if (await page.getByRole(role, { name: listName }).first().isVisible()) return "list_control";
  return "other";
}
export async function collectExtras(
  page: Page,
  ids: string[],
  scope: { history: boolean; lists: boolean; visibleList?: boolean },
  early?: ReturnType<typeof observeLists>,
  listTimeout = 18000,
): Promise<Extras> {
  const extras: Extras = {};
  const failure = (e: unknown) =>
    e instanceof z.ZodError || e instanceof SyntaxError
      ? "format"
      : e instanceof ListTargetMissing || (e instanceof Error && e.name === "TimeoutError")
        ? "timeout"
        : "read_failed";
  if (scope.history)
    extras.transactions = await capture(
      page,
      "/min-ekonomi/transaktioner.html",
      "/_api/transactions/list",
    )
      .then((raw) => historyRows(raw, ids))
      .catch((e) => {
        extras.historyError = e instanceof HistoryIssue ? e.code : failure(e);
        return null;
      });
  if (scope.lists) {
    await early?.settle();
    const ready = early?.current();
    if (ready) {
      extras.watchlists = ready;
      const issues = early?.issues();
      if (issues) extras.listIssues = issues;
      extras.watchlistProbe = {
        view: "early",
        opened: null,
        requestSeen: true,
        responseSeen: true,
        responseType: "ok",
        responseAfterMs: null,
        parsed: true,
        source: "early",
      };
      // Ett svar kan redan ha kommit i en öppen listvy. Jämför bara där,
      // och kasta jämförelsen om lyssnaren har fått ett nyare svar.
      const views = page
        .context()
        .pages()
        .filter(
          (p) =>
            p.url().startsWith(bankOrigin + "/") && listLocation(p.url().slice(bankOrigin.length)),
        );
      if (
        !issues &&
        views.length === 1 &&
        (await listPageState(views[0]!).catch(() => "changed")) === "list_heading"
      ) {
        const visible = await visibleList(views[0]!, ready).catch(() => "not_observed" as const);
        await early?.settle();
        if (early?.current() !== ready) {
          extras.watchlists = null;
          extras.watchlistsError = "read_failed";
          extras.watchlistProbe.parsed = false;
          extras.watchlistProbe.source = null;
        } else extras.watchlistProbe.visibleMembership = visible;
      }
      return extras;
    }
    if (early?.seen()) {
      extras.watchlists = null;
      extras.watchlistsError = early.observation().result === "format" ? "format" : "read_failed";
      extras.listObservation = early.observation();
      return extras;
    }
    const view = await listsView(page);
    if (view === null) {
      extras.watchlists = null;
      extras.watchlistsError = "read_failed";
      extras.watchlistProbe = {
        view: "overview",
        opened: false,
        requestSeen: false,
        responseSeen: false,
        responseType: null,
        responseAfterMs: null,
        parsed: false,
        source: null,
        automaticStep: "ambiguous",
      };
      return extras;
    }
    const probe: Probe = {
      view: view === overview ? "overview" : "link",
      opened: false,
      requestSeen: false,
      responseSeen: false,
      responseType: null,
      responseAfterMs: null,
      parsed: false,
      source: null,
    };
    let visible: string[] | undefined;
    try {
      const { lists, omitted, conflicts } = parseLists(
        await capture(
          page,
          view,
          listPath,
          probe,
          early,
          listTimeout,
          scope.visibleList
            ? (books) => {
                visible = books;
              }
            : undefined,
        ),
      );
      extras.watchlists = lists;
      if (omitted) extras.listIssues = { omitted, conflicts };
      probe.parsed = true;
      probe.source = "view";
    } catch (e) {
      await early?.settle();
      extras.watchlists = early?.current() ?? null;
      if (extras.watchlists) probe.source = "early";
      else if (
        visible &&
        !early?.seen() &&
        !probe.requestSeen &&
        !probe.rejected &&
        !probe.otherListRead &&
        probe.pageState === "list_heading"
      ) {
        extras.watchlists = [{ id: "L1", books: visible }];
        probe.source = "visible";
        probe.visibleMembership = "partial";
      } else
        extras.watchlistsError =
          probe.rejected === "format"
            ? "format"
            : probe.rejected || (probe.responseSeen && probe.responseType !== "ok")
              ? "read_failed"
              : failure(e);
    }
    // Svarsfristen kan löpa ut precis före menyletningen. Beskriv då det
    // observerade utfallet oavsett vilken väntan som avslutades först.
    if (
      probe.view === "overview" &&
      probe.opened &&
      !probe.requestSeen &&
      extras.watchlistsError === "timeout"
    )
      probe.automaticStep ??= "no_target";
    extras.watchlistProbe = { ...probe };
  }
  return extras;
}
