import type { Page } from "playwright-core";
import { z } from "zod";
import { bookId } from "./domain.ts";
import type { periodSeries, periodCoverage } from "./financials.ts";

type Series = z.infer<typeof periodSeries>;
const periodKey = { financialYear: z.int().min(1900).max(2200), quarter: z.int().min(1).max(4) };
const observedPoint = z.strictObject({
  ...periodKey,
  raw: z.number().nullable(),
  onlyEstimate: z.boolean(),
});
const reportPoint = z.strictObject({
  ...periodKey,
  fromOperations: z.number(),
  afterInvestment: z.number(),
});
export const flowInput = z.strictObject({
  operation: z.literal("flowBasis"),
  observed: z.strictObject({ book: bookId, quarters: z.array(observedPoint).length(4) }),
  reference: z.strictObject({
    book: bookId,
    currency: z.string().regex(/^[A-Z]{3}$/),
    quarters: z.array(reportPoint).length(4),
    decimals: z.int().min(0).max(6),
  }),
  rawPerReportedUnit: z.union([z.literal(1), z.literal(1000), z.literal(1000000)]),
});

// Samma faktor i alla fyra kvartal. Ett exakt värde i en årsserie
// utesluter inte att de underliggande kvartalen följer olika definitioner.
export function flowBasis({
  observed,
  reference,
  rawPerReportedUnit: factor,
}: z.infer<typeof flowInput>) {
  const unavailable = (reason: string) => ({
    status: "unavailable",
    reason,
    verified: false,
    value: null,
  });
  if (observed.book !== reference.book) return unavailable("different_book");
  const index = (p: { financialYear: number; quarter: number }) => p.financialYear * 4 + p.quarter;
  const order = (a: Parameters<typeof index>[0], b: Parameters<typeof index>[0]) =>
    index(a) - index(b);
  const rows = observed.quarters.toSorted(order),
    refs = reference.quarters.toSorted(order);
  if (rows.some((p, i) => index(p) !== index(rows[0]!) + i || index(p) !== index(refs[i]!)))
    return unavailable("different_periods");
  if (rows.some((p) => p.onlyEstimate || p.raw === null)) return unavailable("missing_actual");
  const matches = rows.map((p, i) => {
    const ref = refs[i]!,
      v = p.raw! / factor;
    const fits = (x: number) =>
      Math.abs(v - x) <= 0.5 * 10 ** -reference.decimals + Number.EPSILON * Math.abs(x);
    const a = fits(ref.fromOperations),
      b = fits(ref.afterInvestment);
    return {
      financialYear: p.financialYear,
      quarter: p.quarter,
      match: a && b ? "ambiguous" : a ? "from_operations" : b ? "after_investment" : "neither",
    };
  });
  const kinds = new Set(matches.map((m) => m.match));
  const status =
    kinds.has("after_investment") && kinds.has("from_operations")
      ? "mixed_basis"
      : kinds.has("neither") || kinds.has("ambiguous")
        ? "inconclusive"
        : "consistent_pattern";
  return {
    status,
    book: observed.book,
    matches,
    referenceCurrency: reference.currency,
    rawPerReportedUnit: factor,
    verified: false,
    value: null,
  };
}
type Coverage = z.infer<typeof periodCoverage>;
type Point = NonNullable<Series["Year"]["company"]["operatingCashFlow"]>[number];
const groups = ["stock", "company", "financials"] as const;
const quarter = (p: Point) => (/^Q[1-4]$/.test(p.reportPeriod) ? Number(p.reportPeriod[1]) : 0);

export const flowSummary = z.object({
  group: z.enum(groups),
  endpoint: z.enum(["latest_year", "latest_ttm"]),
  year: z.int(),
  quarter: z.int().min(1).max(4),
  status: z.enum(["raw_equal", "raw_difference", "incomplete", "ambiguous", "invalid"]),
  yearRaw: z.number().nullable(),
  ttmRaw: z.number().nullable(),
  quarterSumRaw: z.number().nullable(),
  quarterCount: z.int().min(0).max(4),
  yearMinusQuarters: z.number().nullable(),
  ttmMinusQuarters: z.number().nullable(),
  yearMinusTtm: z.number().nullable(),
  verified: z.literal(false),
});

