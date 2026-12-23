import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import pg from "pg";
import { databaseConfig } from "../src/database-config.js";
import { initializeSchema } from "../src/postgres-schema.js";
import { isDeepStrictEqual } from "node:util";
import { submissionIdentity, paperOperations } from "../src/paper-contract.js";

if (!process.env.DATABASE_URL)
  throw new Error(
    "Set DATABASE_URL to the Supabase session-pooler connection string first.",
  );

const sqlite = new DatabaseSync(
  join(
    process.env.CANTEEN_DATA_DIR || join(process.cwd(), "data"),
    "canteen.sqlite",
  ),
  { readOnly: true },
);
const pool = new pg.Pool(databaseConfig());
await initializeSchema(pool);
const client = await pool.connect();
const local = (sql, ...values) => sqlite.prepare(sql).all(...values);

try {
  await client.query("BEGIN");
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('canteen-migration'))",
  );
  if (
    local("SELECT name FROM sqlite_master WHERE type='table' AND name='ledger'")
      .length &&
    local("SELECT COUNT(*) count FROM ledger")[0].count
  )
    throw new Error(
      "Legacy POS ledger entries exist. Reconcile legacy POS debt before migrating; no records were copied.",
    );
  const sectionMap = new Map();
  for (const section of local("SELECT * FROM sections")) {
    const result = await client.query(
      "INSERT INTO sections(id,name) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id",
      [section.id, section.name],
    );
    sectionMap.set(section.id, result.rows[0].id);
  }

  const userMap = new Map();
  for (const user of local("SELECT * FROM users")) {
    const existing = await client.query(
      "SELECT id,role FROM users WHERE lower(username)=lower($1)",
      [user.username],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].role !== user.role)
        throw new Error("Account role conflict for " + user.username);
      userMap.set(user.id, existing.rows[0].id);
      console.log(`users: kept hosted account ${user.username}`);
      continue;
    }
    await client.query(
      `INSERT INTO users(id,name,username,password_hash,role,section_id,credit_limit,credit_allowed,restricted,active,must_change_password,profile_details,profile_picture)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        user.id,
        user.name,
        user.username,
        user.password_hash,
        user.role,
        sectionMap.get(user.section_id) || null,
        user.credit_limit,
        user.credit_allowed,
        user.restricted,
        user.active,
        user.must_change_password,
        user.profile_details || "",
        user.profile_picture || "",
      ],
    );
    userMap.set(user.id, user.id);
  }

  const fieldMap = new Map();
  for (const field of local("SELECT * FROM paper_fields")) {
    const result = await client.query(
      "INSERT INTO paper_fields(id,name,kind,created_at) VALUES($1,$2,$3,$4) ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id,kind",
      [field.id, field.name, field.kind, field.created_at],
    );
    if (result.rows[0].kind !== field.kind)
      throw new Error(
        "Department kind conflict; cash and credit history must not be reinterpreted.",
      );
    fieldMap.set(field.id, result.rows[0].id);
  }

  const people = local("SELECT * FROM paper_people");
  if (people.some((person) => !userMap.has(person.owner_id)))
    throw new Error(
      "Unresolved employee ownership: reconcile explicitly before migration; no owner will be guessed.",
    );
  for (const person of people)
    await client.query(
      `INSERT INTO paper_people(id,name,employee_code,field_id,created_at,owner_id)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`,
      [
        person.id,
        person.name,
        person.employee_code,
        fieldMap.get(person.field_id),
        person.created_at,
        userMap.get(person.owner_id),
      ],
    );

  for (const person of local("SELECT * FROM paper_people")) {
    if (person.buyer_id)
      await client.query(
        "UPDATE paper_people SET buyer_id=$1 WHERE id=$2 AND buyer_id IS NULL",
        [userMap.get(person.buyer_id), person.id],
      );
  }

  for (const slip of local("SELECT * FROM paper_slips"))
    await client.query(
      `INSERT INTO paper_slips(id,person_id,field_id,amount_minor,slip_date,reference,recorded_by,created_at,request_key,person_name,item_description)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING`,
      [
        slip.id,
        slip.person_id,
        fieldMap.get(slip.field_id),
        slip.amount_minor,
        slip.slip_date,
        slip.reference,
        userMap.get(slip.recorded_by),
        slip.created_at,
        slip.request_key,
        slip.person_name,
        slip.item_description ?? null,
      ],
    );

  for (const collection of local("SELECT * FROM paper_collections"))
    await client.query(
      `INSERT INTO paper_collections(id,slip_id,amount_minor,method,collection_date,reference,recorded_by,created_at,request_key)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO NOTHING`,
      [
        collection.id,
        collection.slip_id,
        collection.amount_minor,
        collection.method,
        collection.collection_date,
        collection.reference,
        userMap.get(collection.recorded_by),
        collection.created_at,
        collection.request_key,
      ],
    );

  if (
    local(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='paper_voids'",
    ).length
  ) {
    for (const reversal of local("SELECT * FROM paper_voids"))
      await client.query(
        "INSERT INTO paper_voids(record_id,record_type,void_date,reason,actor_id,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(record_id) DO NOTHING",
        [
          reversal.record_id,
          reversal.record_type,
          reversal.void_date,
          reversal.reason,
          userMap.get(reversal.actor_id),
          reversal.created_at,
        ],
      );
  }

  // ON CONFLICT never authorizes accepting different history under the same ID.
  const verify = async (table, source, columns, identityColumn = "id") => {
    for (const expected of source) {
      const actual = (
        await client.query(
          "SELECT * FROM " + table + " WHERE " + identityColumn + "=$1",
          [expected[identityColumn]],
        )
      ).rows[0];
      if (
        !actual ||
        columns.some(
          (column) => (actual[column] ?? null) !== (expected[column] ?? null),
        )
      )
        throw new Error(
          "Historical identity collision in " +
            table +
            "; migration stopped without replacing records.",
        );
    }
  };
  await verify(
    "paper_people",
    people.map((p) => ({
      ...p,
      owner_id: userMap.get(p.owner_id),
      field_id: fieldMap.get(p.field_id),
      buyer_id: p.buyer_id ? userMap.get(p.buyer_id) : null,
    })),
    ["name", "employee_code", "owner_id", "field_id", "buyer_id"],
  );
  await verify(
    "paper_slips",
    local("SELECT * FROM paper_slips").map((s) => ({
      ...s,
      recorded_by: userMap.get(s.recorded_by),
      field_id: fieldMap.get(s.field_id),
    })),
    [
      "person_id",
      "field_id",
      "amount_minor",
      "slip_date",
      "reference",
      "recorded_by",
      "created_at",
      "request_key",
      "person_name",
      "item_description",
    ],
  );
  await verify(
    "paper_collections",
    local("SELECT * FROM paper_collections").map((c) => ({
      ...c,
      recorded_by: userMap.get(c.recorded_by),
    })),
    [
      "slip_id",
      "amount_minor",
      "method",
      "collection_date",
      "reference",
      "recorded_by",
      "created_at",
      "request_key",
    ],
  );

  if (
    local(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='paper_voids'",
    ).length
  ) {
    await verify(
      "paper_voids",
      local("SELECT * FROM paper_voids").map((v) => ({
        ...v,
        actor_id: userMap.get(v.actor_id),
      })),
      ["record_type", "void_date", "reason", "actor_id", "created_at"],
      "record_id",
    );
  }

  if (
    local(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='financial_requests'",
    ).length
  ) {
    const mapFields = (value) => {
      if (Array.isArray(value)) return value.map(mapFields);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          key === "fieldId" ? fieldMap.get(item) || item : mapFields(item),
        ]),
      );
    };
    for (const receipt of local("SELECT * FROM financial_requests")) {
      const match = receipt.request_key.match(
        /^([^:]+):(\/api\/paper\/(?:slips(?:\/batch)?|collections)):(.*)$/,
      );
      if (!match || !userMap.has(match[1]))
        throw new Error(
          "Unknown financial receipt namespace; migration requires explicit reconciliation.",
        );
      const [, actor, route, scopedKey] = match;
      const operation = Object.keys(paperOperations).find(
        (op) => paperOperations[op] === route,
      );
      const key =
        operation === "COLLECTION"
          ? scopedKey.slice(actor.length + 1)
          : scopedKey;
      if (submissionIdentity(actor, operation, key) !== receipt.request_key)
        throw new Error(
          "Malformed source receipt identity; migration cannot reinterpret it.",
        );
      const requestKey = submissionIdentity(userMap.get(actor), operation, key);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        requestKey,
      ]);
      if (
        (
          await client.query(
            "SELECT 1 FROM financial_cancellations WHERE request_key=$1",
            [requestKey],
          )
        ).rowCount
      )
        throw new Error(
          "A committed source receipt conflicts with a target cancellation; reconcile before migration.",
        );
      const payload = mapFields(JSON.parse(receipt.payload));
      const result = mapFields(JSON.parse(receipt.result));
      const previous = (
        await client.query(
          "SELECT payload,result FROM financial_requests WHERE request_key=$1",
          [requestKey],
        )
      ).rows[0];
      if (
        previous &&
        (!isDeepStrictEqual(previous.payload, payload) ||
          !isDeepStrictEqual(previous.result, result))
      )
        throw new Error(
          "Financial receipt conflict; migration stopped without replacing history.",
        );
      if (!previous)
        await client.query(
          "INSERT INTO financial_requests(request_key,payload,result) VALUES($1,$2,$3)",
          [requestKey, JSON.stringify(payload), JSON.stringify(result)],
        );
    }
  }

  if (
    local(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='financial_cancellations'",
    ).length
  ) {
    for (const cancelled of local("SELECT * FROM financial_cancellations")) {
      const match = cancelled.request_key.match(
        /^([^:]+):(\/api\/paper\/(?:slips(?:\/batch)?|collections)):(.*)$/,
      );
      if (
        !match ||
        match[1] !== cancelled.actor_id ||
        !userMap.has(cancelled.actor_id)
      )
        throw new Error(
          "Unknown cancellation owner or namespace; reconcile before migration.",
        );
      const [, oldActor, route, scopedKey] = match;
      const actor = userMap.get(oldActor);
      const operation = Object.keys(paperOperations).find(
        (op) => paperOperations[op] === route,
      );
      const key =
        operation === "COLLECTION"
          ? scopedKey.slice(oldActor.length + 1)
          : scopedKey;
      if (
        submissionIdentity(oldActor, operation, key) !== cancelled.request_key
      )
        throw new Error(
          "Malformed source cancellation identity; migration cannot reinterpret it.",
        );
      const identity = submissionIdentity(actor, operation, key);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        identity,
      ]);
      if (
        (
          await client.query(
            "SELECT 1 FROM financial_requests WHERE request_key=$1",
            [identity],
          )
        ).rowCount
      )
        throw new Error(
          "A source cancellation conflicts with a committed target receipt.",
        );
      const scopes = [actor + ":" + key, oldActor + ":" + key];
      const legacy =
        operation === "COLLECTION"
          ? await client.query(
              "SELECT 1 FROM paper_collections WHERE recorded_by=$1 AND request_key=ANY($2::text[])",
              [actor, [...scopes, key]],
            )
          : operation === "SLIP"
            ? await client.query(
                "SELECT 1 FROM paper_slips WHERE recorded_by=$1 AND request_key=ANY($2::text[])",
                [actor, scopes],
              )
            : await client.query(
                "SELECT 1 FROM paper_slips WHERE recorded_by=$1 AND (left(request_key,length($2))=$2 OR left(request_key,length($3))=$3)",
                [actor, scopes[0] + ":", scopes[1] + ":"],
              );
      if (legacy.rowCount)
        throw new Error(
          "Cancelled identity conflicts with existing target ledger history.",
        );
      const previous = (
        await client.query(
          "SELECT actor_id,reason,created_at FROM financial_cancellations WHERE request_key=$1",
          [identity],
        )
      ).rows[0];
      if (
        previous &&
        (previous.actor_id !== actor ||
          previous.reason !== cancelled.reason ||
          previous.created_at !== cancelled.created_at)
      )
        throw new Error(
          "Cancellation history conflict; no cancellation was replaced.",
        );
      if (!previous)
        await client.query(
          "INSERT INTO financial_cancellations(request_key,actor_id,reason,created_at) VALUES($1,$2,$3,$4)",
          [identity, actor, cancelled.reason, cancelled.created_at],
        );
    }
  }

  for (const entry of local("SELECT * FROM audit"))
    await client.query(
      `INSERT INTO audit(id,actor_id,action,subject_id,details,created_at)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`,
      [
        entry.id,
        userMap.get(entry.actor_id) || null,
        entry.action,
        userMap.get(entry.subject_id) || entry.subject_id,
        entry.details,
        entry.created_at,
      ],
    );

  await client.query("COMMIT");
  console.log(
    "Migration completed. Hosted admin credentials were kept; all dependent IDs were mapped safely.",
  );
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
  sqlite.close();
}
