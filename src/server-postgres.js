import http from "node:http";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import pg from "pg";
import { isDeepStrictEqual } from "node:util";
import {
  itemDescription as validateDescription,
  submissionIdentity,
  paperOperations,
  cancellationReason,
} from "./paper-contract.js";
import { databaseConfig } from "./database-config.js";
import { initializeSchema } from "./postgres-schema.js";
import { readJson, securityHeaders, loginLimiter, text } from "./http-utils.js";

const { Pool } = pg;
pg.types.setTypeParser(20, (value) => Number(value));
const pool = new Pool(databaseConfig());
pool.on("error", (error) =>
  console.error("Database connection error:", error.message),
);
const limitLogin = loginLimiter();
const secureCookie =
  process.env.NODE_ENV === "production" || process.env.COOKIE_SECURE !== "0";
const cookieFlags = `HttpOnly; ${secureCookie ? "Secure; " : ""}SameSite=Strict; Path=/`;
const now = () => new Date().toISOString();
const id = () => randomUUID();
const appError = (message, code = 400) =>
  Object.assign(new Error(message), { code });
const hashPassword = (password) => {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
};
const verifyPassword = (password, stored) => {
  const [salt, hash] = String(stored || "").split(":");
  if (typeof password !== "string" || password.length > 1024 || !salt || !hash)
    return false;
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};
const rows = async (text, values = [], client = pool) =>
  (await client.query(text, values)).rows;
const row = async (text, values = [], client = pool) =>
  (await client.query(text, values)).rows[0];
const roles = (user, ...allowed) => {
  if (!allowed.includes(user.role)) throw appError("Forbidden", 403);
};
const transaction = async (work) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

async function financialRequest(actor, path, input, key, work) {
  return transaction(async (client) => {
    const rawKey =
      path === paperOperations.COLLECTION ? key.slice(actor.length + 1) : key;
    const operation = Object.keys(paperOperations).find(
      (operation) => paperOperations[operation] === path,
    );
    const requestKey = submissionIdentity(actor, operation, rawKey);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      requestKey,
    ]);
    const previous = await row(
      "SELECT payload,result FROM financial_requests WHERE request_key=$1",
      [requestKey],
      client,
    );
    if (previous) {
      if (!isDeepStrictEqual(previous.payload, input))
        throw appError(
          "This submission key was already used for different data",
          409,
        );
      return previous.result;
    }
    if (
      await row(
        "SELECT 1 FROM financial_cancellations WHERE request_key=$1",
        [requestKey],
        client,
      )
    )
      throw appError(
        "This submission identity was cancelled. Resolve recovery before starting a new submission.",
        409,
      );
    const result = await work(client);
    await client.query("INSERT INTO financial_requests VALUES($1,$2,$3)", [
      requestKey,
      JSON.stringify(input),
      JSON.stringify(result),
    ]);
    return result;
  });
}
await initializeSchema(pool);

async function audit(actor, action, subject, details = {}, client = pool) {
  await client.query("INSERT INTO audit VALUES($1,$2,$3,$4,$5,$6)", [
    id(),
    actor,
    action,
    subject,
    JSON.stringify(details),
    now(),
  ]);
}
async function findUser(userId, client = pool) {
  return row(
    "SELECT id,name,username,role,section_id,credit_limit,credit_allowed,restricted,active,must_change_password,profile_details,profile_picture FROM users WHERE id=$1",
    [userId],
    client,
  );
}
async function bootstrap() {
  await transaction(async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('canteen-bootstrap'))",
    );
    if (
      Number((await row("SELECT COUNT(*) count FROM users", [], client)).count)
    )
      return;
    const password = process.env.CANTEEN_ADMIN_PASSWORD;
    if (
      typeof password !== "string" ||
      password.length < 12 ||
      password.length > 1024
    )
      throw new Error(
        "Set CANTEEN_ADMIN_PASSWORD to 12?1024 characters for first deployment",
      );
    const admin = id();
    await client.query(
      "INSERT INTO users(id,name,username,password_hash,role) VALUES($1,$2,$3,$4,$5)",
      [admin, "Administrator", "admin", hashPassword(password), "ADMIN"],
    );
    await audit(admin, "BOOTSTRAP", admin, {}, client);
  });
}
await bootstrap();
for (const [name, kind] of [
  ["Guards", "CREDIT"],
  ["Admin", "CREDIT"],
  ["Operation", "CREDIT"],
  ["Extra", "CREDIT"],
  ["Agency", "CREDIT"],
  ["Driver", "CREDIT"],
  ["Cash", "CASH"],
])
  await pool.query(
    "INSERT INTO paper_fields VALUES($1,$2,$3,$4) ON CONFLICT(name) DO NOTHING",
    [id(), name, kind, now()],
  );

function json(res, status, value, headers = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(JSON.stringify(value));
}
const body = readJson;
async function authentication(req) {
  const token = req.headers.cookie?.match(/canteen_session=([^;]+)/)?.[1];
  if (!token) throw appError("Log in required", 401);
  const tokenHash = scryptSync(token, "canteen-session", 32).toString("hex");
  const session = await row(
    "SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>$2",
    [tokenHash, Date.now()],
  );
  const user = session && (await findUser(session.user_id));
  if (!user || !user.active) throw appError("Log in required", 401);
  return user;
}
const validDate = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const validAmount = (value) =>
  Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