// Jämför samma mått i samma grupp. Råtal ger inget belägg för skala,
// koncernavgränsning, avrundning eller kassaflödets definition.
export function cashFlowChecks(series: Series, coverage: Coverage) {
  const result: z.infer<typeof flowSummary>[] = [];
  for (const group of groups) {
    const read = (period: keyof Series) =>
      (series[period][group].operatingCashFlow ?? []).filter((p) => !p.onlyEstimate);
    const annual = read("Year"),
      rolling = read("QuarterTTM"),
      quarters = read("QuarterQuarter");
    const hasConflict = (["Year", "QuarterTTM", "QuarterQuarter"] as const).some(
      (p) => (coverage[p][group].quality.operatingCashFlow?.conflicts ?? 0) > 0,
    );
    const year = annual[0]?.financialYear;
    const latest = rolling.find((p) => quarter(p));
    const compare = (endpoint: "latest_year" | "latest_ttm", y: number, q: number) => {
      let ambiguous = hasConflict,
        invalid = false;
      const single = (rows: Point[]) => {
        if (rows.length > 1) ambiguous = true;
        return rows.length === 1 ? (rows[0]!.value ?? null) : null;
      };
      const checked = (n: number) => {
        if (Number.isFinite(n)) return n;
        invalid = true;
        return null;
      };
      const yearRaw = q === 4 ? single(annual.filter((p) => p.financialYear === y)) : null;
      const ttmRaw = single(rolling.filter((p) => p.financialYear === y && quarter(p) === q));
      const parts = Array.from({ length: 4 }, (_, i) => {
        const ordinal = y * 4 + q - 1 - i;
        return single(
          quarters.filter(
            (p) => p.financialYear === Math.floor(ordinal / 4) && quarter(p) === (ordinal % 4) + 1,
          ),
        );
      }).filter((v) => v !== null);
      const quarterSumRaw = parts.length === 4 ? checked(parts.reduce((a, b) => a + b, 0)) : null;
      const diff = (a: number | null, b: number | null) =>
        a === null || b === null || ambiguous ? null : checked(a - b);
      const yearMinusQuarters = diff(yearRaw, quarterSumRaw),
        ttmMinusQuarters = diff(ttmRaw, quarterSumRaw),
        yearMinusTtm = diff(yearRaw, ttmRaw);
      const expected =
        q === 4 ? [yearMinusQuarters, ttmMinusQuarters, yearMinusTtm] : [ttmMinusQuarters];
      const status = ambiguous
        ? "ambiguous"
        : invalid
          ? "invalid"
          : expected.some((v) => v === null)
            ? "incomplete"
            : expected.every((v) => v === 0)
              ? "raw_equal"
              : "raw_difference";
      result.push({
        group,
        endpoint,
        year: y,
        quarter: q,
        status,
        yearRaw,
        ttmRaw,
        quarterSumRaw,
        quarterCount: parts.length,
        yearMinusQuarters,
        ttmMinusQuarters,
        yearMinusTtm,
        verified: false,
      });
    };
    if (year !== undefined) compare("latest_year", year, 4);
    if (latest && (latest.financialYear !== year || quarter(latest) !== 4))
      compare("latest_ttm", latest.financialYear, quarter(latest));
  }
  return result;
}

export const unitHints = z.object({
  earningsPerShare: z.enum(["SEK", "EUR", "USD", "unknown", "ambiguous"]),
  operatingCashFlow: z.enum(["SEK", "KSEK", "MSEK", "EUR", "USD", "unknown", "ambiguous"]),
  sales: z.enum(["SEK", "KSEK", "MSEK", "EUR", "USD", "unknown", "ambiguous"]),
  netProfit: z.enum(["SEK", "KSEK", "MSEK", "EUR", "USD", "unknown", "ambiguous"]),
});
// Bara enheter i synliga måttrubriker. De anger hur vyn presenteras,
// aldrig vilken skala ett råvärde i datasvaret har.
export async function visibleFinancialUnits(page: Page) {
  return unitHints.parse(
    await page.evaluate(() => {
      const sales = new Set<string>(),
        profit = new Set<string>(),
        eps = new Set<string>(),
        flow = new Set<string>();
      for (const node of document.querySelectorAll<HTMLElement>(
        "th,h2,h3,h4,[role=heading],[role=rowheader],[role=columnheader],dt,figcaption",
      )) {
        if (
          !node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
          node.closest("[hidden],[aria-hidden=true],[inert]")
        )
          continue;
        const m =
          /^(Vinst per aktie|Resultat per aktie|Kassaflöde från (?:den )?löpande verksamheten|Operativt kassaflöde|(?:Netto)?omsättning|Försäljning|Nettoresultat|Resultat efter skatt)\s*(?:,\s*|\(\s*|\[\s*|\s+)(MSEK|Mkr|Tkr|KSEK|SEK|kr|USD|EUR)\s*[)\]]?$/i.exec(
            node.innerText.trim().replace(/\s+/g, " "),
          );
        if (!m) continue;
        const code = m[2]!.toUpperCase();
        const unit =
          code === "MKR" ? "MSEK" : code === "TKR" ? "KSEK" : code === "KR" ? "SEK" : code;
        if (/per aktie/i.test(m[1]!)) {
          if (["SEK", "USD", "EUR"].includes(unit)) eps.add(unit);
        } else if (/omsättning|försäljning/i.test(m[1]!)) sales.add(unit);
        else if (/resultat/i.test(m[1]!)) profit.add(unit);
        else flow.add(unit);
      }
      const label = (s: Set<string>) => (s.size > 1 ? "ambiguous" : ([...s][0] ?? "unknown"));
      return {
        earningsPerShare: label(eps),
        operatingCashFlow: label(flow),
        sales: label(sales),
        netProfit: label(profit),
      };
    }),
  );
}
