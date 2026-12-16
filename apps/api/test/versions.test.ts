import { readdir } from "node:fs/promises";
import path from "node:path";
import type { ConversationView, DocumentView } from "@proofpage/shared";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config.ts";
import { db, pool, schema } from "../src/db/index.ts";
import { nameCore } from "../src/documents/similar.ts";
import { ingest } from "../src/ingest/ingest.ts";
import { claimJob } from "../src/ingest/jobs.ts";
import { load, newUser, runJobs, type TestUser, upload } from "./helpers.ts";
import { ask, claim, during, model } from "./model.ts";
import { makePdf, scannedPdf, text } from "./pdfs.ts";

afterAll(() => pool.end());
afterEach(() => vi.restoreAllMocks());

const body = ["The holiday allowance is 25 days for every full year of work.", "Requests are sent to the manager two weeks before the first day.", "Unused days can be taken until the end of March of the next year."];
const policy = (days: number) => makePdf(text(`The notice period of this agreement is ${days} days.`, ...body));
const says = (days: number) => [{ claims: [claim(`The notice period is ${days} days.`, `notice period of this agreement is ${days} days`)] }];

async function replace(user: TestUser, id: string, pdf: Buffer, status = 201) {
  const res = await user.agent.post(`/api/documents/${id}/versions`).attach("file", pdf, "new.pdf").expect(status);
  return (res.body as { document: DocumentView }).document;
}
async function conversation(user: TestUser, id: string) {
  return ((await user.agent.get(`/api/conversations/${id}`).expect(200)).body as { conversation: ConversationView }).conversation;
}
const files = () => readdir(path.join(config.STORAGE_DIR, "files"));
/** Everything in the database and on disk that still belongs to these versions. */
async function remains(versionIds: string[], keys: string[]) {
  const here = await files();
  return {
    versions: await db.$count(schema.documentVersions, inArray(schema.documentVersions.id, versionIds)),
    chunks: await db.$count(schema.chunks, inArray(schema.chunks.versionId, versionIds)),
    jobs: await db.$count(schema.jobs, inArray(schema.jobs.versionId, versionIds)),
    files: keys.filter((k) => here.includes(k)).length,
  };
}
const nothing = { versions: 0, chunks: 0, jobs: 0, files: 0 };
async function keysOf(documentId: string) {
  const rows = await db.select().from(schema.documentVersions).where(eq(schema.documentVersions.documentId, documentId));
  return { ids: rows.map((r) => r.id), keys: rows.flatMap((r) => (r.storageKey ? [r.storageKey] : [])) };
}

async function ready(days = 30, name = "Policy.pdf") {
  const user = await newUser();
  const doc = await upload(user, await policy(days), name);
  await runJobs();
  return { user, doc };
}

describe("rule 2: replacing a document", () => {
  it("answers from the new version only, and takes the old answer back", async () => {
    const { user, doc } = await ready(30);
    model(says(30));
    const before = await ask(user, "What is the notice period?");
    expect(before.answer.claims[0]!.text).toContain("30 days");
    const old = await keysOf(doc.id);

    await replace(user, doc.id, await policy(60));
    await runJobs();

    const now = await load(user, doc.id);
    expect(now).toMatchObject({ title: "Policy", activeVersion: { number: 2, status: "ready" }, latestVersion: { number: 2 } });
    const prompts = model(says(60));
    const after = await ask(user, "What is the notice period?");
    expect(after.answer.claims[0]).toMatchObject({ citations: [{ versionNumber: 2 }] });
    expect(JSON.stringify(prompts)).not.toContain("30 days");

    const kept = await conversation(user, before.conversationId);
    expect(kept.exchanges).toMatchObject([{ question: "What is the notice period?", answer: null }]);
    expect(await remains(old.ids, old.keys)).toEqual({ ...nothing, versions: 1 });
    const [row] = await db.select().from(schema.documentVersions).where(eq(schema.documentVersions.id, old.ids[0]!));
    expect(row).toMatchObject({ status: "superseded", number: 1, fileName: "", sha256: "", storageKey: null });
  });

  it("pauses the document while the new version is being read", async () => {
    const { user, doc } = await ready(30);
    await replace(user, doc.id, await policy(60));
    model(says(30));
    const { error } = await ask(user, "What is the notice period?");
    expect(error).toMatchObject({ code: "nothing_to_search" });
    expect(error!.message).toContain("paused while its new version is being read");
  });

  it("lets the user go back when the new file can't be read", async () => {
    const { user, doc } = await ready(30);
    await replace(user, doc.id, await scannedPdf());
    await runJobs();
    expect(await load(user, doc.id)).toMatchObject({ activeVersion: { number: 1 }, latestVersion: { number: 2, status: "failed" } });
    model(says(30));
    expect((await ask(user, "What is the notice period?")).error!.message).toContain("couldn't be read");

    const failed = await keysOf(doc.id);
    await user.agent.post(`/api/documents/${doc.id}/keep-current`).expect(200);
    expect((await ask(user, "What is the notice period?")).answer.claims).toHaveLength(1);
    expect((await load(user, doc.id)).latestVersion.number).toBe(1);
    expect((await remains(failed.ids, failed.keys)).files).toBe(1); // only version 1 is left
  });

  it("keeps the last of two replacements, whichever is read first", async () => {
    const { user, doc } = await ready(30);
    await replace(user, doc.id, await policy(45));
    const slow = (await claimJob())!; // a worker is busy with the 45-day file
    await replace(user, doc.id, await policy(60));
    await runJobs();
    await ingest(slow); // and finishes last
    const now = await load(user, doc.id);
    expect(now.activeVersion!.id).toBe(now.latestVersion.id);
    const { rows } = await db.execute<{ text: string }>(sql`select text from chunks where user_id = ${user.id}`);
    expect(rows.map((r) => r.text).join()).toContain("60 days");
    expect(rows.map((r) => r.text).join()).not.toContain("45 days");
  });

  it("drops an answer when the document is replaced while it is written", async () => {
    const { user, doc } = await ready(30);
    model(says(30));
    during.verify = async () => {
      await replace(user, doc.id, await policy(60));
      await runJobs();
    };
    expect((await ask(user, "What is the notice period?")).error?.code).toBe("documents_changed");
  });

  it("refuses the same file again, and other people's documents", async () => {
    const user = await newUser();
    const file = await policy(30);
    const doc = await upload(user, file);
    await runJobs();
    await replace(user, doc.id, file, 409);
    const stranger = await newUser();
    const before = await files();
    await replace(stranger, doc.id, await policy(60), 404);
    await stranger.agent.post(`/api/documents/${doc.id}/keep-current`).expect(404);
    await stranger.agent.patch(`/api/documents/${doc.id}`).send({ title: "Mine" }).expect(404);
    await stranger.agent.post(`/api/documents/${doc.id}/similar`).send({ isNewerVersion: true }).expect(404);
    await stranger.agent.delete(`/api/documents/${doc.id}`).expect(404);
    expect(await files()).toEqual(before);
  });
});

