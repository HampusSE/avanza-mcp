import type { Portfolio } from "./domain.ts";
import { returnScale } from "./verification.ts";
import { z } from "zod";

type Point = NonNullable<Portfolio["performance"]>[number];
const names: Record<string, string> = {
  ONE_WEEK: "En vecka",
  ONE_MONTH: "En månad",
  THREE_MONTHS: "Tre månader",
  THIS_YEAR: "I år",
  ONE_YEAR: "Ett år",
  THREE_YEARS: "Tre år",
  ALL_TIME: "Sedan start",
};
export function scaleOptions(points: Point[]) {
  const display = (v: number) =>
    v.toLocaleString("sv-SE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      useGrouping: false,
    }) + " %";
  const options: { period: string; label: string; choices: string[]; relative: number }[] = [];
  for (const { relative, unit, period } of points) {
    if (
      relative === null ||
      unit !== "percentage" ||
      !relative ||
      !Object.hasOwn(names, period) ||
      points.filter((p) => p.period === period).length !== 1
    )
      continue;
    const choices = [display(relative), display(relative * 100)];
    if (
      returnScale(relative, unit, choices[0]!) === "percent" &&
      returnScale(relative, unit, choices[1]!) === "ratio" &&
      Math.abs(relative) >= 0.005
    )
      options.push({ period, label: names[period]!, choices, relative });
  }
  return options;
}
export function independentOptions(points: Point[]) {
  return new Set(scaleOptions(points).map((v) => v.relative)).size >= 2;
}
export const scaleInputs = z.enum([
  "no_values",
  "zeros",
  "explicit",
  "other_unit",
  "below_precision",
  "one_value",
  "ready",
]);
export function scaleReadiness(points: Point[]): z.infer<typeof scaleInputs> {
  const nonEmpty = points.filter((p) => p.relative !== null);
  if (!nonEmpty.length) return "no_values";
  const nonZero = nonEmpty.filter((p) => p.relative !== 0);
  if (!nonZero.length) return "zeros";
  if (nonZero.every((p) => p.unit === "%")) return "explicit";
  if (!nonZero.some((p) => p.unit === "percentage")) return "other_unit";
  if (!scaleOptions(points).length) return "below_precision";
  return independentOptions(points) ? "ready" : "one_value";
}

export const scalePeriod = z.strictObject({
  period: z.enum([
    "ONE_WEEK",
    "ONE_MONTH",
    "THREE_MONTHS",
    "THIS_YEAR",
    "ONE_YEAR",
    "THREE_YEARS",
    "ALL_TIME",
  ]),
  result: z.enum([
    "missing",
    "duplicate",
    "explicit",
    "zero",
    "unusable",
    "not_visible",
    "ambiguous",
    "mismatch",
    "unique",
  ]),
});
export function periodChecks(points: Point[], choices = new Map<string, string>()) {
  const options = scaleOptions(points);
  return scalePeriod.shape.period.options.map((period) => {
    const candidates = points.filter((p) => p.period === period);
    const p = candidates[0];
    const visible = choices.get(period);
    const match = p && visible ? returnScale(p.relative, p.unit, visible) : undefined;
    return scalePeriod.parse({
      period,
      result:
        candidates.length > 1
          ? "duplicate"
          : p?.relative == null
            ? "missing"
            : p.unit === "%"
              ? "explicit"
              : p.unit === "percentage" && p.relative === 0
                ? "zero"
                : !options.some((o) => o.period === period)
                  ? "unusable"
                  : !visible
                    ? "not_visible"
                    : match === "ambiguous"
                      ? "ambiguous"
                      : match === "ratio" || match === "percent"
                        ? "unique"
                        : "mismatch",
    });
  });
}
export type ScaleReceipt = { account: string; scale: "ratio" | "percent"; points: Point[] };
export function confirmScale(
  account: string,
  points: Point[],
  choices: Map<string, string>,
): ScaleReceipt | undefined {
  const matches = scaleOptions(points).filter((p) => choices.has(p.period));
  if (new Set(matches.map((p) => p.relative)).size < 2 || matches.length !== choices.size) return;
  const checked = matches.map(({ period }) => ({ ...points.find((p) => p.period === period)! }));
  const scales = checked.map((p) => returnScale(p.relative, p.unit, choices.get(p.period)!));
  const scale = scales[0];
  if ((scale === "percent" || scale === "ratio") && scales.every((s) => s === scale))
    return { account, scale, points: checked };
}
export function normalizedPeriods(account: string, points: Point[], receipt?: ScaleReceipt) {
  const valid =
    receipt?.account === account &&
    receipt.points.length >= 2 &&
    new Set(receipt.points.map((p) => p.relative)).size >= 2 &&
    new Set(receipt.points.map((p) => p.period)).size === receipt.points.length &&
    receipt.points.every(
      (old) =>
        points.filter(
          (p) =>
            points.filter((q) => q.period === old.period).length === 1 &&
            p.period === old.period &&
            p.unit === "percentage" &&
            old.unit === p.unit &&
            p.relative === old.relative &&
            p.absoluteSek === old.absoluteSek,
        ).length === 1,
    );
  return points.map((p) => {
    const local = valid && receipt.points.some((old) => old.period === p.period);
    const basis =
      p.relative === null
        ? "missing_return"
        : p.unit === "%"
          ? "explicit_percent"
          : p.unit === "percentage" && p.relative === 0
            ? "zero"
            : local
              ? "local_" + receipt.scale
              : "unverified_scale";
    const pct =
      basis === "unverified_scale" || p.relative === null
        ? null
        : p.relative * (basis === "local_ratio" ? 100 : 1);
    return {
      period: p.period,
      basis,
      returnPct: pct !== null && Number.isFinite(pct) ? pct : null,
    };
  });
}

