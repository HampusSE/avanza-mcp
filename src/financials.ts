import { z } from "zod";
import type { Page } from "playwright-core";
import { bookId, check } from "./domain.ts";
import { newChrome, stockUrl, onStock } from "./stock.ts";
import { signedInPage } from "./market-login.ts";
import { readResource, viewPath } from "./extra-views.ts";
import { cashFlowChecks, visibleFinancialUnits } from "./cash-flow.ts";

const periods = ["Year", "QuarterTTM", "QuarterQuarter"] as const;
const groupCoverage = z.object({
  quality: z.record(
    z.string(),
    z.object({
      actual: z.int(),
      estimates: z.int(),
      missingValues: z.int(),
      missingActualDates: z.int(),
      duplicates: z.int(),
      conflicts: z.int(),
      unrecognizedQuarters: z.int(),
      quarterGaps: z.int().nullable(),
    }),
  ),
  status: z.enum(["missing", "invalid", "empty", "unrecognized", "no_values", "available"]),
  fields: z.record(z.string(), z.enum(["invalid", "empty", "no_values", "available"])),
});
export const periodCoverage = z.record(
  z.enum(periods),
  z.object({
    stock: groupCoverage,
    company: groupCoverage,
    financials: groupCoverage,
  }),
);
const point = z.object({
  financialYear: z.int().min(1900).max(2200),
  reportPeriod: z.string().max(20),
  date: z.iso.date().nullish(),
  value: z.number().nullish(),
  onlyEstimate: z.boolean(),
  currency: z.enum(["SEK", "EUR", "USD", "DKK", "NOK", "GBP", "CHF"]).optional().catch(undefined),
  unit: z
    .enum(["SEK", "EUR", "USD", "KSEK", "MSEK", "unit", "thousand", "million", "%", "percentage"])
    .optional()
    .catch(undefined),
  scale: z.enum(["unit", "thousand", "million"]).optional().catch(undefined),
});
const metrics = [
  "priceEarningsRatio",
  "priceSalesRatio",
  "priceBookRatio",
  "evEbitRatio",
  "evEbitdaRatio",
  "earningsPerShare",
  "turnoverPerShare",
  "equityPerShare",
  "netDebtEbitdaRatio",
  "returnOnEquityRatio",
  "ebitMarginRatio",
  "dividendPayoutRatio",
  "returnOnAssetsRatio",
  "returnOnCapitalEmployedRatio",
  "grossMargin",
  "netMargin",
  "equityRatio",
  "interestCoverageRatio",
  "capitalTurnoverRatio",
  "operatingCashFlow",
  "turnover",
  "revenue",
  "netSales",
  "ebit",
  "ebitda",
  "grossProfit",
  "netIncome",
  "operatingProfit",
  "totalAssets",
  "totalLiabilities",
  "totalEquity",
  "cashAndCashEquivalents",
  "cashAndBank",
  "netDebt",
  "cashFlowFromOperations",
  "investingCashFlow",
  "financingCashFlow",
  "freeCashFlow",
  "dividendPerShare",
  "totalRevenue",
  "sales",
  "operatingIncome",
  "operatingResult",
  "profitAfterTax",
  "netProfit",
  "shareholdersEquity",
  "cashAndEquivalents",
  "cashFlowFromOperatingActivities",
  "cashFlowFromInvestingActivities",
  "cashFlowFromFinancingActivities",
] as const;
function inspectSeries(points: z.infer<typeof point>[], period: (typeof periods)[number]) {
  const unique = new Map<string, z.infer<typeof point> | null>();
  let duplicates = 0,
    conflicts = 0;
  for (const p of points) {
    const k = JSON.stringify([p.financialYear, p.reportPeriod, p.onlyEstimate]);
    const old = unique.get(k);
    if (old === undefined) unique.set(k, p);
    else if (
      old &&
      old.date === p.date &&
      old.value === p.value &&
      old.unit === p.unit &&
      old.currency === p.currency &&
      old.scale === p.scale
    )
      duplicates++;
    else if (old) {
      unique.set(k, null);
      conflicts++;
    }
  }
  const quarter = (p: z.infer<typeof point>) =>
    /^Q[1-4]$/.test(p.reportPeriod) ? Number(p.reportPeriod[1]) : 0;
  const sorted = [...unique.values()]
    .filter((p) => p !== null)
    .sort(
      (a, b) =>
        b.financialYear - a.financialYear ||
        quarter(b) - quarter(a) ||
        b.reportPeriod.localeCompare(a.reportPeriod) ||
        Number(a.onlyEstimate) - Number(b.onlyEstimate),
    );
  const usable = sorted.filter((p) => p.value != null);
  const actual = usable.filter((p) => !p.onlyEstimate);
  const unrecognizedQuarters = period === "Year" ? 0 : actual.filter((p) => !quarter(p)).length;
  const seq = actual.map((p) => p.financialYear * 4 + quarter(p));
  const quarterGaps =
    period === "Year" || unrecognizedQuarters || seq.length < 2
      ? null
      : seq[0]! - seq.at(-1)! + 1 - seq.length;
  return {
    recent: sorted.slice(0, 20),
    quality: {
      actual: actual.length,
      estimates: usable.length - actual.length,
      missingValues: sorted.length - usable.length,
      missingActualDates: actual.filter((p) => !p.date).length,
      duplicates,
      conflicts,
      unrecognizedQuarters,
      quarterGaps,
    },
  };
}
const selectedMetrics = z
  .array(z.enum(metrics))
  .min(1)
  .max(4)
  .refine((m) => new Set(m).size === m.length);
