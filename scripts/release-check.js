import { spawnSync } from "node:child_process";
if (!process.env.TEST_DATABASE_URL)
  throw new Error(
    "Set TEST_DATABASE_URL to a disposable local PostgreSQL database. Release verification must include PostgreSQL tests.",
  );
for (const args of [
  ["scripts/check.js"],
  ["--test"],
  ["node_modules/@playwright/test/cli.js", "test"],
]) {
  const result = spawnSync(process.execPath, args, {
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(
  "Release verification passed: syntax, financial/API tests, migration/restore, desktop and mobile browsers.",
);