async function listPeople(owner, client = pool) {
  return rows(
    `SELECT p.*,f.name field_name,
    COALESCE((SELECT SUM(s.amount_minor) FROM paper_slips s WHERE NOT EXISTS(SELECT 1 FROM paper_voids v WHERE v.record_id=s.id) AND s.recorded_by=p.owner_id AND s.person_id=p.id),0)::bigint -
    COALESCE((SELECT SUM(c.amount_minor) FROM paper_collections c JOIN paper_slips s ON s.id=c.slip_id WHERE NOT EXISTS(SELECT 1 FROM paper_voids v WHERE v.record_id=c.id) AND NOT EXISTS(SELECT 1 FROM paper_voids v WHERE v.record_id=s.id) AND s.recorded_by=p.owner_id AND s.person_id=p.id),0)::bigint outstanding_minor
    FROM paper_people p JOIN paper_fields f ON f.id=p.field_id WHERE p.owner_id=$1 ORDER BY f.name,p.name`,
    [owner],
    client,
  );
}
async function listSlips(owner) {
  return rows(
    `SELECT s.*,f.name field_name,f.kind field_kind,COALESCE(s.person_name,p.name) display_name,p.name current_person_name,p.employee_code employee_code,p.field_id current_field_id,
    COALESCE((SELECT SUM(c.amount_minor) FROM paper_collections c WHERE c.slip_id=s.id AND NOT EXISTS(SELECT 1 FROM paper_voids v WHERE v.record_id=c.id)),0)::bigint collected_minor
    FROM paper_slips s JOIN paper_fields f ON f.id=s.field_id LEFT JOIN paper_people p ON p.id=s.person_id
    WHERE s.recorded_by=$1 AND NOT EXISTS(SELECT 1 FROM paper_voids v WHERE v.record_id=s.id) ORDER BY s.slip_date DESC,s.created_at DESC`,
    [owner],
  );
}
async function paperReport(owner, from, to, client = pool) {
  const reportRows = (query, values = []) => rows(query, values, client);
  if (
    (from && !validDate(from)) ||
    (to && !validDate(to)) ||
    (from && to && from > to)
  )
    throw appError("Use a valid date range");
  const fields = (
    await reportRows(
      "SELECT * FROM paper_fields ORDER BY CASE WHEN kind='CASH' THEN 1 ELSE 0 END,name",
    )
  ).map((field) => ({
    ...field,
    salesMinor: 0,
    collectedMinor: 0,
    outstandingMinor: 0,
  }));
  const byId = new Map(fields.map((field) => [field.id, field]));
  const slips = await reportRows(
    "SELECT id,field_id,amount_minor,slip_date FROM paper_slips WHERE recorded_by=$1",
    [owner],
  );
  const collections = await reportRows(
    "SELECT c.slip_id,c.amount_minor,c.method,c.collection_date,s.field_id FROM paper_collections c JOIN paper_slips s ON s.id=c.slip_id WHERE s.recorded_by=$1",
    [owner],
  );
  for (const reversal of await reportRows(
    "SELECT v.*,s.field_id,s.amount_minor FROM paper_voids v JOIN paper_slips s ON s.id=v.record_id WHERE v.record_type='SLIP' AND s.recorded_by=$1",
    [owner],
  ))
    slips.push({
      field_id: reversal.field_id,
      amount_minor: -reversal.amount_minor,
      slip_date: reversal.void_date,
    });
  for (const reversal of await reportRows(
    "SELECT v.*,s.field_id,c.amount_minor,c.method FROM paper_voids v JOIN paper_collections c ON c.id=v.record_id JOIN paper_slips s ON s.id=c.slip_id WHERE v.record_type='COLLECTION' AND s.recorded_by=$1",
    [owner],
  ))
    collections.push({
      field_id: reversal.field_id,
      amount_minor: -reversal.amount_minor,
      method: reversal.method,
      collection_date: reversal.void_date,
    });
  const inRange = (day) => (!from || day >= from) && (!to || day <= to);
  for (const slip of slips) {
    const field = byId.get(slip.field_id);
    if (inRange(slip.slip_date)) {
      field.salesMinor += slip.amount_minor;
      if (field.kind === "CASH") field.collectedMinor += slip.amount_minor;
    }
    if (field.kind === "CREDIT" && (!to || slip.slip_date <= to))
      field.outstandingMinor += slip.amount_minor;
  }
  let payrollMinor = 0,
    cashMinor = 0;
  for (const collection of collections) {
    const field = byId.get(collection.field_id);
    if (inRange(collection.collection_date)) {
      field.collectedMinor += collection.amount_minor;
      collection.method === "PAYROLL"
        ? (payrollMinor += collection.amount_minor)
        : (cashMinor += collection.amount_minor);
    }
    if (!to || collection.collection_date <= to)
      field.outstandingMinor -= collection.amount_minor;
  }
  const total = (key) => fields.reduce((sum, field) => sum + field[key], 0);
  return {
    from: from || null,
    to: to || null,
    salesMinor: total("salesMinor"),
    collectedMinor: total("collectedMinor"),
    outstandingMinor: total("outstandingMinor"),
    payrollMinor,
    cashMinor:
      cashMinor +
      (fields.find((field) => field.kind === "CASH")?.collectedMinor || 0),
    fields,
  };
}

