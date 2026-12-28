import {
  allocation,
  check,
  day,
  parseOrder,
  type Broker,
  type Limits,
  type Mode,
  type Order,
  type Quote,
} from "./domain.ts";
import { Journal, type Ticket } from "./journal.ts";

export class Desk {
  readonly broker: Broker;
  readonly journal: Journal;
  readonly mode: Mode;
  readonly limits: Limits;
  readonly clock: () => number;
  private paused = false;
  private busy = false;
  constructor(broker: Broker, journal: Journal, mode: Mode, limits: Limits, clock = Date.now) {
    this.broker = broker;
    this.journal = journal;
    this.mode = mode;
    this.limits = limits;
    this.clock = clock;
  }
  status() {
    const today = day(this.clock());
    return {
      environment: this.broker.kind,
      mode: this.mode,
      paused: this.paused,
      uncertain: this.journal.uncertain(),
      today,
      limits: this.limits,
      usedOre: this.journal.used(today),
    };
  }
  async snapshot() {
    const p = await this.broker.portfolio();
    this.journal.expire(this.clock());
    return {
      ...this.status(),
      ...p,
      sectors: allocation(p.holdings, "sector"),
      regions: allocation(p.holdings, "region"),
      tickets: this.journal.recent(),
      updated: this.clock(),
    };
  }
  pause() {
    this.paused = true;
    this.journal.expire(this.clock(), true);
    return this.status();
  }
  ticket(id: string) {
    this.journal.expire(this.clock());
    return this.journal.get(id);
  }
  private allowed() {
    check(this.mode !== "read", "Handel är avstängd i läsläge.");
    check(!this.paused, "Handeln är pausad. Starta om panelen för att återuppta.");
    check(
      !this.journal.uncertain(),
      "Oklart ordersvar. Kontrollera journalen och banken innan du fortsätter.",
    );
  }
  private async validate(o: Order, t?: Ticket): Promise<Quote> {
    this.allowed();
    const l = this.limits;
    check(
      l.books.includes(o.book) && l.sides.includes(o.side),
      "Aktien eller riktningen är inte tillåten.",
    );
    const value = o.quantity * o.priceOre;
    const live = this.broker.kind === "live";
    const reserve = live ? (l.feeReserveSek ?? 0) * 100 : 0;
    if (live) check(Number.isSafeInteger(reserve) && reserve > 0, "Avgiftsreserv saknas.");
    check(value <= l.maxOrderSek * 100, "Ordergränsen överskrids.");
    if (this.broker.kind === "live") {
      const open = await this.broker.orders();
      check(
        open.every((a) => a.book && a.book !== o.book),
        "Öppen order i samma aktie eller order utan id. Kontrollera hos Avanza.",
      );
    }
    const p = await this.broker.portfolio();
    if (o.side === "buy")
      check(
        p.availableOre !== null &&
          value + reserve <= p.availableOre &&
          value + reserve <= p.cashOre,
        "För lite disponibla kontanter utan kredit.",
      );
    else
      check(
        p.holdings.some((h) => h.book === o.book && h.type === "STOCK" && h.quantity >= o.quantity),
        "Otillräckligt aktieinnehav.",
      );
    const q = await this.broker.quote(o.book);
    const now = this.clock();
    if (live) {
      check(
        q.marketOpen === true && q.realtime === true,
        "Öppen marknad och realtid måste vara verifierade.",
      );
      check(now - q.at <= 30_000, "Bankkursen är äldre än 30 sekunder.");
    }
    // Kontrollera spärrarna efter sista nätverksanropet, även vid manuellt godkännande.
    this.allowed();
    this.journal.expire(now);
    check(
      !t || (t.date === day(now) && t.expires > now && q.name === t.name),
      "Förslaget har gått ut eller instrumentet ändrats.",
    );
    check(
      q.book === o.book && q.type === "STOCK" && q.currency === "SEK",
      "Endast aktier i SEK med verifierat id.",
    );
    check(
      o.side === "buy" ? q.buyable : q.sellable,
      "Aktien är inte tillgänglig för vald riktning.",
    );
    check(
      q.last > 0 && Number.isFinite(q.last) && q.at <= now && now - q.at <= 120_000,
      "Senaste avslut saknas eller är äldre än två minuter.",
    );
    check(
      Math.abs(o.priceOre - q.last * 100) * 10_000 <= q.last * 100 * l.deviationBps + 1e-6,
      "Limitpriset avviker för mycket från senaste avslut.",
    );
    check(this.journal.used(day(now)) + value <= l.maxDaySek * 100, "Dagsgränsen överskrids.");
    check(
      !this.journal.duplicate(o, now, t?.id),
      "En likadan order väntar eller skickades nyligen. Kontrollera journalen.",
    );
    return q;
  }
  async preview(input: unknown) {
    const o = parseOrder(input);
    const q = await this.validate(o);
    this.allowed();
    return this.journal.create(o, this.mode, q.name, q.last, this.clock());
  }
  async submit(id: string) {
    const t = this.ticket(id);
    if (t.state !== "preview") return t;
    this.allowed();
    if (this.mode === "manual") {
      check(!this.journal.duplicate(t, this.clock(), t.id), "En likadan order finns redan.");
      return this.journal.set(t, "pending");
    }
    return this.execute(t);
  }
  async decide(id: string, approve: boolean) {
    const t = this.ticket(id);
    check(this.mode === "manual" && t.state === "pending", "Ingen väntande order med det id:t.");
    if (!approve) return this.journal.set(t, "declined");
    return this.execute(t);
  }
  private async execute(t: Ticket) {
    check(!this.busy, "En order behandlas redan. Kontrollera orderstatus.");
    this.busy = true;
    try {
      await this.validate(t, t);
      this.allowed();
      const now = this.clock();
      check(t.expires > now && day(now) === t.date, "Förslaget är inte längre giltigt.");
      // Reservera beloppet på disk innan POST. Ett avbrott här kräver avstämning.
      const active = this.journal.set(t, "sending", null, now);
      try {
        const result = await this.broker.send(active, t.date);
        return this.journal.set(
          active,
          result.state,
          "reference" in result ? result.reference : null,
        );
      } catch {
        return this.journal.set(active, "unknown");
      }
    } finally {
      this.busy = false;
    }
  }
}
