import { randomUUID } from "node:crypto";
import type { Browser, Page } from "playwright-core";
import { loadStock, marketPage, newChrome, type Period, type Stock, freshness } from "./stock.ts";
import { check, Problem } from "./domain.ts";
import { coverage } from "./coverage.ts";

export class PublicPool {
  private opening?: Promise<Browser>;
  private timer?: NodeJS.Timeout;
  private inUse = 0;
  private waiting: Array<() => void> = [];
  private closed = false;
  private notBefore = 0;
  async use<T>(read: (page: Page, browser: Browser) => Promise<T>) {
    check(!this.closed && this.waiting.length < 12, "För många samtidiga hämtningar.");
    if (this.inUse >= 2) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.inUse++;
    let page: Page | undefined;
    try {
      check(!this.closed, "Marknadsservern avslutas.");
      clearTimeout(this.timer);
      const start = Math.max(this.notBefore, Date.now());
      this.notBefore = start + 550;
      if (start > Date.now())
        await new Promise((resolve) => setTimeout(resolve, start - Date.now()));
      check(!this.closed, "Marknadsservern avslutas.");
      if (!this.opening) {
        const pending = newChrome();
        this.opening = pending;
        const clear = () => {
          if (this.opening === pending) this.opening = undefined;
        };
        void pending.then((b) => b.once("disconnected", clear), clear);
      }
      const browser = await this.opening;
      page = await marketPage(browser);
      return await read(page, browser);
    } catch (e) {
      if (e instanceof Problem) throw e;
      throw new Problem(
        "Kunde inte läsa den publika sidan. Kontrollera instrument, Chrome och uppkoppling.",
      );
    } finally {
      await page
        ?.context()
        .close()
        .catch(() => {});
      const next = this.waiting.shift();
      if (next) next();
      else if (--this.inUse === 0 && !this.closed)
        this.timer = setTimeout(() => void this.release(), 20000).unref();
    }
  }
  private async release() {
    const pending = this.opening;
    this.opening = undefined;
    await pending?.then((b) => b.close()).catch(() => {});
  }
  async close() {
    this.closed = true;
    clearTimeout(this.timer);
    await this.release();
  }
}
export const pool = new PublicPool();
export class SnapshotCache {
  private snapshots = new Map<string, Stock>();
  private pending = new Map<string, Promise<{ snapshotId: string; stock: Stock }>>();
  async read(
    book: string,
    period: Period,
    snapshotId?: string,
    now = Date.now(),
    fetcher = () => pool.use((p) => loadStock(p, book, period)),
  ) {
    for (const [id, s] of this.snapshots)
      if (now < s.retrieved || now - s.retrieved >= 120000) this.snapshots.delete(id);
    if (snapshotId) {
      const s = this.snapshots.get(snapshotId);
      check(
        s && s.book === book && s.period === period,
        "Ögonblicksbilden saknas, har gått ut eller gäller en annan serie.",
      );
      return { snapshotId, stock: s };
    }
    for (const [id, s] of [...this.snapshots].reverse())
      if (s.book === book && s.period === period && now - s.retrieved < 10000)
        return { snapshotId: id, stock: s };
    const key = book + "/" + period;
    let operation = this.pending.get(key);
    if (!operation) {
      operation = fetcher()
        .then((stock) => {
          check(stock.book === book && stock.period === period, "Fel instrument eller period.");
          const id = randomUUID();
          if (this.snapshots.size >= 32) this.snapshots.delete(this.snapshots.keys().next().value!);
          this.snapshots.set(id, stock);
          return { snapshotId: id, stock };
        })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, operation);
    }
    return operation;
  }
}
export const snapshots = new SnapshotCache();
export async function history(input: {
  book: string;
  period: Period;
  offset: number;
  limit: number;
  snapshotId?: string;
}) {
  const { stock: s, snapshotId } = await snapshots.read(input.book, input.period, input.snapshotId);
  const end = Math.max(0, s.bars.length - input.offset),
    begin = Math.max(0, end - input.limit);
  return {
    book: s.book,
    name: s.name,
    source: s.url,
    period: s.period,
    resolution: s.resolution,
    currency: s.currency,
    retrieved: s.retrieved,
    total: s.bars.length,
    freshness: freshness(s),
    coverage: coverage(s),
    snapshotId,
    expires: s.retrieved + 120000,
    stablePage: input.offset === 0 || !!input.snapshotId,
    nextOffset: begin > 0 ? input.offset + input.limit : null,
    bars: s.bars.slice(begin, end),
  };
}
