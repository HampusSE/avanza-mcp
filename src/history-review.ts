import type { CapturedHistory, Interval } from "./history.ts";
import { ore } from "./domain.ts";
type Row = CapturedHistory["rows"][number];

function observed(rows: Row[], key: "amountSek" | "commissionSek" | "realizedSek" = "amountSek") {
  let total = 0n;
  if (!rows.length) return null;
  for (const row of rows) {
    const value = row[key];
    if (value === null) return null;
    total += BigInt(ore(value));
  }
  return Number.isSafeInteger(Number(total)) ? Number(total) / 100 : null;
}

// Samma filter som för raderna, före lokal sidindelning. Dra aldrig en avgift
// från ett redan rapporterat belopp eller matcha skatt utifrån datum och namn.
export function historyReview(rows: Row[]) {
  const matching = (category: string) => rows.filter((r) => r.category === category);
  const sales = matching("sell");
  return {
    basis: "filtered_rows",
    amountSek: observed(rows),
    dividendSek: observed(matching("dividend")),
    withholdingTaxSek: observed(matching("withholding_tax")),
    dividendNetSek: null,
    saleAmountSek: observed(sales),
    saleCommissionSek: observed(sales, "commissionSek"),
    separateCommissionSek: observed(matching("commission")),
    reportedSaleResultSek: observed(sales, "realizedSek"),
    feeIncluded: null,
    calculatedSaleResultSek: null,
  };
}
export function differenceEvidence(
  payload: CapturedHistory | null | undefined,
  account: string,
  dates?: Interval,
) {
  const range = payload?.scope === "partial_page" ? payload.overlap : payload?.range;
  if (!payload || !dates || !range || dates.from < range.from || dates.to > range.to) return null;
  const rows = payload.rows.filter(
    (r) => r.account === account && r.date >= dates.from && r.date <= dates.to,
  );
  if (!rows.length) return null;
  const has = (...kinds: string[]) => rows.some((r) => kinds.includes(r.category));
  const signals = [
    rows.some((r) => r.currency && r.currency !== "SEK") && "currency",
    has("dividend") && "dividends",
    (has("commission", "fee") ||
      rows.some((r) => r.commissionSek !== null && r.commissionSek !== 0)) &&
      "fees",
    has("withholding_tax", "tax") && "tax",
    has("deposit", "withdrawal") && "cash_flows",
  ].filter((s): s is string => typeof s === "string");
  return { basis: "observed_rows", dateBasis: "default", signals, complete: false };
}
