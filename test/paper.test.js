import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createPaperService } from "../src/paper.js";

test("linked paper statements retain identity and reconcile partial collections", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,role TEXT); INSERT INTO users VALUES('admin','admin','ADMIN'),('buyer','buyer','BUYER');",
  );
  const service = createPaperService(db, {
    audit() {},
    appError: (message, code = 400) =>
      Object.assign(new Error(message), { code }),
    transactional(work) {
      db.exec("BEGIN");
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
  try {
    const field = service.listFields().find((f) => f.kind === "CREDIT");
    const person = service.addPerson(
      { name: "Person", fieldId: field.id },
      "admin",
    );
    const slip = service.addSlip(
      {
        personId: person.id,
        fieldId: field.id,
        amountMinor: 10000,
        slipDate: "2026-12-01",
      },
      "admin",
      "slip-key-001",
    );
    assert.equal(service.buyerLedger("buyer").length, 0);
    service.linkBuyer(person.id, "buyer", "admin");
    assert.equal(
      service.buyerLedger("buyer").reduce((n, e) => n + e.amount, 0),
      10000,
    );
    service.addCollection(
      {
        slipId: slip.id,
        amountMinor: 3000,
        method: "PAYROLL",
        collectionDate: "2026-12-02",
      },
      "admin",
      "collect-key-001",
    );
    assert.equal(
      service.buyerLedger("buyer").reduce((n, e) => n + e.amount, 0),
      7000,
    );
    assert.equal(service.report(null, null, "admin").outstandingMinor, 7000);
    assert.throws(() => service.deletePerson(person.id, "admin"), /history/);
    assert.throws(
      () => service.linkBuyer(person.id, "buyer", "admin"),
      /already linked/,
    );
    assert.throws(
      () =>
        service.addCollection(
          {
            slipId: slip.id,
            amountMinor: 8000,
            method: "CASH",
            collectionDate: "2026-12-02",
          },
          "admin",
          "collect-key-002",
        ),
      /exceeds/,
    );
    service.voidRecord(
      {
        id: service.buyerLedger("buyer").find((e) => e.type === "PAYMENT").id,
        type: "COLLECTION",
        reason: "Wrong payment",
        voidDate: "2026-12-03",
      },
      "admin",
    );
    assert.equal(
      service.report(null, "2026-12-02", "admin").outstandingMinor,
      7000,
    );
    assert.equal(
      service.report(null, "2026-12-03", "admin").outstandingMinor,
      10000,
    );
    service.voidRecord(
      {
        id: slip.id,
        type: "SLIP",
        reason: "Duplicate paper slip",
        voidDate: "2026-12-04",
      },
      "admin",
    );
    assert.equal(
      service.buyerLedger("buyer").reduce((n, e) => n + e.amount, 0),
      0,
    );
    assert.equal(service.report(null, null, "admin").outstandingMinor, 0);
    assert.equal(service.listPeople("admin")[0].outstanding_minor, 0);
    assert.equal(service.listSlips("admin").length, 0);
  } finally {
    db.close();
  }
});