async function buyerLedger(buyerId) {
  return rows(
    `SELECT s.id,s.amount_minor amount,'PAPER_SLIP' type,s.reference,s.created_at,s.item_description,s.slip_date transaction_date
    FROM paper_slips s JOIN paper_people p ON p.id=s.person_id JOIN paper_fields f ON f.id=s.field_id
    WHERE p.buyer_id=$1 AND f.kind='CREDIT'
    UNION ALL SELECT c.id,-c.amount_minor amount,'PAYMENT' type,c.reference,c.created_at,NULL,c.collection_date
    FROM paper_collections c JOIN paper_slips s ON s.id=c.slip_id JOIN paper_people p ON p.id=s.person_id
    WHERE p.buyer_id=$1
 UNION ALL SELECT v.record_id,-s.amount_minor,'SLIP_REVERSAL',v.reason,v.created_at,NULL,v.void_date FROM paper_voids v JOIN paper_slips s ON s.id=v.record_id JOIN paper_people p ON p.id=s.person_id WHERE p.buyer_id=$1 AND v.record_type='SLIP'
 UNION ALL SELECT v.record_id,c.amount_minor,'PAYMENT_REVERSAL',v.reason,v.created_at,NULL,v.void_date FROM paper_voids v JOIN paper_collections c ON c.id=v.record_id JOIN paper_slips s ON s.id=c.slip_id JOIN paper_people p ON p.id=s.person_id WHERE p.buyer_id=$1 AND v.record_type='COLLECTION'
 ORDER BY 5 DESC`,
    [buyerId],
  );
}

