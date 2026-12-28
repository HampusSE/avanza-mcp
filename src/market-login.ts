import type { Browser } from "playwright-core";
import { signedIn, bankLogin } from "./bank-navigation.ts";
import { Problem } from "./domain.ts";
import { marketPage } from "./stock.ts";

// En inloggning kan landa på Just nu. Aktieanalys ska inte behöva läsa kontoöversikten.
export async function signedInPage(browser: Browser, timeout = 240_000) {
  const login = await marketPage(browser, true);
  try {
    await login.goto(bankLogin, { waitUntil: "domcontentloaded", timeout: 18000 });
    await signedIn(login, timeout);
  } catch {
    throw new Problem("Kunde inte bekräfta att BankID-inloggningen var klar i tid.");
  }
  const page = await login.context().newPage();
  page.setDefaultTimeout(7500);
  return page;
}
