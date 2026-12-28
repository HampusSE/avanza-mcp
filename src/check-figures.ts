import { auditInput, statementAudit } from "./statement-audit.ts";
import { statementCheck } from "./statements.ts";
import { reportCheck, reportInput } from "./report-check.ts";
import { flowBasis, flowInput } from "./cash-flow.ts";
import { exposureInput, exposure } from "./exposure.ts";
import { z } from "zod";
import { boundaries, moneyWeighted, netGainOre, timeWeighted } from "./returns.ts";
const cash = z.int();
const movement = z.strictObject({
  id: z.string().regex(/^T[1-9]\d{0,7}$/),
  account: z.string().regex(/^K[1-9]\d{0,4}$/),
  date: z.iso.date(),
  ore: cash,
  cancelled: z.boolean(),
});
const task = z.discriminatedUnion("operation", [
  auditInput,
  reportInput,
  flowInput,
  exposureInput,
  z.strictObject({
    operation: z.literal("reversal"),
    currency: z.literal("SEK"),
    original: movement,
    corrections: z
      .array(movement.extend({ refersTo: movement.shape.id }))
      .min(1)
      .max(100),
  }),
  z.strictObject({
    operation: z.literal("gain"),
    start: cash,
    end: cash,
    external: z.array(cash),
    complete: z.boolean(),
  }),
  z.strictObject({
    operation: z.literal("dividendNet"),
    gross: cash.nonnegative(),
    withheld: cash.nonnegative(),
    linked: z.boolean(),
    currency: z.literal("SEK"),
  }),
  z.strictObject({
    operation: z.literal("saleGain"),
    proceeds: cash,
    cost: cash.nonnegative().nullable(),
    fee: cash.nonnegative().nullable(),
    feeIncluded: z.boolean().nullable(),
    currency: z.literal("SEK"),
  }),
  z.strictObject({
    operation: z.literal("xirr"),
    flows: z.array(z.strictObject({ date: z.iso.date(), ore: cash })),
    complete: z.boolean(),
  }),
  z.strictObject({
    operation: z.literal("twr"),
    interval: boundaries,
    parts: z.array(z.strictObject({ from: z.iso.date(), to: z.iso.date(), rate: z.number() })),
  }),
]);
export function calculate(raw: unknown) {
  const v = task.safeParse(raw).data;
  if (!v) return statementCheck(raw);
  if (v.operation === "statementAudit") return statementAudit(v);
  if (v.operation === "reportCheck") return reportCheck(v);
  if (v.operation === "flowBasis") return flowBasis(v);
  if (v.operation === "exposure") return exposure(v);
  if (v.operation === "reversal") {
    const source = v.original;
    const seen = new Set([source.id]);
    let remaining = BigInt(source.ore);
    if (source.cancelled || !remaining) return { value: null, reason: "inactive" };
    for (const entry of v.corrections) {
      if (
        seen.has(entry.id) ||
        entry.refersTo !== source.id ||
        entry.account !== source.account ||
        entry.date < source.date
      )
        return { value: null, reason: "invalid_link" };
      seen.add(entry.id);
      if (entry.cancelled) continue;
      if (!entry.ore || Math.sign(entry.ore) === Math.sign(source.ore))
        return { value: null, reason: "direction" };
      remaining += BigInt(entry.ore);
      if (remaining && Math.sign(Number(remaining)) !== Math.sign(source.ore))
        return { value: null, reason: "over_reversed" };
    }
    return {
      value: Number(remaining),
      unit: "ore",
      original: source.id,
      applied: v.corrections.filter((c) => !c.cancelled).map((c) => c.id),
    };
  }
  if (v.operation === "dividendNet")
    return { value: v.linked && v.gross >= v.withheld ? v.gross - v.withheld : null, unit: "ore" };
  if (v.operation === "saleGain") {
    const fee = v.feeIncluded === true ? 0 : v.feeIncluded === false ? v.fee : null;
    return {
      value: v.cost === null || fee === null ? null : netGainOre(v.cost, v.proceeds, [fee], true),
      unit: "ore",
    };
  }
  if (v.operation === "gain")
    return { value: netGainOre(v.start, v.end, v.external, v.complete), unit: "ore" };
  if (v.operation === "twr") return { value: timeWeighted(v.interval, v.parts), unit: "ratio" };
  return { value: moneyWeighted(v.flows, v.complete), unit: "annual_ratio" };
}
if (import.meta.main) {
  try {
    let input = "";
    process.stdin.setEncoding("utf8");
    for await (const part of process.stdin) {
      input += part;
      if (input.length > 131072) throw Error();
    }
    console.log(JSON.stringify(calculate(JSON.parse(input))));
  } catch {
    console.error("Ogiltigt beräkningsunderlag.");
    process.exitCode = 1;
  }
}