describe("a newer version uploaded as a new file", () => {
  it("is noticed by its name and waits for an answer", async () => {
    const { user, doc } = await ready(30, "HR Policy.pdf");
    const second = await upload(user, await policy(60), "HR_Policy_v2 (final).pdf");
    expect(second.similarTo).toEqual({ id: doc.id, title: "HR Policy" });
    await runJobs();
    expect((await load(user, second.id)).activeVersion).toBeNull();

    const prompts = model(says(30));
    const { answer } = await ask(user, "What is the notice period?", { documentIds: [doc.id] });
    expect(JSON.stringify(prompts)).not.toContain("60 days");
    expect(answer.notSearched.join()).toContain('"HR_Policy_v2 (final)" may be a newer version of "HR Policy"');

    const res = await user.agent.post(`/api/documents/${second.id}/similar`).send({ isNewerVersion: true }).expect(200);
    expect((res.body as { document: DocumentView }).document).toMatchObject({ id: doc.id, title: "HR Policy", activeVersion: { number: 2 } });
    await user.agent.get(`/api/documents/${second.id}`).expect(404);
    model(says(60));
    expect((await ask(user, "What is the notice period?")).answer.claims[0]!.text).toContain("60");
  });

  it("is noticed by its text when the name is different", async () => {
    const { user, doc } = await ready(30, "Policy.pdf");
    const second = await upload(user, await policy(60), "scan 0042 from legal.pdf");
    expect(second.similarTo).toBeNull();
    await runJobs();
    expect(await load(user, second.id)).toMatchObject({ activeVersion: null, similarTo: { id: doc.id } });

    await user.agent.post(`/api/documents/${second.id}/similar`).send({ isNewerVersion: false }).expect(200);
    expect(await load(user, second.id)).toMatchObject({ activeVersion: { number: 1 }, similarTo: null });
    expect((await load(user, doc.id)).activeVersion).not.toBeNull();
  });

  it("can be settled while the file is still being read", async () => {
    const { user, doc } = await ready(30, "HR Policy.pdf");
    const second = await upload(user, await policy(60), "HR Policy 2.pdf");
    const running = (await claimJob())!;
    await user.agent.post(`/api/documents/${second.id}/similar`).send({ isNewerVersion: true }).expect(200);
    await ingest(running);
    expect((await load(user, doc.id)).activeVersion).toMatchObject({ number: 2, status: "ready" });
  });

  it("becomes searchable by itself when the older document is deleted", async () => {
    const { user, doc } = await ready(30, "HR Policy.pdf");
    const second = await upload(user, await policy(60), "HR Policy 2.pdf");
    await runJobs();
    await user.agent.delete(`/api/documents/${doc.id}`).expect(204);
    expect(await load(user, second.id)).toMatchObject({ activeVersion: { number: 1 }, similarTo: null });
  });

  it("isn't suspected without a reason", async () => {
    const { user } = await ready(30, "Policy.pdf");
    const other = await upload(user, await makePdf(text("The warranty for the coffee machine covers two years.", "Please keep the receipt in a safe place for that time.", "Cleaning tablets can be ordered from the web shop.")), "Coffee.pdf");
    await runJobs();
    expect(await load(user, other.id)).toMatchObject({ similarTo: null, activeVersion: { status: "ready" } });
    const stranger = await newUser();
    expect((await upload(stranger, await policy(60), "Policy.pdf")).similarTo).toBeNull();
    expect(nameCore("HR_Policy v2 (final) 2024-05-01")).toBe(nameCore("hr policy"));
    expect(nameCore("HR Policy")).not.toBe(nameCore("Travel Policy"));
  });
});

