import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { directory } from "./local.ts";
import { companies, startTime } from "./opening.ts";

const book = z.enum(companies.map((c) => c.book));
const fill = z.object({
  book,
  at: z.int(),
  reason: z.enum(["utbrott", "mål", "stopp", "tidsgräns", "passiv start"]),
  quantity: z.int(),
  price: z.number(),
  fee: z.number(),
  slippage: z.number(),
  spreadCost: z.number(),
  net: z.number(),
});
const wallet = z.object({
  net: z.number().nullable(),
  cash: z.number(),
  unclosed: z.array(book).max(3),
  fees: z.number(),
  slippage: z.number(),
  halfSpreads: z.number(),
  maxSampledDrawdownKr: z.number().nullable(),
  fills: z.array(fill).max(6),
});
const finished = z.object({
  start: z.int(),
  end: z.int(),
  completed: z.boolean(),
  complete: z.boolean(),
  active: wallet,
  passive: wallet,
  cashNet: z.literal(0),
  coverage: z
    .array(
      z.object({ book, quotes: z.int().min(0).max(30), signalsChecked: z.int().min(0).max(15) }),
    )
    .length(3),
});
const snapshot = z.object({
  phase: z.enum(["startar", "BankID", "inloggad", "mäter", "klar", "avbruten"]),
  at: z.int(),
  samples: z.int().min(0).max(93),
});
function read(path: string) {
  if (statSync(path).size > 65536) throw Error();
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}
export function openingStatus(day: string, now = Date.now()) {
  const start = startTime(day);
  const path = join(directory, "opening-" + day);
  const result = join(path, "result.json"),
    status = join(path, "status.json");
  if (existsSync(result)) {
    const r = finished.parse(read(result));
    if (r.start !== start || r.end !== start + 1800000) throw Error();
    return { day, paper: true, state: r.completed ? "klar" : "avbruten", ...r };
  }
  if (!existsSync(status)) return { day, paper: true, state: "saknas" };
  const s = snapshot.parse(read(status));
  const stale = now > start + 31 * 60000 || (s.phase === "mäter" && now - s.at > 120000);
  return {
    day,
    paper: true,
    state: stale ? "saknar slutrapport" : s.phase,
    at: s.at,
    samples: s.samples,
  };
}
