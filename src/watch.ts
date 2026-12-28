import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  rmSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { Browser, Page } from "playwright-core";
import { root, directory } from "./local.ts";
import { bookId, check, Problem } from "./domain.ts";
import { newChrome, marketPage, loadStock, onStock, freshness, type Stock } from "./stock.ts";
import { analyze, Paper, cross, model, contiguousMinutes } from "./analysis.ts";
import { signedInPage } from "./market-login.ts";

export const plan = z.strictObject({
  book: bookId,
  minutes: z.int().min(1).max(120),
  mode: z.enum(["observe", "paper"]),
  login: z.enum(["public", "bankid"]),
  capitalSek: z.int().min(1000).max(1000000).optional(),
  aboveSek: z.number().positive().optional(),
  belowSek: z.number().positive().optional(),
});
export type Plan = z.infer<typeof plan>;
export const ticket = z.strictObject({ id: z.uuid() });
const folder = join(directory, "market");
const file = (id: string, suffix: string) => join(folder, z.uuid().parse(id) + "." + suffix);
function save(id: string, data: object) {
  const path = file(id, "json");
  writeFileSync(path + ".tmp", JSON.stringify({ ...data, id, updated: Date.now() }), {
    mode: 0o600,
  });
  renameSync(path + ".tmp", path);
}
function get(id: string, suffix = "json") {
  try {
    return JSON.parse(readFileSync(file(id, suffix), "utf8"));
  } catch {
    throw new Problem("Bevakningen saknas eller har löpt ut.");
  }
}
function cleanup() {
  for (const entry of readdirSync(folder)) {
    if (!/^[a-f0-9-]{36}\.(plan|run|stop|json|json\.tmp)$/.test(entry)) continue;
    const path = join(folder, entry);
    try {
      if (Date.now() - statSync(path).mtimeMs > 86_400_000) rmSync(path, { force: true });
    } catch {
      /* En annan klient kan redan ha städat. */
    }
  }
}
export function preview(input: Plan) {
  const spec = plan.parse(input);
  check(
    spec.aboveSek == null || spec.belowSek == null || spec.belowSek < spec.aboveSek,
    "Övre gränsen ska överstiga den nedre.",
  );
  check(
    spec.mode === "paper" ? !!spec.capitalSek : !spec.capitalSek,
    "Fiktivt startkapital ska bara anges för paper.",
  );
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  cleanup();
  const id = randomUUID(),
    expires = Date.now() + 120000;
  writeFileSync(file(id, "plan"), JSON.stringify({ id, expires, spec }), {
    mode: 0o600,
    flag: "wx",
  });
  return {
    id,
    expires,
    spec,
    execution: "no_bank_orders",
    model: spec.mode === "paper" ? model : null,
  };
}
export function status(id: string) {
  const { spec, expires } = get(id, "plan");
  if (!existsSync(file(id, "run")))
    return {
      id,
      spec,
      expires,
      state: existsSync(file(id, "stop"))
        ? "stopped"
        : Date.now() >= expires
          ? "expired"
          : "preview",
    };
  const record = existsSync(file(id, "json"))
    ? get(id)
    : { state: "starting", updated: statSync(file(id, "run")).mtimeMs };
  // En sparad observation får aldrig fortsätta att presenteras som realtid.
  if (record.analysis?.quote) {
    const now = Date.now();
    record.analysis.ageSeconds = Math.floor((now - record.analysis.quote.timeOfLast) / 1000);
    record.analysis.freshness = record.feed = freshness(record.analysis, now);
  }
  if (["starting", "login", "active", "waiting"].includes(record.state)) {
    if (Date.now() - record.updated > 30_000) return { ...record, id, spec, state: "interrupted" };
    if (existsSync(file(id, "stop"))) return { ...record, id, spec, state: "stopping" };
  }
  return { ...record, id, spec };
}
export function start(id: string) {
  const { expires } = get(id, "plan");
  if (existsSync(file(id, "run")) || existsSync(file(id, "stop"))) return status(id);
  check(Date.now() < expires, "Förhandsgranskningen har löpt ut.");
  try {
    writeFileSync(file(id, "run"), "", { flag: "wx", mode: 0o600 });
  } catch {
    if (existsSync(file(id, "run"))) return status(id);
    throw new Problem("Kunde inte låsa bevakningen.");
  }
  const child = spawn(process.execPath, [join(root, "src", "watch.ts"), id], {
    cwd: root,
    windowsHide: true,
    stdio: "ignore",
    detached: true,
  });
  child.once("error", () => save(id, { state: "error" }));
  child.unref();
  return status(id);
}
export function stop(id: string) {
  const current = status(id);
  if (["preview", "starting", "login", "active", "waiting", "interrupted"].includes(current.state))
    writeFileSync(file(id, "stop"), "", { mode: 0o600 });
  return status(id);
}
export class Monitor {
  readonly spec: Plan;
  readonly paper?: Paper;
  readonly start: number;
  readonly end: number;
  lastAt = 0;
  lastBar = 0;
  lastAlertAt = 0;
  zone: "above" | "below" | "inside" = "inside";
  alerts: { at: number; lastSek: number; event: "above" | "below" }[] = [];
  finished = false;
  constructor(spec: Plan, now: number) {
    this.spec = plan.parse(spec);
    this.start = now;
    this.end = now + spec.minutes * 60000;
    if (spec.mode === "paper") this.paper = new Paper(spec.capitalSek!);
  }
  sample(stock: Stock, now: number) {
    check(
      stock.book === this.spec.book && stock.period === "today",
      "Fel instrument eller period.",
    );
    const feed = freshness(stock, now);
    const result = (state: string, reason: string) => ({
      state,
      reason,
      start: this.start,
      end: this.end,
      feed,
      analysis: analyze(stock, now),
      paper: this.paper?.result(),
      alerts: [...this.alerts],
    });
    if (this.finished || now >= this.end || now < this.start || this.paper?.stopped) {
      this.finished = true;
      return result("finished", "Avslutad");
    }
    if (feed === "closed") {
      this.finished = true;
      return result("closed", "Stängd marknad eller handelsstopp");
    }
    if (feed !== "realtime") return result("waiting", "Ingen verifierad färsk realtidskurs");
    const { aboveSek, belowSek } = this.spec;
    if (aboveSek != null || belowSek != null) {
      check(stock.currency === "SEK", "Larm i kronor kräver en aktie i SEK.");
      const { timeOfLast: at, last } = stock.quote;
      if (at >= this.start && at > this.lastAlertAt) {
        this.lastAlertAt = at;
        const zone =
          aboveSek != null && last >= aboveSek
            ? "above"
            : belowSek != null && last <= belowSek
              ? "below"
              : "inside";
        if (zone !== "inside" && this.zone !== zone)
          this.alerts.push({ at, lastSek: last, event: zone });
        this.zone = zone;
      }
    }
    if (!this.paper) return result("active", "Enbart analys");
    check(
      stock.currency === "SEK" && stock.resolution === "minute",
      "Simuleringen kräver minutdata i SEK.",
    );
    const at = stock.quote.timeOfLast;
    if (at <= this.lastAt || at < this.start) return result("waiting", "Väntar på nytt avslut");
    this.lastAt = at;
    const bars = stock.bars.filter((b) => b.timestamp + 60000 <= at);
    const latest = bars.at(-1)?.timestamp ?? 0;
    const valid =
      bars.length >= 21 &&
      contiguousMinutes(bars.slice(-21)) &&
      at - latest < 120000 &&
      latest + 60000 >= this.start;
    const signal = valid && latest > this.lastBar ? cross(bars) : "wait";
    this.lastBar = Math.max(this.lastBar, latest);
    this.paper.observe(at, stock.quote.last, signal);
    if (this.paper.stopped) {
      this.finished = true;
      return result("finished", "Simulerad riskgräns nådd");
    }
    return result("active", valid ? "Uppdaterad" : "Väntar på sammanhängande minutdata");
  }
}

