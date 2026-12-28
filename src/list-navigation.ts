import type { Page } from "playwright-core";
import { bankOrigin } from "./bank-navigation.ts";

export const overview = "/min-ekonomi/oversikt.html";
// Den äldre guidelänken gav HTTP 200 med en felsida. Enligt Avanzas
// produktnyheter ligger Mina bevakningar under Marknad i inloggat läge.
export const listName =
  /^(?:(?:Visa|Öppna) )?(?:mina bevakningar|(?:(?:mina|alla) )?bevakningslist(?:a|or))$/i;
const navName = /^(?:Mina sidor|Min ekonomi|(?:Visa |Öppna )?(?:huvud)?meny(?:n)?)$/i;
const navigation =
  'header,nav,[role="banner"],[role="navigation"],aza-header,aza-navigation,aza-main-navigation';
const allowed =
  /^\/(?:(?:marknad|marknaden|min-ekonomi|mina-sidor|borsen|aktier|spara-och-investera|bevakning)\/){0,2}(?:(?:mina-)?bevakningslist(?:a|or)|(?:mina-)?bevakningar|watchlists?)(?:\.html)?\/?$/;
export function listLocation(path: string) {
  return allowed.test(path) && !/^\/mina-sidor\/bevakningslistor\.html\/?$/.test(path);
}

// Använd bara länkar i bankvyn. Adresser med egna parametrar, konto-id
// eller andra mål ska aldrig öppnas eller följa med i en diagnos.
export async function listsView(page: Page) {
  if (!page.url().startsWith(bankOrigin + "/")) return overview;
  const paths = await page
    .locator('a[href*="bevakning"],a[href*="watchlist"]')
    .evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        if (
          !(node instanceof HTMLAnchorElement) ||
          !node.href ||
          node.closest("form,[contenteditable=true]") ||
          node.hasAttribute("download")
        )
          return [];
        const u = new URL(node.href);
        const label = (node.getAttribute("aria-label") ?? node.textContent ?? "")
          .trim()
          .replace(/\s+/g, " ");
        if (
          !/^(?:(?:Visa|Öppna) )?(?:(?:mina|alla) )?(?:bevakningar|bevakningslist(?:a|or)|listor)$/i.test(
            label,
          )
        )
          return [];
        return u.origin === location.origin && !u.search && !u.hash && !u.username && !u.password
          ? [u.pathname]
          : [];
      }),
    )
    .catch(() => []);
  const selected = new Set(paths.filter(listLocation));
  if (selected.size > 1) return null;
  return selected.size === 1 ? [...selected][0]! : overview;
}

// Kategorier räcker för felsökning. Skicka aldrig text, länkar eller id.
export async function marketTarget(page: Page) {
  const anchors = page
    .locator(navigation)
    .getByRole("link", { name: /^Marknad(?:en)?$/i })
    .filter({ visible: true });
  if ((await anchors.count()) !== 1) return;
  return anchors.evaluate(
    (n) => {
      if (
        !(n instanceof HTMLAnchorElement) ||
        n.origin !== location.origin ||
        n.password ||
        n.username
      )
        return "foreign" as const;
      if (n.hash || n.search) return "parameters" as const;
      return /^\/marknad(?:en)?(?:\/(?:oversikt|borsen-idag))?(?:\.html)?\/?$/.test(n.pathname)
        ? ("recognized" as const)
        : ("other" as const);
    },
    undefined,
    { timeout: 500 },
  );
}
export async function listNavigation(page: Page) {
  if (
    page.url() !== bankOrigin + overview &&
    !/^https:\/\/www\.avanza\.se\/marknad(?:en)?(?:\/(?:oversikt|borsen-idag))?(?:\.html)?\/?$/.test(
      page.url(),
    )
  )
    return "unrecognized" as const;
  const nav = page.locator(navigation).filter({ visible: true });
  if (await page.getByRole("link", { name: listName }).count()) return "other_target" as const;
  if (await page.getByText(listName).filter({ visible: true }).count())
    return "label_only" as const;
  if (!(await nav.count())) return "no_navigation" as const;
  if (
    await nav
      .getByText(/^Marknad(?:en)?$/i)
      .filter({ visible: true })
      .count()
  )
    return "market" as const;
  if (await nav.getByText(navName).filter({ visible: true }).count()) return "menu" as const;
  return "unrecognized" as const;
}

