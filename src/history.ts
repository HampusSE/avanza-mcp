import { z } from "zod";
import { bookId, check, ore } from "./domain.ts";

import { historyWindows } from "./verification.ts";
const money = z.object({ unit: z.string(), value: z.number() }).nullish();
const publicBook = z.union([bookId, z.int().positive()]).transform(String).pipe(bookId);
const accountRef = z.object({
  account: z.object({ id: z.union([bookId, z.int().positive()]).transform(String) }),
});
const row = z.object({
  id: z.union([z.string().min(1), z.int()]).transform(String),
  type: z.string().regex(/^[A-Za-z_ -]{1,60}$/),
  tradeDate: z.string().nullish(),
  date: z.string().nullish(),
  orderbook: z.object({ id: publicBook.nullish(), name: z.string().max(180).nullish() }).nullish(),
  cancelled: z.boolean().nullish(),
  amount: money,
  result: money,
  commission: money,
  volume: z.object({ value: z.number() }).nullish(),
});
const onlySek = (m: z.infer<typeof money>) => (m?.unit === "SEK" ? ore(m.value) / 100 : null);
// Endast uttryckliga typkoder. Beskrivning, tecken och belopp får aldrig avgöra typ.
const kinds = new Map([
  ["BUY", "buy"],
  ["SELL", "sell"],
  ["DEPOSIT", "deposit"],
  ["WITHDRAWAL", "withdrawal"],
  ["DIVIDEND", "dividend"],
  ["TAX", "tax"],
  ["WITHHOLDING_TAX", "withholding_tax"],
  ["INTEREST", "interest"],
  ["FEE", "fee"],
  ["COMMISSION", "commission"],
  ["REVERSAL", "reversal"],
]);

const interval = z.object({ from: z.iso.date(), to: z.iso.date() }).refine((v) => v.from <= v.to);
export type Interval = z.infer<typeof interval>;
const filter = z.object({ transactionsFilter: z.object({ dateRange: interval }) });
export function sourceRange(raw: unknown) {
  return filter.safeParse(raw).data?.transactionsFilter.dateRange ?? null;
}
export class HistoryIssue extends Error {
  readonly code: "ambiguous_account" | "conflicting_rows";
  constructor(code: HistoryIssue["code"]) {
    super(code);
    this.code = code;
  }
}
const iso = (value: string | null | undefined) =>
  value ? z.iso.date().parse(value.slice(0, 10)) : null;
function parsePage(raw: unknown, ids: string[], expected?: Interval) {
  const response = z
    .object({
      transactions: z.array(z.unknown()).max(10000),
      transactionsAfterFiltering: z.int().nonnegative().optional(),
    })
    .parse(raw);
  const seen = new Set<string>();
  const cancelledKeys = new Set<string>();
  let outside = false;
  const rows = response.transactions.flatMap((t) => {
    const account = accountRef.safeParse(t);
    if (!account.success) throw new HistoryIssue("ambiguous_account");
    const ix = ids.indexOf(account.data.account.id);
    if (ix < 0) return [];
    const v = row.parse(t);
    const key = JSON.stringify([ix, v.id]);
    if (v.cancelled) {
      cancelledKeys.add(key);
      return [];
    }
    check(!seen.has(key), "Dubblett bland transaktioner.");
    seen.add(key);
    const tradeDate = iso(v.tradeDate),
      recordDate = iso(v.date);
    const date = tradeDate ?? recordDate;
    check(date, "Datum saknas på transaktionen.");
    if (expected && (date < expected.from || date > expected.to)) {
      outside = true;
      return [];
    }
    return [
      {
        key,
        account: "K" + (ix + 1),
        date,
        tradeDate,
        recordDate,
        type: v.type.toUpperCase(),
        category: kinds.get(v.type.toUpperCase()) ?? "unknown",
        book: v.orderbook?.id ?? null,
        name: v.orderbook?.name ?? null,
        amountSek: onlySek(v.amount),
        commissionSek: onlySek(v.commission),
        realizedSek: onlySek(v.result),
        quantity: v.volume?.value ?? null,
        currency: v.amount?.unit.match(/^[A-Z]{3}$/)?.[0] ?? null,
        // Endast lokal konfliktkontroll. Skilj även mellan belopp vi inte kan räkna om.
        values: JSON.stringify([v.amount, v.result, v.commission]),
      },
    ];
  });
  if ([...cancelledKeys].some((k) => seen.has(k))) throw new HistoryIssue("conflicting_rows");
  const count = response.transactionsAfterFiltering;
  // Ange enbart relationen före kontourvalet, aldrig antal för andra konton.
  const countCheck =
    count === undefined
      ? ("unknown" as const)
      : count === response.transactions.length
        ? ("equal" as const)
        : count > response.transactions.length
          ? ("more" as const)
          : ("inconsistent" as const);
  return {
    rows,
    countCheck,
    cancelledKeys,
    range: sourceRange(raw),
    outside,
    possiblyTruncated:
      response.transactions.length >= 1000 ||
      countCheck === "more" ||
      countCheck === "inconsistent",
  };
}
type InternalRow = ReturnType<typeof parsePage>["rows"][number];
function aliases(rows: InternalRow[]) {
  return rows
    .sort((a, b) => b.date.localeCompare(a.date) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ key: _key, values: _values, ...r }, i) => ({ ...r, id: "T" + (i + 1) }));
}
export function historyRows(raw: unknown, ids: string[]) {
  const { rows, range, possiblyTruncated, countCheck } = parsePage(raw, ids);
  return {
    rows: aliases(rows),
    range,
    possiblyTruncated,
    countCheck,
    scope: "visible_page" as const,
  };
}
// Den första bankvyn kan överlappa användarens datumval. Detta är inte
// en bekräftad fönsterläsning. Behåll aldrig datum utanför överlappet.
export function partialPage(raw: unknown, ids: string[], request: Interval) {
  const source = sourceRange(raw);
  if (!source) return;
  const overlap = {
    from: source.from > request.from ? source.from : request.from,
    to: source.to < request.to ? source.to : request.to,
  };
  if (overlap.from > overlap.to) return;
  const page = parsePage(raw, ids, overlap);
  const within = (v: string | null) => v == null || (v >= overlap.from && v <= overlap.to);
  return {
    scope: "partial_page" as const,
    range: null,
    selection: request,
    overlap,
    countCheck: page.countCheck,
    possiblyTruncated: true,
    rows: aliases(page.rows.filter((row) => within(row.tradeDate) && within(row.recordDate))),
  };
}
export function planHistory(from: string, to: string) {
  return historyWindows(from, to, 31, 6);
}
export function splitWindow({ from, to }: Interval) {
  const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  return days > 1 ? historyWindows(from, to, Math.ceil(days / 2), 2) : [];
}
export type Miss =
  | "skipped"
  | "timeout"
  | "read_failed"
  | "format"
  | "truncated"
  | "outside"
  | "mismatch"
  | "ambiguous_account";