async function api(req, res, path) {
  const method = req.method;
  if (method === "GET" && path === "/api/health") {
    await pool.query("SELECT 1");
    return json(res, 200, { status: "ok", database: "postgres" });
  }
  if (method === "POST" && path === "/api/login") {
    const input = await body(req);
    text(input.username, "Username", 120);
    limitLogin(input.username);
    const account = await row(
      "SELECT * FROM users WHERE lower(username)=lower($1) AND active=1",
      [input.username || ""],
    );
    if (
      !account ||
      typeof input.password !== "string" ||
      !verifyPassword(input.password, account.password_hash)
    )
      throw appError("Invalid credentials", 401);
    const token = randomBytes(32).toString("hex");
    await pool.query("INSERT INTO sessions VALUES($1,$2,$3)", [
      scryptSync(token, "canteen-session", 32).toString("hex"),
      account.id,
      Date.now() + 28800000,
    ]);
    await audit(account.id, "LOGIN", account.id);
    return json(res, 200, await findUser(account.id), {
      "set-cookie": `canteen_session=${token}; ${cookieFlags}; Max-Age=28800`,
    });
  }
  const user = await authentication(req);
  if (method === "GET" && path === "/api/me") return json(res, 200, user);
  if (method === "POST" && path === "/api/logout") {
    const token = req.headers.cookie?.match(/canteen_session=([^;]+)/)?.[1];
    if (token)
      await pool.query("DELETE FROM sessions WHERE token_hash=$1", [
        scryptSync(token, "canteen-session", 32).toString("hex"),
      ]);
    return json(
      res,
      200,
      { ok: true },
      {
        "set-cookie": `canteen_session=; ${cookieFlags}; Max-Age=0`,
      },
    );
  }
  if (method === "POST" && path === "/api/change-password") {
    const input = await body(req);
    const credentials = await row(
      "SELECT password_hash FROM users WHERE id=$1",
      [user.id],
    );
    if (!verifyPassword(input.currentPassword, credentials.password_hash))
      throw appError("Current password is incorrect", 401);
    if (
      typeof input.newPassword !== "string" ||
      input.newPassword.length < 12 ||
      input.newPassword.length > 1024 ||
      input.newPassword === input.currentPassword ||
      input.newPassword !== input.confirmPassword
    )
      throw appError(
        "New matching password must contain at least 12 characters",
      );
    await pool.query(
      "UPDATE users SET password_hash=$1,must_change_password=0 WHERE id=$2",
      [hashPassword(input.newPassword), user.id],
    );
    await audit(user.id, "CHANGE_PASSWORD", user.id);
    return json(res, 200, await findUser(user.id));
  }
  if (user.must_change_password)
    throw appError("Change your temporary password before continuing", 403);
  if (method === "PATCH" && path === "/api/profile") {
    const input = await body(req),
      name = text(input.name, "Name", 120),
      username = text(input.username, "Username", 120),
      details = text(input.profileDetails, "Profile details", 500, false),
      picture = input.profilePicture || "";
    if (
      typeof picture !== "string" ||
      picture.length > 350000 ||
      (picture &&
        !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(picture))
    )
      throw appError("Invalid profile details");
    if (
      await row(
        "SELECT id FROM users WHERE lower(username)=lower($1) AND id<>$2",
        [username, user.id],
      )
    )
      throw appError("Username is already in use", 409);
    await pool.query(
      "UPDATE users SET name=$1,username=$2,profile_details=$3,profile_picture=$4 WHERE id=$5",
      [name, username, details, picture, user.id],
    );
    return json(res, 200, await findUser(user.id));
  }
  if (user.must_change_password)
    throw appError("Change your temporary password before continuing", 403);

  if (path.startsWith("/api/paper/")) roles(user, "ADMIN", "CASHIER");
  if (method === "POST" && path === "/api/paper/submission-cancel") {
    const input = await body(req);
    const { operation, key } = input;
    const identity = submissionIdentity(user.id, operation, key);
    const reason = cancellationReason(input.reason);
    const result = await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        identity,
      ]);
      const receipt = await row(
        "SELECT result FROM financial_requests WHERE request_key=$1",
        [identity],
        client,
      );
      if (receipt) {
        await audit(
          user.id,
          "RESOLVE_FINANCIAL_SUBMISSION",
          identity,
          { operation, outcome: "CONFIRMED", reason },
          client,
        );
        return { status: "CONFIRMED", result: receipt.result };
      }
      const previous = await row(
        "SELECT created_at FROM financial_cancellations WHERE request_key=$1",
        [identity],
        client,
      );
      if (previous)
        return { status: "CANCELLED", resolvedAt: previous.created_at };
      const scoped = user.id + ":" + key;
      const legacy =
        operation === "COLLECTION"
          ? await row(
              "SELECT id FROM paper_collections WHERE recorded_by=$1 AND (request_key=$2 OR request_key=$3)",
              [user.id, scoped, key],
              client,
            )
          : operation === "SLIP"
            ? await row(
                "SELECT id FROM paper_slips WHERE recorded_by=$1 AND request_key=$2",
                [user.id, scoped],
                client,
              )
            : await row(
                "SELECT id FROM paper_slips WHERE recorded_by=$1 AND left(request_key,length($2))=$2 LIMIT 1",
                [user.id, scoped + ":"],
                client,
              );
      if (legacy)
        throw appError(
          "Existing legacy financial records require ledger reconciliation; this identity cannot be cancelled automatically.",
          409,
        );
      const resolvedAt = now();
      await client.query(
        "INSERT INTO financial_cancellations(request_key,actor_id,reason,created_at) VALUES($1,$2,$3,$4)",
        [identity, user.id, reason, resolvedAt],
      );
      await audit(
        user.id,
        "RESOLVE_FINANCIAL_SUBMISSION",
        identity,
        { operation, outcome: "CANCELLED", reason },
        client,
      );
      return { status: "CANCELLED", resolvedAt };
    });
    return json(res, 200, result);
  }
  if (method === "GET" && /^\/api\/paper\/people\/[^/]+\/ledger$/.test(path)) {
    const result = await transaction(async (client) => {
      await client.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const person = (await listPeople(user.id, client)).find(
        (p) => p.id === path.split("/")[4],
      );
      if (!person) throw appError("Employee not found", 404);
      const slips = await rows(
        "SELECT s.*,f.name field_name,v.void_date,v.reason void_reason FROM paper_slips s JOIN paper_fields f ON f.id=s.field_id LEFT JOIN paper_voids v ON v.record_id=s.id AND v.record_type='SLIP' WHERE s.person_id=$1 AND s.recorded_by=$2 ORDER BY s.slip_date,s.created_at",
        [person.id, user.id],
        client,
      );
      const collections = await rows(
        "SELECT c.*,v.void_date,v.reason void_reason FROM paper_collections c JOIN paper_slips s ON s.id=c.slip_id LEFT JOIN paper_voids v ON v.record_id=c.id AND v.record_type='COLLECTION' WHERE s.person_id=$1 AND s.recorded_by=$2 ORDER BY c.collection_date,c.created_at",
        [person.id, user.id],
        client,
      );
      return { person, slips, collections };
    });
    return json(res, 200, result);
  }
  if (method === "GET" && path === "/api/paper/submission-status") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const identity = submissionIdentity(
      user.id,
      query.get("operation"),
      query.get("key"),
    );
    const status = await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        identity,
      ]);
      const receipt = await row(
        "SELECT result FROM financial_requests WHERE request_key=$1",
        [identity],
        client,
      );
      if (receipt) return { status: "CONFIRMED", result: receipt.result };
      const cancelled = await row(
        "SELECT created_at FROM financial_cancellations WHERE request_key=$1",
        [identity],
        client,
      );
      return cancelled
        ? { status: "CANCELLED", resolvedAt: cancelled.created_at }
        : { status: "UNRESOLVED" };
    });
    return json(res, 200, status);
  }
  if (
    method === "POST" &&
    (path.includes("/paper/slips") || path === "/api/paper/collections")
  ) {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !key.trim() || key.length > 200)
      throw appError("A valid idempotency key is required");
  }
  if (method === "GET" && path === "/api/paper/fields")
    return json(
      res,
      200,
      await rows(
        "SELECT * FROM paper_fields ORDER BY CASE WHEN kind='CASH' THEN 1 ELSE 0 END,name",
      ),
    );
  if (method === "POST" && path === "/api/paper/fields") {
    roles(user, "ADMIN");
    const input = await body(req),
      name = text(input.name, "Name", 120);
    if (!name) throw appError("Department name required");
    if (name.length > 80)
      throw appError("Department name must be at most 80 characters");
    const fieldId = id();
    await pool.query("INSERT INTO paper_fields VALUES($1,$2,'CREDIT',$3)", [
      fieldId,
      name,
      now(),
    ]);
    await audit(user.id, "ADD_PAPER_FIELD", fieldId, { name });
    return json(res, 201, { id: fieldId, name, kind: "CREDIT" });
  }
  if (/^\/api\/paper\/fields\/[^/]+$/.test(path) && method === "PATCH") {
    roles(user, "ADMIN");
    const fieldId = path.split("/")[4],
      input = await body(req),
      name = input.name?.trim();
    if (!name) throw appError("Department name required");
    const result = await pool.query(
      "UPDATE paper_fields SET name=$1 WHERE id=$2 AND kind<>'CASH'",
      [name, fieldId],
    );
    if (!result.rowCount) throw appError("Department not found", 404);
    return json(res, 200, { id: fieldId, name });
  }
  if (/^\/api\/paper\/fields\/[^/]+$/.test(path) && method === "DELETE") {
    roles(user, "ADMIN");
    const fieldId = path.split("/")[4];
    if (
      Number(
        (
          await row(
            "SELECT COUNT(*) count FROM paper_people WHERE field_id=$1",
            [fieldId],
          )
        ).count,
      ) ||
      Number(
        (
          await row(
            "SELECT COUNT(*) count FROM paper_slips WHERE field_id=$1",
            [fieldId],
          )
        ).count,
      )
    )
      throw appError("Department has workers or slip history");
    await pool.query("DELETE FROM paper_fields WHERE id=$1 AND kind<>'CASH'", [
      fieldId,
    ]);
    return json(res, 200, { ok: true });
  }
  if (method === "PUT" && /^\/api\/paper\/people\/[^/]+\/buyer$/.test(path)) {
    roles(user, "ADMIN");
    const personId = path.split("/")[4],
      input = await body(req);
    const buyer = await findUser(input.buyerId);
    if (!buyer || buyer.role !== "BUYER")
      throw appError("Choose a buyer account");
    const updated = await pool.query(
      "UPDATE paper_people SET buyer_id=$1 WHERE id=$2 AND owner_id=$3 AND buyer_id IS NULL",
      [buyer.id, personId, user.id],
    );
    if (!updated.rowCount)
      throw appError("Person not found or already linked", 409);
    await audit(user.id, "LINK_PAPER_BUYER", personId, { buyerId: buyer.id });
    return json(res, 200, { ok: true });
  }
  if (method === "GET" && path === "/api/paper/people")
    return json(res, 200, await listPeople(user.id));
  if (method === "POST" && path === "/api/paper/people") {
    roles(user, "ADMIN", "CASHIER");
    const input = await body(req),
      name = input.name?.trim();
    if (!name) throw appError("Person name required");
    const selected = await row("SELECT kind FROM paper_fields WHERE id=$1", [
      input.fieldId,
    ]);
    if (!selected || selected.kind !== "CREDIT")
      throw appError("Choose a payroll department");
    const personId = id();
    await pool.query(
      "INSERT INTO paper_people(id,name,employee_code,field_id,created_at,owner_id) VALUES($1,$2,$3,$4,$5,$6)",
      [
        personId,
        name,
        input.employeeCode?.trim() || null,
        input.fieldId,
        now(),
        user.id,
      ],
    );
    return json(res, 201, { id: personId });
  }
  if (/^\/api\/paper\/people\/[^/]+$/.test(path) && method === "PATCH") {
    const personId = path.split("/")[4],
      input = await body(req),
      name = input.name?.trim();
    if (!name) throw appError("Person name required");
    const selected = await row("SELECT kind FROM paper_fields WHERE id=$1", [
      input.fieldId,
    ]);
    if (!selected || selected.kind !== "CREDIT")
      throw appError("Choose a payroll department");
    const result = await pool.query(
      "UPDATE paper_people SET name=$1,employee_code=$2,field_id=$3 WHERE id=$4 AND owner_id=$5",
      [
        name,
        input.employeeCode?.trim() || null,
        input.fieldId,
        personId,
        user.id,
      ],
    );
    if (!result.rowCount) throw appError("Person not found", 404);
    return json(res, 200, { id: personId });
  }
  if (/^\/api\/paper\/people\/[^/]+$/.test(path) && method === "DELETE") {
    const personId = path.split("/")[4];
    await transaction(async (client) => {
      const person = await row(
        "SELECT * FROM paper_people WHERE id=$1 AND owner_id=$2",
        [personId, user.id],
        client,
      );
      if (
        await row(
          "SELECT id FROM paper_slips WHERE person_id=$1 LIMIT 1",
          [personId],
          client,
        )
      )
        throw appError("People with financial history must be retained");
      if (!person) throw appError("Person not found", 404);
      await client.query(
        "UPDATE paper_slips SET person_name=COALESCE(person_name,$1),person_id=NULL WHERE person_id=$2",
        [person.name, personId],
      );
      await client.query("DELETE FROM paper_people WHERE id=$1", [personId]);
    });
    return json(res, 200, { ok: true });
  }
  if (method === "GET" && path === "/api/paper/history") {
    roles(user, "ADMIN");
    return json(res, 200, {
      slips: await rows(
        "SELECT * FROM paper_slips WHERE recorded_by=$1 ORDER BY created_at DESC",
        [user.id],
      ),
      collections: await rows(
        "SELECT * FROM paper_collections WHERE recorded_by=$1 ORDER BY created_at DESC",
        [user.id],
      ),
      voids: await rows("SELECT * FROM paper_voids WHERE actor_id=$1", [
        user.id,
      ]),
    });
  }
  if (method === "POST" && path === "/api/paper/void") {
    roles(user, "ADMIN");
    const input = await body(req);
    if (
      !["SLIP", "COLLECTION"].includes(input.type) ||
      !validDate(input.voidDate) ||
      typeof input.reason !== "string" ||
      !input.reason.trim() ||
      input.reason.length > 500
    )
      throw appError("Valid correction type, date and reason required");
    const result = await transaction(async (client) => {
      const table = input.type === "SLIP" ? "paper_slips" : "paper_collections";
      const record = await row(
        "SELECT * FROM " + table + " WHERE id=$1 AND recorded_by=$2 FOR UPDATE",
        [input.id, user.id],
        client,
      );
      if (!record) throw appError("Record not found", 404);
      if (input.type === "COLLECTION")
        await row(
          "SELECT id FROM paper_slips WHERE id=$1 FOR UPDATE",
          [record.slip_id],
          client,
        );
      if (
        await row(
          "SELECT record_id FROM paper_voids WHERE record_id=$1",
          [input.id],
          client,
        )
      )
        return { ok: true };
      if (input.voidDate < (record.slip_date || record.collection_date))
        throw appError("Correction cannot precede original date");
      if (
        input.type === "SLIP" &&
        (await row(
          "SELECT id FROM paper_collections c WHERE slip_id=$1 AND NOT EXISTS(SELECT 1 FROM paper_voids v WHERE v.record_id=c.id)",
          [input.id],
          client,
        ))
      )
        throw appError("Reverse collections before reversing the slip");
      if (input.type === "SLIP") {
        const latest = await row(
          "SELECT MAX(v.void_date) latest FROM paper_voids v JOIN paper_collections c ON c.id=v.record_id WHERE c.slip_id=$1",
          [input.id],
          client,
        );
        if (latest.latest && input.voidDate < latest.latest)
          throw appError(
            "Slip correction cannot precede collection corrections",
          );
      }
      await client.query("INSERT INTO paper_voids VALUES($1,$2,$3,$4,$5,$6)", [
        input.id,
        input.type,
        input.voidDate,
        input.reason.trim(),
        user.id,
        now(),
      ]);
      await audit(
        user.id,
        "VOID_PAPER_" + input.type,
        input.id,
        { reason: input.reason, voidDate: input.voidDate },
        client,
      );
      return { ok: true };
    });
    return json(res, 200, result);
  }
  if (method === "GET" && path === "/api/paper/slips")
    return json(res, 200, await listSlips(user.id));
  const insertSlip = async (input, requestKey, client) => {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw appError("Expected a paper slip object");
    if (!validAmount(input.amountMinor) || !validDate(input.slipDate))
      throw appError("Valid amount and exact date required");
    requestKey = `${user.id}:${requestKey}`;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      requestKey,
    ]);
    const existing = await row(
      "SELECT id FROM paper_slips WHERE request_key=$1",
      [requestKey],
      client,
    );
    if (existing)
      throw appError(
        "This legacy slip key has no payload receipt; reconcile the existing record before retrying",
        409,
      );
    const selected = await row(
      "SELECT kind FROM paper_fields WHERE id=$1",
      [input.fieldId],
      client,
    );
    if (!selected) throw appError("Department not found", 404);
    text(input.name, "Name", 120, false);
    text(input.reference, "Reference", 200, false);
    const itemDescription = validateDescription(input.itemDescription);
    let person = null;
    if (input.personId) {
      person = await row(
        "SELECT * FROM paper_people WHERE id=$1 AND owner_id=$2",
        [input.personId, user.id],
        client,
      );
      if (!person || person.field_id !== input.fieldId)
        throw appError("Choose a person in this department");
    }
    const slipId = id();
    await client.query(
      "INSERT INTO paper_slips(id,person_id,field_id,amount_minor,slip_date,reference,recorded_by,created_at,request_key,person_name,item_description) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [
        slipId,
        person?.id || null,
        input.fieldId,
        input.amountMinor,
        input.slipDate,
        input.reference?.trim() || null,
        user.id,
        now(),
        requestKey,
        input.name?.trim() || person?.name || null,
        itemDescription,
      ],
    );
    await audit(
      user.id,
      "ADD_PAPER_SLIP",
      slipId,
      { amountMinor: input.amountMinor, fieldId: input.fieldId },
      client,
    );
    return { id: slipId };
  };
  if (method === "POST" && path === "/api/paper/slips") {
    const input = await body(req);
    return json(
      res,
      201,
      await financialRequest(
        user.id,
        path,
        input,
        req.headers["idempotency-key"],
        (client) => insertSlip(input, req.headers["idempotency-key"], client),
      ),
    );
  }
  if (method === "POST" && path === "/api/paper/slips/batch") {
    const input = await body(req),
      key = req.headers["idempotency-key"];
    if (
      !Array.isArray(input.slips) ||
      !input.slips.length ||
      input.slips.length > 100
    )
      throw appError("Enter at least one slip");
    return json(
      res,
      201,
      await financialRequest(user.id, path, input, key, async (client) => {
        const saved = [];
        for (let index = 0; index < input.slips.length; index++)
          saved.push(
            await insertSlip(input.slips[index], `${key}:${index}`, client),
          );
        return saved;
      }),
    );
  }
  if (method === "POST" && path === "/api/paper/collections") {
    const input = await body(req),
      key = `${user.id}:${req.headers["idempotency-key"]}`;
    const result = await financialRequest(
      user.id,
      path,
      input,
      key,
      async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
        const existing = await row(
          "SELECT id FROM paper_collections WHERE request_key=$1",
          [key],
          client,
        );
        if (existing)
          throw appError(
            "This legacy collection key has no payload receipt; reconcile the existing record before retrying",
            409,
          );
        text(input.reference, "Reference", 200, false);
        const slip = await row(
          "SELECT * FROM paper_slips WHERE id=$1 AND recorded_by=$2 FOR UPDATE",
          [input.slipId, user.id],
          client,
        );
        if (!slip) throw appError("Slip not found", 404);
        const field = await row(
          "SELECT kind FROM paper_fields WHERE id=$1",
          [slip.field_id],
          client,
        );
        if (field.kind === "CASH")
          throw appError("Cash slips are already collected");
        if (
          !["PAYROLL", "CASH"].includes(input.method) ||
          input.collectionDate < slip.slip_date
        )
          throw appError("Invalid collection method or date");
        if (
          await row(
            "SELECT record_id FROM paper_voids WHERE record_id=$1",
            [slip.id],
            client,
          )
        )
          throw appError("Slip is voided");
        const paid = Number(
          (
            await row(
              "SELECT COALESCE(SUM(amount_minor),0) amount FROM paper_collections WHERE slip_id=$1 AND NOT EXISTS(SELECT 1 FROM paper_voids v WHERE v.record_id=paper_collections.id)",
              [slip.id],
              client,
            )
          ).amount,
        );
        if (
          !validAmount(input.amountMinor) ||
          input.amountMinor > slip.amount_minor - paid ||
          !validDate(input.collectionDate)
        )
          throw appError("Invalid collection amount or exact date");
        const collectionId = id();
        await client.query(
          "INSERT INTO paper_collections VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [
            collectionId,
            slip.id,
            input.amountMinor,
            input.method,
            input.collectionDate,
            input.reference?.trim() || null,
            user.id,
            now(),
            key,
          ],
        );
        const timeline = await rows(
          `SELECT SUM(SUM(delta)) OVER(ORDER BY event_date) paid FROM (
        SELECT collection_date AS event_date,SUM(amount_minor)::bigint delta FROM paper_collections WHERE slip_id=$1 GROUP BY collection_date
        UNION ALL SELECT v.void_date AS event_date,-SUM(c.amount_minor)::bigint delta FROM paper_voids v JOIN paper_collections c ON c.id=v.record_id WHERE c.slip_id=$1 GROUP BY v.void_date
      ) events GROUP BY event_date`,
          [slip.id],
          client,
        );
        if (timeline.some((event) => Number(event.paid) > slip.amount_minor))
          throw appError(
            "Collection would overpay the slip on an historical date",
          );
        await audit(
          user.id,
          "ADD_PAPER_COLLECTION",
          collectionId,
          { slipId: slip.id, amountMinor: input.amountMinor },
          client,
        );
        return {
          id: collectionId,
          remainingMinor: slip.amount_minor - paid - input.amountMinor,
        };
      },
    );
    return json(res, 201, result);
  }
  if (method === "GET" && path === "/api/paper/report") {
    const query = new URL(req.url, "http://localhost").searchParams;
    return json(
      res,
      200,
      await transaction(async (client) => {
        await client.query(
          "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
        );
        return paperReport(user.id, query.get("from"), query.get("to"), client);
      }),
    );
  }

  if (method === "GET" && path === "/api/sections")
    return json(res, 200, await rows("SELECT * FROM sections ORDER BY name"));
  if (method === "POST" && path === "/api/sections") {
    roles(user, "ADMIN");
    const input = await body(req),
      sectionId = id();
    await pool.query("INSERT INTO sections VALUES($1,$2)", [
      sectionId,
      input.name?.trim(),
    ]);
    return json(res, 201, { id: sectionId });
  }
  if (method === "GET" && path === "/api/users") {
    roles(user, "ADMIN", "CASHIER");
    return json(
      res,
      200,
      await rows(
        "SELECT id,name,username,role,section_id,credit_limit,credit_allowed,restricted,active,must_change_password FROM users ORDER BY name",
      ),
    );
  }
  if (method === "POST" && path === "/api/users") {
    roles(user, "ADMIN");
    const input = await body(req);
    if (
      !input.name?.trim() ||
      !input.username?.trim() ||
      typeof input.password !== "string" ||
      input.password.length < 12 ||
      !["ADMIN", "CASHIER", "GUARD", "BUYER"].includes(input.role)
    )
      throw appError("Invalid account details");
    text(input.name, "Name", 120);
    text(input.username, "Username", 120);
    if (
      input.password.length > 1024 ||
      !Number.isSafeInteger(input.creditLimitMinor ?? 0) ||
      (input.creditLimitMinor ?? 0) < 0 ||
      (input.creditLimitMinor ?? 0) > 2147483647
    )
      throw appError("Invalid account details");
    const userId = id();
    await pool.query(
      "INSERT INTO users(id,name,username,password_hash,role,section_id,credit_limit,credit_allowed,must_change_password) VALUES($1,$2,$3,$4,$5,$6,$7,$8,1)",
      [
        userId,
        input.name.trim(),
        input.username.trim().toLowerCase(),
        hashPassword(input.password),
        input.role,
        input.sectionId || null,
        input.creditLimitMinor || 0,
        input.creditAllowed ? 1 : 0,
      ],
    );
    await audit(user.id, "CREATE_USER", userId);
    return json(res, 201, { id: userId });
  }
  if (/^\/api\/users\/[^/]+$/.test(path) && method === "PATCH") {
    roles(user, "ADMIN");
    const target = path.split("/")[3],
      input = await body(req);
    if (
      !input.name?.trim() ||
      !input.username?.trim() ||
      !["ADMIN", "CASHIER", "GUARD", "BUYER"].includes(input.role) ||
      !Number.isSafeInteger(input.creditLimitMinor) ||
      input.creditLimitMinor < 0 ||
      (input.password &&
        (typeof input.password !== "string" || input.password.length < 12))
    )
      throw appError("Invalid account details");
    text(input.name, "Name", 120);
    text(input.username, "Username", 120);
    if (
      input.creditLimitMinor > 2147483647 ||
      (input.password && input.password.length > 1024)
    )
      throw appError("Invalid account details");
    if (target === user.id && (input.role !== "ADMIN" || !input.active))
      throw appError("You cannot remove your own administrator access");
    if (!(await findUser(target))) throw appError("Account not found", 404);
    await transaction(async (client) => {
      await client.query(
        "UPDATE users SET name=$1,username=$2,role=$3,section_id=$4,credit_limit=$5,credit_allowed=$6,restricted=$7,active=$8 WHERE id=$9",
        [
          input.name?.trim(),
          input.username?.trim().toLowerCase(),
          input.role,
          input.sectionId || null,
          input.creditLimitMinor || 0,
          input.creditAllowed ? 1 : 0,
          input.restricted ? 1 : 0,
          input.active ? 1 : 0,
          target,
        ],
      );
      if (input.password) {
        await client.query(
          "UPDATE users SET password_hash=$1,must_change_password=1 WHERE id=$2",
          [hashPassword(input.password), target],
        );
        await client.query("DELETE FROM sessions WHERE user_id=$1", [target]);
      }
    });
    await audit(user.id, "UPDATE_USER", target, {
      passwordReset: !!input.password,
    });
    return json(res, 200, await findUser(target));
  }
  if (method === "GET" && path === "/api/reports/audit") {
    roles(user, "ADMIN");
    return json(
      res,
      200,
      await rows("SELECT * FROM audit ORDER BY created_at DESC LIMIT 100"),
    );
  }
  if (method === "GET" && path === "/api/verify") {
    roles(user, "ADMIN", "CASHIER", "GUARD");
    const username =
      new URL(req.url, "http://localhost").searchParams.get("username") || "";
    const buyer = await row(
      "SELECT id,name,username,restricted,active FROM users WHERE lower(username)=lower($1) AND role='BUYER'",
      [username],
    );
    if (!buyer) throw appError("Buyer not found", 404);
    const ledger = await buyerLedger(buyer.id);
    const balance = ledger.reduce(
      (sum, entry) => sum + Number(entry.amount),
      0,
    );
    return json(res, 200, {
      id: buyer.id,
      name: buyer.name,
      status: !buyer.active
        ? "SUSPENDED"
        : buyer.restricted
          ? "RESTRICTED"
          : balance > 0
            ? "PENDING_DEBT"
            : "CLEAR",
    });
  }
  if (method === "GET" && /^\/api\/buyers\/[^/]+(?:\/ledger)?$/.test(path)) {
    const target = path.split("/")[3];
    if (user.id !== target && !["ADMIN", "CASHIER"].includes(user.role))
      throw appError("Forbidden", 403);
    const buyer = await findUser(target);
    if (!buyer || buyer.role !== "BUYER")
      throw appError("Buyer not found", 404);
    const ledger = await buyerLedger(buyer.id);
    if (path.endsWith("/ledger")) return json(res, 200, ledger);
    const balanceMinor = ledger.reduce(
      (sum, entry) => sum + Number(entry.amount),
      0,
    );
    return json(res, 200, {
      ...buyer,
      balanceMinor,
      availableCreditMinor: Math.max(0, buyer.credit_limit - balanceMinor),
    });
  }
  throw appError("Route not found", 404);
}

