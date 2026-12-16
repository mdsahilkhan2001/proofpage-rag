import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./db/index.ts";
import { log } from "./log.ts";

// Runs as its own step before the API and worker start.
await migrate(db, { migrationsFolder: "migrations" });
await pool.end();
log.info("database is up to date");
