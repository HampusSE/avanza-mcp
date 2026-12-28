import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { z } from "zod";
import { modeSchema } from "./domain.ts";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const directory = join(root, ".local");
export const sessionSchema = z.strictObject({
  port: z.int().min(1).max(65535),
  key: z.string().regex(/^[a-f0-9]{64}$/),
  environment: z.enum(["live", "demo"]),
  mode: modeSchema,
});
export function sessionPath(live: boolean) {
  return join(directory, live ? "live.json" : "demo.json");
}
