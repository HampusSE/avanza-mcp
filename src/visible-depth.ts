import type { Page } from "playwright-core";
import { onStock } from "./stock.ts";
import type { researchPage } from "./research.ts";

type Research = Awaited<ReturnType<typeof researchPage>>;

// Jämför bara den första, tvåsidiga nivån på rätt instrumentsida.
// Att priserna stämmer säger inget om djupets eller kursens aktualitet.
export async function visibleDepth(
  page: Page,
  stock: Pick<Research, "book" | "mic" | "currency" | "depth" | "depthQuality">,
) {
  const first = stock.depth?.levels[0];
  if (
    stock.mic !== "XSTO" ||
    stock.currency !== "SEK" ||
    stock.depthQuality.status !== "ordered" ||
    !first?.buySide ||
    !first.sellSide ||
    !onStock(page, stock.book)
  )
    return "not_comparable";
  const expected = [
    first.buySide.volume,
    first.buySide.price,
    first.sellSide.price,
    first.sellSide.volume,
  ];
  const result = await page.evaluate((expected) => {
    const visible = (n: Element) =>
      n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !n.closest("[hidden],[aria-hidden=true],[inert],[aria-busy=true]");
    const cards = [...document.querySelectorAll("mint-card")].filter(
      (c) =>
        visible(c) &&
        [...c.querySelectorAll(":scope > h2")].some(
          (h) => visible(h) && h.textContent.trim() === "Orderdjup",
        ),
    );
    if (cards.length !== 1) return cards.length ? "ambiguous" : "not_observed";
    const lines = (cards[0] as HTMLElement).innerText
      .split(/\n/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (
      lines.slice(0, 5).join("/") !== "Orderdjup/Antal/Köp/Sälj/Antal" ||
      lines.length < 9 ||
      (lines.length - 5) % 4 !== 0 ||
      lines.length > 405
    )
      return "unrecognized";
    const row = lines.slice(5, 9);
    const number = /^(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:,\d{1,8})?$/;
    if (!row.every((s) => number.test(s))) return "unrecognized";
    return row.every((s, i) => Number(s.replace(/\s/g, "").replace(",", ".")) === expected[i])
      ? "same_top"
      : "different";
  }, expected);
  return onStock(page, stock.book) ? result : "not_comparable";
}
