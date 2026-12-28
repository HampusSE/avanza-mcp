import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function setupStatus(root, version) {
  const [major, minor] = version.split(".").map(Number);
  if (!(major > 24 || (major === 24 && minor >= 14))) return 2;
  const json = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
  try {
    const { dependencies } = json("package.json");
    for (const [name, wanted] of Object.entries(dependencies)) {
      if (json(join("node_modules", name, "package.json")).version !== wanted) return 1;
    }
    return 0;
  } catch {
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = setupStatus(
    fileURLToPath(new URL("../", import.meta.url)),
    process.versions.node,
  );
