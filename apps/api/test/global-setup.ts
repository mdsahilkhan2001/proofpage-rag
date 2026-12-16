import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

// A fresh database for every run, built by the same migrations as the real one.
export default async function setup(): Promise<void> {
  const server = process.env["TEST_DATABASE_SERVER"] ?? "postgres://proofpage:proofpage@localhost:5434";
  const admin = new Client({ connectionString: `${server}/postgres` });
  await admin.connect();
  await admin.query("drop database if exists proofpage_test with (force)");
  await admin.query("create database proofpage_test");
  await admin.end();

  const client = new Client({ connectionString: `${server}/proofpage_test` });
  await client.connect();
  await migrate(drizzle(client), { migrationsFolder: "migrations" });
  await client.end();
}
