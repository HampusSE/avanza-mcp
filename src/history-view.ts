import type { Page, Response, Request } from "playwright-core";
import { bankOrigin } from "./bank-navigation.ts";
import { viewRequest, readResource } from "./extra-views.ts";
import {
  collectHistory,
  sourceRange,
  partialPage,
  HistoryIssue,
  type Interval,
  type Miss,
} from "./history.ts";
import { visibleHistory } from "./visible-history.ts";
import { chooseDates } from "./automatic-views.ts";
import type { Extras } from "./portfolio.ts";

const target = bankOrigin + "/min-ekonomi/transaktioner.html";
const path = "/_api/transactions/list";

// Använd bara normala svar i den tillåtna fliken. Inga egna anrop eller antagna datumparametrar.
export async function historyView(
  source: Page,
  ids: string[],
  range: Interval,
  show: (range: Interval, attempt: number) => Promise<void>,
  stopped: () => Promise<boolean>,
  limitMs = 240_000,
  allowPartial = false,
): Promise<Extras> {
  const end = performance.now() + Math.min(240_000, limitMs);
  const historyProbe: NonNullable<Extras["historyProbe"]> = {
    controls: "not_needed",
    openedFilter: false,
    response: "none",
    matched: 0,
  };
  let page: Page | undefined;
  let candidate: ReturnType<typeof partialPage>;
  let displayed: Interval | undefined;
  let firstDisplay: Awaited<ReturnType<typeof visibleHistory>>;
  let responses = 0;
  try {
    const view = (page = await source.context().newPage());
    let finished = false;
    await view.route("**/*", (route) =>
      readResource(route.request(), target) ? route.fallback() : route.abort(),
    );
    const transactions = await collectHistory(range, ids, async (window, attempt) => {
      if (finished || view.isClosed() || performance.now() >= end) return { miss: "skipped" };
      historyProbe.response = "none";
      historyProbe.controls = "not_needed";
      delete historyProbe.applyControl;
      delete historyProbe.filterBlocker;
      delete historyProbe.dateControl;
      delete historyProbe.layout;
      const result = Promise.withResolvers<{ raw: unknown } | { miss: Miss }>();
      let mismatch = false,
        done = false;
      const fail = (miss: Miss) => {
        if (!done) {
          done = true;
          result.resolve({ miss });
        }
      };
      // Förra fönstrets fördröjda svar kan råka ha exakt nästa fönsters datum.
      const requested = new WeakSet<Request>();
      function onRequest(request: Request) {
        if (!done && viewRequest(request, view, path)) requested.add(request);
      }
      function onResponse(r: Response) {
        if (
          done ||
          view.url() !== target ||
          !requested.has(r.request()) ||
          !viewRequest(r.request(), view, path)
        )
          return;
        const first = ++responses === 1 && attempt === 1;
        if (r.status() !== 200) {
          historyProbe.response = [401, 403].includes(r.status())
            ? "denied"
            : r.status() === 429
              ? "limited"
              : "error";
          finished = true;
          return fail("read_failed");
        }
        if (!/^application\/json(?:\s*;|$)/i.test(r.headers()["content-type"] ?? "")) {
          historyProbe.response = "format";
          finished = true;
          return fail("format");
        }
        void r
          .json()
          .then((raw: unknown) => {
            if (done || view.url() !== target) return;
            const date = sourceRange(raw);
            if (!date) {
              historyProbe.response = "format";
              return fail("format");
            }
            displayed = date;
            if (date.from !== window.from || date.to !== window.to) {
              if (allowPartial && first) {
                try {
                  candidate = partialPage(raw, ids, range);
                  if (candidate)
                    void view
                      .waitForTimeout(180)
                      .then(() => visibleHistory(view, raw, ids, range, true))
                      .then((v) => {
                        firstDisplay = v;
                      })
                      .catch(() => {});
                } catch {
                  candidate = undefined;
                }
              }
              historyProbe.response = "different_dates";
              mismatch = true;
              return;
            }
            done = true;
            historyProbe.response = "matched";
            historyProbe.matched++;
            result.resolve({ raw });
          })
          .catch(() => {
            if (!done) historyProbe.response = "format";
            fail("format");
          });
      }
      function close() {
        finished = true;
        fail("skipped");
      }
      view.on("request", onRequest);
      view.on("response", onResponse);
      view.on("close", close);
      let poll: NodeJS.Timeout | undefined;
      const timeout = setTimeout(
        () => fail(mismatch ? "mismatch" : "timeout"),
        Math.max(1, Math.min(18_000, end - performance.now())),
      );
      try {
        await show(window, attempt);
        if (attempt === 1) {
          const response = await view.goto(target, {
            waitUntil: "domcontentloaded",
            timeout: 18000,
          });
          if (!response?.ok() || view.url() !== target) {
            finished = true;
            return { miss: "read_failed" };
          }
        }
        const checkStop = async () => {
          if (done) return;
          if (await stopped().catch(() => true)) {
            close();
            return;
          }
          if (!done) poll = setTimeout(() => void checkStop(), 250);
        };
        void checkStop();
        // Låt även en redan matchande standardsida avsluta väntan utan klick.
        if (!done)
          await chooseDates(
            view,
            window,
            () => done || finished,
            historyProbe,
            () => displayed,
          ).catch(() => {
            if (!done) fail("read_failed");
          });
        const outcome = await result.promise;
        if (view.isClosed() || view.url() !== target) {
          finished = true;
          return { miss: "skipped" };
        }
        if ("miss" in outcome && outcome.miss !== "format") finished = true;
        if ("raw" in outcome && !finished) {
          await view.waitForTimeout(120);
          const display = await visibleHistory(view, outcome.raw, ids, window, false).catch(
            () => undefined,
          );
          if (display) (historyProbe.displays ??= []).push(display);
          if (view.url() !== target || (await stopped().catch(() => true))) {
            finished = true;
            return { miss: "skipped" };
          }
        }
        return outcome;
      } catch {
        finished = true;
        return { miss: "read_failed" };
      } finally {
        done = true;
        clearTimeout(timeout);
        clearTimeout(poll);
        view.off("request", onRequest);
        view.off("response", onResponse);
        view.off("close", close);
      }
    });
    const details = transactions.windowCoverage.details;
    if (!details.some((r) => ["matched", "outside", "truncated"].includes(r.status))) {
      const first = details[0]?.status;
      if (
        allowPartial &&
        candidate &&
        responses === 1 &&
        first === "mismatch" &&
        !view.isClosed() &&
        view.url() === target &&
        !(await stopped().catch(() => true))
      ) {
        if (firstDisplay) historyProbe.displays = [firstDisplay];
        return { transactions: candidate, historyProbe };
      }
      return {
        transactions: null,
        historyProbe,
        historyError:
          first === "format" || first === "ambiguous_account" || first === "timeout"
            ? first
            : "read_failed",
      };
    }
    return { transactions, historyProbe };
  } catch (e) {
    return {
      transactions: null,
      historyProbe,
      historyError: e instanceof HistoryIssue ? e.code : "read_failed",
    };
  } finally {
    await page?.close().catch(() => {});
  }
}
