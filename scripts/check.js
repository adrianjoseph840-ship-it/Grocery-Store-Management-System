import { readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(directory, entry.name))
      : entry.name.endsWith(".js")
        ? [join(directory, entry.name)]
        : [],
  );
}
const targets = ["src", "web", "scripts", "test", "e2e"]
  .flatMap(files)
  .concat("playwright.config.js");
for (const file of targets) {
  const result = spawnSync(process.execPath, ["--check", file], {
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(`Syntax checked ${targets.length} JavaScript files.`);
