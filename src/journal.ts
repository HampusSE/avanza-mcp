import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { check, day, type Order, type Mode } from "./domain.ts";

export type State =
  | "preview"
  | "pending"
  | "declined"
  | "expired"
  | "sending"
  | "unknown"
  | "reviewed"
  | "rejected"
  | "submitted"
  | "simulated";
export type Ticket = Order & {
  id: string;
  name: string;
  state: State;
  mode: Mode;
  created: number;
  expires: number;
  date: string;
  valueOre: number;
  last: number;
  reference: string | null;
  sent: number | null;
};

export class Journal {
  private db: DatabaseSync;
  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=3000;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS tickets(
      id TEXT PRIMARY KEY, book TEXT, side TEXT, quantity INTEGER, priceOre INTEGER,
      name TEXT, state TEXT, mode TEXT, created INTEGER, expires INTEGER, date TEXT,
      valueOre INTEGER, last REAL, reference TEXT, sent INTEGER
    );
    CREATE INDEX IF NOT EXISTS by_day ON tickets(date,state);
    UPDATE tickets SET state='expired' WHERE state IN ('pending','preview');
    UPDATE tickets SET state='unknown' WHERE state='sending';`);
  }
  close() {
    this.db.close();
  }
  expire(now: number, all = false) {
    this.db
      .prepare(
        "UPDATE tickets SET state='expired' WHERE state IN ('preview','pending') AND (expires<=? OR date<>? OR ?=1)",
      )
      .run(now, day(now), Number(all));
  }
  create(o: Order, mode: Mode, name: string, last: number, now: number) {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO tickets VALUES(?,?,?,?,?,?,'preview',?,?,?,?,?,?,NULL,NULL)")
      .run(
        id,
        o.book,
        o.side,
        o.quantity,
        o.priceOre,
        name,
        mode,
        now,
        now + 120_000,
        day(now),
        o.quantity * o.priceOre,
        last,
      );
    return this.get(id);
  }
  get(id: string) {
    const row = this.db.prepare("SELECT * FROM tickets WHERE id=?").get(id);
    check(row, "Okänt order-id.");
    return row as Ticket;
  }
  set(t: Ticket, next: State, reference: string | null = null, now = Date.now()) {
    const n = this.db
      .prepare(
        "UPDATE tickets SET state=?, reference=?, sent=coalesce(?,sent) WHERE id=? AND state=?",
      )
      .run(next, reference, next === "sending" ? now : null, t.id, t.state);
    check(n.changes === 1, "Ordern har redan hanterats.");
    return this.get(t.id);
  }
  recent() {
    return this.db
      .prepare(
        "SELECT * FROM tickets WHERE state<>'preview' ORDER BY CASE WHEN state IN ('unknown','sending') THEN 0 WHEN state='pending' THEN 1 ELSE 2 END, created DESC, rowid DESC LIMIT 50",
      )
      .all() as Ticket[];
  }
  fills() {
    return this.db
      .prepare("SELECT * FROM tickets WHERE state='simulated' ORDER BY sent DESC,rowid DESC")
      .all() as Ticket[];
  }
  uncertain() {
    return !!this.db.prepare("SELECT 1 FROM tickets WHERE state IN ('unknown','sending')").get();
  }
  used(date: string) {
    return Number(
      this.db
        .prepare(
          "SELECT coalesce(sum(valueOre),0) AS total FROM tickets WHERE date=? AND state IN ('sending','submitted','unknown','reviewed','simulated')",
        )
        .get(date)?.total,
    );
  }
  duplicate(o: Order, now: number, except = "") {
    return !!this.db
      .prepare(
        `SELECT 1 FROM tickets WHERE id<>? AND book=? AND side=? AND quantity=? AND priceOre=?
      AND (state='pending' OR (sent>? AND state<>'rejected'))`,
      )
      .get(except, o.book, o.side, o.quantity, o.priceOre, now - 60_000);
  }
}