type Receipt = {
  interval: Interval;
  status: Miss | "matched" | "split";
  countCheck?: ReturnType<typeof parsePage>["countCheck"];
};
// Interna nycklar används endast inom denna sammanslagning. Avsluta alltid med en projektion.
export async function collectHistory(
  request: Interval,
  ids: string[],
  read: (window: Interval, attempt: number) => Promise<{ raw: unknown } | { miss: Miss }>,
  maxViews = 8,
) {
  const queue = planHistory(request.from, request.to);
  z.int().min(queue.length).max(8).parse(maxViews);
  const details: Receipt[] = [];
  const byId = new Map<string, InternalRow>();
  const cancelled = new Set<string>();
  let duplicates = 0;
  while (queue.length) {
    const window = queue.shift()!;
    const note = (status: Receipt["status"], countCheck?: Receipt["countCheck"]) =>
      details.push({ interval: window, status, ...(countCheck ? { countCheck } : {}) });
    const r = await read(window, details.length + 1).catch(() => ({
      miss: "read_failed" as const,
    }));
    if ("miss" in r) {
      note(r.miss);
      if (r.miss === "skipped") {
        for (const w of queue) details.push({ interval: w, status: "skipped" });
        break;
      }
      continue;
    }
    const range = sourceRange(r.raw);
    if (!range || range.from !== window.from || range.to !== window.to) {
      note("mismatch");
      continue;
    }
    let page;
    try {
      page = parsePage(r.raw, ids, request);
    } catch (e) {
      if (e instanceof HistoryIssue && e.code === "conflicting_rows") throw e;
      note(e instanceof HistoryIssue ? "ambiguous_account" : "format");
      continue;
    }
    if (
      page.possiblyTruncated &&
      window.from !== window.to &&
      details.length + 1 + queue.length + 2 <= maxViews
    ) {
      note("split", page.countCheck);
      queue.unshift(...splitWindow(window));
      continue;
    }
    for (const key of page.cancelledKeys) {
      if (byId.has(key)) throw new HistoryIssue("conflicting_rows");
      cancelled.add(key);
    }
    for (const v of page.rows) {
      if (cancelled.has(v.key)) throw new HistoryIssue("conflicting_rows");
      const old = byId.get(v.key);
      if (old) {
        if (JSON.stringify(old) !== JSON.stringify(v)) throw new HistoryIssue("conflicting_rows");
        duplicates++;
        continue;
      }
      byId.set(v.key, v);
    }
    note(
      page.outside || page.rows.some((v) => v.date < window.from || v.date > window.to)
        ? "outside"
        : page.possiblyTruncated
          ? "truncated"
          : "matched",
      page.countCheck,
    );
  }
  const gaps = details.filter((d) => d.status !== "matched" && d.status !== "split");
  return {
    rows: aliases([...byId.values()]),
    scope: "selected_windows" as const,
    range: gaps.length ? null : request,
    possiblyTruncated: gaps.length > 0,
    windowCoverage: { request, details, gaps, duplicates },
  };
}
export type CapturedHistory =
  | NonNullable<ReturnType<typeof partialPage>>
  | ReturnType<typeof historyRows>
  | Awaited<ReturnType<typeof collectHistory>>;
