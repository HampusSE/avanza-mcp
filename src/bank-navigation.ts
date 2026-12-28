import type { Page } from "playwright-core";
import { check } from "./domain.ts";
import { overviewPath, positionsPath } from "./avanza.ts";
import { setTimeout as delay } from "node:timers/promises";
export const bankOrigin = "https://www.avanza.se";
export const bankLogin = bankOrigin + "/logga-in.html";
export const overviewUrl = bankOrigin + "/min-ekonomi/oversikt.html";
export const holdingsUrl = bankOrigin + "/min-ekonomi/innehav.html";

// Läs bara om utloggningsknappen finns. Inga klick, personuppgifter eller identifieringsanrop.
export async function signedIn(page: Page, timeout: number) {
  await page
    .getByRole("button", { name: "Logga ut", exact: true })
    .first()
    .waitFor({ state: "visible", timeout });
  check(new URL(page.url()).origin === bankOrigin, "Fel webbplats efter inloggningen.");
}
export async function openViews(page: Page, timeout: number, pending: (path: string) => boolean) {
  await signedIn(page, timeout);
  for (const [path, url] of [
    [overviewPath, overviewUrl],
    [positionsPath, holdingsUrl],
  ] as const) {
    for (let attempt = 0; attempt < 2 && pending(path); attempt++) {
      if (page.isClosed() || new URL(page.url()).origin !== bankOrigin) return;
      // Besök bara de två vanliga läsvyerna. En utebliven vy får ett extra försök.
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
      } catch {
        if (page.isClosed()) return;
      }
      if (new URL(page.url()).origin !== bankOrigin || page.url().startsWith(bankLogin)) return;
      for (let i = 0; i < 80 && pending(path); i++) await delay(100);
    }
  }
}
