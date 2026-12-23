import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createPaperService } from "../src/paper.js";

// Added for the deferred verification phase. Not executed during Phase 2.
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,role TEXT); INSERT INTO users VALUES('staff','staff','ADMIN'),('other','other','CASHIER'),('buyer','buyer','BUYER');",
  );
  const service = createPaperService(db, {
    audit() {},
    appError: (message, code = 400) =>
      Object.assign(new Error(message), { code }),
    transactional(work) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  });
  const fields = service.listFields().filter((f) => f.kind === "CREDIT");
  return { db, service, fields };
}

test("same names and historical handwritten names never attribute credit without employee identity", () => {
  const { db, service, fields } = fixture();
  try {
    const first = service.addPerson(
      { name: "Same Name", fieldId: fields[0].id },
      "staff",
    );
    const second = service.addPerson(
      { name: "Same Name", fieldId: fields[0].id },
      "staff",
    );
    const purchase = {
      fieldId: fields[0].id,
      amountMinor: 10000,
      slipDate: "2026-12-21",
    };
    const original = service.addSlip(
      { ...purchase, personId: first.id },
      "staff",
      "identity-first",
    );
    service.addSlip(
      { ...purchase, name: "Same Name" },
      "staff",
      "identity-unassigned",
    );
    service.linkBuyer(first.id, "buyer", "staff");
    const balances = service.listPeople("staff");
    assert.equal(
      balances.find((p) => p.id === first.id).outstanding_minor,
      10000,
    );
    assert.equal(balances.find((p) => p.id === second.id).outstanding_minor, 0);
    assert.equal(service.buyerLedger("buyer").length, 1);
    service.updatePerson(
      first.id,
      { name: "Renamed", fieldId: fields[1].id },
      "staff",
    );
    assert.equal(
      service.listPeople("staff").find((p) => p.id === first.id)
        .outstanding_minor,
      10000,
    );
    assert.equal(
      service.listSlips("staff").find((s) => s.id === original.id).field_id,
      fields[0].id,
    );
    assert.equal(service.buyerLedger("buyer")[0].id, original.id);
    assert.equal(
      service.listSlips("staff").filter((s) => !s.person_id).length,
      1,
    );
    assert.equal(service.report(null, null, "staff").outstandingMinor, 20000);
    assert.equal(service.listPeople("other").length, 0);
  } finally {
    db.close();
  }
});

test("receipt, batch conflict, description preservation and owner-scoped recovery share one transaction", () => {
  const { db, service, fields } = fixture();
  try {
    const input = {
      fieldId: fields[0].id,
      amountMinor: 10000,
      slipDate: "2026-12-14",
      itemDescription: "  Rice\n& tea  ",
    };
    const batch = service.addSlips([input], "staff", "receipt-batch-key");
    const equivalent = {
      itemDescription: input.itemDescription,
      slipDate: input.slipDate,
      amountMinor: input.amountMinor,
      fieldId: input.fieldId,
    };
    assert.deepEqual(
      service.addSlips([equivalent], "staff", "receipt-batch-key"),
      batch,
    );
    assert.throws(
      () =>
        service.addSlips(
          [{ ...input, amountMinor: 1 }],
          "staff",
          "receipt-batch-key",
        ),
      (e) => e.code === 409,
    );
    assert.throws(
      () => service.addSlips([input, input], "staff", "receipt-batch-key"),
      (e) => e.code === 409,
    );
    assert.equal(service.listSlips("staff").length, 1);
    assert.equal(
      service.listSlips("staff")[0].item_description,
      input.itemDescription,
    );
    assert.deepEqual(
      service.submissionStatus("staff", "BATCH", "receipt-batch-key"),
      { status: "CONFIRMED", result: batch },
    );
    assert.deepEqual(
      service.submissionStatus("other", "BATCH", "receipt-batch-key"),
      { status: "UNRESOLVED" },
    );
    assert.throws(() =>
      service.addSlips(
        [input, { ...input, itemDescription: "bad\u0000text" }],
        "staff",
        "rollback-batch-key",
      ),
    );
    assert.deepEqual(
      service.submissionStatus("staff", "BATCH", "rollback-batch-key"),
      { status: "UNRESOLVED" },
    );
    const payment = {
      slipId: batch[0].id,
      amountMinor: 3000,
      method: "CASH",
      collectionDate: "2026-12-22",
    };
    const paid = service.addCollection(payment, "staff", "receipt-payment-key");
    assert.deepEqual(
      service.addCollection({ ...payment }, "staff", "receipt-payment-key"),
      paid,
    );
    assert.throws(
      () =>
        service.addCollection(
          { ...payment, amountMinor: 2000 },
          "staff",
          "receipt-payment-key",
        ),
      (e) => e.code === 409,
    );
    assert.equal(
      service.report("2026-12-21", "2026-12-22", "staff").salesMinor,
      0,
    );
    assert.equal(
      service.report("2026-12-21", "2026-12-22", "staff").outstandingMinor,
      7000,
    );
    service.addCollection(
      { ...payment, amountMinor: 7000 },
      "staff",
      "receipt-final-key",
    );
    assert.equal(service.listSlips("staff")[0].collected_minor, 10000);
    assert.throws(() =>
      service.addCollection(
        { ...payment, amountMinor: 1 },
        "staff",
        "receipt-overpay-key",
      ),
    );
    assert.throws(() =>
      service.addSlip(
        { ...input, amountMinor: 2147483648 },
        "staff",
        "too-large-amount",
      ),
    );
  } finally {
    db.close();
  }
});
