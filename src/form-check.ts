import type { Page } from "playwright-core";
import { bookId, check } from "./domain.ts";
import { onStock, site } from "./stock.ts";

// Avsiktligt separat från bevakningen. Läs bara om de förväntade kontrollerna finns.
// Inga fältvärden läses. Ingen knapp aktiveras. Inga formulär fylls i.
export function formRequestAllowed(
  method: string,
  url: string,
  navigation: boolean,
  target: string,
) {
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) return false;
  if (navigation) return method === "GET" && url === target;
  const u = new URL(url);
  return u.protocol === "https:" && u.origin === site && !u.username && !u.password;
}
export async function inspectOrderPage(stock: Page, book: string) {
  const url = site + "/handla/order.html/kop/" + bookId.parse(book);
  check(onStock(stock, book), "Aktiesidan ändrades.");
  const exists = await stock
    .locator("a[href]")
    .evaluateAll(
      (as, target) => as.some((a) => a instanceof HTMLAnchorElement && a.href === target),
      url,
    );
  check(exists, "Hittade ingen exakt länk till ordervyn.");
  const tab = await stock.context().newPage();
  try {
    await tab.route("**/*", (route) => {
      const r = route.request();
      return formRequestAllowed(r.method(), r.url(), r.isNavigationRequest(), url)
        ? route.continue()
        : route.abort();
    });
    const result = await tab.goto(url, { waitUntil: "domcontentloaded", timeout: 14000 });
    check(result?.ok() && tab.url() === url, "Kunde inte öppna ordervyn.");
    const found: Record<string, boolean> = {};
    for (const key of [
      "inputVolume",
      "inputPrice",
      "orderSideToggleBuy",
      "orderSideToggleSell",
      "orderButton",
    ]) {
      const locator = tab.locator('[data-e2e="' + key + '"]');
      await locator
        .first()
        .waitFor({ state: "visible", timeout: 4000 })
        .catch(() => {});
      found[key] = (await locator.count()) === 1 && (await locator.first().isVisible());
    }
    check(tab.url() === url, "Ordervyn ändrades.");
    return { found, submitted: false, receiptVerified: false };
  } finally {
    await tab.close().catch(() => {});
  }
}
