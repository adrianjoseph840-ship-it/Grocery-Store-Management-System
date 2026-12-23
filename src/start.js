if (process.env.NODE_ENV === "production" && !process.env.DATABASE_URL)
  throw new Error(
    "DATABASE_URL is required in production; SQLite is for local use.",
  );
await import(process.env.DATABASE_URL ? "./server-postgres.js" : "./server.js");
