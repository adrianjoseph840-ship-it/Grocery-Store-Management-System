import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
if (process.env.DATABASE_URL)
  throw new Error("For PostgreSQL use pg_dump; see docs/deployment.md.");
const target = resolve(process.argv[2] || "backups");
mkdirSync(target, { recursive: true });
const output = join(
  target,
  "canteen-" + new Date().toISOString().replaceAll(/[:.]/g, "-") + ".sqlite",
);
const db = new DatabaseSync(
  join(process.env.CANTEEN_DATA_DIR || "data", "canteen.sqlite"),
  { readOnly: true },
);
try {
  db.exec("VACUUM INTO '" + output.replaceAll("'", "''") + "'");
  console.log("Backup saved: " + output);
} finally {
  db.close();
}
