import { randomUUID } from "node:crypto";
import type { DocumentView } from "@proofpage/shared";
import request from "supertest";
import { app } from "../src/app.ts";
import { ingest } from "../src/ingest/ingest.ts";
import { claimJob } from "../src/ingest/jobs.ts";

const ORIGIN = "http://localhost:3000";

/** A signed-in browser. */
export async function newUser() {
  const agent = request.agent(app).set("Origin", ORIGIN);
  const email = `${randomUUID()}@example.com`;
  const res = await agent.post("/api/auth/register").send({ email, password: "correct horse" }).expect(201);
  return { agent, email, id: (res.body as { user: { id: string } }).user.id };
}
export type TestUser = Awaited<ReturnType<typeof newUser>>;

export async function upload(user: TestUser, pdf: Buffer, name = "policy.pdf"): Promise<DocumentView> {
  const res = await user.agent.post("/api/documents").attach("file", pdf, name).expect(201);
  return (res.body as { document: DocumentView }).document;
}

/** Runs every waiting job, as the worker would. */
export async function runJobs(): Promise<void> {
  for (let claim = await claimJob(); claim; claim = await claimJob()) await ingest(claim);
}

export async function load(user: TestUser, id: string): Promise<DocumentView> {
  const res = await user.agent.get(`/api/documents/${id}`).expect(200);
  return (res.body as { document: DocumentView }).document;
}
