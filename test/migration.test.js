import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import { createPaperService } from "../src/paper.js";
import { initializeSchema } from "../src/postgres-schema.js";

test(
  "SQLite migration preserves linked history, remaps accounts, is repeatable, and survives PostgreSQL backup/restore",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "canteen-migration-"));
    const schema = "migration_" + randomUUID().replaceAll("-", "");
    const adminPool = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      ssl: false,
    });
    await adminPool.query("CREATE SCHEMA " + schema);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set("options", "-c search_path=" + schema);
    const target = new pg.Pool({ connectionString: url.href, ssl: false });
    const source = new DatabaseSync(join(directory, "canteen.sqlite"));
    try {
      source.exec(`CREATE TABLE sections(id TEXT PRIMARY KEY,name TEXT);
   CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,username TEXT,password_hash TEXT,role TEXT,section_id TEXT,credit_limit INTEGER DEFAULT 0,credit_allowed INTEGER DEFAULT 0,restricted INTEGER DEFAULT 0,active INTEGER DEFAULT 1,must_change_password INTEGER DEFAULT 0,profile_details TEXT,profile_picture TEXT);
   CREATE TABLE audit(id TEXT PRIMARY KEY,actor_id TEXT,action TEXT,subject_id TEXT,details TEXT,created_at TEXT);
   CREATE TABLE ledger(id TEXT PRIMARY KEY);
   INSERT INTO users(id,name,username,password_hash,role) VALUES('source-admin','Admin','admin','source-hash','ADMIN'),('source-buyer','Buyer','buyer','buyer-hash','BUYER');`);
      const paper = createPaperService(source, {
        audit() {},
        transactional(work) {
          return work();
        },
        appError: (message) => new Error(message),
      });
      const field = paper.listFields().find((f) => f.kind === "CREDIT");
      const person = paper.addPerson(
        { name: "Worker", fieldId: field.id },
        "source-admin",
      );
      paper.linkBuyer(person.id, "source-buyer", "source-admin");
      const slip = paper.addSlip(
        {
          personId: person.id,
          fieldId: field.id,
          amountMinor: 10000,
          slipDate: "2026-12-01",
          itemDescription: "Rice and chicken",
          reference: "paper slip 01",
        },
        "source-admin",
        "migration-slip-001",
      );
      const payment = paper.addCollection(
        {
          slipId: slip.id,
          amountMinor: 3000,
          method: "PAYROLL",
          collectionDate: "2026-12-02",
        },
        "source-admin",
        "migration-pay-001",
      );
      paper.voidRecord(
        {
          id: payment.id,
          type: "COLLECTION",
          reason: "Incorrect deduction",
          voidDate: "2026-12-03",
        },
        "source-admin",
      );
      paper.cancelSubmission(
        {
          operation: "BATCH",
          key: "migration-cancel-key",
          reason: "Cancelled before migration",
        },
        "source-admin",
      );
      await initializeSchema(target);
      await target.query(
        "INSERT INTO users(id,name,username,password_hash,role) VALUES('hosted-admin','Hosted Admin','admin','keep-hosted-password','ADMIN')",
      );
      const migrate = () =>
        spawnSync(process.execPath, ["scripts/migrate-to-postgres.js"], {
          env: {
            ...process.env,
            NODE_ENV: "test",
            DATABASE_URL: url.href,
            DATABASE_SSL: "0",
            CANTEEN_DATA_DIR: directory,
          },
          encoding: "utf8",
        });
      for (let n = 0; n < 2; n++) {
        const result = migrate();
        assert.equal(result.status, 0, result.stderr);
      }
      const check = async () => {
        const cancellation = (
          await target.query("SELECT * FROM financial_cancellations")
        ).rows;
        assert.equal(cancellation.length, 1);
        assert.equal(cancellation[0].actor_id, "hosted-admin");
        assert.equal(
          cancellation[0].request_key,
          "hosted-admin:/api/paper/slips/batch:migration-cancel-key",
        );
        assert.equal(cancellation[0].reason, "Cancelled before migration");
        assert.equal(
          (await target.query("SELECT count(*)::int n FROM financial_requests"))
            .rows[0].n,
          2,
        );

        assert.equal(
          (
            await target.query(
              "SELECT password_hash FROM users WHERE id='hosted-admin'",
            )
          ).rows[0].password_hash,
          "keep-hosted-password",
        );
        assert.equal(
          (await target.query("SELECT recorded_by FROM paper_slips")).rows[0]
            .recorded_by,
          "hosted-admin",
        );
        assert.equal(
          (await target.query("SELECT item_description FROM paper_slips"))
            .rows[0].item_description,
          "Rice and chicken",
        );
        assert.equal(
          (await target.query("SELECT reference FROM paper_slips")).rows[0]
            .reference,
          "paper slip 01",
        );
        assert.equal(
          (await target.query("SELECT buyer_id FROM paper_people")).rows[0]
            .buyer_id,
          "source-buyer",
        );
        assert.equal(
          (await target.query("SELECT COUNT(*)::int count FROM paper_slips"))
            .rows[0].count,
          1,
        );
        assert.equal(
          (
            await target.query(
              "SELECT COUNT(*)::int count FROM paper_collections",
            )
          ).rows[0].count,
          1,
        );
        assert.equal(
          (await target.query("SELECT COUNT(*)::int count FROM paper_voids"))
            .rows[0].count,
          1,
        );
      };
      await check();
      const executable = (name) =>
        process.env.PG_BIN
          ? join(process.env.PG_BIN, name)
          : process.platform === "win32"
            ? join("C:/Program Files/PostgreSQL/18/bin", name + ".exe")
            : name;
      const connection = new URL(process.env.TEST_DATABASE_URL);
      const env = {
        ...process.env,
        PGHOST: connection.hostname,
        PGPORT: connection.port || "5432",
        PGUSER: decodeURIComponent(connection.username),
        PGPASSWORD: decodeURIComponent(connection.password),
        PGDATABASE: connection.pathname.slice(1),
        PGSSLMODE: "disable",
      };
      const backup = join(directory, "backup.dump");
      let result = spawnSync(
        executable("pg_dump"),
        ["--format=custom", "--schema=" + schema, "--file=" + backup],
        { env, encoding: "utf8" },
      );
      assert.equal(result.status, 0, result.stderr || result.error?.message);
      await adminPool.query("DROP SCHEMA " + schema + " CASCADE");
      result = spawnSync(
        executable("pg_restore"),
        [
          "--no-owner",
          "--no-privileges",
          "--exit-on-error",
          "--dbname=" + env.PGDATABASE,
          backup,
        ],
        { env, encoding: "utf8" },
      );
      assert.equal(result.status, 0, result.stderr || result.error?.message);
      await check();
      source.exec("INSERT INTO ledger VALUES('legacy-debt')");
      const rejected = migrate();
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /Legacy POS ledger entries exist/);
    } finally {
      source.close();
      await target.end();
      await adminPool.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
      await adminPool.end();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
