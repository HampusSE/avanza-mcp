import { z } from "zod";
import { bookId, check } from "./domain.ts";
const weight = z.number().min(0).max(100);
const instrument = z.strictObject({
  book: bookId.nullish(),
  isin: z
    .string()
    .regex(/^[A-Z]{2}[A-Z0-9]{9}\d$/)
    .nullish(),
  weightPct: weight,
});
const fund = z.strictObject({
  book: bookId,
  weightPct: weight,
  portfolioDate: z.iso.date().nullable(),
  holdings: z.array(instrument).max(500).nullable(),
});
export const exposureInput = z.strictObject({
  operation: z.literal("exposure"),
  asOf: z.iso.date(),
  direct: z.array(instrument).max(500),
  funds: z.array(fund).max(6),
});
const sum = (list: { weightPct: number }[]) => list.reduce((s, p) => s + p.weightPct, 0);
const valid = (n: number) => n <= 100 + 1e-10;

// Bara lokalt lämnade vikter. Identifiera aldrig en aktie via ett namn.
// Rapportdatum redovisas per bidrag så att olika underlag kan hållas isär.
export function exposure(v: z.infer<typeof exposureInput>) {
  const funds = new Set(v.funds.map((f) => f.book));
  check(
    funds.size === v.funds.length && !v.direct.some((d) => d.book && funds.has(d.book)),
    "Dubbel fond.",
  );
  const supplied = sum(v.direct) + sum(v.funds);
  check(valid(supplied), "Vikterna överstiger 100 procent.");
  const reports = v.funds.map((f) => {
    const status = !f.portfolioDate
      ? "undated"
      : f.portfolioDate > v.asOf
        ? "future"
        : !f.holdings?.length
          ? "missing"
          : !valid(sum(f.holdings))
            ? "overweight"
            : "included";
    return { book: f.book, weightPct: f.weightPct, portfolioDate: f.portfolioDate, status };
  });
  const dated = v.funds.filter((_, i) => reports[i]!.status === "included");
  const mappings = new Map<string, string>();
  for (const p of [...v.direct, ...dated.flatMap((f) => f.holdings!)]) {
    if (!p.book || !p.isin) continue;
    check(!mappings.has(p.book) || mappings.get(p.book) === p.isin, "Motstridiga identiteter.");
    mappings.set(p.book, p.isin);
  }
  type Part = { fund: string | null; date: string; weightPct: number };
  const groups = new Map<string, Part[]>();
  function add(
    rows: z.infer<typeof instrument>[],
    date: string,
    fund: string | null,
    factor: number,
  ) {
    const used = new Set<string>();
    for (const row of rows) {
      const isin = row.isin ?? (row.book && mappings.get(row.book));
      const key = isin ?? (row.book ? "book:" + row.book : null);
      if (!key || !row.weightPct || !factor) continue;
      check(!used.has(key), "Dubblett i samma underlag.");
      used.add(key);
      const parts = groups.get(key) ?? [];
      parts.push({ fund, date, weightPct: factor * row.weightPct });
      groups.set(key, parts);
    }
  }
  add(v.direct, v.asOf, null, 1);
  for (const f of dated) add(f.holdings!, f.portfolioDate!, f.book, f.weightPct / 100);
  const expanded = [...groups]
    .map(([id, parts]) => ({ id, weightPct: sum(parts), parts, overlap: parts.length > 1 }))
    .sort((a, b) => b.weightPct - a.weightPct || a.id.localeCompare(b.id, "sv"));
  const identified = sum(expanded);
  return {
    value: identified,
    unit: "%",
    asOf: v.asOf,
    original: { directPct: sum(v.direct), fundPct: sum(v.funds) },
    reports,
    groups: expanded,
    identifiedPct: identified,
    unknownPct: Math.max(0, supplied - identified),
    outsidePct: Math.max(0, 100 - supplied),
  };
}
