import { z } from "zod";

export class Problem extends Error {}
export function check(value: unknown, message: string): asserts value {
  if (!value) throw new Problem(message);
}
export function message(error: unknown) {
  if (error instanceof Problem) return error.message;
  if (error instanceof z.ZodError)
    return "Fel format på indata eller svar. Kontrollera uppgifterna.";
  return "Kunde inte slutföra anropet. Kontrollera anslutningen och orderjournalen.";
}

const stockholm = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" });
export function day(time = Date.now()) {
  return stockholm.format(time);
}
export const bookId = z.string().regex(/^[1-9]\d{0,14}$/);
export const modeSchema = z.enum(["read", "manual", "auto"]);
export type Mode = z.infer<typeof modeSchema>;
export const limitsSchema = z
  .strictObject({
    books: z.array(bookId).min(1).max(100),
    sides: z
      .array(z.enum(["buy", "sell"]))
      .min(1)
      .max(2),
    maxOrderSek: z.int().positive().max(1_000_000),
    maxDaySek: z.int().positive().max(5_000_000),
    feeReserveSek: z.int().positive().max(100_000).optional(),
    deviationBps: z.int().min(1).max(1000),
  })
  .refine((l) => l.maxOrderSek <= l.maxDaySek);
export type Limits = z.infer<typeof limitsSchema>;
export const draftSchema = z.strictObject({
  book: bookId.describe("Akties orderboks-id från search_stocks"),
  side: z.enum(["buy", "sell"]),
  quantity: z.int().min(1).max(1_000_000),
  limitSek: z
    .string()
    .regex(/^(0|[1-9]\d{0,6})([.,]\d{1,2})?$/)
    .describe("Pris per aktie i SEK som text, t.ex. 245.50"),
});
export type Draft = z.infer<typeof draftSchema>;
export type Order = Omit<Draft, "limitSek"> & { priceOre: number };
export function parseOrder(input: unknown): Order {
  const { limitSek, ...body } = draftSchema.parse(input);
  const [whole, fraction = ""] = limitSek.replace(",", ".").split(".");
  const priceOre = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  check(priceOre > 0 && Number.isSafeInteger(body.quantity * priceOre), "Ogiltigt ordervärde.");
  return { ...body, priceOre };
}
export function ore(value: number) {
  const n = Math.round(value * 100);
  check(Number.isSafeInteger(n), "Ogiltigt belopp.");
  return n;
}
export interface Quote {
  book: string;
  name: string;
  ticker: string;
  currency: string;
  type: string;
  last: number;
  at: number;
  buyable: boolean;
  sellable: boolean;
  marketOpen?: boolean;
  realtime?: boolean;
  sector?: string;
  country?: string;
}
export interface Holding {
  book: string | null;
  isin?: string | null;
  averageCostSek?: number | null;
  costOre?: number | null;
  name: string;
  quantity: number;
  valueOre: number;
  sector: string;
  country: string;
  type: string;
}
export interface Portfolio {
  bankValueOre?: number | null;
  performance?: {
    period: string;
    absoluteSek: number | null;
    relative: number | null;
    unit: string | null;
  }[];
  account: string;
  cashOre: number;
  availableOre: number | null;
  holdings: Holding[];
}
export interface Trade {
  id: string;
  date: string;
  type: string;
  name: string;
  amountOre: number | null;
  quantity: number | null;
}
export type Result =
  { state: "submitted" | "simulated"; reference: string } | { state: "rejected" };
export interface Broker {
  kind: "demo" | "live";
  portfolio(): Promise<Portfolio>;
  search(query: string): Promise<{ book: string; name: string }[]>;
  quote(book: string): Promise<Quote>;
  transactions(from: string, to: string): Promise<{ rows: Trade[]; possiblyTruncated: boolean }>;
  orders(): Promise<{ reference: string; book?: string | null }[]>;
  send(order: Order, validUntil: string): Promise<Result>;
}
const regions: Record<string, string> = {
  SE: "Norden",
  DK: "Norden",
  NO: "Norden",
  FI: "Norden",
  IS: "Norden",
  US: "Nordamerika",
  CA: "Nordamerika",
  MX: "Nordamerika",
  DE: "Övriga Europa",
  FR: "Övriga Europa",
  IT: "Övriga Europa",
  GB: "Övriga Europa",
  NL: "Övriga Europa",
  ES: "Övriga Europa",
  CH: "Övriga Europa",
  BE: "Övriga Europa",
  IE: "Övriga Europa",
  AT: "Övriga Europa",
  PL: "Övriga Europa",
  AU: "Oceanien",
  NZ: "Oceanien",
  HK: "Asien",
  JP: "Asien",
  CN: "Asien",
  IN: "Asien",
  KR: "Asien",
  TW: "Asien",
};
export function allocation(holdings: Holding[], by: "sector" | "region") {
  const sums = new Map<string, number>();
  let totalOre = 0;
  for (const h of holdings) {
    check(h.valueOre >= 0, "Fördelning kräver positiva innehav.");
    const label = (by === "sector" ? h.sector : regions[h.country.toUpperCase()]) || "Okänd";
    sums.set(label, (sums.get(label) ?? 0) + h.valueOre);
    totalOre += h.valueOre;
  }
  const groups = Array.from(sums, ([label, valueOre]) => ({
    label,
    valueOre,
    percent: totalOre ? Math.round((valueOre / totalOre) * 10000) / 100 : 0,
  })).sort((a, b) => b.valueOre - a.valueOre || a.label.localeCompare(b.label, "sv"));
  return {
    by,
    totalOre,
    groups,
    basis: "Innehav utan kassa. Region bygger på marknadens landkod. Ingen genomlysning av fonder.",
  };
}
