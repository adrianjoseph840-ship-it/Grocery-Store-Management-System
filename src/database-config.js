/** Keep TLS verification under application control, including for URLs with sslmode. */
export function databaseConfig(env = process.env) {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  let url;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    // Node URL errors include the original input, which could be a password.
    throw new Error(
      "DATABASE_URL must be a valid PostgreSQL connection string",
    );
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol))
    throw new Error("DATABASE_URL must be a PostgreSQL connection string");
  if (env.NODE_ENV === "production" && env.DATABASE_SSL === "0")
    throw new Error("Production PostgreSQL requires verified TLS");
  for (const key of [
    "sslmode",
    "sslcert",
    "sslkey",
    "sslrootcert",
    "uselibpqcompat",
  ])
    url.searchParams.delete(key);
  return {
    connectionString: url.href,
    ssl:
      env.DATABASE_SSL === "0"
        ? false
        : {
            rejectUnauthorized: true,
            ...(env.DATABASE_CA
              ? { ca: env.DATABASE_CA.replaceAll("\\n", "\n") }
              : {}),
          },
    max: 5,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 15000,
  };
}
