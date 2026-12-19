import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import pg from "pg";

const directory = mkdtempSync(join(tmpdir(), "canteen-browser-"));
let pool, schema;
if (process.env.TEST_DATABASE_URL) {
  pool = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    ssl: false,
  });
  schema = "browser_" + randomUUID().replaceAll("-", "");
  await pool.query("CREATE SCHEMA " + schema);
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = url.href;
} else delete process.env.DATABASE_URL;
const child = spawn(process.execPath, ["src/start.js"], {
  stdio: "inherit",
  env: {
    ...process.env,
    NODE_ENV: "test",
    CANTEEN_DATA_DIR: directory,
    DATABASE_SSL: "0",
    COOKIE_SECURE: "0",
    HOST: "127.0.0.1",
    PORT: "3099",
    CANTEEN_ADMIN_PASSWORD: "BrowserAdmin12345",
  },
});
let closing = false;
async function cleanup() {
  if (closing) return;
  closing = true;
  child.kill();
  if (child.exitCode === null && child.signalCode === null)
    await new Promise((resolve) => child.once("exit", resolve));
  if (pool) {
    await pool.query("DROP SCHEMA " + schema + " CASCADE");
    await pool.end();
  }
  rmSync(directory, { recursive: true, force: true });
}
process.on("SIGTERM", () => cleanup().then(() => process.exit()));
process.on("SIGINT", () => cleanup().then(() => process.exit()));
child.once("exit", () => {
  if (!closing) cleanup().then(() => process.exit(child.exitCode || 0));
});
