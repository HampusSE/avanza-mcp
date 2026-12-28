import { chromium, type Browser } from "playwright-core";
import { z } from "zod";
import { ReadSession } from "./access.ts";
import { shareWindow } from "./share.ts";
import { portfolioQuery, type project } from "./portfolio.ts";

type Projection = ReturnType<typeof project>;
const counts = z.enum(["unknown", "equal", "more", "inconsistent"]);
export const checks = [
  "B02",
  "B11",
  "B16",
  "A04",
  "A05",
  "A08",
  "H02",
  "H03",
  "H13",
  "H14",
  "H16",
  "P04",
  "P05",
  "P16",
] as const;
export function preview(args: string[]) {
  const viewsOnly = args[0] === "--views-only";
  const run = args.at(-1) === "--run";
  if (args.length !== Number(viewsOnly) + Number(run)) throw Error();
  return {
    run,
    viewsOnly,
    checks: viewsOnly ? checks.filter((id) => /^[BH]/.test(id)) : checks,
    days: 32,
    localOnly: true,
    positionReads: viewsOnly ? 1 : 2,
    lists: true,
    history: true,
    automaticDisconnect: true,
  };
}

// Skriv aldrig ut en projektion, generiska feltexter eller ett godtyckligt svar.
// Bara validerade resultatkoder och lokala jämförelser får lämna provet.
export function receipt(data: Projection) {
  const q = portfolioQuery(data, "portfolio_quality", {});
  if (!("historyProbe" in q) || !q.history) throw Error();
  const t = data.transactions;
  const list = q.watchlistProbe,
    obs = q.listObservation,
    history = q.historyProbe;
  const summary = (limit: number) => {
    const rows = portfolioQuery(data, "portfolio_transactions", { limit });
    const dividends = portfolioQuery(data, "portfolio_dividends", { limit });
    if (!("review" in rows) || !rows.review || !("observedDividendSek" in dividends)) throw Error();
    return {
      review: rows.review,
      total: rows.total,
      dividend: dividends.observedDividendSek,
      agree: rows.review.dividendSek === dividends.observedDividendSek,
    };
  };
  const subset = t ? summary(1) : null;
  const windows = t?.scope === "selected_windows" ? t.windowCoverage : null;
  const displays = history?.displays ?? [];
  const seenCounts = windows
    ? windows.details.map((d) => counts.parse(d.countCheck ?? "unknown"))
    : t && "countCheck" in t
      ? [counts.parse(t.countCheck)]
      : [];
  const cover =
    !!windows &&
    !windows.gaps.length &&
    windows.details.length >= 1 &&
    windows.details.every((d) => d.status === "matched" && d.countCheck === "equal") &&
    displays.length === windows.details.length &&
    displays.every(
      (d) =>
        d.coverage === "table" &&
        d.sourceCount === "equal" &&
        d.selectedRows === "same_dates_and_amounts",
    );
  return {
    B02: {
      surface: obs?.surface ?? null,
      menu: list?.menuAction ?? null,
      target: list?.marketTarget ?? null,
      obstacle: list?.hoverObstacle ?? null,
      step: list?.automaticStep ?? null,
      nav: list?.navigation ?? null,
      destination: list?.destination ?? null,
      page: list?.pageState ?? null,
      source: list?.source ?? null,
      response: obs?.result ?? null,
      rejection: list?.rejected ?? obs?.rejected ?? null,
      otherRead: list?.otherListRead === true,
    },
    B11: list?.visibleMembership ?? null,
    B16:
      list?.visibleMembership === "same_visible_ids" && list.parsed
        ? "one_observation"
        : "not_verified",
    A04: q.scaleInputs,
    A05: { status: q.scaleProbe, layout: q.scaleLayout },
    A08: q.scalePeriods?.map((c) => c.result) ?? null,
    H02: history
      ? {
          controls: history.controls,
          opened: history.openedFilter,
          confirmation: history.applyControl ?? null,
          blocker: history.filterBlocker ?? null,
          layout: history.layout ?? null,
          button: history.dateControl ?? null,
          reply: history.response,
          changed: !!windows && windows.details.filter((d) => d.status === "matched").length >= 2,
        }
      : null,
    H03: { counts: seenCounts, displays, sourceLimit: "unknown" },
    H13: {
      hasDividend: subset?.review.dividendSek != null,
      hasTax: subset?.review.withholdingTaxSek != null,
      totalsAgree: subset?.review.dividendSek != null ? subset.agree : null,
    },
    H14: {
      hasSale: subset?.review.saleAmountSek != null,
      hasCommission: subset?.review.saleCommissionSek != null,
      hasResult: subset?.review.reportedSaleResultSek != null,
    },
    H16: {
      scope: z
        .enum(["not_requested", "unavailable", "visible_page", "selected_windows", "partial_page"])
        .parse(q.history),
      matchedWindowsAndRows: cover,
      sameSummary: subset ? JSON.stringify(subset) === JSON.stringify(summary(100)) : null,
      complete: false,
    },
    P04: q.positionProbe?.status ?? null,
    P05: q.positionProbe ? { average: q.positionProbe.average, cost: q.positionProbe.cost } : null,
    P16: q.repeatProbe,
  };
}

export async function localCheck(
  browser: Pick<Browser, "newContext">,
  viewsOnly: boolean,
  signal: AbortSignal,
  progress: (stage: string) => void = () => {},
) {
  const session = new ReadSession();
  const stop = Promise.withResolvers<void>();
  let last = "";
  const poll = () => {
    const s = session.read("status");
    const stage = String(s.waitingFor ?? s.state);
    if (stage !== last) {
      last = stage;
      progress(stage);
    }
  };
  const abort = () => {
    session.read("disconnect");
    stop.resolve();
  };
  signal.addEventListener("abort", abort, { once: true });
  const timer = setInterval(poll, 300);
  try {
    if (signal.aborted) return null;
    poll();
    await Promise.race([
      shareWindow(browser, session, abort, {
        localTest: true,
        preset: true,
        partial: true,
        visibleList: true,
        positions: !viewsOnly,
        repeatPositions: !viewsOnly,
        viewsOnly,
      }),
      stop.promise,
    ]);
    const snapshot = session.read("projection");
    if (snapshot.state !== "shared" || signal.aborted) return null;
    const result = receipt(snapshot.projection as Projection);
    session.read("disconnect");
    return {
      result,
      disconnected:
        session.read("status").state === "disconnected" &&
        session.read("projection").projection === undefined,
    };
  } finally {
    clearInterval(timer);
    signal.removeEventListener("abort", abort);
    abort();
  }
}

async function main() {
  const plan = preview(process.argv.slice(2));
  if (!plan.run) {
    console.log(JSON.stringify(plan));
    return;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = setTimeout(cancel, 14 * 60000);
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ channel: "chrome", headless: false, chromiumSandbox: true });
    browser.once("disconnected", cancel);
    const report = await localCheck(browser, plan.viewsOnly, controller.signal, (stage) =>
      console.log(stage),
    );
    if (!report?.disconnected) throw Error();
    console.log(JSON.stringify(report));
  } finally {
    clearTimeout(timeout);
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
    await browser?.close();
  }
}
if (import.meta.main)
  main().catch(() => {
    console.error(
      "Inget bekräftat läsprov. Förhandsvisa med npm run check:portfolio och använd --run först efter eget beslut.",
    );
    process.exitCode = 1;
  });