// Läs den synliga kursen mellan hämtningarna. Den saknar egen säker tidsstämpel och kan inte ensam utlösa en affär.
export async function visiblePrice(page: Page, stock: Stock) {
  if (!onStock(page, stock.book)) return null;
  const text = await page
    .locator('[data-e2e="tbs-quote-latest-value"]')
    .first()
    .innerText({ timeout: 1500 })
    .catch(() => "");
  const match = /^([\d.,]+)([A-Z]{3})$/.exec(text.replace(/\s/g, ""));
  if (!match || match[2] !== stock.currency) return null;
  const v = Number(match[1]!.replace(",", "."));
  return Number.isFinite(v) && v > 0
    ? { last: v, currency: stock.currency, observedAt: Date.now(), exchangeTimeVerified: false }
    : null;
}
export async function runWatch(id: string) {
  check(existsSync(file(id, "run")) && !existsSync(file(id, "json")), "Bevakningen körs redan.");
  const spec = plan.parse(get(id, "plan").spec);

  let current: Record<string, unknown> = { state: "starting" };
  let browser: Browser | undefined;
  let deadline = Infinity;
  let stopping = false;
  function halted() {
    return stopping || existsSync(file(id, "stop"));
  }
  function report(delta: object) {
    current = { ...current, ...delta };
    save(id, current);
  }
  report({});
  const tick = setInterval(() => {
    if (halted() || performance.now() >= deadline) {
      stopping = true;
      void browser?.close().catch(() => {});
    } else if (current.state === "login") report({});
  }, 1000);
  try {
    if (halted()) return;
    browser = await newChrome(spec.login === "bankid");
    if (halted()) return;
    if (spec.login === "bankid") report({ state: "login" });
    const page = spec.login === "bankid" ? await signedInPage(browser) : await marketPage(browser);
    const m = new Monitor(spec, Date.now());
    deadline = performance.now() + spec.minutes * 60000;
    while (!halted() && !m.finished && Date.now() < m.end) {
      const stock = await loadStock(page, spec.book);
      if (halted() || performance.now() >= deadline) break;
      const sample = m.sample(stock, Date.now());
      report({ ...sample, display: null });
      if (m.finished) return;
      const refresh = performance.now() + 60_000;
      while (!halted() && performance.now() < refresh && Date.now() < m.end) {
        await delay(1500);
        if (halted() || performance.now() >= deadline) break;
        check(onStock(page, stock.book), "Aktiesidan ändrades.");
        const display = await visiblePrice(page, stock);
        const feed = freshness(stock);
        report({
          display,
          feed,
          analysis: analyze(stock),
          ...(feed !== "realtime"
            ? { state: "waiting", reason: "Ingen verifierad färsk realtidskurs" }
            : {}),
        });
      }
    }
  } catch (e) {
    if (!halted())
      report({
        state: "error",
        reason:
          e instanceof Problem
            ? e.message
            : "Avanza eller Chrome svarade inte. Ingen automatisk omstart.",
      });
  } finally {
    clearInterval(tick);
    if (existsSync(file(id, "stop"))) report({ state: "stopped", reason: "Stoppad av användaren" });
    else if (
      current.state !== "closed" &&
      current.state !== "error" &&
      current.state !== "finished"
    )
      report({ state: "finished", reason: "Tiden gick ut" });
    await browser?.close().catch(() => {});
  }
}
if (import.meta.main)
  runWatch(z.uuid().parse(process.argv[2])).catch(() => {
    process.exitCode = 1;
  });
