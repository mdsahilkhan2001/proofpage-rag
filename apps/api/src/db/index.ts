import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { config } from "../config.ts";
import { log } from "../log.ts";
import * as schema from "./schema.ts";

export const pool = new Pool({ connectionString: config.DATABASE_URL, max: 10 });
// Without a listener, an idle connection dropped by Postgres would crash the process.
pool.on("error", (err) => log.error({ err }, "idle database connection failed"));

export const db = drizzle(pool, { schema });
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export { schema };
