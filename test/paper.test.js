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
        itemDescription: "  Rice, chicken and juice  ",
        reference: "slip 01",
      },
      "admin",
      "slip-key-001",
    );
    assert.equal(
      service.listSlips("admin")[0].item_description,
      "  Rice, chicken and juice  ",
    );
    assert.equal(service.listSlips("admin")[0].reference, "slip 01");
    assert.equal(service.buyerLedger("buyer").length, 0);
    service.linkBuyer(person.id, "buyer", "admin");
    assert.equal(
      service.buyerLedger("buyer")[0].item_description,
      "  Rice, chicken and juice  ",
    );
    assert.equal(
      service.buyerLedger("buyer")[0].transaction_date,
      "2026-12-01",
    );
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
    assert.equal(
      service.buyerLedger("buyer").find((e) => e.type === "PAPER_SLIP")
        .item_description,
      "  Rice, chicken and juice  ",
    );
    assert.equal(
      service.buyerLedger("buyer").find((e) => e.type === "SLIP_REVERSAL")
        .transaction_date,
      "2026-12-04",
    );
  } finally {
    db.close();
  }
});

test("optional purchase descriptions preserve old slips and batch atomicity", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,role TEXT); INSERT INTO users VALUES('admin','admin','ADMIN'),('other','other','CASHIER');",
  );
  const dependencies = {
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
  };
  try {
    let service = createPaperService(db, dependencies);
    const field = service.listFields().find((f) => f.kind === "CREDIT");
    const input = {
      fieldId: field.id,
      amountMinor: 100,
      slipDate: "2026-12-01",
    };
    const original = service.addSlip(input, "admin", "original-slip-key");
    // Recreate the pre-upgrade layout with a pre-existing amount-only slip.
    db.exec("ALTER TABLE paper_slips DROP COLUMN item_description");
    service = createPaperService(db, dependencies);
    const old = service.listSlips("admin").find((s) => s.id === original.id);
    assert.equal(old.item_description, null);
    assert.equal(old.amount_minor, 100);
    const batch = service.addSlips(
      [
        { ...input, itemDescription: " Coffee, bread " },
        { ...input, itemDescription: " " },
      ],
      "admin",
      "valid-batch-key",
    );
    const slips = service.listSlips("admin");
    assert.equal(
      slips.find((s) => s.id === batch[0].id).item_description,
      " Coffee, bread ",
    );
    assert.equal(slips.find((s) => s.id === batch[1].id).item_description, " ");
    for (const bad of ["x".repeat(501), ["Coffee"], 123]) {
      assert.throws(
        () =>
          service.addSlips(
            [input, { ...input, itemDescription: bad }],
            "admin",
            "invalid-batch-key",
          ),
        /Item description/,
      );
      assert.equal(service.listSlips("admin").length, 3);
    }
    assert.equal(service.listSlips("other").length, 0);
    assert.equal(service.report(null, null, "admin").outstandingMinor, 300);
    assert.equal(
      service.addSlips(
        [
          { ...input, itemDescription: " Coffee, bread " },
          { ...input, itemDescription: " " },
        ],
        "admin",
        "valid-batch-key",
      )[0].id,
      batch[0].id,
    );
    assert.equal(service.listSlips("admin").length, 3);
  } finally {
    db.close();
  }
});