export async function hoverObstacle(page: Page) {
  const link = page
    .locator(navigation)
    .getByRole("link", { name: /^Marknad(?:en)?$/i })
    .filter({ visible: true });
  if ((await link.count()) !== 1) return "not_present" as const;
  return link.evaluate(
    (n) => {
      if (
        !n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
        n.closest("[hidden],[aria-hidden=true],[inert]")
      )
        return "hidden" as const;
      const rect = n.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      if (!hit) return "offscreen" as const;
      if (n.contains(hit)) return "unobstructed" as const;
      if (hit.closest("dialog,[role=dialog],[aria-modal=true]")) return "dialog" as const;
      if (
        hit === n.parentElement &&
        hit instanceof HTMLElement &&
        hit.matches("li,span,div") &&
        /^Marknad(?:en)?$/i.test(hit.innerText.trim()) &&
        hit.childElementCount === 1 &&
        !hit.closest("a,button,form,[contenteditable=true],[aria-disabled=true],[inert]") &&
        getComputedStyle(n).pointerEvents === "none"
      )
        return "parent" as const;
      return "overlay" as const;
    },
    undefined,
    { timeout: 500 },
  );
}

type Step =
  | "link"
  | "list_control"
  | "menu_link"
  | "menu_control"
  | "no_target"
  | "ambiguous"
  | "blocked"
  | "page_response";

