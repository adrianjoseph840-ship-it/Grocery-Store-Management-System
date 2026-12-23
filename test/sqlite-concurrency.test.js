import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { Worker } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import net from "node:net";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
test("SQLite independent connections serialize posting and cancellation in both orders", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "canteen-contention-"));
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const child = spawn(process.execPath, ["src/server.js"], {
    env: {
      ...process.env,
      DATABASE_URL: "",
      TEST_DATABASE_URL: "",
      NODE_ENV: "test",
      COOKIE_SECURE: "0",
      CANTEEN_DATA_DIR: directory,
      CANTEEN_ADMIN_PASSWORD: "FictionalContention123",
      HOST: "127.0.0.1",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "",
    cookie = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdout.resume();
  const call = async (route, method = "GET", body, key = randomUUID()) => {
    const response = await fetch(`http://127.0.0.1:${port}/api${route}`, {
      method,
      headers: {
        cookie,
        "content-type": "application/json",
        "idempotency-key": key,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.headers.get("set-cookie"))
      cookie = response.headers.get("set-cookie").split(";")[0];
    return { status: response.status, value: await response.json() };
  };
  try {
    for (let n = 0; n < 100; n++) {
      try {
        if ((await call("/health")).status === 200) break;
      } catch {}
      if (n === 99) throw Error(stderr || "Startup timed out");
      await wait(50);
    }
    assert.equal(
      (
        await call("/login", "POST", {
          username: "admin",
          password: "FictionalContention123",
        })
      ).status,
      200,
    );
    const actor = (await call("/me")).value.id;
    const field = (await call("/paper/fields")).value.find(
      (f) => f.kind === "CREDIT",
    );
    const person = (
      await call("/paper/people", "POST", {
        name: "Fictional Concurrent Employee",
        fieldId: field.id,
      })
    ).value;
    const slip = {
      fieldId: field.id,
      personId: person.id,
      amountMinor: 10000,
      slipDate: "2026-12-21",
    };
    const original = (await call("/paper/slips", "POST", slip)).value;
    for (const operation of ["SLIP", "BATCH", "COLLECTION"])
      for (const first of ["POST", "CANCEL"]) {
        await t.test(
          operation +
            " " +
            first +
            " owns transaction before competing request",
          async () => {
            const key = randomUUID();
            const payload =
              operation === "SLIP"
                ? slip
                : operation === "BATCH"
                  ? { slips: [slip, slip] }
                  : {
                      slipId: original.id,
                      amountMinor: 100,
                      method: "CASH",
                      collectionDate: "2026-12-22",
                    };
            const barrier = new SharedArrayBuffer(4);
            const gate = new Int32Array(barrier);
            let worker;
            const workerCode = `
          const {parentPort,workerData:d}=require('node:worker_threads');
          const {DatabaseSync}=require('node:sqlite');const {randomUUID}=require('node:crypto');
          (async()=>{const {createPaperService}=await import(d.module);const db=new DatabaseSync(d.file);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
            let waited=false;const service=createPaperService(db,{
              appError:(message,code=400)=>Object.assign(new Error(message),{code}),
              transactional(work){db.exec('BEGIN IMMEDIATE');try{const value=work();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}},
              audit(actor,action,subject,details){db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').run(randomUUID(),actor,action,subject,JSON.stringify(details),new Date().toISOString());if(!waited){waited=true;parentPort.postMessage({inside:true});if(Atomics.wait(new Int32Array(d.barrier),0,0,10000)==='timed-out')throw Error('QA lock barrier timed out');}}
            });
            const result=d.first==='CANCEL'?service.cancelSubmission({operation:d.operation,key:d.key,reason:'Deterministic SQLite cancellation'},d.actor):d.operation==='SLIP'?service.addSlip(d.payload,d.actor,d.key):d.operation==='BATCH'?service.addSlips(d.payload.slips,d.actor,d.key):service.addCollection(d.payload,d.actor,d.key);
            db.close();parentPort.postMessage({result});
          })().catch(error=>{parentPort.postMessage({error:error.stack});process.exitCode=1;});
        `;
            const entered = new Promise((resolve, reject) => {
              worker = new Worker(workerCode, {
                eval: true,
                workerData: {
                  module: new URL("../src/paper.js", import.meta.url).href,
                  file: join(directory, "canteen.sqlite"),
                  barrier,
                  actor,
                  operation,
                  key,
                  payload,
                  first,
                },
              });
              worker.on("error", reject);
              worker.on("message", (message) => {
                if (message.inside) resolve();
                else if (message.error) reject(Error(message.error));
              });
            });
            const completed = new Promise((resolve, reject) => {
              worker.on("message", (message) => {
                if (message.result) resolve(message.result);
                else if (message.error) reject(Error(message.error));
              });
              worker.on("error", reject);
            });
            const route =
              operation === "SLIP"
                ? "/paper/slips"
                : operation === "BATCH"
                  ? "/paper/slips/batch"
                  : "/paper/collections";
            let competing;
            try {
              await entered;
              competing =
                first === "POST"
                  ? call("/paper/submission-cancel", "POST", {
                      operation,
                      key,
                      reason: "Resolve competing write",
                    })
                  : call(route, "POST", payload, key);
              const prematurelyFinished = await Promise.race([
                competing.then(() => true),
                wait(150).then(() => false),
              ]);
              assert.equal(
                prematurelyFinished,
                false,
                "The server must wait for the other writer, not fail with SQLITE_BUSY",
              );
            } finally {
              Atomics.store(gate, 0, 1);
              Atomics.notify(gate, 0);
            }
            const established = await completed;
            const response = await competing;
            if (first === "POST") {
              assert.equal(response.status, 200);
              assert.deepEqual(response.value, {
                status: "CONFIRMED",
                result: established,
              });
              assert.deepEqual(
                (await call(route, "POST", payload, key)).value,
                established,
              );
            } else {
              assert.equal(response.status, 409);
              assert.equal(established.status, "CANCELLED");
              assert.equal(
                (await call(route, "POST", payload, key)).status,
                409,
              );
            }
            await new Promise((resolve, reject) => {
              if (worker.threadId === -1) resolve();
              else
                worker.once("exit", (code) =>
                  code === 0
                    ? resolve()
                    : reject(Error("Worker exited " + code)),
                );
            });
          },
        );
      }
    await t.test(
      "a long external lock returns retryable 503 without posting",
      async () => {
        const barrier = new SharedArrayBuffer(4);
        const gate = new Int32Array(barrier);
        const worker = new Worker(
          `const {parentPort,workerData:d}=require('node:worker_threads');const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(d.file);db.exec('BEGIN IMMEDIATE');parentPort.postMessage('locked');Atomics.wait(new Int32Array(d.barrier),0,0,10000);db.exec('COMMIT');db.close();`,
          {
            eval: true,
            workerData: { file: join(directory, "canteen.sqlite"), barrier },
          },
        );
        const exited = new Promise((resolve, reject) => {
          worker.once("error", reject);
          worker.once("exit", (code) =>
            code === 0 ? resolve() : reject(Error("Lock worker failed")),
          );
        });
        try {
          await new Promise((resolve, reject) => {
            worker.once("message", resolve);
            worker.once("error", reject);
          });
          const before = (await call("/paper/slips")).value.length;
          const key = randomUUID();
          const failed = await call("/paper/slips", "POST", slip, key);
          assert.equal(failed.status, 503);
          assert.match(failed.value.error, /Retry the same submission/);
          Atomics.store(gate, 0, 1);
          Atomics.notify(gate, 0);
          await exited;
          assert.equal((await call("/paper/slips")).value.length, before);
          assert.equal(
            (await call("/paper/submission-status?operation=SLIP&key=" + key))
              .value.status,
            "UNRESOLVED",
          );
          assert.equal(
            (
              await call("/paper/submission-cancel", "POST", {
                operation: "SLIP",
                key,
                reason: "Explicit resolution after busy timeout",
              })
            ).value.status,
            "CANCELLED",
          );
          assert.equal(
            (await call("/paper/slips", "POST", slip, key)).status,
            409,
          );
        } finally {
          Atomics.store(gate, 0, 1);
          Atomics.notify(gate, 0);
          await exited;
        }
      },
    );
  } finally {
    child.kill();
    if (child.exitCode === null)
      await new Promise((resolve) => child.once("exit", resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
