import type { Page } from "playwright-core";
import type { Holding } from "./domain.ts";
import { z } from "zod";
import { duration } from "./access.ts";
import { holdingsFromPositions, parsePositions, positionsPath } from "./avanza.ts";
import { holdingsUrl } from "./bank-navigation.ts";
import { readResource, viewRequest } from "./extra-views.ts";
import { positionChanges } from "./position-changes.ts";
import { visiblePositions, type positionProbe, type repeatProbe } from "./visible-positions.ts";

type Result = {
  repeatProbe: z.infer<typeof repeatProbe>;
  positionProbe?: z.infer<typeof positionProbe>;
};

// Andra bilden hålls i minnet bara under avstämningen. Konto-id, rader
// och eventuella differenser lämnar aldrig denna funktion.
export async function recheck(
  source: Page,
  accountId: string,
  holdings: Holding[],
  observed: number,
  active: () => boolean,
  compareVisible: boolean,
): Promise<Result> {
  const allowed = () => active() && Date.now() >= observed && Date.now() - observed < duration;
  if (!allowed()) return { repeatProbe: "expired" };
  if (!holdings.length) return { repeatProbe: "no_positions" };
  if (holdings.some((r) => !r.book)) return { repeatProbe: "not_comparable" };
  let page: Page | undefined;
  try {
    const view = (page = await source.context().newPage());
    await view.route("**/*", (route) =>
      allowed() && readResource(route.request(), holdingsUrl) ? route.fallback() : route.abort(),
    );
    if (!allowed()) return { repeatProbe: "expired" };
    const [main, response] = await Promise.all([
      view.goto(holdingsUrl, { waitUntil: "domcontentloaded", timeout: 10000 }),
      view.waitForResponse((r) => viewRequest(r.request(), view, positionsPath), {
        timeout: 10000,
      }),
    ]);
    if (!allowed()) return { repeatProbe: "expired" };
    if (
      !main?.ok() ||
      view.url() !== holdingsUrl ||
      response.status() !== 200 ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers()["content-type"] ?? "")
    )
      return { repeatProbe: "unavailable" };
    const latest = holdingsFromPositions(accountId, parsePositions(await response.json()));
    if (
      !latest.length ||
      latest.some((r) => !r.book) ||
      !latest.some((r) => r.book && holdings.some((h) => r.book === h.book))
    )
      return { repeatProbe: "not_comparable" };
    const last = Date.now();
    const displayed = compareVisible
      ? await (async () => {
          await view
            .locator("table tbody tr")
            .first()
            .waitFor({ state: "visible", timeout: 1800 })
            .catch(() => {});
          return visiblePositions(view, accountId, latest).catch(() => undefined);
        })()
      : undefined;
    if (!allowed()) return { repeatProbe: "expired" };
    if (view.url() !== holdingsUrl) return { repeatProbe: "unavailable" };
    const diff = positionChanges(
      { accountId, observed, holdings, active: allowed },
      { accountId, observed: last, holdings: latest, active: allowed },
    );
    return {
      repeatProbe: diff.changes.some((c) => !c.before || !c.after)
        ? "changed_membership"
        : diff.changes.length
          ? "different"
          : "same",
      ...(displayed ? { positionProbe: displayed } : {}),
    };
  } catch {
    return { repeatProbe: allowed() ? "unavailable" : "expired" };
  } finally {
    await page?.close().catch(() => {});
  }
}
