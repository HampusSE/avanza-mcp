import type { Page } from "playwright-core";
import { bankOrigin } from "./bank-navigation.ts";
import { listLocation, listName } from "./list-navigation.ts";
import type { LocalList } from "./lists.ts";

// Endast en synlig tabell i den officiella vyn. Id:n används bara lokalt.
// Överensstämmelse för synliga länkar är inget bevis för fullständig täckning.
export async function visibleBooks(page: Page) {
  const start = page.url();
  const valid = () =>
    page.url() === start &&
    start.startsWith(bankOrigin + "/") &&
    listLocation(start.slice(bankOrigin.length));
  if (!valid()) return "not_observed";
  const main = page.getByRole("main").filter({ visible: true });
  const heading = main.getByRole("heading", { name: listName }).filter({ visible: true });
  if ((await main.count()) !== 1 || (await heading.count()) !== 1) return "not_observed";
  const table = main.getByRole("table").filter({ visible: true });
  await table
    .first()
    .locator("tbody tr a[href]")
    .first()
    .waitFor({ state: "visible", timeout: 1200 })
    .catch(() => {});
  if (!valid() || !(await table.count())) return "not_observed";
  if ((await table.count()) !== 1) return "ambiguous";
  if (
    (await main.getByRole("heading").count()) !== 1 ||
    (await table.locator("caption").count()) ||
    (await table.evaluate(
      (t) =>
        !!t.closest("[aria-busy=true],aside,form") ||
        t.hasAttribute("aria-label") ||
        t.hasAttribute("aria-labelledby"),
    ))
  )
    return "ambiguous";
  const { books, partial } = await table.evaluate(
    (node) => {
      const visible = (el: Element) =>
        el.getClientRects().length > 0 &&
        getComputedStyle(el).visibility === "visible" &&
        !el.closest("[hidden],[aria-hidden=true],[inert]") &&
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const rows = [...node.querySelectorAll(":scope > tbody > tr")].filter(visible);
      const books: string[] = [];
      let ambiguous = false;
      let partial =
        node.hasAttribute("aria-rowcount") ||
        !!node.closest(
          'cdk-virtual-scroll-viewport,[aria-busy=true],[aria-rowcount],[class*="virtual-scroll" i]',
        ) ||
        !!node.querySelector("[aria-rowindex]") ||
        [
          ...(node.closest("main,[role=main]") ?? node).querySelectorAll("button,a,[role=button]"),
        ].some(
          (n) =>
            visible(n) &&
            /^(Visa (mer|fler)|Ladda (mer|fler)|Nästa( sida)?|Föregående sida)( instrument| aktier)?$/i.test(
              (n.getAttribute("aria-label") ?? n.textContent).trim(),
            ),
        );
      for (const row of rows.slice(0, 1000)) {
        const rowBooks = new Set<string>();
        for (const link of row.querySelectorAll<HTMLAnchorElement>("a[href]")) {
          if (!visible(link) || link.closest("table") !== node) continue;
          const u = new URL(link.href);
          if (u.origin !== location.origin || u.username || u.password || u.search || u.hash)
            continue;
          const id =
            /^\/(?:aktier\/om-aktien|fonder\/om-fonden|index\/om-indexet|borshandlade-produkter\/etf-torg\/om-fonden)\.html\/([1-9]\d{0,14})(?:\/[^/]+)?\/?$/.exec(
              u.pathname,
            )?.[1];
          if (id) rowBooks.add(id);
        }
        if (rowBooks.size > 1) ambiguous = true;
        if (rowBooks.size === 1) books.push(...rowBooks);
        else partial = true;
      }
      return { books: ambiguous ? [] : books, partial: partial || rows.length > 1000 };
    },
    undefined,
    { timeout: 800 },
  );
  if (!valid() || !books.length || (await heading.count()) !== 1 || (await table.count()) !== 1)
    return "not_observed";
  const ids = new Set(books);
  if (ids.size !== books.length) return "ambiguous";
  return { books, partial };
}
export async function visibleList(page: Page, lists: LocalList[]) {
  const result = await visibleBooks(page);
  if (typeof result === "string") return result;
  const { books, partial } = result;
  const possible = lists.filter((l) => {
    const set = new Set(l.books);
    return books.every((b) => set.has(b));
  });
  if (!possible.length) return "mismatch";
  if (possible.length !== 1) return "ambiguous";
  return partial || possible[0]!.books.length !== books.length ? "partial" : "same_visible_ids";
}