const webRoot = join(process.cwd(), "web");
const allowed = new Set([
  "index.html",
  "app.js",
  "api.js",
  "paper-ui.js",
  "slip-sheet.js",
  "date-ranges.js",
  "submission-recovery.js",
  "style.css",
  "theme.css",
  "paper.css",
  "manifest.webmanifest",
  "service-worker.js",
  "app-icon.svg",
  "app-icon-192.png",
  "app-icon-512.png",
]);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
};
const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  try {
    const url = new URL(req.url, "http://localhost");
    if (
      req.method !== "GET" &&
      req.headers.origin &&
      new URL(req.headers.origin).host !== req.headers.host
    )
      throw appError("Invalid origin", 403);
    if (url.pathname.startsWith("/api/"))
      return await api(req, res, url.pathname);
    if (req.method !== "GET") throw appError("Method not allowed", 405);
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (!allowed.has(file)) throw appError("Not found", 404);
    res.writeHead(200, {
      "content-type": mime[extname(file)],
      "x-content-type-options": "nosniff",
      "cache-control": "no-cache",
    });
    res.end(readFileSync(join(webRoot, file)));
  } catch (error) {
    const status = Number.isInteger(error.code)
      ? error.code
      : error.code === "23505"
        ? 409
        : 500;
    if (!res.headersSent)
      json(res, status, {
        error: status === 500 ? "Internal server error" : error.message,
      });
    if (status === 500) console.error(error);
  }
});
const host = process.env.HOST || "0.0.0.0",
  port = Number(process.env.PORT || 3000);
server.listen(port, host, () =>
  console.log(`Canteen PostgreSQL server running at http://${host}:${port}`),
);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  const timer = setTimeout(() => process.exit(1), 10000);
  timer.unref();
  server.close(async () => {
    await pool.end();
    clearTimeout(timer);
  });
  server.closeIdleConnections();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
