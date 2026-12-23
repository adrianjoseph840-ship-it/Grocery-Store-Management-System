import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import pg from "pg";
import { randomUUID } from "node:crypto";

test(
  "PostgreSQL paper ledger: roles, buyer identity, retries, concurrent collections and reports",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const schema = "test_" + randomUUID().replaceAll("-", "");
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set("options", "-c search_path=" + schema);
    const pool = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      ssl: false,
    });
    await pool.query("CREATE SCHEMA " + schema);
    const port = 32000 + Math.floor(Math.random() * 10000);
    const child = spawn(process.execPath, ["src/server-postgres.js"], {
      env: {
        ...process.env,
        DATABASE_URL: url.href,
        DATABASE_SSL: "0",
        HOST: "127.0.0.1",
        PORT: String(port),
        CANTEEN_ADMIN_PASSWORD: "TestPassword123456",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let errors = "";
    child.stderr.on("data", (chunk) => (errors += chunk));
    let cookie = "";
    const call = async (path, method = "GET", body, key = randomUUID()) => {
      const res = await fetch(`http://127.0.0.1:${port}/api` + path, {
        method,
        headers: {
          cookie,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.headers.get("set-cookie"))
        cookie = res.headers.get("set-cookie").split(";")[0];
      return { status: res.status, value: await res.json() };
    };
    try {
      let ready = false;
      for (let n = 0; n < 100; n++) {
        try {
          if ((await call("/health")).status === 200) {
            ready = true;
            break;
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(ready, errors);
      assert.equal(
        (
          await call("/login", "POST", {
            username: "admin",
            password: "TestPassword123456",
          })
        ).status,
        200,
      );
      const fields = (await call("/paper/fields")).value,
        credit = fields.find((f) => f.kind === "CREDIT"),
        cash = fields.find((f) => f.kind === "CASH");
      const buyer = (
        await call("/users", "POST", {
          name: "Buyer",
          username: "buyer",
          password: "BuyerPassword123",
          role: "BUYER",
        })
      ).value;
      const guard = (
        await call("/users", "POST", {
          name: "Guard",
          username: "guard",
          password: "GuardPassword123",
          role: "GUARD",
        })
      ).value;
      const person = (
        await call("/paper/people", "POST", {
          name: "Worker",
          fieldId: credit.id,
        })
      ).value;
      assert.equal(
        (
          await call(`/paper/people/${person.id}/buyer`, "PUT", {
            buyerId: buyer.id,
          })
        ).status,
        200,
      );
      const input = {
        personId: person.id,
        fieldId: credit.id,
        amountMinor: 10000,
        slipDate: "2026-12-01",
        itemDescription: " Rice, chicken ",
        reference: "original paper",
      };
      const key = randomUUID();
      const results = await Promise.all([
        call("/paper/slips", "POST", input, key),
        call("/paper/slips", "POST", input, key),
      ]);
      assert.equal(results[0].status, 201);
      assert.equal(results[0].value.id, results[1].value.id);
      const slipId = results[0].value.id;
      const stored = (await call("/paper/slips")).value.find(
        (e) => e.id === slipId,
      );
      assert.equal(stored.item_description, " Rice, chicken ");
      assert.equal(stored.reference, "original paper");
      for (const invalid of ["x".repeat(501), ["Coffee"], 123]) {
        assert.equal(
          (
            await call("/paper/slips/batch", "POST", {
              slips: [input, { ...input, itemDescription: invalid }],
            })
          ).status,
          400,
        );
      }
      assert.equal((await call("/paper/slips")).value.length, 1);
      assert.equal(
        (
          await call(
            "/paper/slips",
            "POST",
            { ...input, amountMinor: 999 },
            key,
          )
        ).status,
        409,
      );
      const missingKey = await fetch(
        "http://127.0.0.1:" + port + "/api/paper/slips",
        {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      assert.equal(missingKey.status, 400);

      assert.equal(
        (
          await call("/paper/slips", "POST", {
            ...input,
            slipDate: "2026-02-30",
          })
        ).status,
        400,
      );
      const payments = await Promise.all(
        [1, 2].map(() =>
          call("/paper/collections", "POST", {
            slipId,
            amountMinor: 6000,
            method: "PAYROLL",
            collectionDate: "2026-12-02",
          }),
        ),
      );
      assert.deepEqual(payments.map((r) => r.status).sort(), [201, 400]);
      assert.equal((await call("/paper/report")).value.outstandingMinor, 4000);
      assert.equal(
        (await call("/buyers/" + buyer.id)).value.balanceMinor,
        4000,
      );
      assert.equal(
        (await call("/buyers/" + buyer.id + "/ledger")).value.length,
        2,
      );
      assert.equal(
        (await call("/buyers/" + buyer.id + "/ledger")).value.find(
          (e) => e.type === "PAPER_SLIP",
        ).item_description,
        " Rice, chicken ",
      );
      assert.equal(
        (await call("/buyers/" + buyer.id + "/ledger")).value.find(
          (e) => e.type === "PAPER_SLIP",
        ).transaction_date,
        "2026-12-01",
      );
      const cashSlip = (
        await call("/paper/slips", "POST", {
          fieldId: cash.id,
          amountMinor: 500,
          slipDate: "2026-12-01",
        })
      ).value;
      assert.equal(
        (await call("/paper/slips")).value.find((e) => e.id === cashSlip.id)
          .item_description,
        null,
      );
      assert.equal(
        (
          await call("/paper/collections", "POST", {
            slipId: cashSlip.id,
            amountMinor: 500,
            method: "CASH",
            collectionDate: "2026-12-02",
          })
        ).status,
        400,
      );
      const payment = (
        await call("/buyers/" + buyer.id + "/ledger")
      ).value.find((e) => e.type === "PAYMENT");
      assert.equal(
        (
          await call("/paper/void", "POST", {
            id: payment.id,
            type: "COLLECTION",
            reason: "Wrong collection",
            voidDate: "2026-12-03",
          })
        ).status,
        200,
      );
      assert.equal(
        (await call("/paper/report?to=2026-12-02")).value.outstandingMinor,
        4000,
      );
      assert.equal((await call("/paper/report")).value.outstandingMinor, 10000);
      assert.equal(
        (
          await call("/paper/void", "POST", {
            id: slipId,
            type: "SLIP",
            reason: "Duplicate slip",
            voidDate: "2026-12-04",
          })
        ).status,
        200,
      );
      assert.equal((await call("/buyers/" + buyer.id)).value.balanceMinor, 0);
      assert.equal((await call("/paper/people")).value[0].outstanding_minor, 0);
      await call("/login", "POST", {
        username: "buyer",
        password: "BuyerPassword123",
      });
      assert.equal(
        (
          await call("/profile", "PATCH", {
            name: "Changed",
            username: "buyer",
          })
        ).status,
        403,
      );
      await call("/change-password", "POST", {
        currentPassword: "BuyerPassword123",
        newPassword: "BuyerChanged12345",
        confirmPassword: "BuyerChanged12345",
      });
      assert.equal((await call("/paper/slips")).status, 403);
      assert.equal((await call("/buyers/" + buyer.id)).value.balanceMinor, 0);
      await call("/login", "POST", {
        username: "guard",
        password: "GuardPassword123",
      });
      await call("/change-password", "POST", {
        currentPassword: "GuardPassword123",
        newPassword: "GuardChanged12345",
        confirmPassword: "GuardChanged12345",
      });
      assert.equal(
        (await call("/verify?username=buyer")).value.status,
        "CLEAR",
      );
      assert.equal((await call("/buyers/" + buyer.id + "/ledger")).status, 403);
      assert.equal((await call("/paper/history")).status, 403);
      assert.equal(
        (
          await call("/paper/submission-cancel", "POST", {
            operation: "SLIP",
            key: "guard-denied-key",
            reason: "Not authorized",
          })
        ).status,
        403,
      );
      assert.equal(
        (await call("/paper/people/" + person.id + "/ledger")).status,
        403,
      );
      await call("/login", "POST", {
        username: "admin",
        password: "TestPassword123456",
      });
      const historyView = await call("/paper/people/" + person.id + "/ledger");
      assert.equal(historyView.status, 200);
      assert.ok(
        historyView.value.slips.some((s) => s.id === slipId && s.void_date),
      );
      const terminalKey = randomUUID();
      const cancelled = await call("/paper/submission-cancel", "POST", {
        operation: "SLIP",
        key: terminalKey,
        reason: "Explicit abandoned request",
      });
      assert.equal(cancelled.value.status, "CANCELLED");
      assert.equal(
        (await call("/paper/slips", "POST", input, terminalKey)).status,
        409,
      );
      assert.equal(
        (
          await call(
            "/paper/submission-status?operation=SLIP&key=" + terminalKey,
          )
        ).value.status,
        "CANCELLED",
      );
      assert.equal(
        (
          await call("/paper/submission-cancel", "POST", {
            operation: "SLIP",
            key,
            reason: "Confirm original after response loss",
          })
        ).value.status,
        "CONFIRMED",
      );
      for (const operation of ["SLIP", "BATCH", "COLLECTION"]) {
        const original = (await call("/paper/slips", "POST", input)).value;
        const raceKey = randomUUID();
        const route =
          operation === "SLIP"
            ? "/paper/slips"
            : operation === "BATCH"
              ? "/paper/slips/batch"
              : "/paper/collections";
        const payload =
          operation === "SLIP"
            ? input
            : operation === "BATCH"
              ? { slips: [input, input] }
              : {
                  slipId: original.id,
                  amountMinor: 100,
                  method: "CASH",
                  collectionDate: "2026-12-22",
                };
        const [write, resolution] = await Promise.all([
          call(route, "POST", payload, raceKey),
          call("/paper/submission-cancel", "POST", {
            operation,
            key: raceKey,
            reason: "Concurrent response recovery",
          }),
        ]);
        assert.equal(resolution.status, 200);
        const status = (
          await call(
            "/paper/submission-status?operation=" +
              operation +
              "&key=" +
              raceKey,
          )
        ).value;
        assert.ok(["CONFIRMED", "CANCELLED"].includes(status.status));
        if (status.status === "CONFIRMED") {
          assert.equal(write.status, 201);
          assert.deepEqual(status.result, write.value);
          assert.deepEqual(
            (await call(route, "POST", payload, raceKey)).value,
            status.result,
          );
        } else {
          assert.equal(write.status, 409);
          assert.equal(
            (await call(route, "POST", payload, raceKey)).status,
            409,
          );
        }
        assert.equal(
          (
            await call("/paper/submission-cancel", "POST", {
              operation,
              key: raceKey,
              reason: "Repeated resolution",
            })
          ).value.status,
          status.status,
        );
      }
    } finally {
      child.kill();
      await new Promise((resolve) => {
        if (child.exitCode !== null) resolve();
        else child.once("exit", resolve);
      });
      await pool.query("DROP SCHEMA " + schema + " CASCADE");
      await pool.end();
    }
  },
);
