import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { check, message, Problem } from "./domain.ts";
import type { Desk } from "./desk.ts";
import { invoke } from "./tools.ts";

function authorize(request: IncomingMessage, key: string) {
  const given = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from("Bearer " + key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
async function body(req: IncomingMessage) {
  check(req.headers["content-type"] === "application/json", "Skicka JSON.");
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    check(size <= 8_192, "För stort anrop.");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
}
function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

export function endpoint() {
  const agent = randomBytes(32).toString("hex");
  const admin = randomBytes(32).toString("hex");
  let desk: Desk | undefined;
  const staticFiles = new Map([
    ["/", "index.html"],
    ["/panel.css", "panel.css"],
    ["/panel.js", "panel.js"],
  ]);
  const server = createServer(
    { requestTimeout: 12_000, headersTimeout: 8_000 },
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      );
      try {
        const host = "127.0.0.1:" + req.socket.localPort;
        const path = req.url ?? "";
        if (
          req.headers.host !== host ||
          (req.headers.origin && req.headers.origin !== "http://" + host)
        )
          return json(res, { error: "Fel ursprung." }, 403);
        const file = staticFiles.get(path);
        if (req.method === "GET" && file) {
          const type = file.endsWith("css")
            ? "text/css"
            : file.endsWith("js")
              ? "text/javascript"
              : "text/html";
          const bytes = readFileSync(new URL("../public/" + file, import.meta.url));
          res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
          res.end(bytes);
          return;
        }
        if (req.method !== "POST" || !authorize(req, path === "/tool" ? agent : admin))
          return json(
            res,
            {
              error:
                "Anslutningen har stängts. Öppna den nya länken i terminalen eller starta om MCP-klienten.",
            },
            403,
          );
        const d = desk;
        check(d, "Panelen är inte startad.");
        const data = await body(req);
        if (path === "/tool") {
          const { name, args } = z
            .strictObject({ name: z.string(), args: z.record(z.string(), z.unknown()) })
            .parse(data);
          return json(res, {
            environment: d.broker.kind,
            mode: d.mode,
            result: await invoke(d, name, args),
          });
        }
        if (path === "/view") return json(res, await d.snapshot());
        if (path === "/feed") {
          d.journal.expire(d.clock());
          return json(res, { ...d.status(), tickets: d.journal.recent() });
        }
        if (path === "/decision") {
          const { id, approve } = z
            .strictObject({ id: z.uuid(), approve: z.boolean() })
            .parse(data);
          return json(res, await d.decide(id, approve));
        }
        if (path === "/pause") return json(res, d.pause());
        if (path === "/example" && d.broker.kind === "demo" && d.mode === "manual") {
          const t = await d.preview({ book: "1001", quantity: 2, side: "buy", limitSek: "248.50" });
          return json(res, await d.submit(t.id));
        }
        if (path === "/review") {
          const { id } = z.strictObject({ id: z.uuid() }).parse(data);
          const t = d.ticket(id);
          check(t.state === "unknown", "Endast oklara svar kan markeras som kontrollerade.");
          return json(res, d.journal.set(t, "reviewed"));
        }
        throw new Problem("Ogiltigt anrop.");
      } catch (e) {
        json(res, { error: message(e) }, 400);
      }
    },
  );
  return {
    server,
    admin,
    agent,
    attach: (d: Desk) => {
      desk = d;
    },
  };
}
