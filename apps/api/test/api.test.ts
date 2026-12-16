import { readdir } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ai, AiBusyError } from "../src/ai/index.ts";
import { app } from "../src/app.ts";
import { config } from "../src/config.ts";
import { db, pool, schema } from "../src/db/index.ts";
import { ingest } from "../src/ingest/ingest.ts";
import { claimJob, ClaimLost, whileClaimed } from "../src/ingest/jobs.ts";
import { load, newUser, runJobs, upload } from "./helpers.ts";
import { makePdf, scannedPdf, text } from "./pdfs.ts";

afterAll(() => pool.end());

const policy = () => makePdf(text("1. Notice", "The notice period is 30 days."));
const chunkCount = (versionId: string) => db.$count(schema.chunks, eq(schema.chunks.versionId, versionId));
const storedFiles = () => readdir(path.join(config.STORAGE_DIR, "files"));

describe("accounts", () => {
  it("signs up, logs out and logs in again", async () => {
    const { agent, email } = await newUser();
    await agent.get("/api/auth/me").expect(200);
    await agent.post("/api/auth/logout").expect(204);
    await agent.get("/api/auth/me").expect(401);
    await agent.post("/api/auth/login").send({ email: email.toUpperCase(), password: "correct horse" }).expect(200);
    await agent.get("/api/auth/me").expect(200);
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const { agent, email } = await newUser();
    const wrong = await agent.post("/api/auth/login").send({ email, password: "nope nope" }).expect(401);
    const unknown = await agent.post("/api/auth/login").send({ email: "nobody@example.com", password: "nope nope" }).expect(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("keeps the login token out of the database and away from scripts", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .set("Origin", config.appOrigin)
      .send({ email: "cookie@example.com", password: "correct horse" });
    const cookie = res.headers["set-cookie"]![0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const token = /proofpage_session=([^;]+)/.exec(cookie)![1]!;
    expect(await db.$count(schema.sessions, eq(schema.sessions.tokenHash, token))).toBe(0);
  });

  it("refuses requests from other websites", async () => {
    const { agent } = await newUser();
    await agent.post("/api/auth/logout").set("Origin", "https://evil.example").expect(403);
    await agent.get("/api/auth/me").expect(200);
  });

  it("asks for a login on every document route", async () => {
    for (const path of ["/api/documents", "/api/documents/x", "/api/documents/x/file", "/api/documents/x/text"]) {
      await request(app).get(path).expect(401);
    }
  });
});

describe("rule 1: ownership", () => {
  it("hides everything of one user from another, even for the same file", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const pdf = await policy();
    const docA = await upload(a, pdf);
    const docB = await upload(b, pdf);
    await runJobs();

    for (const path of ["", "/text?from=1&to=1", "/file"]) {
      await a.agent.get(`/api/documents/${docA.id}${path}`).expect(200);
      await b.agent.get(`/api/documents/${docA.id}${path}`).expect(404);
    }
    await b.agent.post(`/api/documents/${docA.id}/retry`).expect(404);
    const list = await b.agent.get("/api/documents").expect(200);
    expect((list.body as { documents: { id: string }[] }).documents.map((d) => d.id)).toEqual([docB.id]);
  });

  it("answers a made-up id exactly like someone else's id", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const doc = await upload(a, await policy());
    const foreign = await b.agent.get(`/api/documents/${doc.id}`).expect(404);
    const invented = await b.agent.get("/api/documents/00000000-0000-4000-8000-000000000000").expect(404);
    const nonsense = await b.agent.get("/api/documents/nonsense").expect(404);
    expect(foreign.body).toEqual(invented.body);
    expect(foreign.body).toEqual(nonsense.body);
  });
});

describe("uploads", () => {
  it("reads a document and makes it searchable", async () => {
    const user = await newUser();
    const doc = await upload(user, await policy(), "HR Policy.pdf");
    expect(doc).toMatchObject({ title: "HR Policy", activeVersion: null, latestVersion: { status: "queued", number: 1 } });
    await runJobs();
    const ready = await load(user, doc.id);
    expect(ready.activeVersion).toMatchObject({ status: "ready", pageCount: 1, progress: 100, pageWarnings: [] });
    const res = await user.agent.get(`/api/documents/${doc.id}/text?from=1&to=1`).expect(200);
    expect(JSON.stringify(res.body)).toContain("The notice period is 30 days.");
    const missing = await db.$count(schema.chunks, sql`version_id = ${ready.activeVersion!.id} and embedding is null`);
    expect(missing).toBe(0);
  });

  it("refuses files that aren't PDFs, whatever they are called", async () => {
    const { agent } = await newUser();
    const before = await storedFiles();
    await agent.post("/api/documents").attach("file", Buffer.from("MZ not a pdf"), { filename: "a.pdf", contentType: "application/pdf" }).expect(415);
    await agent.post("/api/documents").attach("file", Buffer.alloc(0), "empty.pdf").expect(400);
    await agent.post("/api/documents").attach("file", Buffer.alloc(3 * 1024 * 1024), "big.pdf").expect(413);
    await agent.post("/api/documents").expect(400);
    expect(await storedFiles()).toEqual(before);
    expect(await readdir(path.join(config.STORAGE_DIR, "incoming"))).toEqual([]);
  });

  it("notices the same file twice, and keeps to the document limit", async () => {
    const user = await newUser();
    const pdf = await policy();
    await upload(user, pdf);
    await user.agent.post("/api/documents").attach("file", pdf, "other name.pdf").expect(409);
    const more = await Promise.all(Array.from({ length: 7 }, (_, i) => makePdf(text(`Document number ${i} with its own text.`))));
    const results = await Promise.all(more.map((m, i) => user.agent.post("/api/documents").attach("file", m, `${i}.pdf`)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(4);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
  });

  it("never uses the uploaded name as a path", async () => {
    const user = await newUser();
    const doc = await upload(user, await policy(), "../../../etc/passwd.pdf");
    expect(doc.title).toBe("passwd");
    expect((await storedFiles()).every((f) => /^[0-9a-f-]{36}\.pdf$/.test(f))).toBe(true);
  });

  it("explains a failure in words the user can act on", async () => {
    const user = await newUser();
    const scan = await upload(user, await scannedPdf(), "scan.pdf");
    await runJobs();
    const failed = await load(user, scan.id);
    expect(failed.activeVersion).toBeNull();
    expect(failed.latestVersion).toMatchObject({ status: "failed", error: { code: "scanned", canRetry: false } });
    await user.agent.post(`/api/documents/${scan.id}/retry`).expect(409);
  });
});

describe("jobs", () => {
  it("finishes after a worker died, without duplicates", async () => {
    const user = await newUser();
    const doc = await upload(user, await policy());
    const versionId = doc.latestVersion.id;
    const dead = (await claimJob())!;
    expect(dead.versionId).toBe(versionId);
    expect(await claimJob()).toBeNull(); // held by the first worker

    await db.execute(sql`update jobs set locked_until = now() - interval '1 second'`);
    await runJobs();
    const chunks = await chunkCount(versionId);
    expect((await load(user, doc.id)).activeVersion?.id).toBe(versionId);

    // The first worker wakes up again. It must not be able to write anything.
    await expect(whileClaimed(dead, (tx) => tx.delete(schema.chunks))).rejects.toThrow(ClaimLost);
    await ingest(dead);
    expect(await chunkCount(versionId)).toBe(chunks);
  });

  it("waits when the AI service is busy, without giving up", async () => {
    const user = await newUser();
    const doc = await upload(user, await policy());
    const embed = vi.spyOn(ai, "embed").mockRejectedValue(new AiBusyError(20));
    for (let i = 0; i < 6; i++) {
      await runJobs();
      await db.execute(sql`update jobs set run_after = now()`);
    }
    expect((await load(user, doc.id)).latestVersion.status).toBe("processing");
    embed.mockRestore();
    await runJobs();
    expect((await load(user, doc.id)).activeVersion?.status).toBe("ready");
  });

  it("can't bring back a document that was deleted while it was being read", async () => {
    const user = await newUser();
    const doc = await upload(user, await policy());
    const claim = (await claimJob())!;
    await db.delete(schema.documents).where(eq(schema.documents.id, doc.id));
    await ingest(claim);
    expect(await chunkCount(doc.latestVersion.id)).toBe(0);
    await user.agent.get(`/api/documents/${doc.id}`).expect(404);
  });

  it("can't point a document at another document's version", async () => {
    const user = await newUser();
    const first = await upload(user, await policy());
    const second = await upload(user, await makePdf(text("A different document with different text.")));
    await runJobs();
    await expect(
      db.update(schema.documents).set({ activeVersionId: second.latestVersion.id }).where(eq(schema.documents.id, first.id)),
    ).rejects.toThrow();
  });
});