export const financialInput = z.strictObject({
  book: bookId,
  compareBook: bookId.optional(),
  period: z.enum(periods).default("Year"),
  includePeriodCoverage: z.boolean().optional(),
  metricsByPeriod: selectedMetrics.optional(),
  login: z.literal("bankid"),
});
const metricGroup = z.record(z.string(), z.array(point).max(20).nullable());
export const periodSeries = z.record(
  z.enum(periods),
  z.object({
    stock: metricGroup,
    company: metricGroup,
    financials: metricGroup,
  }),
);
function readPeriod(data: Record<string, unknown>, period: (typeof periods)[number]) {
  const series = (key: string) => {
    const raw = data[key + period];
    const source = z.record(z.string(), z.unknown()).safeParse(raw).data;
    const coverage: z.infer<typeof groupCoverage> = {
      status: raw == null ? "missing" : "invalid",
      fields: {},
      quality: {},
    };
    if (!source) return { coverage, values: null };
    const values: Record<string, z.infer<typeof point>[] | null> = {};
    for (const name of metrics) {
      if (!Object.hasOwn(source, name)) continue;
      const points = z.array(point).max(500).safeParse(source[name]).data;
      const inspected = points ? inspectSeries(points, period) : undefined;
      if (inspected) coverage.quality[name] = inspected.quality;
      values[name] = inspected?.recent ?? null;
      const recent = values[name];
      coverage.fields[name] =
        !recent || (!recent.length && inspected?.quality.conflicts)
          ? "invalid"
          : !recent.length
            ? "empty"
            : recent.some((p) => p.value != null)
              ? "available"
              : "no_values";
    }
    const states = Object.values(coverage.fields);
    coverage.status = states.includes("available")
      ? "available"
      : states.includes("invalid")
        ? "invalid"
        : states.includes("no_values")
          ? "no_values"
          : !states.length && Object.keys(source).length
            ? "unrecognized"
            : "empty";
    return { coverage, values: coverage.status === "available" ? values : null };
  };
  const stock = series("stockKeyRatiosBy"),
    company = series("companyKeyRatiosBy");
  const financials = series("companyFinancialsBy");
  return {
    coverage: { stock: stock.coverage, company: company.coverage, financials: financials.coverage },
    stock: stock.values,
    company: company.values,
    financials: financials.values,
  };
}
export function financialSeries(
  raw: unknown,
  period: z.infer<typeof financialInput>["period"],
  includePeriodCoverage = false,
  metricsByPeriod?: z.infer<typeof selectedMetrics>,
) {
  const data = z.record(z.string(), z.unknown()).parse(raw);
  const selected = readPeriod(data, period);
  const { stock, company, financials } = selected;
  const wanted = selectedMetrics.optional().parse(metricsByPeriod);
  const all =
    includePeriodCoverage || wanted
      ? periods.map((p) => [p, p === period ? selected : readPeriod(data, p)] as const)
      : null;
  const coverage = all
    ? periodCoverage.parse(Object.fromEntries(all.map(([p, v]) => [p, v.coverage])))
    : undefined;
  // Bara efterfrågade mått. Varken år eller rullande år ersätter ett saknat kvartal.
  const pick = (group: typeof stock) =>
    Object.fromEntries((wanted ?? []).map((name) => [name, group?.[name] ?? null]));
  const samples =
    all && wanted
      ? periodSeries.parse(
          Object.fromEntries(
            all.map(([p, v]) => [
              p,
              {
                stock: pick(v.stock),
                company: pick(v.company),
                financials: pick(v.financials),
              },
            ]),
          ),
        )
      : undefined;
  check(
    stock ||
      company ||
      financials ||
      (coverage &&
        Object.values(coverage).some((group) =>
          Object.values(group).some((v) => v.status === "available"),
        )),
    "Avanza lämnade inga verifierade nyckeltalsserier.",
  );
  return {
    period,
    conflictingPeriods: Object.values(selected.coverage).reduce(
      (sum, g) => sum + Object.values(g.quality).reduce((n, f) => n + f.conflicts, 0),
      0,
    ),
    stock,
    company,
    financials,
    ...(coverage ? { periodCoverage: coverage } : {}),
    ...(samples ? { periodSeries: samples } : {}),
    ...(samples && coverage && wanted?.includes("operatingCashFlow")
      ? { cashFlowChecks: cashFlowChecks(samples, coverage) }
      : {}),
    units: "Avanzas originalenheter. onlyEstimate markerar estimat. Saknat värde är okänt.",
  };
}
export async function financialPage(input: z.infer<typeof financialInput>) {
  const args = financialInput.parse(input);
  check(args.book !== args.compareBook, "Välj två olika orderböcker.");
  const browser = await newChrome(true);
  try {
    const page = await signedInPage(browser);
    return await financialViews(page, args);
  } finally {
    await browser.close().catch(() => {});
  }
}
// Två uttryckligt valda bolag får dela en inloggning. Separata flikar och
// lyssnare förhindrar att ett svar från första bolaget fyller luckor i nästa.
export async function financialViews(page: Page, args: z.infer<typeof financialInput>) {
  check(args.book !== args.compareBook, "Välj två olika orderböcker.");
  const first = await readFinancials(page, args);
  if (!args.compareBook) return first;
  const book = args.compareBook;
  let next: Page | undefined;
  try {
    next = await page.context().newPage();
    const data = await readFinancials(next, { ...args, book, compareBook: undefined });
    return { ...first, comparison: { book, status: "available" as const, data } };
  } catch {
    return { ...first, comparison: { book, status: "unavailable" as const, data: null } };
  } finally {
    await next?.close().catch(() => {});
  }
}
export async function readFinancials(
  page: Page,
  { book, period, includePeriodCoverage, metricsByPeriod }: z.infer<typeof financialInput>,
) {
  await page.route("**/*", (route) => {
    return readResource(route.request(), stockUrl(book), true) ? route.fallback() : route.abort();
  });
  const path = "/_api/market-stock-analysis/analysis/" + book;
  const [r] = await Promise.all([
    page.waitForResponse((r) => viewPath(r, page, path), { timeout: 35000 }),
    (async () => {
      await page.goto(stockUrl(book), { waitUntil: "domcontentloaded", timeout: 18000 });
      check(onStock(page, book), "Fel aktiesida.");
      await page.getByRole("tab", { name: "Nyckeltal", exact: true }).click({ timeout: 12000 });
    })(),
  ]);
  check(onStock(page, book), "Aktiesidan ändrades.");
  const data = financialSeries(await r.json(), period, includePeriodCoverage, metricsByPeriod);
  const retrieved = Date.now();
  const displayUnits = metricsByPeriod?.includes("operatingCashFlow")
    ? await visibleFinancialUnits(page).catch(() => undefined)
    : undefined;
  check(onStock(page, book), "Aktiesidan ändrades.");
  return {
    book,
    source: stockUrl(book),
    retrieved,
    ...data,
    ...(displayUnits ? { displayUnits } : {}),
  };
}
