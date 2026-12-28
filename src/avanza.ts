import { CookieJar } from "tough-cookie";
import { z } from "zod";
import {
  bookId,
  check,
  ore,
  type Broker,
  type Quote,
  type Holding,
  type Trade,
  type Order,
  type Result,
} from "./domain.ts";

// Formaten är inofficiella. Läs bara fälten vi använder. Ett okänt format ska aldrig öppna för handel.
const amount = z.object({ value: z.number(), unit: z.string().nullish() });
const id = z.union([z.string().min(1), z.int().nonnegative()]).transform(String);
const account = z.object({
  id: bookId,
  type: z.string(),
  owner: z.boolean().nullish(),
  isOwner: z.boolean().nullish(),
  name: z
    .object({ defaultName: z.string().nullish(), userDefinedName: z.string().nullish() })
    .nullish()
    .catch(undefined),
  balance: amount.nullish(),
  buyingPowerWithoutCredit: amount.nullish(),
  totalValue: amount.nullish().catch(null),
  performance: z
    .record(z.string(), z.object({ absolute: amount.nullish(), relative: amount.nullish() }))
    .nullish()
    .catch(null),
});
const overview = z.object({ accounts: z.array(account) });
const position = z.object({
  id: id.nullish(),
  account: z.object({ id }),
  volume: amount,
  value: amount,
  averageAcquiredPrice: amount.nullish().catch(null),
  acquiredValue: amount.nullish().catch(null),
  instrument: z.object({
    name: z.string(),
    type: z.string(),
    isin: z
      .string()
      .regex(/^[A-Z]{2}[A-Z0-9]{9}\d$/)
      .nullish()
      .catch(null),
    orderbook: z.object({ id: bookId, flagCode: z.string().nullish() }).nullish(),
    sectors: z.array(z.object({ sectorName: z.string() })).nullish(),
  }),
});
const positions = z.object({
  withOrderbook: z.array(position),
  withoutOrderbook: z.array(position).nullish(),
});
const info = z.object({
  orderbookId: bookId,
  name: z.string().min(1),
  type: z.string(),
  tradable: z.string().nullish(),
  listing: z.object({
    currency: z.string(),
    tickerSymbol: z.string().nullish(),
    countryCode: z.string().nullish(),
  }),
  quote: z.object({
    last: z.number().positive(),
    timeOfLast: z.int().positive(),
    isRealTime: z.boolean().nullish(),
  }),
  marketPlace: z.object({ marketOpen: z.boolean(), currentStatus: z.string() }).nullish(),
  sectors: z.array(z.object({ sectorName: z.string() })).nullish(),
});
const searchResponse = z.object({
  hits: z.array(
    z.object({
      title: z.string(),
      type: z.string(),
      orderBookId: id.nullish(),
      orderbookId: id.nullish(),
    }),
  ),
});
const transaction = z.object({
  id,
  account: z.object({ id }),
  type: z.string(),
  date: z.string().nullish(),
  tradeDate: z.string().nullish(),
  amount: amount.nullish(),
  volume: amount.nullish(),
  instrumentName: z.string().nullish(),
  orderbook: z.object({ name: z.string().nullish() }).nullish(),
});
const units = z.union([z.number(), amount.transform((a) => a.value)]);
const openOrder = z.object({
  accountId: id.nullish(),
  account: z.object({ id: id.nullish(), accountId: id.nullish() }).nullish(),
  orderId: id,
  orderbook: z
    .object({ id: id.nullish(), orderbookId: id.nullish(), name: z.string().nullish() })
    .nullish(),
  orderbookId: id.nullish(),
  volume: units.nullish(),
  state: z.string().nullish(),
  status: z.string().nullish(),
  side: z.string().nullish(),
});
const receipt = z.object({
  orderRequestStatus: z.enum(["SUCCESS", "ERROR"]),
  orderId: z
    .union([z.int().positive(), z.string().regex(/^[1-9]\d{0,29}$/)])
    .transform(String)
    .nullish(),
});
function sek(a: z.infer<typeof amount>) {
  check(a.unit === "SEK", "Kontot eller beloppet saknar verifierad SEK-valuta.");
  return ore(a.value);
}
export type Account = z.infer<typeof account>;
export type Connection = (path: string, body?: object) => Promise<unknown>;

export function connection(send: typeof fetch = fetch): Connection {
  const jar = new CookieJar();
  let token = "";
  return async (path, body) => {
    check(path.startsWith("/_api/"), "Ogiltig sökväg.");
    const url = new URL(path, "https://www.avanza.se");
    const headers = new Headers({ Accept: "application/json", "Content-Type": "application/json" });
    if (token) headers.set("X-SecurityToken", token);
    headers.set("Cookie", await jar.getCookieString(url.href));
    const r = await send(url, {
      method: body ? "POST" : "GET",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      body: body ? JSON.stringify(body) : undefined,
    });
    check(r.ok, "Avanza nekade anropet eller sessionen gick ut. Kontrollera direkt hos Avanza.");
    for (const c of r.headers.getSetCookie()) await jar.setCookie(c, url.href);
    token = r.headers.get("X-SecurityToken") || token;
    return r.json();
  };
}