export const boundaries = z
  .strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine((v) => v.from <= v.to);
export type Bounds = z.infer<typeof boundaries>;
export function alignment(bank?: Bounds, index?: Bounds) {
  if (!bank || !index) return "unknown";
  return bank.from === index.from && bank.to === index.to ? "same_supplied_dates" : "date_mismatch";
}

// Dessa kontrollräkningar kräver självständigt avstämda flöden.
const day = (date: string) => Date.parse(z.iso.date().parse(date)) / 86400000;
export function netGainOre(start: number, end: number, external: number[], complete: boolean) {
  if (!complete || ![start, end, ...external].every(Number.isSafeInteger)) return null;
  const n = external.reduce((v, f) => v - BigInt(f), BigInt(end) - BigInt(start));
  return Number.isSafeInteger(Number(n)) ? Number(n) : null;
}
export function timeWeighted(interval: Bounds, parts: Array<Bounds & { rate: number }>) {
  let last = interval.from,
    product = 1;
  if (!parts.length || !boundaries.safeParse(interval).success) return null;
  for (const p of parts) {
    if (
      last !== p.from ||
      !z.iso.date().safeParse(p.to).success ||
      p.to <= last ||
      !Number.isFinite(p.rate) ||
      p.rate < -1
    )
      return null;
    product *= 1 + p.rate;
    last = p.to;
  }
  return last === interval.to && Number.isFinite(product) ? product - 1 : null;
}
export function moneyWeighted(flows: { date: string; ore: number }[], complete: boolean) {
  if (!complete) return null;
  const amounts = new Map<number, number>();
  for (const f of flows) {
    if (!z.iso.date().safeParse(f.date).success || !Number.isSafeInteger(f.ore)) return null;
    const d = day(f.date),
      sum = (amounts.get(d) ?? 0) + f.ore;
    if (!Number.isSafeInteger(sum)) return null;
    amounts.set(d, sum);
  }
  const entries = [...amounts].filter(([, n]) => n !== 0).sort(([a], [b]) => a - b);
  if (entries.length < 2 || entries[0]![1] >= 0 || entries.at(-1)![1] <= 0) return null;
  let positive = false;
  for (const [, n] of entries) {
    if (n > 0) positive = true;
    else if (positive) return null;
  }
  // Endast en teckenväxling. Skala till första eller sista dagen för att undvika överflöde.
  const npv = (r: number) => {
    const base = r >= 0 ? entries[0]![0] : entries.at(-1)![0];
    return entries.reduce((s, [d, n]) => s + n * Math.exp((-Math.log1p(r) * (d - base)) / 365), 0);
  };
  let lo = -0.999999999,
    hi = 1e6;
  if (npv(lo) <= 0 || npv(hi) >= 0) return null;
  for (let i = 0; i < 100; i++) {
    const m = (lo + hi) / 2;
    if (npv(m) > 0) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}
