import { z } from "zod";
import { bookId } from "./domain.ts";

const flows = [
  "netSales",
  "revenue",
  "ebit",
  "netIncome",
  "operatingCashFlow",
  "investingCashFlow",
  "financingCashFlow",
  "freeCashFlow",
] as const;
const balances = ["totalAssets", "totalEquity", "totalLiabilities"] as const;
const keys = [...flows, ...balances, "earningsPerShare", "price", "navPerShare"] as const;
const fact = z.strictObject({
  book: bookId,
  year: z.int().min(1900).max(2200),
  quarter: z.int().min(1).max(4),
  field: z.enum(keys),
  value: z.number(),
  onlyEstimate: z.boolean(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  scale: z.enum(["unit", "thousand", "million"]).nullable(),
  basis: z.enum(["quarter", "year_to_date", "instant", "ttm"]),
  scope: z.enum(["group", "parent"]),
  date: z.iso.date(),
  splitAdjusted: z.boolean().optional(),
});
type Fact = z.infer<typeof fact>;
const seq = (v: Fact) => v.year * 4 + v.quarter;
const isFlow = (v: Fact) => flows.some((k) => k === v.field);
const isAmount = (v: Fact) => isFlow(v) || balances.some((k) => k === v.field);
const missing = (reason: string) => ({ value: null, reason });
const known = (value: number, unit: string) =>
  Number.isFinite(value) ? { value, unit, reason: null } : missing("overflow");
export const statementInput = z.strictObject({
  operation: z.enum([
    "quarter",
    "ttm",
    "growth",
    "balanceResidual",
    "operatingMargin",
    "returnOnEquity",
    "liabilitiesToEquity",
    "equityRatio",
    "pe",
    "navDiscount",
  ]),
  points: z.array(fact).min(1).max(4),
});

// Ingen automatisk enhetsgissning utifrån storleksordning eller bolag.
export function statementCheck(raw: unknown) {
  const parsed = statementInput.parse(raw);
  return { ...compute(parsed), operation: parsed.operation, inputs: parsed.points };
}
function compute({ operation, points }: z.infer<typeof statementInput>) {
  const rows = points.toSorted((a, b) => seq(a) - seq(b)),
    a = rows.at(-1)!;
  if (rows.some((r) => r.onlyEstimate)) return missing("estimate");
  if (rows.some((r) => r.book !== a.book || r.scope !== a.scope)) return missing("different_scope");
  if (!a.scale || !a.currency || rows.some((r) => r.scale !== a.scale || r.currency !== a.currency))
    return missing("units");
  const same = rows.every((r) => r.field === a.field);
  const currency = a.currency;
  const unit = a.scale === "unit" ? currency : a.scale + " " + currency;
  if (operation === "quarter" || operation === "ttm" || operation === "growth") {
    if (!same || !isFlow(a)) return missing("not_comparable_flow");
    if (rows.some((r, i) => i && r.date <= rows[i - 1]!.date)) return missing("date_order");
    if (operation === "quarter") {
      if (
        rows.length === 1 &&
        (a.basis === "quarter" || (a.quarter === 1 && a.basis === "year_to_date"))
      )
        return known(a.value, unit);
      const prev = rows[0]!;
      if (
        rows.length !== 2 ||
        a.basis !== "year_to_date" ||
        prev.year !== a.year ||
        seq(prev) + 1 !== seq(a) ||
        !(prev.basis === "year_to_date" || (prev.quarter === 1 && prev.basis === "quarter"))
      )
        return missing("missing_prior_ytd");
      return known(a.value - prev.value, unit);
    }
    if (rows.some((r) => r.basis !== "quarter")) return missing("quarter_required");
    if (operation === "growth") {
      const prev = rows[0]!;
      if (rows.length !== 2 || seq(a) - seq(prev) !== 4)
        return missing("missing_comparable_quarter");
      if (prev.value <= 0) return missing(prev.value === 0 ? "zero_base" : "negative_base");
      return known((a.value / prev.value - 1) * 100, "%");
    }
    if (rows.length !== 4 || rows.some((r, i) => seq(r) !== seq(a) - 3 + i))
      return missing("incomplete_year");
    return known(
      rows.reduce((s, r) => s + r.value, 0),
      unit,
    );
  }
  const find = (field: Fact["field"]) => rows.find((r) => r.field === field);
  if (operation === "returnOnEquity") {
    const equity = rows.filter((v) => v.field === "totalEquity" && v.basis === "instant");
    const [opening, closing] = equity,
      income = find("netIncome");
    if (rows.length !== 3 || !opening || !closing || income?.basis !== "ttm")
      return missing("incomplete_year");
    if (
      seq(income) !== seq(closing) ||
      seq(closing) - seq(opening) !== 4 ||
      income.date !== closing.date ||
      opening.date.slice(5) !== closing.date.slice(5) ||
      Number(closing.date.slice(0, 4)) - Number(opening.date.slice(0, 4)) !== 1
    )
      return missing("different_period");
    if (opening.value <= 0 || closing.value <= 0)
      return missing(Math.min(opening.value, closing.value) < 0 ? "negative_base" : "zero_base");
    const mean = opening.value / 2 + closing.value / 2;
    return known((income.value / mean) * 100, "%");
  }
  if (rows.some((r) => r.date !== a.date || seq(r) !== seq(a))) return missing("different_period");
  if (operation === "balanceResidual") {
    if (rows.length !== 3 || !balances.every((k) => find(k)?.basis === "instant"))
      return missing("incomplete_balance");
    return known(
      find("totalAssets")!.value - find("totalLiabilities")!.value - find("totalEquity")!.value,
      unit,
    );
  }
  if (rows.length !== 2) return missing("incomplete_pair");
  if (operation === "liabilitiesToEquity" || operation === "equityRatio") {
    const ratio = operation === "equityRatio";
    const num = find(ratio ? "totalEquity" : "totalLiabilities"),
      den = find(ratio ? "totalAssets" : "totalEquity");
    if (num?.basis !== "instant" || den?.basis !== "instant") return missing("incomplete_balance");
    if (den.value <= 0) return missing(den.value === 0 ? "zero_base" : "negative_base");
    if (!ratio && num.value < 0) return missing("negative_liabilities");
    return ratio
      ? known((num.value / den.value) * 100, "%")
      : known(num.value / den.value, "multiple");
  }
  if (operation === "operatingMargin") {
    const revenue = find("netSales"),
      ebit = find("ebit");
    if (!revenue || !ebit || a.basis === "instant" || revenue.basis !== ebit.basis)
      return missing("different_basis");
    if (revenue.value <= 0) return missing(revenue.value === 0 ? "zero_base" : "negative_base");
    return known((ebit.value / revenue.value) * 100, "%");
  }
  if (rows.some(isAmount) || a.scale !== "unit") return missing("per_share_required");
  const price = find("price"),
    base = find(operation === "pe" ? "earningsPerShare" : "navPerShare");
  if (
    !price ||
    !base ||
    price.basis !== "instant" ||
    price.value <= 0 ||
    base.basis !== (operation === "pe" ? "ttm" : "instant")
  )
    return missing("different_basis");
  if (rows.some((r) => r.splitAdjusted !== true)) return missing("split_unverified");
  if (base.value <= 0)
    return missing(base.value === 0 ? "zero_base" : operation === "pe" ? "loss" : "negative_base");
  return operation === "pe"
    ? known(price.value / base.value, "multiple")
    : known((1 - price.value / base.value) * 100, "%");
}
