import { z } from "zod";
import { bookId, check, ore, type Portfolio } from "./domain.ts";

import { normalizedPeriods, alignment, boundaries, type ScaleReceipt } from "./returns.ts";
import { historyDisplay } from "./visible-history.ts";
import { differenceEvidence, historyReview } from "./history-review.ts";
import type { CapturedHistory } from "./history.ts";
export { historyRows } from "./history.ts";
import { listQuery, queryLists, type LocalList } from "./lists.ts";
export { listRows } from "./lists.ts";
import { positionProbe, repeatProbe } from "./visible-positions.ts";
import { scaleInputs, scaleReadiness, scalePeriod, periodChecks } from "./returns.ts";
type ViewError = "timeout" | "format" | "read_failed";
export const scaleLayout = z.enum([
  "no_table",
  "no_head",
  "multi_header",
  "period_labels",
  "account_label",
  "other_header",
]);
export const scaleProbe = z.enum([
  "insufficient_points",
  "unavailable",
  "no_account_header",
  "no_matching_row",
  "ambiguous",
  "missing_periods",
  "inconsistent",
  "confirmed",
]);
export const historyProbe = z.strictObject({
  displays: z.array(historyDisplay).max(8).optional(),
  controls: z.enum([
    "not_needed",
    "not_found",
    "ambiguous",
    "not_editable",
    "edited",
    "applied",
    "value_mismatch",
  ]),
  openedFilter: z.boolean(),
  filterBlocker: z
    .enum([
      "detached",
      "container",
      "different_form",
      "unsafe",
      "target",
      "other_fields",
      "table",
      "form_submit",
    ])
    .optional(),
  applyControl: z
    .enum(["missing", "blocked", "ambiguous", "outside_filter", "filter", "date_panel"])
    .optional(),
  dateControl: z
    .enum(["column", "iso_pair", "iso_single", "calendar", "period", "other"])
    .optional(),
  layout: z
    .enum(["date_pair", "one_field", "many_fields", "date_button", "custom_calendar", "none"])
    .optional(),
  response: z.enum(["none", "format", "different_dates", "matched", "denied", "limited", "error"]),
  matched: z.int().min(0).max(8),
});
const rejectedSource = z.enum(["origin", "method", "frame", "resource", "format"]);
export const watchlistProbe = z.strictObject({
  rejected: rejectedSource.optional(),
  marketTarget: z.enum(["recognized", "parameters", "other", "foreign"]).optional(),
  hoverObstacle: z
    .enum(["not_present", "offscreen", "parent", "dialog", "overlay", "unobstructed", "hidden"])
    .optional(),
  view: z.enum(["early", "link", "overview"]),
  opened: z.boolean().nullable(),
  requestSeen: z.boolean(),
  responseSeen: z.boolean(),
  responseType: z.enum(["ok", "denied", "limited", "error"]).nullable(),
  responseAfterMs: z.int().nonnegative().nullable(),
  parsed: z.boolean(),
  source: z.enum(["early", "view", "late", "visible"]).nullable(),
  automaticStep: z
    .enum([
      "link",
      "list_control",
      "menu_link",
      "menu_control",
      "official_link",
      "no_target",
      "ambiguous",
      "blocked",
    ])
    .optional(),
  manualStep: z.enum(["observed", "skipped", "expired"]).optional(),
  destination: z.enum(["loaded", "denied", "limited", "error", "blocked"]).optional(),
  pageState: z
    .enum(["list_heading", "list_control", "not_found", "sign_in", "other", "changed"])
    .optional(),
  otherListRead: z.boolean().optional(),
  menuAction: z
    .enum([
      "hover_link",
      "hover_parent",
      "hover_blocked",
      "focus_market",
      "hover_text",
      "press_market",
      "press_menu",
      "press_list",
      "market_link",
    ])
    .optional(),
  navigation: z
    .enum(["other_target", "label_only", "market", "menu", "no_navigation", "unrecognized"])
    .optional(),
  visibleMembership: z
    .enum(["not_observed", "partial", "ambiguous", "same_visible_ids", "mismatch"])
    .optional(),
});
export const observation = z.strictObject({
  firstAfterMs: z.int().nonnegative().optional(),
  rejected: rejectedSource.optional(),
  surface: z.enum(["direct_link", "menu", "heading", "unknown"]),
  first: z.enum(["initial", "selection", "extras", "manual"]).nullable(),
  result: z.enum(["accepted", "format", "denied", "limited", "error", "none"]),
});
export type Extras = {
  positionProbe?: z.infer<typeof positionProbe>;
  repeatProbe?: z.infer<typeof repeatProbe>;
  scaleLayout?: z.infer<typeof scaleLayout>;
  scaleProbe?: z.infer<typeof scaleProbe>;
  historyProbe?: z.infer<typeof historyProbe>;
  scaleReceipt?: ScaleReceipt;
  scalePeriods?: z.infer<typeof scalePeriod>[];
  historyError?: ViewError | "ambiguous_account" | "conflicting_rows";
  watchlistsError?: ViewError;
  watchlistProbe?: z.infer<typeof watchlistProbe>;
  transactions?: CapturedHistory | null;
  watchlists?: LocalList[] | null;
  listIssues?: { omitted: number; conflicts: number };
  listObservation?: z.infer<typeof observation>;
};
// Multiplicera det visade decimalvärdet före enda avrundningen till öre.
// Till exempel blir 1,005 × 1 exakt 101 öre vid avrundning uppåt på halvt öre.
function costEstimate(price: number, quantity: number) {
  if (![price, quantity].every((n) => Number.isFinite(n) && n >= 0)) return NaN;
  function decimal(n: number) {
    const [digits, exp] = String(n).split("e");
    return {
      value: BigInt(digits!.replace(".", "")),
      places: (digits!.split(".")[1]?.length ?? 0) - Number(exp ?? 0),
    };
  }
  const a = decimal(price),
    b = decimal(quantity),
    places = a.places + b.places - 2;
  const product = a.value * b.value;
  if (places <= 0) return Number(product * 10n ** BigInt(-places));
  const unit = 10n ** BigInt(places);
  return Number((product + unit / 2n) / unit);
}
function costCheck(row: Portfolio["holdings"][number]) {
  if (row.costOre == null) return "missing_cost";
  if (row.averageCostSek == null) return "missing_average";
  const estimate = costEstimate(row.averageCostSek, row.quantity);
  if (
    row.quantity <= 0 ||
    row.averageCostSek < 0 ||
    row.costOre < 0 ||
    !Number.isSafeInteger(estimate)
  )
    return "not_comparable";
  return estimate === row.costOre ? "equal_to_ore" : "different";
}
export function project(portfolios: Portfolio[], extra: Extras = {}) {
  check(portfolios.length > 0, "Inget konto valt.");
  const accounts = portfolios.map((p, i) => {
    const holdingsOre = p.holdings.reduce((n, h) => n + h.valueOre, 0);
    return {
      account: "K" + (i + 1),
      cashSek: p.cashOre / 100,
      availableWithoutCreditSek: p.availableOre == null ? null : p.availableOre / 100,
      holdingsSek: holdingsOre / 100,
      totalSek: (p.cashOre + holdingsOre) / 100,
      count: p.holdings.length,
      bankValueSek: p.bankValueOre == null ? null : p.bankValueOre / 100,
      differenceSek:
        p.bankValueOre == null ? null : (p.cashOre + holdingsOre - p.bankValueOre) / 100,
    };
  });
  const positions = portfolios.flatMap((p, i) =>
    p.holdings.map((h, n) => ({
      id: "K" + (i + 1) + "-P" + (n + 1),
      account: "K" + (i + 1),
      name: h.name,
      type: h.type,
      book: h.book,
      isin: h.isin ?? null,
      quantity: h.quantity,
      valueSek: h.valueOre / 100,
      sector: h.sector || null,
      marketCountry: h.country || null,
      averageCostSek: h.averageCostSek ?? null,
      costCheck: costCheck(h),
      costSek: h.costOre == null ? null : h.costOre / 100,
      unrealizedSek: h.costOre == null ? null : (h.valueOre - h.costOre) / 100,
    })),
  );
  const performance = portfolios.map((p, i) => ({
    account: "K" + (i + 1),
    periods: p.performance ?? [],
    normalized: normalizedPeriods("K" + (i + 1), p.performance ?? [], extra.scaleReceipt),
  }));
  const { scaleReceipt: _local, ...shared } = extra;
  return { accounts, positions, performance, ...shared };
}
type Projection = ReturnType<typeof project>;
const filter = {
  account: z
    .string()
    .regex(/^K[1-9]\d*$/)
    .optional(),
};
const page = { offset: z.int().min(0).default(0), limit: z.int().min(1).max(100).default(50) };
const dates = { from: z.iso.date().optional(), to: z.iso.date().optional() };
const one = z.strictObject(filter);
const period = z.strictObject({
  ...filter,
  ...dates,
  dateBasis: z.enum(["default", "trade", "record"]).default("default"),
  ...page,
});
export const portfolioTools = {
  accounts: ["Visa bara lokala alias för delade konton och deras värden.", z.strictObject({})],
  portfolio_overview: ["Kassa och innehav i SEK för delade konton. Värdet är beräknat.", one],
  portfolio_positions: [
    "Positioner med instrument-id, GAV och orealiserat resultat när det finns i SEK.",
    z.strictObject({ ...filter, ...page }),
  ],
  portfolio_allocation: [
    "Fördela innehaven utan kassa. Land avser handelsmarknad. Ingen fondgenomlysning.",
    z.strictObject({ ...filter, by: z.enum(["type", "marketCountry", "sector"]) }),
  ],
  portfolio_quality: ["Visa saknade fält och om ytterligare läsvyer var tillgängliga.", one],
  portfolio_performance: [
    "Bankens utveckling per konto och period med originalenhet. Kontrollera normalized och basis. Lokal avstämning gäller bara valda punkter. Blanda inte perioder eller summera procent.",
    one,
  ],
  portfolio_compare: [
    "Jämför en periods bankavkastning med motsvarande indexförändring från instrument_details. Kontrollera comparisonStatus och olika värderingstider. Räkna inte om värden vid unverified_scale.",
    z.strictObject({
      ...filter,
      period: z.enum([
        "ONE_WEEK",
        "ONE_MONTH",
        "THREE_MONTHS",
        "THIS_YEAR",
        "ONE_YEAR",
        "THREE_YEARS",
      ]),
      indexBook: bookId,
      indexChangePct: z.number().min(-100),
      indexAt: z.int().positive(),
      bankDates: boundaries.optional(),
      indexDates: boundaries.optional(),
    }),
  ],
  portfolio_risk: [
    "Koncentration efter marknadsvärde, summerad per instrument. Ofullständig utan fondgenomlysning.",
    one,
  ],
  portfolio_transactions: [
    "Läs delad historik och kontrollera scope och windowCoverage. partial_page är ett ofullständigt lokalt urval inom overlap. dateBasis väljer handelsdatum eller källans datum.",
    period,
  ],
  portfolio_dividends: [
    "Observerade utdelningar för valda datum. Ingen tolkning av källskatt. partial_page omfattar bara det gemensamma intervallet overlap. Ange alltid begränsningen.",
    period,
  ],
  watchlists: [
    "Visa delade listor med alias och publika id. Vid source visible är L1 enbart synliga rader i en tabell. Ange alltid att urvalet är ofullständigt vid partial. compare jämför två alias. preview grupperar aktivt valda id med klientens typuppgifter. Inga uppslag görs.",
    listQuery,
  ],
} as const;
export type PortfolioTool = keyof typeof portfolioTools;
function slice<T>(rows: T[], offset: number, limit: number) {
  return {
    rows: rows.slice(offset, offset + limit),
    total: rows.length,
    nextOffset: offset + limit < rows.length ? offset + limit : null,
  };
}
function sum(nums: number[]) {
  return nums.reduce((s, n) => s + ore(n), 0) / 100;
}
export function portfolioQuery(data: Projection, name: PortfolioTool, input: unknown) {
  const args = portfolioTools[name][1].parse(input);
  const key = "account" in args ? args.account : undefined;
  const accounts = data.accounts.filter((a) => !key || a.account === key);
  check(accounts.length, "Kontot ingår inte i delningen.");
  const rows = data.positions.filter((h) => !key || h.account === key);
  const total = sum(rows.map((h) => h.valueSek));
  const pct = (value: number) => (total > 0 ? Number(((100 * value) / total).toFixed(4)) : null);
  switch (name) {
    case "accounts":
      return { accounts };
    case "portfolio_performance":
      return { performance: data.performance.filter((a) => !key || key === a.account) };
    case "portfolio_compare": {
      const v = portfolioTools.portfolio_compare[1].parse(input);
      check(v.indexAt <= Date.now(), "Ogiltig indextid.");
      const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
      check(
        (!v.bankDates || v.bankDates.to <= today) &&
          (!v.indexDates ||
            v.indexDates.to <=
              new Date(v.indexAt).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" })),
        "Ogiltig period.",
      );
      const dates = alignment(v.bankDates, v.indexDates);
      const comparison = data.performance
        .filter((a) => !key || key === a.account)
        .map((a) => {
          const point = a.periods.find((p) => p.period === v.period);
          const pct =
            (a.normalized ?? normalizedPeriods(a.account, a.periods)).find(
              (p) => p.period === v.period,
            )?.returnPct ?? null;
          return {
            account: a.account,
            unit: point?.unit ?? null,
            comparisonStatus:
              point?.relative == null
                ? "missing_return"
                : pct == null
                  ? "unverified_scale"
                  : dates === "date_mismatch"
                    ? "date_mismatch"
                    : "calculated",
            returnPct: pct,
            differencePercentagePoints:
              pct === null || dates === "date_mismatch"
                ? null
                : Number((pct - v.indexChangePct).toFixed(5)),
          };
        });
      return {
        benchmark: v,
        basis: "Supplied index, source unverified",
        alignment: dates,
        dividendTreatment: "unknown",
        differenceReview: comparison.map((item) => ({
          evidence:
            item.comparisonStatus === "calculated" &&
            dates === "same_supplied_dates" &&
            item.differencePercentagePoints !== 0
              ? differenceEvidence(data.transactions, item.account, v.bankDates)
              : null,
          account: item.account,
          status:
            item.comparisonStatus !== "calculated"
              ? "insufficient_data"
              : item.differencePercentagePoints === 0
                ? "equal_at_display_precision"
                : "unexplained",
          checks:
            item.comparisonStatus !== "calculated"
              ? [item.comparisonStatus]
              : item.differencePercentagePoints === 0
                ? []
                : [
                    "valuation_time",
                    "currency",
                    "dividends",
                    "fees",
                    "tax",
                    "cash_flows",
                    ...(dates === "unknown" ? ["dates"] : []),
                  ],
          confirmedCause: null,
        })),
        comparison,
      };
    }
    case "portfolio_overview":
      return {
        accountCount: accounts.length,
        positionCount: rows.length,
        cashSek: sum(accounts.map((a) => a.cashSek)),
        holdingsSek: total,
        totalSek: sum(accounts.map((a) => a.totalSek)),
        unrealizedSek: rows.every((r) => r.unrealizedSek !== null)
          ? sum(rows.map((r) => r.unrealizedSek!))
          : null,
      };
    case "portfolio_positions": {
      const { offset, limit } = portfolioTools[name][1].parse(input);
      return slice(rows, offset, limit);
    }
    case "portfolio_risk":
    case "portfolio_allocation": {
      check(
        rows.every((r) => r.valueSek >= 0),
        "Negativa innehav kräver separat analys.",
      );
      const by =
        name === "portfolio_risk"
          ? "instrument"
          : portfolioTools.portfolio_allocation[1].parse(input).by;
      const groups = new Map<string, { ore: number; ids: string[] }>();
      for (const h of rows) {
        const label =
          by === "instrument" ? (h.isin ?? (h.book ? "book:" + h.book : h.id)) : h[by] || "Okänd";
        const group = groups.get(label) ?? { ore: 0, ids: [] };
        group.ore += ore(h.valueSek);
        group.ids.push(h.id);
        groups.set(label, group);
      }
      const distribution = [...groups]
        .map(([label, g]) => ({
          label,
          ids: g.ids,
          valueSek: g.ore / 100,
          percent: pct(g.ore / 100),
        }))
        .sort((a, b) => b.valueSek - a.valueSek || a.label.localeCompare(b.label, "sv"));
      return {
        by,
        totalSek: total,
        groups: distribution,
        ...(by === "instrument"
          ? {
              largestPct: distribution[0]?.percent ?? null,
              topFivePct: pct(sum(distribution.slice(0, 5).map((g) => g.valueSek))),
              unidentified: rows.filter((r) => !r.book && !r.isin).length,
            }
          : {}),
      };
    }
    case "portfolio_quality":
      return {
        positions: rows.length,
        missingId: rows.filter((r) => !r.book && !r.isin).length,
        missingCost: rows.filter((r) => r.costSek === null).length,
        missingSector: rows.filter((r) => !r.sector).length,
        historyError: data.historyError ?? null,
        historyProbe: data.historyProbe ? historyProbe.parse(data.historyProbe) : null,
        scaleLayout:
          data.scaleLayout && data.scaleProbe === "no_account_header" && (!key || key === "K1")
            ? scaleLayout.parse(data.scaleLayout)
            : null,
        scaleProbe:
          data.scaleProbe && (!key || key === "K1") ? scaleProbe.parse(data.scaleProbe) : null,
        scalePeriods:
          data.scaleProbe && (!key || key === "K1")
            ? z
                .array(scalePeriod)
                .length(7)
                .parse(data.scalePeriods ?? periodChecks(data.performance[0]?.periods ?? []))
            : null,
        scaleInputs:
          data.scaleProbe && (!key || key === "K1")
            ? scaleInputs.parse(scaleReadiness(data.performance[0]?.periods ?? []))
            : null,
        repeatProbe:
          data.repeatProbe && (!key || key === "K1") ? repeatProbe.parse(data.repeatProbe) : null,
        positionProbe:
          data.positionProbe && (!key || key === "K1")
            ? positionProbe.parse(data.positionProbe)
            : null,
        watchlistsError: data.watchlistsError ?? null,
        listStatus:
          data.watchlists === undefined
            ? "not_requested"
            : data.watchlists === null
              ? "unavailable"
              : data.listIssues?.omitted || data.watchlistProbe?.source === "visible"
                ? "partial"
                : !data.watchlists.length
                  ? "empty"
                  : "complete",
        omittedLists: data.listIssues?.omitted ?? 0,
        conflictingLists: data.listIssues?.conflicts ?? 0,
        listObservation: data.listObservation ? observation.parse(data.listObservation) : null,
        watchlistProbe: data.watchlistProbe ? watchlistProbe.parse(data.watchlistProbe) : null,
        history:
          data.transactions === undefined
            ? "not_requested"
            : data.transactions === null
              ? "unavailable"
              : data.transactions.scope,
        watchlists:
          data.watchlists === undefined
            ? "not_requested"
            : data.watchlists === null
              ? "unavailable"
              : "available",
      };
    case "watchlists":
      check(data.watchlists, "Bevakningslistor har inte delats eller kunde inte verifieras.");
      return {
        ...queryLists(data.watchlists, input),
        partial: !!data.listIssues?.omitted || data.watchlistProbe?.source === "visible",
        source: data.watchlistProbe?.source === "visible" ? "visible" : "response",
      };
    case "portfolio_transactions":
    case "portfolio_dividends": {
      const { from, to, offset, limit, dateBasis } = period.parse(input);
      check(!from || !to || from <= to, "Fel datumintervall.");
      const payload = data.transactions;
      check(payload, "Historik har inte delats eller kunde inte verifieras.");
      const all = payload.rows.filter(
        (t) =>
          (!key || t.account === key) && (name !== "portfolio_dividends" || t.type === "DIVIDEND"),
      );
      const dated = all.map((t) => ({
        ...t,
        filterDate:
          dateBasis === "default" ? t.date : dateBasis === "trade" ? t.tradeDate : t.recordDate,
      }));
      const filtered = dated
        .filter(
          (t) =>
            t.filterDate != null && (!from || t.filterDate >= from) && (!to || t.filterDate <= to),
        )
        .sort(
          (a, b) =>
            b.filterDate!.localeCompare(a.filterDate!) ||
            Number(a.id.slice(1)) - Number(b.id.slice(1)),
        );
      return {
        ...slice(filtered, offset, limit),
        scope: payload.scope,
        dateBasis,
        missingDate: dated.filter((t) => t.filterDate == null).length,
        windowCoverage: payload.scope === "selected_windows" ? payload.windowCoverage : null,
        countCheck: payload.scope === "selected_windows" ? null : payload.countCheck,
        ...(payload.scope === "partial_page"
          ? { selection: payload.selection, overlap: payload.overlap }
          : {}),
        range: payload.range,
        requestedRange: { from: from ?? null, to: to ?? null },
        // Avser enbart bankens datumfilter. Inte bevis på att alla rader kom med.
        withinSourceRange:
          !payload.range || !from || !to
            ? null
            : from >= payload.range.from && to <= payload.range.to,
        possiblyTruncated: payload.possiblyTruncated,
        ...(name === "portfolio_transactions" ? { review: historyReview(filtered) } : {}),
        complete: false,
        ...(name === "portfolio_dividends"
          ? {
              observedDividendSek: historyReview(filtered).dividendSek,
            }
          : {}),
      };
    }
  }
}
