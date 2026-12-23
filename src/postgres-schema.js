export async function initializeSchema(pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('canteen-schema-v1'))",
    );
    await client.query(`
CREATE TABLE IF NOT EXISTS financial_requests(request_key text PRIMARY KEY, payload jsonb NOT NULL, result jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS sections(id text PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS users(
  id text PRIMARY KEY, name text NOT NULL, username text NOT NULL UNIQUE,
  password_hash text NOT NULL, role text NOT NULL CHECK(role IN ('ADMIN','CASHIER','GUARD','BUYER')),
  section_id text REFERENCES sections(id), credit_limit integer NOT NULL DEFAULT 0,
  credit_allowed integer NOT NULL DEFAULT 0, restricted integer NOT NULL DEFAULT 0,
  active integer NOT NULL DEFAULT 1, must_change_password integer NOT NULL DEFAULT 0,
  profile_details text NOT NULL DEFAULT '', profile_picture text NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS financial_cancellations(request_key text PRIMARY KEY, actor_id text NOT NULL REFERENCES users(id), reason text NOT NULL, created_at text NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), expires_at bigint NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS audit(id text PRIMARY KEY, actor_id text REFERENCES users(id), action text NOT NULL, subject_id text, details text, created_at text NOT NULL);
CREATE TABLE IF NOT EXISTS paper_voids(record_id TEXT PRIMARY KEY, record_type TEXT NOT NULL CHECK(record_type IN ('SLIP','COLLECTION')), void_date TEXT NOT NULL, reason TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS paper_fields(id text PRIMARY KEY, name text NOT NULL UNIQUE, kind text NOT NULL CHECK(kind IN ('CREDIT','CASH')), created_at text NOT NULL);
CREATE TABLE IF NOT EXISTS paper_people(
  id text PRIMARY KEY, name text NOT NULL, employee_code text, field_id text NOT NULL REFERENCES paper_fields(id),
  created_at text NOT NULL, owner_id text NOT NULL REFERENCES users(id), UNIQUE(owner_id,employee_code)
);
CREATE TABLE IF NOT EXISTS paper_slips(
  id text PRIMARY KEY, person_id text REFERENCES paper_people(id), field_id text NOT NULL REFERENCES paper_fields(id),
  amount_minor integer NOT NULL CHECK(amount_minor>0), slip_date text NOT NULL, reference text,
  recorded_by text NOT NULL REFERENCES users(id), created_at text NOT NULL, request_key text NOT NULL UNIQUE, person_name text, item_description text
);
CREATE TABLE IF NOT EXISTS paper_collections(
  id text PRIMARY KEY, slip_id text NOT NULL REFERENCES paper_slips(id), amount_minor integer NOT NULL CHECK(amount_minor>0),
  method text NOT NULL CHECK(method IN ('PAYROLL','CASH')), collection_date text NOT NULL, reference text,
  recorded_by text NOT NULL REFERENCES users(id), created_at text NOT NULL, request_key text NOT NULL UNIQUE
);
ALTER TABLE paper_people ADD COLUMN IF NOT EXISTS buyer_id text REFERENCES users(id);
ALTER TABLE paper_slips ADD COLUMN IF NOT EXISTS person_name text;
ALTER TABLE paper_slips ADD COLUMN IF NOT EXISTS item_description text;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_ci_idx ON users(lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS paper_fields_name_ci_idx ON paper_fields(lower(name));
CREATE INDEX IF NOT EXISTS paper_people_buyer_idx ON paper_people(buyer_id);
CREATE INDEX IF NOT EXISTS paper_people_owner_idx ON paper_people(owner_id,field_id,name);
CREATE INDEX IF NOT EXISTS paper_slips_owner_idx ON paper_slips(recorded_by,slip_date);
CREATE INDEX IF NOT EXISTS paper_collections_slip_idx ON paper_collections(slip_id);`);
    // Direct database clients use the owner role. Browser-facing Supabase APIs have no policies.
    for (const table of [
      "financial_requests",
      "financial_cancellations",
      "sections",
      "users",
      "sessions",
      "audit",
      "paper_voids",
      "paper_fields",
      "paper_people",
      "paper_slips",
      "paper_collections",
    ])
      await client.query("ALTER TABLE " + table + " ENABLE ROW LEVEL SECURITY");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