export async function login(
  api: Connection,
  username: string,
  password: string,
  code: () => Promise<string>,
) {
  const first = z.object({ twoFactorLogin: z.object({ method: z.literal("TOTP") }) }).parse(
    await api("/_api/authentication/sessions/usercredentials", {
      username,
      password,
      maxInactiveMinutes: 30,
    }),
  );
  const totpCode = z
    .string()
    .regex(/^\d{6}$/)
    .parse(await code());
  await api("/_api/authentication/sessions/totp", {
    method: first.twoFactorLogin.method,
    totpCode,
  });
  return owned(api);
}

export const overviewPath = "/_api/account-overview/overview/categorizedAccounts";
export const positionsPath = "/_api/position-data/positions";
export function parseAccounts(raw: unknown) {
  return overview.parse(raw).accounts;
}
export async function owned(api: Connection) {
  const accounts = parseAccounts(await api(overviewPath));
  check(new Set(accounts.map((a) => a.id)).size === accounts.length, "Dubbla konto-id hos Avanza.");
  return accounts.filter((a) => a.owner === true && a.isOwner !== false);
}
// Båda listorna behövs även för konton som bara har innehav utan orderbok.
export function parsePositions(raw: unknown) {
  const p = positions.parse(raw);
  return [...p.withOrderbook, ...(p.withoutOrderbook ?? [])];
}
// Oklara rader ska inte räknas dubbelt eller slås ihop på namn.
export function uniquePositions(rows: ReturnType<typeof parsePositions>) {
  const keys = new Set<string>();
  for (const row of rows) {
    const i = row.instrument;
    const instrument = i.orderbook?.id
      ? ["book", i.orderbook.id]
      : i.isin
        ? ["isin", i.isin]
        : null;
    const identities = [
      ...(row.id ? [["position", row.id]] : []),
      ...(instrument
        ? [instrument]
        : row.id
          ? []
          : [["unidentified", i.type, i.name, row.volume.value, row.value.value, row.value.unit]]),
    ];
    for (const identity of identities) {
      const key = JSON.stringify([row.account.id, ...identity]);
      if (keys.has(key)) return false;
      keys.add(key);
    }
  }
  return true;
}
export function parsePortfolio(a: Account, raw: unknown, sectors: Record<string, string> = {}) {
  return portfolioFromPositions(a, parsePositions(raw), sectors);
}
export function holdingsFromPositions(
  id: string,
  rows: ReturnType<typeof parsePositions>,
  sectors: Record<string, string> = {},
) {
  const selected = rows.filter((h) => h.account.id === id);
  check(uniquePositions(selected), "Möjlig dubblett bland innehaven. Kontrollera banken.");
  const holdings: Holding[] = selected.map((h) => {
    const i = h.instrument;
    const book = i.orderbook?.id ?? null;
    return {
      book,
      isin: i.isin ?? null,
      averageCostSek: h.averageAcquiredPrice?.unit === "SEK" ? h.averageAcquiredPrice.value : null,
      costOre: h.acquiredValue?.unit === "SEK" ? sek(h.acquiredValue) : null,
      type: i.type,
      name: i.name,
      quantity: h.volume.value,
      valueOre: sek(h.value),
      sector: (book ? sectors[book] : undefined) ?? i.sectors?.[0]?.sectorName ?? "",
      country: i.orderbook?.flagCode ?? "",
    };
  });
  return holdings;
}
export function accountPerformance(a: Account) {
  return Object.entries(a.performance ?? {})
    .filter(([key]) =>
      [
        "ONE_WEEK",
        "ONE_MONTH",
        "THREE_MONTHS",
        "THIS_YEAR",
        "ONE_YEAR",
        "THREE_YEARS",
        "ALL_TIME",
      ].includes(key),
    )
    .map(([period, v]) => ({
      period,
      absoluteSek: v.absolute?.unit === "SEK" ? v.absolute.value : null,
      relative: v.relative?.value ?? null,
      unit: v.relative?.unit ?? null,
    }));
}
export function portfolioFromPositions(
  a: Account,
  rows: ReturnType<typeof parsePositions>,
  sectors: Record<string, string> = {},
) {
  check(a.balance && a.owner !== false && a.isOwner !== false, "Det valda kontot saknas.");
  const holdings = holdingsFromPositions(a.id, rows, sectors);
  return {
    account: a.type + " · …" + a.id.slice(-4),
    cashOre: sek(a.balance),
    bankValueOre: a.totalValue?.unit === "SEK" ? sek(a.totalValue) : null,
    performance: accountPerformance(a),
    availableOre: a.buyingPowerWithoutCredit ? sek(a.buyingPowerWithoutCredit) : null,
    holdings,
  };
}
export function avanza(
  api: Connection,
  selected: Account,
  sectors: Record<string, string> = {},
): Broker {
  const accountId = bookId.parse(selected.id);
  check(selected.owner === true && selected.isOwner !== false, "Välj ett eget konto.");
  return {
    kind: "live",
    async portfolio() {
      const matches = (await owned(api)).filter((a) => a.id === accountId);
      check(matches.length === 1, "Kontot saknas eller finns flera gånger.");
      const a = matches[0];
      check(a?.balance, "Det valda kontot saknas.");
      return parsePortfolio(a, await api(positionsPath), sectors);
    },
    async search(query) {
      const response = await api("/_api/search/filtered-search", {
        query,
        searchFilter: { types: ["STOCK"] },
        pagination: { from: 0, size: 12 },
      });
      return searchResponse
        .parse(response)
        .hits.filter((h) => h.type === "STOCK")
        .map((h) => ({ book: bookId.parse(h.orderBookId ?? h.orderbookId), name: h.title }));
    },
    async quote(book): Promise<Quote> {
      const i = info.parse(await api("/_api/market-etf/" + bookId.parse(book)));
      check(
        i.orderbookId === book && i.type === "STOCK",
        "Avanza svarade med fel instrumenttyp eller orderbok.",
      );
      const both = ["BUYABLE_AND_SELLABLE", "SELLABLE_AND_BUYABLE"].includes(i.tradable ?? "");
      return {
        book,
        name: i.name,
        ticker: i.listing.tickerSymbol ?? "",
        currency: i.listing.currency,
        type: i.type,
        last: i.quote.last,
        at: i.quote.timeOfLast,
        marketOpen: i.marketPlace?.marketOpen === true && i.marketPlace.currentStatus === "OPEN",
        realtime: i.quote.isRealTime === true,
        buyable: both || i.tradable === "BUYABLE",
        sellable: both || i.tradable === "SELLABLE",
        sector: i.sectors?.[0]?.sectorName ?? sectors[book],
        country: i.listing.countryCode ?? undefined,
      };
    },
    async transactions(from, to) {
      const query = new URLSearchParams({ from, to, maxElements: "1000" });
      const { transactions } = z
        .object({ transactions: z.array(transaction) })
        .parse(await api("/_api/transactions/list?" + query));
      const rows: Trade[] = transactions
        .filter((t) => t.account.id === accountId)
        .map((t) => ({
          id: t.id,
          date: (t.tradeDate ?? t.date ?? "").slice(0, 10),
          type: t.type,
          name: t.orderbook?.name ?? t.instrumentName ?? "",
          quantity: t.volume?.value ?? null,
          amountOre: t.amount ? sek(t.amount) : null,
        }))
        .filter((t) => t.date >= from && t.date <= to);
      return { rows, possiblyTruncated: transactions.length >= 1000 };
    },
    async orders() {
      const { orders } = z
        .object({ orders: z.array(openOrder) })
        .parse(await api("/_api/trading/rest/orders"));
      // Vid motstridiga id kan en order annars hamna utanför spärren för samma konto eller aktie.
      function identity(values: (string | null | undefined)[], field: string) {
        const ids = new Set(values.filter((v) => v != null));
        const [value] = ids;
        check(
          ids.size === 1 && bookId.safeParse(value).success,
          "Oklart " + field + " på öppen order. Kontrollera direkt hos Avanza.",
        );
        return value!;
      }
      return orders
        .filter(
          (o) =>
            identity([o.account?.accountId, o.account?.id, o.accountId], "konto-id") === accountId,
        )
        .map((o) => ({
          reference: o.orderId,
          book: identity(
            [o.orderbook?.id, o.orderbook?.orderbookId, o.orderbookId],
            "orderboks-id",
          ),
          name: o.orderbook?.name,
          side: o.side,
          quantity: o.volume,
          state: o.state ?? o.status,
        }));
    },
    async send(o: Order, validUntil: string): Promise<Result> {
      const raw = await api("/_api/trading/order-entry/order/new", {
        accountId,
        orderbookId: o.book,
        side: o.side === "buy" ? "BUY" : "SELL",
        condition: "NORMAL",
        price: o.priceOre / 100,
        validUntil,
        volume: o.quantity,
      });
      const result = receipt.parse(raw);
      if (result.orderRequestStatus === "ERROR" && !result.orderId) return { state: "rejected" };
      check(result.orderRequestStatus === "SUCCESS" && result.orderId, "Oklart ordersvar.");
      return { state: "submitted", reference: result.orderId };
    },
  };
}
