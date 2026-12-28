import { duration } from "./access.ts";
import { bookId, check, type Holding } from "./domain.ts";

// Fristående minneskontroll för två fortfarande godkända observationer.
// Kontots fullständiga identitet stannar hos anroparen. Inga vyer sparas.
type Observation = {
  accountId: string;
  observed: number;
  active: () => boolean;
  holdings: readonly Holding[];
};
function index(rows: Observation["holdings"]) {
  const indexed = new Map<string, Holding>();
  for (const row of rows) {
    check(
      row.book && bookId.safeParse(row.book).success && !indexed.has(row.book),
      "Oklart instrument.",
    );
    check(Number.isFinite(row.quantity) && Number.isSafeInteger(row.valueOre), "Ogiltig rad.");
    indexed.set(row.book, row);
  }
  return indexed;
}
export function positionChanges(first: Observation, last: Observation, now = Date.now()) {
  check(
    Number.isSafeInteger(now) &&
      [first, last].every(
        (p) =>
          Number.isSafeInteger(p.observed) &&
          p.observed <= now &&
          now - p.observed < duration &&
          p.active() === true,
      ),
    "Delningen är inte längre aktiv.",
  );
  check(
    first.observed < last.observed &&
      bookId.safeParse(first.accountId).success &&
      first.accountId === last.accountId,
    "Kontot eller ordningen är oklar.",
  );
  const a = index(first.holdings),
    b = index(last.holdings);
  const books = [...new Set([...a.keys(), ...b.keys()])].sort();
  const changes = books.flatMap((book) => {
    const before = a.get(book),
      after = b.get(book);
    if (before && after) {
      check(
        before.type === after.type && !(before.isin && after.isin && before.isin !== after.isin),
        "Instrumentet har ändrats.",
      );
      if (before.quantity === after.quantity && before.valueOre === after.valueOre) return [];
    }
    const point = (h?: Holding) => (h ? { quantity: h.quantity, valueOre: h.valueOre } : null);
    return [{ book, before: point(before), after: point(after) }];
  });
  return {
    from: first.observed,
    to: last.observed,
    changes,
    unchanged: books.length - changes.length,
  };
}