describe("rule 6: deleted means gone", () => {
  it("removes the file, the text and the answers of all versions", async () => {
    const { user, doc } = await ready(30);
    const first = await keysOf(doc.id);
    await replace(user, doc.id, await policy(60));
    await runJobs();
    model(says(60));
    const asked = await ask(user, "What is the notice period?");
    const second = await keysOf(doc.id);
    expect(second.keys).toHaveLength(1);

    await user.agent.delete(`/api/documents/${doc.id}`).expect(204);
    expect(await remains(second.ids, [...first.keys, ...second.keys])).toEqual(nothing);
    expect((await conversation(user, asked.conversationId)).exchanges[0]!.answer).toBeNull();
    await user.agent.get(`/api/documents/${doc.id}`).expect(404);
    await user.agent.get(`/api/documents/${doc.id}/file?version=${second.ids[1]}`).expect(404);
    await user.agent.delete(`/api/documents/${doc.id}`).expect(404);
    // No trace of the text anywhere in the database, in any table.
    const { rows } = await db.execute<{ n: number }>(sql`
      select ((select count(*) from chunks where user_id = ${user.id} and text like '%60 days%')
        + (select count(*) from exchanges e join conversations c on c.id = e.conversation_id where c.user_id = ${user.id} and e.answer::text like '%60%'))::int as n`);
    expect(rows[0]!.n).toBe(0);
  });

  it("also takes back an answer that used the document without citing it", async () => {
    const { user, doc } = await ready(30);
    const other = await upload(user, await makePdf(text("The warranty for the coffee machine covers two years.")), "Coffee.pdf");
    await runJobs();
    const prompts = model(says(30));
    const asked = await ask(user, "What is the notice period?");
    expect(prompts[0]!.user).toContain("coffee machine");
    expect(asked.answer.claims[0]!.citations.map((c) => c.documentId)).toEqual([doc.id]);
    await user.agent.delete(`/api/documents/${other.id}`).expect(204);
    expect((await conversation(user, asked.conversationId)).exchanges[0]!.answer).toBeNull();
  });

  it("works while the document is being read, and nothing comes back", async () => {
    const user = await newUser();
    const doc = await upload(user, await policy(30));
    const { ids, keys } = await keysOf(doc.id);
    const running = (await claimJob())!;
    const work = ingest(running);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await user.agent.delete(`/api/documents/${doc.id}`).expect(204);
    await work;
    expect(await remains(ids, keys)).toEqual(nothing);
  });

  it("survives two deletes at the same moment", async () => {
    const { user, doc } = await ready(30);
    const results = await Promise.all([1, 2].map(() => user.agent.delete(`/api/documents/${doc.id}`)));
    expect(results.map((r) => r.status).sort()).toEqual([204, 404]);
  });

  it("erases everything with the account, after asking for the password", async () => {
    const { user, doc } = await ready(30);
    model(says(30));
    await ask(user, "What is the notice period?");
    const { ids, keys } = await keysOf(doc.id);
    await user.agent.delete("/api/auth/me").send({ password: "wrong one" }).expect(403);
    await load(user, doc.id);
    await user.agent.delete("/api/auth/me").send({ password: "correct horse" }).expect(204);
    expect(await remains(ids, keys)).toEqual(nothing);
    const { rows } = await db.execute<{ n: number }>(sql`
      select ((select count(*) from users where id = ${user.id}) + (select count(*) from sessions where user_id = ${user.id})
        + (select count(*) from conversations where user_id = ${user.id}) + (select count(*) from documents where user_id = ${user.id}))::int as n`);
    expect(rows[0]!.n).toBe(0);
    await user.agent.get("/api/auth/me").expect(401);
  });
});

it("renames a document", async () => {
  const { user, doc } = await ready(30);
  await user.agent.patch(`/api/documents/${doc.id}`).send({ title: "  Contract with Acme " }).expect(200);
  expect((await load(user, doc.id)).title).toBe("Contract with Acme");
  await user.agent.patch(`/api/documents/${doc.id}`).send({ title: " " }).expect(400);
});
