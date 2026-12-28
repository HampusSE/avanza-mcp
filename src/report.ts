import { readFileSync } from "node:fs";
import type { Browser } from "playwright-core";
import { analyze } from "./analysis.ts";
import type { Stock } from "./stock.ts";
const template = readFileSync(new URL("../public/market.html", import.meta.url), "utf8");
export function report(stock: Stock) {
  const json = JSON.stringify({ ...analyze(stock), bars: stock.bars }).replaceAll("<", "\\u003c");
  return template.replace("__DATA__", () => json);
}
export async function picture(browser: Browser, stock: Stock) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 840 },
    deviceScaleFactor: 1,
  });
  try {
    await page.setContent(report(stock));
    await page.waitForFunction(
      () => document.getElementById("cursor")?.textContent,
      {},
      { timeout: 3000 },
    );
    return await page.screenshot({ fullPage: true });
  } finally {
    await page.close();
  }
}
