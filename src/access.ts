import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Portfolio } from "./domain.ts";
import { directory } from "./local.ts";
import { project, type Extras } from "./portfolio.ts";

export const duration = 15 * 60 * 1000;
export const channel = join(directory, "codex-read.json");
export const privateChannel = (id: string) =>
  join(directory, "codex-read-" + z.uuid().parse(id) + ".json");
export const sharePort = 14173;
const actions = ["status", "portfolio", "disconnect", "projection"] as const;
type Action = (typeof actions)[number];
const descriptor = z.strictObject({
  port: z.int().min(1).max(65535),
  key: z.string().regex(/^[0-9a-f]{64}$/),
});
const offline = { mode: "read", state: "disconnected" } as const;
const unavailable = { mode: "read", state: "unreachable" } as const;
type Step =
  | "consent"
  | "bank"
  | "overview"
  | "holdings"
  | "account"
  | "extras"
  | "lists"
  | "dates"
  | "performance";

function forChat(data: ReturnType<typeof project>) {
  const holdings = data.positions.map(
    ({ id, account, name, quantity, valueSek, type, sector, marketCountry }) => ({
      id,
      account,
      name,
      quantity,
      valueSek,
      type,
      sector,
      marketCountry,
    }),
  );
  const cash = data.accounts.reduce((n, a) => n + Math.round(a.cashSek * 100), 0);
  const invested = data.accounts.reduce((n, a) => n + Math.round(a.holdingsSek * 100), 0);
  return {
    currency: "SEK",
    cashSek: cash / 100,
    holdingsSek: invested / 100,
    totalSek: (cash + invested) / 100,
    holdings,
  };
}

// Bara den valda portföljens projektion lever här. Inga bankanrop, inloggningsuppgifter eller ordervägar.
export class ReadSession {
  #projection?: ReturnType<typeof project>;
  #asOf = 0;
  #state: "pending" | "shared" | "disconnected" | "failed" = "pending";
  #step: Step = "consent";
  #code = 0;
  waitFor(step: Step) {
    if (this.#state === "pending") this.#step = step;
  }
  fail(code: number) {
    if (this.#state === "disconnected") return;
    this.#projection = undefined;
    this.#code = Number.isInteger(code) && code >= 20 && code <= 48 ? code : 31;
    this.#state = "failed";
  }
  share(
    portfolio: Portfolio | Portfolio[],
    observed: number,
    now = Date.now(),
    extra: Extras = {},
  ) {
    if (
      this.#state !== "pending" ||
      !Number.isSafeInteger(observed) ||
      observed > now ||
      now - observed >= duration
    )
      throw Error("Delningen är inte längre aktiv.");
    const ps = Array.isArray(portfolio) ? portfolio : [portfolio];
    this.#projection = project(ps, extra);
    this.#asOf = observed;
    this.#state = "shared";
  }
  read(action: Action, now = Date.now()): Record<string, unknown> {
    if (
      action === "disconnect" ||
      (this.#state === "shared" && (now >= this.#asOf + duration || now < this.#asOf))
    ) {
      this.#projection = undefined;
      this.#state = "disconnected";
    }
    if (this.#state === "failed") return { mode: "read", state: "failed", code: this.#code };
    if (this.#state === "pending")
      return { mode: "read", state: "pending", waitingFor: this.#step };
    if (this.#state !== "shared") return { mode: "read", state: this.#state };
    const status = {
      mode: "read",
      state: "shared",
      asOf: new Date(this.#asOf).toISOString(),
      expires: new Date(this.#asOf + duration).toISOString(),
      snapshot: true,
    };
    if (action === "projection") return { ...status, projection: this.#projection };
    return action === "portfolio" ? { ...status, ...forChat(this.#projection!) } : status;
  }
}

function same(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function publish(
  session: ReadSession,
  done: () => void,
  file = channel,
  port = sharePort,
) {
  const key = randomBytes(32).toString("hex");
  let published = false;
  const unpublish = () => {
    if (!published) return;
    rmSync(file, { force: true });
    published = false;
  };
  const server = createServer({ requestTimeout: 3000, headersTimeout: 3000 }, (req, res) => {
    const action = actions.find((a) => req.url === "/" + a);
    if (
      !action ||
      req.method !== "POST" ||
      req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
      req.headers.origin !== undefined ||
      req.headers["transfer-encoding"] ||
      Number(req.headers["content-length"] ?? 0) !== 0 ||
      !same(req.headers.authorization ?? "", "Bearer " + key)
    ) {
      res.writeHead(403);
      res.end();
      return;
    }
    const result = session.read(action);
    // Efter ett kvitto på frånkoppling ska nästa statusanrop inte kunna läsa
    // adressen till en server som precis håller på att stängas.
    if (result.state === "disconnected") {
      try {
        unpublish();
      } catch {
        res.writeHead(503, { Connection: "close" });
        res.end(done);
        return;
      }
    }
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      Connection: "close",
    });
    res.end(JSON.stringify(result), () => {
      if (result.state === "disconnected") done();
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  try {
    if (!address || typeof address === "string") throw Error("Okänd port");
    if (file.startsWith(directory)) mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ port: address.port, key }), { mode: 0o600 });
    published = true;
  } catch (e) {
    server.close();
    throw e;
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    session.read("disconnect");
    try {
      unpublish();
    } finally {
      server.close();
      server.closeAllConnections();
    }
  };
}

export async function requestRead(
  action: Action,
  file = channel,
): Promise<Record<string, unknown>> {
  let link;
  try {
    link = descriptor.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return { ...(existsSync(file) ? unavailable : offline) };
  }
  try {
    const response = await fetch("http://127.0.0.1:" + link.port + "/" + action, {
      method: "POST",
      headers: { authorization: "Bearer " + link.key },
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return { ...unavailable };
    const data = (await response.json()) as Record<string, unknown>;
    return data.mode === "read" ? data : { ...unavailable };
  } catch {
    return { ...unavailable };
  }
}
