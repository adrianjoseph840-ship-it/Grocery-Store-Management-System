import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { databaseConfig } from "../src/database-config.js";
import { readJson } from "../src/http-utils.js";

test("production startup refuses an ephemeral SQLite database", () => {
  const result = spawnSync(process.execPath, ["src/start.js"], {
    env: { ...process.env, NODE_ENV: "production", DATABASE_URL: "" },
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DATABASE_URL is required/);
});
test("malformed database URL errors do not disclose credentials", () => {
  const privateValue = "a-password-not-a-url";
  assert.throws(
    () => databaseConfig({ DATABASE_URL: privateValue }),
    (error) => {
      assert.match(error.message, /valid PostgreSQL connection string/);
      assert.ok(!error.stack.includes(privateValue));
      assert.ok(!("input" in error));
      assert.ok(!("cause" in error));
      return true;
    },
  );
});

test("database URLs cannot override verified TLS", () => {
  const result = databaseConfig({
    DATABASE_URL:
      "postgres://user:pass@localhost/db?sslmode=no-verify&sslrootcert=bad",
    DATABASE_CA: "line1\\nline2",
  });
  assert.equal(result.ssl.rejectUnauthorized, true);
  assert.equal(result.ssl.ca, "line1\nline2");
  assert.equal(
    new URL(result.connectionString).searchParams.has("sslmode"),
    false,
  );
  assert.throws(
    () =>
      databaseConfig({
        DATABASE_URL: "postgres://localhost/db",
        NODE_ENV: "production",
        DATABASE_SSL: "0",
      }),
    /requires verified TLS/,
  );
});
test("HTTP JSON boundary rejects null, arrays, oversized bodies and malformed JSON", async () => {
  for (const input of ["null", "[]", "{", '"text"'])
    await assert.rejects(readJson(Readable.from([Buffer.from(input)])));
  await assert.rejects(
    readJson(Readable.from([Buffer.alloc(400001)])),
    (error) => error.code === 413,
  );
  assert.deepEqual(
    await readJson(Readable.from([Buffer.from('{"ok":true}')])),
    { ok: true },
  );
});
