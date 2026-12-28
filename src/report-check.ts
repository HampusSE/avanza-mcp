import { z } from "zod";
import { bookId } from "./domain.ts";

// Lokala referenspunkter. Ingen nätåtkomst eller omräkning på förmodad enhet.
const currency = z.string().regex(/^[A-Z]{3}$/);
const scale = z.enum(["unit", "thousand", "million"]);
const scope = z.enum(["group", "parent"]);
const period = z.enum(["Year", "QuarterQuarter", "QuarterTTM"]);
const field = z.enum([
  "earningsPerShare",
  "netIncome",
  "netProfit",
  "sales",
  "operatingCashFlow",
  "investingCashFlow",
  "financingCashFlow",
  "totalAssets",
  "totalEquity",
  "totalLiabilities",
  "netSales",
  "ebit",
]);
const fact = z.strictObject({
  financialYear: z.int().min(1900).max(2200),
  reportPeriod: z.string().max(20).nullable(),
  value: z.number().nullish(),
  onlyEstimate: z.boolean(),
  date: z.iso.date().nullish(),
  currency: currency.optional(),
  unit: z
    .enum(["SEK", "EUR", "USD", "KSEK", "MSEK", "unit", "thousand", "million", "%", "percentage"])
    .optional(),
  scale: scale.optional(),
});
const key = { book: bookId, field, period };
export const reportInput = z.strictObject({
  operation: z.literal("reportCheck"),
  observed: z.strictObject({
    ...key,
    currency: currency.nullable(),
    scale: scale.nullable(),
    scope: scope.nullable(),
    points: z.array(fact).max(20),
  }),
  reference: z.strictObject({
    ...key,
    financialYear: fact.shape.financialYear,
    quarter: z.int().min(1).max(4).nullable(),
    date: z.iso.date(),
    published: z.iso.date().optional(),
    value: z.number(),
    currency,
    scale,
    scope,
    decimals: z.int().min(0).max(6),
  }),
  sameDefinition: z.boolean(),
  splitVerified: z.boolean().optional(),
});
export function reportCheck(data: z.infer<typeof reportInput>) {
  const { observed: s, reference: r } = data;
  const skip = (reason: string) => ({ status: "unavailable", reason, value: null });
  if (s.book !== r.book) return skip("different_book");
  if (s.field !== r.field) return skip("different_field");
  if (r.published && r.published < r.date) return skip("invalid_publication");
  if (s.period !== r.period || (r.period === "Year") !== (r.quarter === null))
    return skip("different_period");
  if (s.scope && s.scope !== r.scope) return skip("different_scope");
  if (s.currency && s.currency !== r.currency) return skip("different_currency");
  if (s.scale && s.scale !== r.scale) return skip("different_scale");
  if (r.field === "earningsPerShare" && r.scale !== "unit") return skip("per_share_required");
  const matches = s.points.filter(
    (p) =>
      p.financialYear === r.financialYear &&
      (r.period === "Year" || p.reportPeriod === "Q" + r.quarter),
  );
  const actual = matches.filter((p) => !p.onlyEstimate);
  if (!actual.length) return skip(matches.length ? "only_estimate" : "period_missing");
  if (actual.length !== 1) return skip("ambiguous");
  const p = actual[0]!;
  if (p.currency && p.currency !== r.currency) return skip("different_currency");
  if (p.scale && p.scale !== r.scale) return skip("different_scale");
  if (p.unit) {
    if (p.unit === "%" || p.unit === "percentage") return skip("different_unit");
    const rawScale = scale.safeParse(p.unit);
    if (rawScale.success) {
      if (rawScale.data !== r.scale) return skip("different_scale");
    } else {
      const code = p.unit.length === 4 ? p.unit.slice(1) : p.unit;
      if (code !== r.currency) return skip("different_currency");
      if ((p.unit === "MSEK" ? "million" : p.unit === "KSEK" ? "thousand" : "unit") !== r.scale)
        return skip("different_scale");
    }
  }
  if (p.value == null) return skip("missing_value");
  // Tvinga aldrig en publiceringsdag att bli en balansdag. Tillåt enbart
  // den uttryckligt angivna publiceringsdagen för just denna rapport.
  const dateBasis = !p.date
    ? null
    : p.date === r.date
      ? "period_end"
      : p.date === r.published
        ? "publication"
        : null;
  if (p.date && !dateBasis) return skip("different_date");
  const yearLabel =
    r.period !== "Year" || /^(?:YEAR|FULL_YEAR|FY|Y|ANNUAL|ÅR|HELÅR)$/i.test(p.reportPeriod ?? "");
  const missing = [
    ...(!yearLabel ? ["year_label"] : []),
    ...(!p.date ? ["date"] : []),
    ...(!s.currency ? ["currency"] : []),
    ...(!s.scale ? ["scale"] : []),
    ...(!s.scope ? ["scope"] : []),
    ...(!data.sameDefinition ? ["definition"] : []),
    ...(r.field === "earningsPerShare" && !data.splitVerified ? ["split"] : []),
  ];
  const delta = p.value - r.value;
  if (!Number.isFinite(delta)) return skip("overflow");
  const rawWithinRounding =
    Math.abs(delta) <= 0.5 * 10 ** -r.decimals + Math.abs(r.value) * Number.EPSILON;
  return {
    status: missing.length ? "unverified" : rawWithinRounding ? "matched" : "mismatch",
    missing,
    rawWithinRounding,
    value: missing.length ? null : delta,
    book: s.book,
    period: s.period,
    field: s.field,
    financialYear: p.financialYear,
    reportPeriod: p.reportPeriod,
    date: p.date ?? null,
    dateBasis,
    periodEnd: r.date,
  };
}
