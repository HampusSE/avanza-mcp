import type { Page } from "playwright-core";
import type { Portfolio } from "./domain.ts";
import { z } from "zod";
import { holdingsUrl } from "./bank-navigation.ts";

export const repeatProbe = z.enum([
  "no_positions",
  "not_comparable",
  "changed_membership",
  "unavailable",
  "expired",
  "same",
  "different",
]);
export const positionProbe = z.strictObject({
  status: z.enum([
    "not_observed",
    "no_positions",
    "no_table",
    "no_account",
    "no_instrument",
    "ambiguous",
    "missing_amount",
    "different",
    "matched",
    "partial",
  ]),
  average: z.enum(["unavailable", "matches_display", "different"]),
  cost: z.enum(["unavailable", "matches_display", "different"]),
});

// Ingen ny sidladdning. Bara status lämnar fliken. En rad får inte låna
// valuta, konto, kurs eller GAV från en annan rad eller ett annat konto.
export async function visiblePositions(
  page: Page,
  id: string,
  holdings: Portfolio["holdings"],
): Promise<z.infer<typeof positionProbe>> {
  const skipped = (status: "no_positions" | "not_observed") =>
    positionProbe.parse({ status, average: "unavailable", cost: "unavailable" });
  if (!holdings.length) return skipped("no_positions");
  if (page.url() !== holdingsUrl || !/^[1-9]\d{0,14}$/.test(id)) return skipped("not_observed");
  const rows = holdings
    .filter((h) => h.book && /^[1-9]\d{0,14}$/.test(h.book))
    .map((h) => ({
      book: h.book!,
      qty: h.quantity,
      ore: h.valueOre,
      average: h.averageCostSek ?? null,
      cost: h.costOre ?? null,
    }));
  if (new Set(rows.map((r) => r.book)).size !== rows.length)
    return { ...skipped("not_observed"), status: "ambiguous" };
  const result = await page.evaluate(
    ({ rows, id, total }) => {
      const visible = (n: Element) =>
        n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        !n.closest("[hidden],[aria-hidden=true],[inert]");
      const number = (cell: HTMLTableCellElement, head: string, money: boolean) => {
        if (!visible(cell)) return null;
        const raw = cell.innerText.trim();
        const m =
          /^([+−-]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:,\d{1,8})?)(?:\s*(SEK|st|kr))?$/i.exec(
            raw,
          );
        if (!m) return null;
        const unit = m[2]?.toUpperCase();
        if (
          money
            ? unit === "ST" || (unit !== "SEK" && !/\bSEK\b/i.test(head))
            : unit === "SEK" || unit === "KR"
        )
          return null;
        const value = Number(m[1]!.replace(/\s/g, "").replace(",", ".").replace("−", "-"));
        return Number.isFinite(value)
          ? { value, decimals: m[1]!.split(",")[1]?.length ?? 0 }
          : null;
      };
      const seen = new Set<string>();
      let table = false,
        account = false,
        ambiguous = false,
        different = false,
        missing = false,
        incomplete = false,
        matched = 0;
      let average = "unavailable",
        cost = "unavailable";
      for (const t of document.querySelectorAll("table")) {
        if (!visible(t) || t.closest("[aria-busy=true]")) continue;
        const headers = [...t.querySelectorAll<HTMLTableRowElement>(":scope > thead > tr")].filter(
          visible,
        );
        if (headers.length !== 1) continue;
        const labels = [...headers[0]!.cells];
        if (labels.some((c) => c.colSpan !== 1 || c.rowSpan !== 1)) continue;
        const heads = labels.map((c) =>
          visible(c) ? c.innerText.trim().replace(/\s+/g, " ") : "",
        );
        const col = (re: RegExp) => {
          const a = heads.flatMap((s, i) => (re.test(s) ? [i] : []));
          return a.length === 1 ? a[0]! : -1;
        };
        const key = col(/^(Konto|Kontonummer|Kontonr\.?)$/i),
          qty = col(/^(Antal|Antal andelar|Volym)$/i);
        const value = col(/^(Värde|Marknadsvärde)(?: \(SEK\)| SEK|, SEK)?$/i);
        const gav = col(
          /^(GAV|Genomsnittligt anskaffningsvärde|Inköpskurs)(?: \(SEK\)| SEK|, SEK)?$/i,
        );
        const base = col(/^(Anskaffningsvärde|Inköpsvärde)(?: \(SEK\)| SEK|, SEK)?$/i);
        if (key < 0 || qty < 0 || value < 0) continue;
        table = true;
        for (const row of t.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr")) {
          const cells = [...row.cells];
          if (
            !visible(row) ||
            cells.length !== heads.length ||
            cells.some((c) => c.rowSpan !== 1 || c.colSpan !== 1)
          )
            continue;
          if (!visible(cells[key]!) || cells[key]!.innerText.replace(/[\s-]/g, "") !== id) continue;
          account = true;
          const ids = new Set<string>();
          for (const a of row.querySelectorAll<HTMLAnchorElement>("a[href]")) {
            if (
              !visible(a) ||
              a.closest("table") !== t ||
              a.origin !== location.origin ||
              a.username ||
              a.password ||
              a.search ||
              a.hash
            )
              continue;
            const book =
              /^\/(?:aktier\/om-aktien|fonder\/om-fonden|borshandlade-produkter\/etf-torg\/om-fonden)\.html\/([1-9]\d{0,14})(?:\/[^/]+)?\/?$/.exec(
                a.pathname,
              )?.[1];
            if (book) ids.add(book);
          }
          const item = rows.find((h) => ids.has(h.book));
          if (!item) {
            incomplete = true;
            continue;
          }
          if (
            t.closest("cdk-virtual-scroll-viewport,[aria-rowcount]") ||
            row.hasAttribute("aria-rowindex")
          )
            incomplete = true;
          if (ids.size !== 1 || seen.has(item.book)) {
            ambiguous = true;
            continue;
          }
          seen.add(item.book);
          const q = number(cells[qty]!, heads[qty]!, false),
            v = number(cells[value]!, heads[value]!, true);
          if (!q || !v || !Number.isSafeInteger(item.ore) || !(item.qty > 0)) {
            missing = true;
            continue;
          }
          const same = (field: NonNullable<typeof v>, n: number) =>
            Math.abs(field.value - n) <= 0.5 * 10 ** -field.decimals + Number.EPSILON * Math.abs(n);
          if (q.value !== item.qty || !same(v, item.ore / 100)) {
            different = true;
            continue;
          }
          matched++;
          const check = (i: number, n: number | null, state: string) => {
            if (i < 0 || n === null || state === "different") return state;
            const actual = number(cells[i]!, heads[i]!, true);
            return !actual ? state : same(actual, n) ? "matches_display" : "different";
          };
          average = check(gav, item.average, average);
          cost = check(base, item.cost === null ? null : item.cost / 100, cost);
        }
      }
      const status = ambiguous
        ? "ambiguous"
        : different
          ? "different"
          : matched
            ? matched === total && !incomplete
              ? "matched"
              : "partial"
            : missing
              ? "missing_amount"
              : !table
                ? "no_table"
                : !account
                  ? "no_account"
                  : "no_instrument";
      return {
        status,
        average: ambiguous ? "unavailable" : average,
        cost: ambiguous ? "unavailable" : cost,
      };
    },
    { rows, id, total: holdings.length },
  );
  return page.url() === holdingsUrl ? positionProbe.parse(result) : skipped("not_observed");
}
