import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { root } from "../src/local.ts";

test("K01 · Windowsstart känner igen installerade paket, fel version och saknade paket", async (t) => {
  const dir = mkdtempSync(join(root, ".test-start-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { setupStatus } = await import(new URL("../src/demo-setup.mjs", import.meta.url).href);
  for (const old of ["22.15.0", "24.13.9"]) assert.equal(setupStatus(root, old), 2);
  for (const ok of ["24.14.0", "25.0.0", process.versions.node])
    assert.equal(setupStatus(root, ok), 0);
  const pkg = join(dir, "node_modules", "@example", "test");
  const check = () => setupStatus(dir, "24.14.0");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ dependencies: { "@example/test": "3.1.0" } }),
  );
  assert.equal(check(), 1);
  mkdirSync(pkg, { recursive: true });
  for (const [version, status] of [
    ["3.0.0", 1],
    ["3.1.0", 0],
  ]) {
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ version }));
    assert.equal(check(), status);
  }
  const launcher = readFileSync(join(root, "Starta demo.cmd"), "utf8");
  assert.doesNotMatch(launcher, /--live|@modelcontextprotocol\\sdk/);
  assert.match(launcher, /run demo -- --open/);
  assert.equal(
    spawnSync(process.execPath, [join(root, "src", "demo-setup.mjs")], { cwd: dir }).status,
    0,
  );
});
test("K01 · Automatisk öppning vägras före bankanslutning", () => {
  const r = spawnSync(process.execPath, [join(root, "src", "start.ts"), "--open", "--live"], {
    encoding: "utf8",
    timeout: 6000,
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /bara tillgänglig i demot/);
  assert.equal(r.stdout, "");
});
