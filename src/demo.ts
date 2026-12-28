import {
  check,
  day,
  type Broker,
  type Order,
  type Trade,
  type Quote,
  type Holding,
} from "./domain.ts";
import type { Journal } from "./journal.ts";

const shares = [
  {
    book: "1001",
    name: "Fjällverk B",
    ticker: "FJV B",
    last: 248.5,
    quantity: 120,
    sector: "Industri",
    country: "SE",
  },
  {
    book: "1002",
    name: "Sund Finans",
    ticker: "SUN",
    last: 186,
    quantity: 110,
    sector: "Finans",
    country: "SE",
  },
  {
    book: "1003",
    name: "Cirrus Systems",
    ticker: "CRS",
    last: 322,
    quantity: 48,
    sector: "Teknik",
    country: "US",
  },
  {
    book: "1004",
    name: "Vinga Hälsa",
    ticker: "VING",
    last: 152,
    quantity: 76,
    sector: "Hälsovård",
    country: "DK",
  },
  {
    book: "1005",
    name: "Eken Energi",
    ticker: "EKN",
    last: 104,
    quantity: 84,
    sector: "Energi",
    country: "DE",
  },
];
export const demoLimits = {
  books: shares.map((s) => s.book),
  sides: ["buy", "sell"] as ("buy" | "sell")[],
  maxOrderSek: 5000,
  maxDaySek: 15000,
  deviationBps: 300,
};
export function demo(journal: Journal, clock = Date.now): Broker {
  return {
    kind: "demo",
    async portfolio() {
      const fills = journal.fills();
      let cashOre = 2_400_000;
      const holdings: Holding[] = shares
        .map((s) => {
          let quantity = s.quantity;
          for (const t of fills.filter((t) => t.book === s.book)) {
            const sign = t.side === "buy" ? 1 : -1;
            quantity += sign * t.quantity;
            cashOre -= sign * t.valueOre;
          }
          return { ...s, quantity, valueOre: Math.round(s.last * 100) * quantity, type: "STOCK" };
        })
        .filter((h) => h.quantity > 0);
      return { account: "ISK · Demo", cashOre, availableOre: cashOre, holdings };
    },
    async search(query) {
      return shares
        .filter((s) => (s.name + " " + s.ticker).toLowerCase().includes(query.toLowerCase()))
        .map(({ book, name }) => ({ book, name }));
    },
    async quote(book): Promise<Quote> {
      const s = shares.find((s) => s.book === book);
      check(s, "Aktien finns inte i demot.");
      return { ...s, at: clock(), type: "STOCK", currency: "SEK", buyable: true, sellable: true };
    },
    async transactions(from, to) {
      const rows: Trade[] = journal.fills().map((t) => ({
        id: t.id,
        date: t.date,
        type: t.side,
        name: t.name,
        amountOre: t.valueOre * (t.side === "buy" ? -1 : 1),
        quantity: t.quantity,
      }));
      rows.push({
        id: "exempel-1",
        date: day(clock() - 86_400_000),
        type: "dividend",
        name: "Sund Finans",
        quantity: null,
        amountOre: 55000,
      });
      return { rows: rows.filter((t) => t.date >= from && t.date <= to), possiblyTruncated: false };
    },
    async orders() {
      return [];
    },
    async send(o: Order) {
      const px = Math.round((await this.quote(o.book)).last * 100);
      if (o.side === "buy" ? o.priceOre < px : o.priceOre > px) return { state: "rejected" };
      return { state: "simulated", reference: "DEMO-" + clock() };
    },
  };
}
