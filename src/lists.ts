import { z } from "zod";
import { bookId, check } from "./domain.ts";
const publicBook = z.union([bookId, z.int().positive()]).transform(String).pipe(bookId);
const row = z.object({
  orderbookIds: z.array(publicBook).max(1000),
  watchListItems: z.unknown().optional(),
});
const items = z.array(z.object({ orderbookId: publicBook })).max(1000);
export type LocalList = { id: string; books: string[] };
export function parseLists(raw: unknown) {
  const rows = z
    .array(z.unknown())
    .max(100)
    .parse(Array.isArray(raw) ? raw : z.object({ watchlists: z.unknown() }).parse(raw).watchlists);
  const lists: LocalList[] = [];
  let rejected = 0,
    conflicts = 0;
  for (const [i, r] of rows.entries()) {
    const value = row.safeParse(r).data;
    if (!value) {
      rejected++;
      continue;
    }
    const books = new Set(value.orderbookIds);
    // Använd aldrig ett obekräftat reservformat som egen källa.
    if (value.watchListItems != null) {
      const other = items.safeParse(value.watchListItems).data;
      if (!other) {
        rejected++;
        continue;
      }
      const distinct = new Set(other.map((v) => v.orderbookId));
      if (books.size !== distinct.size || [...distinct].some((book) => !books.has(book))) {
        conflicts++;
        continue;
      }
    }
    lists.push({ id: "L" + (i + 1), books: [...books] });
  }
  if (!lists.length && rows.length)
    throw new z.ZodError([{ code: "custom", message: "Inga läsbara listor.", path: [] }]);
  return { lists, omitted: rejected + conflicts, conflicts };
}
export function listRows(raw: unknown) {
  return parseLists(raw).lists;
}
export const listQuery = z.strictObject({
  compare: z
    .array(z.string().regex(/^L(?:[1-9]\d?|100)$/))
    .length(2)
    .optional(),
  preview: z
    .array(
      z.object({
        book: bookId,
        type: z
          .enum(["STOCK", "FUND", "EXCHANGE_TRADED_FUND", "INDEX", "UNKNOWN"])
          .default("UNKNOWN"),
      }),
    )
    .min(1)
    .max(100)
    .optional(),
});
export function queryLists(lists: LocalList[], input: unknown) {
  const { compare, preview } = listQuery.parse(input);
  let overlap;
  if (compare) {
    const [a, b] = compare.map((id) => lists.find((l) => l.id === id));
    check(a && b && a !== b, "Välj två olika delade listor.");
    const left = new Set(a.books),
      right = new Set(b.books);
    overlap = {
      aliases: compare,
      common: a.books.filter((id) => right.has(id)),
      union: [...new Set([...a.books, ...b.books])],
      onlyFirst: a.books.filter((id) => !right.has(id)),
      onlySecond: b.books.filter((id) => !left.has(id)),
    };
  }
  let selection;
  if (preview) {
    const allowed = new Set(lists.flatMap((l) => l.books));
    check(
      new Set(preview.map((i) => i.book)).size === preview.length &&
        preview.every((i) => allowed.has(i.book)),
      "Välj unika instrument i de delade listorna.",
    );
    const stocks = preview.filter((i) => i.type === "STOCK").map((i) => i.book);
    const groups = Array.from({ length: Math.ceil(stocks.length / 6) }, (_, i) =>
      stocks.slice(i * 6, i * 6 + 6),
    );
    selection = {
      source: "client_supplied_types",
      lookupPerformed: false,
      stockGroups: groups,
      other: preview.filter((i) => i.type !== "STOCK"),
    };
  }
  return { lists, ...(overlap ? { overlap } : {}), ...(selection ? { preview: selection } : {}) };
}
