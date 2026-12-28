import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve, relative, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { example } from "../examples/portfolio.ts";
import { root } from "../src/local.ts";
import { tools, tradingTool, type ToolName } from "../src/tools.ts";
import { portfolioTools } from "../src/portfolio.ts";

test("Dokumentationen täcker sessionsverktygen och skiljer två orderverktyg från läsning", () => {
  const api = readFileSync(join(root, "docs/klienter.md"), "utf8");
  const names = Object.keys(tools) as ToolName[];
  assert.deepEqual(names.filter(tradingTool).sort(), ["preview_order", "submit_order"]);
  assert.equal(names.filter((n) => !tradingTool(n)).length, 9);
  assert.equal(Object.keys(portfolioTools).length + 4, 15);
  for (const name of names) assert.ok(api.includes("`" + name + "`"), name);
});
test("Teknisk dokumentation och ansvarstext finns i den fristående distributionen", () => {
  const docs = readdirSync(join(root, "docs"))
    .filter((x) => x.endsWith(".md"))
    .map((x) => "docs/" + x);
  for (const f of [
    "README.md",
    "README.en.md",
    "SECURITY.md",
    "ANSVAR.md",
    "CONTRIBUTING.md",
    ...docs,
  ]) {
    const body = readFileSync(join(root, f), "utf8");
    for (const [, link] of body.matchAll(/\]\(([^ )]+)\)/g)) {
      if (!link || /^https?:/.test(link)) continue;
      const [to, anchor] = decodeURIComponent(link).split("#");
      const path = to ? resolve(root, f, "..", to) : resolve(root, f);
      assert.ok(!relative(root, path).startsWith(".."), f);
      let dir = root;
      for (const part of relative(root, path).split(sep)) {
        assert.ok(readdirSync(dir).includes(part), f + " " + link);
        dir = join(dir, part);
      }
      const target = readFileSync(path, "utf8");
      assert.ok(target.length, f + " " + link);
      if (anchor) {
        const ids = Array.from(target.matchAll(/^#{1,6} (.+)$/gm), (m) =>
          m[1]!
            .toLowerCase()
            .trim()
            .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
            .replace(/ /g, "-"),
        );
        assert.ok(ids.includes(anchor), f + " " + link);
      }
    }
  }
  const intro = readFileSync(join(root, "README.md"), "utf8");
  assert.match(intro, /ANSVAR\.md/);
  assert.match(intro, /SECURITY\.md/);
  assert.match(intro, /simulerade svar/);
  assert.match(intro, /egna kostnader/);
});
test("MCP har inga appberoenden, modellnycklar eller installationsskript som aktiverar handel", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.private, true);
  for (const k of ["preinstall", "install", "postinstall", "prepare"])
    assert.equal(pkg.scripts[k], undefined);
  assert.equal(pkg.scripts.start, "node src/start.ts");
  for (const name of Object.keys(pkg.dependencies))
    assert.doesNotMatch(name, /seeberg|openai|anthropic|cloudflare/i);
  const cfg = JSON.parse(readFileSync(join(root, "avanza.example.json"), "utf8"));
  assert.deepEqual(cfg.limits.books, []);
});
test("Exempelklienten och båda språkversionerna visar samma värden och diagram", async () => {
  const p = await example();
  assert.deepEqual(p, {
    book: "1001",
    name: "Fjällverk B",
    valueOre: 2982000,
    holdingsOre: 8602400,
    cashOre: 2400000,
    totalOre: 11002400,
  });
  for (const lang of ["sv", "en"]) {
    const readme = readFileSync(join(root, lang === "sv" ? "README.md" : "README.en.md"), "utf8");
    const graphic = "docs/portfolio." + lang + ".svg";
    assert.ok(readme.includes("](" + graphic + ")"));
    const svg = readFileSync(join(root, graphic), "utf8");
    const out = execFileSync(
      process.execPath,
      [join(root, "examples/portfolio.ts"), ...(lang === "en" ? ["--en"] : [])],
      { encoding: "utf8" },
    );
    const en = lang === "en";
    assert.equal(out.trim().split(/\r?\n/).length, 3);
    for (const amount of [p.holdingsOre, p.totalOre]) {
      const ratio = p.valueOre / amount;
      const share = (ratio * 100).toFixed(1).replace(".", en ? "." : ",") + (en ? "%" : " %");
      assert.ok(svg.includes('width="' + (ratio * 580).toFixed(2) + '"'));
      const intro = readme.split("![")[0]!;
      for (const text of [intro, svg, out]) assert.ok(text.includes(share), share);
    }
    for (const amount of [p.valueOre, p.holdingsOre, p.totalOre]) {
      const value =
        (amount / 100).toLocaleString(en ? "en-US" : "sv-SE").replaceAll("\u00a0", " ") +
        (en ? " SEK" : " kr");
      for (const text of [svg, out]) assert.ok(text.includes(value), value);
    }
  }
});
