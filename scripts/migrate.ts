import "dotenv/config";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import path from "node:path";
import { getDb, getPool } from "../db/client";

async function main() {
  const db = getDb();
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "db", "migrations") });
  console.log("Migrations applied.");
  await getPool().end();
}

main().catch((err) => {
  console.error("Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
