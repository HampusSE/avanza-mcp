import { z } from "zod";
import { allocation, bookId, check, draftSchema } from "./domain.ts";
import type { Desk } from "./desk.ts";

const empty = z.strictObject({});
const ticket = z.strictObject({ id: z.uuid() });
export const tools = {
  status: ["Visa miljö, behörighet, beloppsgränser, datum och handelsspärrar.", empty],
  account: ["Visa valt konto, kassa och köputrymme utan kredit i öre.", empty],
  holdings: ["Visa innehav med orderboks-id, antal och värde i öre.", empty],
  allocation: [
    "Visa fördelning av innehavens värde per bransch eller region, inklusive okänd andel.",
    z.strictObject({ by: z.enum(["sector", "region"]) }),
  ],
  transactions: [
    "Hämta transaktioner för datumintervallet, högst 100 per sida. Datum anges som ÅÅÅÅ-MM-DD.",
    z.strictObject({ from: z.iso.date(), to: z.iso.date(), offset: z.int().min(0).optional() }),
  ],
  search_stocks: [
    "Sök aktier på namn eller kortnamn. Använd id från svaret, gissa aldrig.",
    z.strictObject({ query: z.string().trim().min(1).max(64) }),
  ],
  quote: [
    "Hämta senaste avslut per aktie i angiven valuta. Tidsstämpeln at är millisekunder sedan Unix-epoken.",
    z.strictObject({ book: bookId }),
  ],
  orders: [
    "Lista bankens öppna order och den lokala journalen. Skickad innebär inte avslut.",
    empty,
  ],
  order_status: [
    "Slå upp ett lokalt order-id. Vid unknown ska människan kontrollera banken. Försök inte igen.",
    ticket,
  ],
  preview_order: [
    "Kontrollera ett orderförslag och spara det i två minuter. Ingen order skickas.",
    draftSchema,
  ],
  submit_order: [
    "Använd id från preview_order. I manuellt läge krävs godkännande i panelen. I automatiskt bankläge skickas en riktig order direkt. Vid timeout, använd order_status.",
    ticket,
  ],
} as const;
export type ToolName = keyof typeof tools;
export function isTool(name: string): name is ToolName {
  return Object.hasOwn(tools, name);
}
export function tradingTool(name: ToolName) {
  return name === "preview_order" || name === "submit_order";
}

export async function invoke(d: Desk, name: string, args: unknown) {
  check(isTool(name), "Okänt verktyg.");
  const broker = d.broker;
  const data = tools[name][1].parse(args);
  switch (name) {
    case "status":
      return d.status();
    case "account": {
      const p = await broker.portfolio();
      return {
        account: p.account,
        cashOre: p.cashOre,
        availableOre: p.availableOre,
        holdingsOre: p.holdings.reduce((n, h) => n + h.valueOre, 0),
      };
    }
    case "holdings":
      return { holdings: (await broker.portfolio()).holdings };
    case "allocation":
      return allocation((await broker.portfolio()).holdings, tools.allocation[1].parse(data).by);
    case "search_stocks":
      return { stocks: await broker.search(tools.search_stocks[1].parse(data).query) };
    case "quote":
      return broker.quote(tools.quote[1].parse(data).book);
    case "transactions": {
      const { from, to, offset = 0 } = tools.transactions[1].parse(data);
      check(from <= to, "Fråndatum ligger efter slutdatum.");
      const { rows, possiblyTruncated } = await broker.transactions(from, to);
      return {
        rows: rows.slice(offset, offset + 100),
        nextOffset: offset + 100 < rows.length ? offset + 100 : null,
        possiblyTruncated,
      };
    }
    case "orders": {
      d.journal.expire(d.clock());
      return { open: await broker.orders(), journal: d.journal.recent() };
    }
    case "order_status":
      return d.ticket(ticket.parse(data).id);
    case "preview_order":
      return d.preview(data);
    case "submit_order":
      return d.submit(ticket.parse(data).id);
  }
}
