import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createPaperService } from "../src/paper.js";

// Deferred specifications: no database/server/browser tests run during Phase 3.
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,role TEXT); INSERT INTO users VALUES('staff','staff','ADMIN'),('other','other','CASHIER'); CREATE TABLE audit(actor TEXT,action TEXT,subject TEXT,details TEXT);",
  );
  const service = createPaperService(db, {
    appError: (message, code = 400) =>
      Object.assign(new Error(message), { code }),
    audit: (actor, action, subject, details) =>
      db
        .prepare("INSERT INTO audit VALUES(?,?,?,?)")
        .run(actor, action, subject, JSON.stringify(details)),
    transactional(work) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const value = work();
        db.exec("COMMIT");
        return value;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  });
  const field = service.listFields().find((f) => f.kind === "CREDIT");
  const input = {
    fieldId: field.id,
    amountMinor: 10000,
    slipDate: "2026-12-21",
    itemDescription: " original text ",
  };
  return { db, service, field, input };
}

test("terminal cancellation blocks delayed slip, whole batch and collection requests with an audit", () => {
  const { db, service, input } = fixture();
  try {
    const source = service.addSlip(input, "staff", "source-slip-key");
    const cases = [
      [
        "SLIP",
        "cancel-slip-key",
        () => service.addSlip(input, "staff", "cancel-slip-key"),
      ],
      [
        "BATCH",
        "cancel-batch-key",
        () => service.addSlips([input, input], "staff", "cancel-batch-key"),
      ],
      [
        "COLLECTION",
        "cancel-payment-key",
        () =>
          service.addCollection(
            {
              slipId: source.id,
              amountMinor: 1000,
              method: "CASH",
              collectionDate: "2026-12-22",
            },
            "staff",
            "cancel-payment-key",
          ),
      ],
    ];
    for (const [operation, key, write] of cases) {
      assert.equal(
        service.submissionStatus("staff", operation, key).status,
        "UNRESOLVED",
      );
      const resolved = service.cancelSubmission(
        { operation, key, reason: "Abandoned network request" },
        "staff",
      );
      assert.equal(resolved.status, "CANCELLED");
      assert.deepEqual(
        service.cancelSubmission(
          { operation, key, reason: "Repeated recovery" },
          "staff",
        ),
        resolved,
      );
      assert.equal(
        service.submissionStatus("staff", operation, key).status,
        "CANCELLED",
      );
      assert.equal(
        service.submissionStatus("other", operation, key).status,
        "UNRESOLVED",
      );
      assert.throws(write, (e) => e.code === 409);
      assert.throws(write, (e) => e.code === 409);
    }
    assert.equal(
      db.prepare("SELECT count(*) n FROM financial_cancellations").get().n,
      3,
    );
    assert.equal(
      db
        .prepare(
          "SELECT count(*) n FROM audit WHERE action='RESOLVE_FINANCIAL_SUBMISSION'",
        )
        .get().n,
      3,
    );
    assert.equal(service.listSlips("staff").length, 1);
    assert.equal(
      db.prepare("SELECT count(*) n FROM paper_collections").get().n,
      0,
    );
    assert.equal(
      service.addSlip(input, "staff", "new-after-cancel").amountMinor,
      10000,
    );
  } finally {
    db.close();
  }
});

test("committed result wins cancellation; history, owner isolation and identity validation remain", () => {
  const { db, service, field, input } = fixture();
  try {
    const person = service.addPerson(
      { name: "Worker", fieldId: field.id },
      "staff",
    );
    const slip = service.addSlip(
      { ...input, personId: person.id },
      "staff",
      "committed-slip-key",
    );
    const resolved = service.cancelSubmission(
      { operation: "SLIP", key: "committed-slip-key", reason: "Response lost" },
      "staff",
    );
    assert.deepEqual(resolved, { status: "CONFIRMED", result: slip });
    assert.equal(
      db.prepare("SELECT count(*) n FROM financial_cancellations").get().n,
      0,
    );
    service.cancelSubmission(
      {
        operation: "SLIP",
        key: "committed-slip-key",
        reason: "Other actor only",
      },
      "other",
    );
    assert.equal(
      service.submissionStatus("staff", "SLIP", "committed-slip-key").status,
      "CONFIRMED",
    );
    assert.throws(() =>
      service.cancelSubmission(
        { operation: "SLIP", key: "another-valid-key", reason: "" },
        "staff",
      ),
    );
    const payment = service.addCollection(
      {
        slipId: slip.id,
        amountMinor: 1000,
        method: "PAYROLL",
        collectionDate: "2026-12-22",
      },
      "staff",
      "committed-payment-key",
    );
    assert.deepEqual(
      service.cancelSubmission(
        {
          operation: "COLLECTION",
          key: "committed-payment-key",
          reason: "Lost response",
        },
        "staff",
      ).result,
      payment,
    );
    service.voidRecord(
      {
        id: payment.id,
        type: "COLLECTION",
        reason: "Incorrect payroll reference",
        voidDate: "2026-12-23",
      },
      "staff",
    );
    const history = service.employeeLedger(person.id, "staff");
    assert.equal(history.slips[0].item_description, input.itemDescription);
    assert.equal(history.collections[0].void_date, "2026-12-23");
    assert.equal(history.person.outstanding_minor, 10000);
    assert.throws(
      () => service.employeeLedger(person.id, "other"),
      (e) => e.code === 404,
    );
    // A legacy committed ledger row without its original receipt cannot be cancelled.
    db.prepare("DELETE FROM financial_requests WHERE request_key=?").run(
      "staff:/api/paper/slips:committed-slip-key",
    );
    assert.throws(
      () =>
        service.cancelSubmission(
          {
            operation: "SLIP",
            key: "committed-slip-key",
            reason: "Legacy ambiguity",
          },
          "staff",
        ),
      (e) => e.code === 409,
    );
    assert.equal(service.listSlips("staff").length, 1);
  } finally {
    db.close();
  }
});
