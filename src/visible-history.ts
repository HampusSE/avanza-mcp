import type { Page } from "playwright-core";
import { z } from "zod";
import { bankOrigin } from "./bank-navigation.ts";
import { historyRows, partialPage, type Interval } from "./history.ts";
import { ore } from "./domain.ts";
export const historyDisplay = z.strictObject({
  coverage: z.enum(["not_observed", "ambiguous", "busy", "virtual", "paged", "table"]),
  sourceCount: z.enum(["unknown", "equal", "fewer", "more"]),
  selectedRows: z.enum(["not_checked", "no_rows", "different", "same_dates_and_amounts"]),
  dividendRows: z.enum(["not_observed", "same", "different", "ambiguous"]).optional(),
  saleFees: z
    .enum(["not_observed", "included", "separate", "inconsistent", "ambiguous"])
    .optional(),
  blocker: z
    .enum([
      "header",
      "account_column",
      "date_column",
      "amount_column",
      "account",
      "date",
      "amount",
      "row",
      "basis",
      "source",
    ])
    .optional(),
});

// Endast resultatkoder får lämna fliken. Antal före urvalet, kontonummer
// och bankens tabelltext får aldrig hamna i diagnosen.
export async function visibleHistory(
  page: Page,
  raw: unknown,
  ids: string[],
  request: Interval,
  partial: boolean,
) {
  const valid = () => page.url() === bankOrigin + "/min-ekonomi/transaktioner.html";
  if (!valid()) return;
  const data = partial ? partialPage(raw, ids, request) : historyRows(raw, ids);
  if (!data) return;
  const count = z.object({ transactions: z.array(z.unknown()) }).parse(raw).transactions.length;
  const rows = data.rows.map((r) => ({
    account: ids[Number(r.account.slice(1)) - 1],
    trade: r.tradeDate,
    category: r.category,
    fee: r.commissionSek == null ? null : ore(r.commissionSek),
    record: r.recordDate,
    amount: r.amountSek === null ? null : ore(r.amountSek),
  }));
  const result = await page.evaluate(
    ({ count, rows, ids, request }) => {
      const visible = (n: Element) =>
        n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        !n.closest("[hidden],[aria-hidden=true],[inert]");
      const tables = [...document.querySelectorAll("table")]
        .filter(visible)
        .filter((t) =>
          [...t.querySelectorAll(":scope > thead th")].some(
            (h) =>
              visible(h) &&
              /^(Datum|Bokföringsdatum|Affärsdatum|Bokföringsdag)$/i.test(h.textContent.trim()),
          ),
        );
      const unknown = { sourceCount: "unknown", selectedRows: "not_checked" };
      if (tables.length !== 1)
        return { ...unknown, coverage: tables.length ? "ambiguous" : "not_observed" };
      const t = tables[0]!;
      if (t.closest("[aria-busy=true]")) return { ...unknown, coverage: "busy" };
      const main = t.closest("main,[role=main]") ?? t.parentElement!;
      const paged = [...main.querySelectorAll("button,a,[role=button]")].some(
        (n) =>
          visible(n) &&
          /^(Visa (fler|mer)|Ladda (fler|mer)|Nästa( sida)?|Föregående sida)( transaktioner)?$/i.test(
            (n.getAttribute("aria-label") ?? n.textContent).trim(),
          ),
      );
      const virtual =
        t.closest('cdk-virtual-scroll-viewport,[aria-rowcount],[class*="virtual-scroll" i]') ||
        t.querySelector("[aria-rowindex]");
      const visibleRows = [
        ...t.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr"),
      ].filter(visible);
      const status = {
        coverage: virtual ? "virtual" : paged ? "paged" : "table",
        sourceCount:
          visibleRows.length === count ? "equal" : visibleRows.length < count ? "fewer" : "more",
        selectedRows: "not_checked",
      };
      const skip = (blocker: string) => ({ ...status, blocker });
      const headers = [...t.querySelectorAll<HTMLTableRowElement>(":scope > thead > tr")].filter(
        visible,
      );
      if (headers.length !== 1) return skip("header");
      const heads = [...headers[0]!.cells];
      if (heads.some((h) => h.colSpan !== 1 || h.rowSpan !== 1)) return skip("header");
      const col = (re: RegExp) => {
        const a = heads.flatMap((h, i) => (visible(h) && re.test(h.innerText.trim()) ? [i] : []));
        return a.length === 1 ? a[0]! : -1;
      };
      const key = col(/^(Konto|Kontonummer|Kontonr\.?)$/i),
        date = col(/^(Datum|Bokföringsdatum|Bokföringsdag|Affärsdatum)$/i),
        amount = col(/^Belopp(?: \(SEK\)| SEK|, SEK)?$/i);
      if (key < 0) return skip("account_column");
      if (date < 0) return skip("date_column");
      if (amount < 0) return skip("amount_column");
      if (ids.some((id) => !/^[1-9]\d{0,14}$/.test(id))) return skip("account");
      if (
        /^Datum$/i.test(heads[date]!.innerText.trim()) &&
        rows.some((r) => !r.record || r.trade !== r.record)
      )
        return skip("basis");
      const trade = /^Affär/i.test(heads[date]!.innerText.trim());
      // Ett typat underlag behövs även om samtliga belopp råkar stämma.
      const type = col(/^(Typ|Transaktionstyp|Händelse)$/i);
      const gross = col(/^Bruttobelopp(?: \(SEK\)| SEK|, SEK)?$/i);
      const commission = col(/^Courtage(?: \(SEK\)| SEK|, SEK)?$/i);
      const dividends: string[] = [],
        shownDividends: string[] = [];
      const feeEvidence = new Set<string>();
      const byKey = new Map<string, typeof rows>();
      const sek = (cell: HTMLTableCellElement, i: number) => {
        if (!visible(cell)) return null;
        const m =
          /^([+−-]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:,\d{2})?)(?:\s*(SEK))?$/i.exec(
            cell.innerText.trim(),
          );
        if (!m || (!m[2] && !/\bSEK\b/i.test(heads[i]!.innerText))) return null;
        const n = Math.round(
          Number(m[1]!.replace(/\s/g, "").replace(",", ".").replace("−", "-")) * 100,
        );
        return Number.isSafeInteger(n) ? n : null;
      };
      let typesVisible = type >= 0;
      const expected: string[] = [],
        actual: string[] = [];
      for (const row of rows) {
        const d = trade ? row.trade : row.record;
        if (!d || row.amount === null || !row.account || d < request.from || d > request.to)
          return skip("source");
        const key = [row.account, d, row.amount].join("/");
        expected.push(key);
        if (row.category === "dividend") dividends.push(key);
        const series = byKey.get(key) ?? [];
        series.push(row);
        byKey.set(key, series);
      }
      for (const r of visibleRows) {
        const c = [...r.cells];
        if (
          c.length !== heads.length ||
          c.some((n) => n.colSpan !== 1 || n.rowSpan !== 1) ||
          !visible(c[key]!)
        )
          return skip("row");
        const id = c[key]!.innerText.replace(/[\s-]/g, "");
        if (!/^[1-9]\d{0,14}$/.test(id)) return skip("account");
        if (!ids.includes(id)) continue;
        if (!visible(c[date]!) || !visible(c[amount]!)) return skip("row");
        const d = c[date]!.innerText.trim();
        if (!/^\d{4}-\d\d-\d\d$/.test(d) || new Date(d).toJSON()?.slice(0, 10) !== d)
          return skip("date");
        if (d < request.from || d > request.to) continue;
        const n = sek(c[amount]!, amount);
        if (n === null) return skip("amount");
        const identity = [id, d, n].join("/");
        actual.push(identity);
        if (type < 0 || !visible(c[type]!) || !c[type]!.innerText.trim()) {
          typesVisible = false;
          continue;
        }
        const label = c[type]!.innerText.trim();
        if (/^Utdelning$/i.test(label)) shownDividends.push(identity);
        const candidates = byKey.get(identity) ?? [];
        if (!candidates.some((row) => row.category === "sell")) continue;
        const fee = candidates[0]?.fee;
        if (
          !/^(Sälj|Försäljning|Sålt)$/i.test(label) ||
          candidates.length !== 1 ||
          gross < 0 ||
          commission < 0 ||
          fee == null ||
          !fee
        ) {
          feeEvidence.add("ambiguous");
          continue;
        }
        const total = sek(c[gross]!, gross),
          charge = sek(c[commission]!, commission);
        if (total == null || charge == null || total <= 0 || charge === 0) {
          feeEvidence.add("ambiguous");
          continue;
        }
        feeEvidence.add(
          Math.abs(charge) !== Math.abs(fee)
            ? "inconsistent"
            : total === n
              ? "separate"
              : total - Math.abs(fee) === n
                ? "included"
                : "inconsistent",
        );
      }
      status.selectedRows =
        !expected.length && !actual.length
          ? "no_rows"
          : JSON.stringify(expected.sort()) === JSON.stringify(actual.sort())
            ? "same_dates_and_amounts"
            : "different";
      if (type < 0) return status;
      const equal = typesVisible && status.selectedRows === "same_dates_and_amounts";
      const dividendRows =
        !dividends.length && !shownDividends.length
          ? "not_observed"
          : !equal ||
              dividends.some((key) => byKey.get(key)?.some((row) => row.category !== "dividend"))
            ? "ambiguous"
            : JSON.stringify(dividends.sort()) === JSON.stringify(shownDividends.sort())
              ? "same"
              : "different";
      const saleFees = !rows.some((r) => r.category === "sell")
        ? "not_observed"
        : !equal || !feeEvidence.size
          ? "ambiguous"
          : feeEvidence.has("inconsistent")
            ? "inconsistent"
            : feeEvidence.size === 1
              ? [...feeEvidence][0]
              : "ambiguous";
      return { ...status, dividendRows, saleFees };
    },
    { count, rows, ids, request: partial && "overlap" in data ? data.overlap : request },
  );
  if (valid()) return historyDisplay.parse(result);
}
