import { z } from "zod";
import { bookId } from "./domain.ts";

// Alla delposter i ett avsnitt kommer från samma rapportkolumn och har rapportens tecken.
const scope = {
  book: bookId,
  scope: z.enum(["group", "parent"]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  scale: z.enum(["unit", "thousand", "million"]),
  date: z.iso.date(),
  onlyEstimate: z.literal(false),
};
const amount = z.int().nullable();
const balance = z.strictObject({
  ...scope,
  assets: amount,
  equity: amount,
  cash: amount,
  noncurrentLiabilities: amount,
  noncurrentProvisions: amount,
  currentLiabilities: amount,
  currentProvisions: amount,
});
const flow = z.strictObject({
  ...scope,
  from: z.iso.date(),
  opening: amount,
  closing: amount,
  operating: amount,
  afterNetInvestments: amount,
  changeBeforeFx: amount,
  fx: amount,
  reclassification: amount,
  financingItems: z.array(amount).min(1).max(64).nullable(),
});
export const auditInput = z.strictObject({
  operation: z.literal("statementAudit"),
  balance,
  flow: flow.nullable(),
});
function sum(...parts: (number | null)[]) {
  if (parts.some((n) => n === null)) return null;
  const n = Number(parts.reduce<bigint>((s, n) => s + BigInt(n!), 0n));
  return Number.isSafeInteger(n) ? n : null;
}
function difference(a: number | null, b: number | null) {
  return sum(a, b === null ? null : -b);
}
export function statementAudit(input: z.infer<typeof auditInput>) {
  const { balance: b, flow: f } = auditInput.parse(input);
  const liabilities = sum(
    b.noncurrentLiabilities,
    b.currentLiabilities,
    b.noncurrentProvisions,
    b.currentProvisions,
  );
  const balanceResidual = difference(b.assets, sum(b.equity, liabilities));
  const result = {
    value: null,
    book: b.book,
    date: b.date,
    scope: b.scope,
    scale: b.scale,
    currency: b.currency,
    liabilities,
    balanceResidual,
    cash: b.cash,
    balanceStatus:
      balanceResidual === null || b.cash === null
        ? "incomplete"
        : balanceResidual === 0
          ? "balanced"
          : "mismatch",
  };
  if (!f) return { ...result, flowStatus: "incomplete", flow: null };
  if (
    f.from > f.date ||
    f.date !== b.date ||
    f.book !== b.book ||
    f.scope !== b.scope ||
    f.scale !== b.scale ||
    f.currency !== b.currency
  )
    return { ...result, flowStatus: "not_comparable", flow: null };
  const investing = difference(f.afterNetInvestments, f.operating);
  const financing = difference(f.changeBeforeFx, f.afterNetInvestments);
  const financingReported = f.financingItems && sum(...f.financingItems);
  const financingResidual = difference(financing, financingReported);
  const closingResidual = difference(
    f.closing,
    sum(f.opening, f.changeBeforeFx, f.fx, f.reclassification),
  );
  const balanceCashResidual = difference(b.cash, f.closing);
  const residuals = [financingResidual, closingResidual, balanceCashResidual];
  return {
    ...result,
    flowStatus: residuals.some((n) => n !== null && n !== 0)
      ? "mismatch"
      : investing === null || residuals.includes(null)
        ? "incomplete"
        : "balanced",
    flow: {
      from: f.from,
      operating: f.operating,
      investing,
      financing,
      financingReported,
      financingResidual,
      closingResidual,
      balanceCashResidual,
    },
  };
}