export async function navigateLists(
  page: Page,
  started: () => boolean,
  open: (path: string) => Promise<void>,
  budget: number,
  action?: (
    step:
      | "hover_link"
      | "hover_parent"
      | "hover_blocked"
      | "focus_market"
      | "hover_text"
      | "press_market"
      | "press_menu"
      | "press_list"
      | "market_link",
  ) => void,
): Promise<Step> {
  const end = performance.now() + Math.min(4500, budget);
  let current = overview,
    hoveredAt: number | undefined;
  let menu = false,
    focused = false;
  const list = page
    .getByRole("button", { name: listName })
    .or(page.getByRole("tab", { name: listName }))
    .or(page.getByRole("menuitem", { name: listName }))
    .filter({ visible: true });
  const header = page.locator(navigation);
  const marketText = header.getByText(/^Marknad(?:en)?$/i).filter({ visible: true });
  const marketLink = header
    .getByRole("link", { name: /^Marknad(?:en)?$/i })
    .filter({ visible: true });
  const market = header
    .getByRole("button", { name: /^Marknad(?:en)?$/i })
    .or(header.getByRole("menuitem", { name: /^Marknad(?:en)?$/i }))
    .filter({ visible: true });
  const nav = header.getByRole("button", { name: navName }).filter({ visible: true });
  while (performance.now() < end) {
    if (started()) return "page_response";
    if (page.url() !== bankOrigin + current) return "blocked";
    const path = await listsView(page);
    if (started()) return "page_response";
    if (path === null) return "ambiguous";
    if (path !== overview) {
      await open(path);
      return menu ? "menu_link" : "link";
    }
    const count = await list.count();
    if (count > 1) return "ambiguous";
    // Vissa menyer öppnas när länken får tangentbordsfokus. Följ inte
    // länken och använd aldrig Enter eller tvingade klick.
    if (!count && !focused && hoveredAt !== undefined && performance.now() - hoveredAt >= 400) {
      focused = true;
      if ((await marketLink.count()) !== 1) return "ambiguous";
      const control = await marketLink.elementHandle({ timeout: 500 });
      try {
        const canFocus = await control.evaluate(
          (n) =>
            n instanceof HTMLAnchorElement &&
            n.origin === location.origin &&
            !n.username &&
            !n.password &&
            !n.hasAttribute("download") &&
            !n.closest("form,[contenteditable=true],[inert],[aria-disabled=true]") &&
            n.getAttribute("aria-expanded") !== "true" &&
            (n.hasAttribute("aria-controls") ||
              n.hasAttribute("aria-haspopup") ||
              n.getAttribute("aria-expanded") === "false"),
        );
        if (canFocus && !started() && page.url() === bankOrigin + overview) {
          action?.("focus_market");
          await control.focus();
          continue;
        }
      } finally {
        await control.dispose();
      }
    }
    // Efter ett resultatlöst menyförsök får en enda redan befintlig länk
    // leda till marknadsöversikten. Ingen konstruerad adress eller omstart.
    if (!count && hoveredAt !== undefined && performance.now() - hoveredAt >= 900) {
      hoveredAt = undefined;
      if ((await marketLink.count()) !== 1) return "ambiguous";
      const path = await marketLink.evaluate((n) => {
        if (
          !(n instanceof HTMLAnchorElement) ||
          n.origin !== location.origin ||
          n.search ||
          n.hash ||
          n.username ||
          n.password ||
          n.hasAttribute("download") ||
          n.closest("form,[contenteditable=true]")
        )
          return null;
        return /^\/marknad(?:en)?(?:\/(?:oversikt|borsen-idag))?(?:\.html)?\/?$/.test(n.pathname)
          ? n.pathname
          : null;
      });
      if (path) {
        if (started()) return "page_response";
        if (page.url() !== bankOrigin + overview) return "blocked";
        current = path;
        action?.("market_link");
        await open(path);
        continue;
      }
    }
    const useMenu = !count && !menu;
    if (useMenu && !(await market.count()) && (await marketLink.count())) {
      if ((await marketLink.count()) !== 1) return "ambiguous";
      if (
        !(await marketLink.evaluate(
          (n) =>
            n instanceof HTMLAnchorElement &&
            n.origin === location.origin &&
            !n.closest("form,[contenteditable=true],[inert],[aria-disabled=true]") &&
            !n.username &&
            !n.password &&
            !n.hasAttribute("download"),
        ))
      )
        return "blocked";
      if (started()) return "page_response";
      if (page.url() !== bankOrigin + overview) return "blocked";
      action?.("hover_link");
      try {
        if ((await hoverObstacle(page)) === "parent") {
          if (started()) return "page_response";
          if (page.url() !== bankOrigin + overview) return "blocked";
          action?.("hover_parent");
          await marketLink.locator("..").hover({ timeout: 2000 });
        } else await marketLink.hover({ timeout: 2000 });
      } catch {
        action?.("hover_blocked");
        return "blocked";
      }
      hoveredAt = performance.now();
      menu = true;
      continue;
    }
    // Vissa menyer reagerar på pekaren över en rubrik utan knapp- eller
    // länkroll. Öppna aldrig en ny adress genom att klicka på sådan text.
    if (useMenu && !(await market.count()) && (await marketText.count())) {
      if ((await marketText.count()) !== 1) return "ambiguous";
      if (
        await marketText.evaluate(
          (n) => !!n.closest("a,button,form,[aria-disabled=true],[contenteditable=true]"),
        )
      )
        return "blocked";
      if (started()) return "page_response";
      if (page.url() !== bankOrigin + overview) return "blocked";
      action?.("hover_text");
      await marketText.hover({ timeout: 2800 });
      menu = true;
      continue;
    }
    const target = useMenu ? ((await market.count()) ? market : nav) : list;
    if (useMenu && (await target.count()) > 1) return "ambiguous";
    if ((count || useMenu) && (await target.count()) === 1) {
      const safe = await target
        .evaluate(
          (n) => {
            if (
              n.closest("a,form,[contenteditable=true]") ||
              n.hasAttribute("form") ||
              n.hasAttribute("formaction") ||
              n.hasAttribute("disabled") ||
              n.getAttribute("aria-disabled") === "true"
            )
              return false;
            if (n instanceof HTMLButtonElement) return !n.form;
            return n.getAttribute("role") === "tab" || n.getAttribute("role") === "menuitem";
          },
          undefined,
          { timeout: 500 },
        )
        .catch(() => false);
      if (!safe) return "blocked";
      if (started()) return "page_response";
      if (page.url() !== bankOrigin + current) return "blocked";
      if (useMenu && (await target.getAttribute("aria-expanded")) === "true") {
        menu = true;
        continue;
      }
      action?.(!useMenu ? "press_list" : target === market ? "press_market" : "press_menu");
      await target.click({ timeout: 2800 });
      if (!useMenu) return menu ? "menu_control" : "list_control";
      menu = true;
    }
    await page.waitForTimeout(100);
  }
  return started() ? "page_response" : "no_target";
}
