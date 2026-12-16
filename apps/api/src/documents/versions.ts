// Everything that makes a version active, retired or gone. Rules 2 and 6 in CLAUDE.md live here.
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../db/index.ts";
import { notFound } from "../http/errors.ts";
import { log } from "../log.ts";
import { removeFile } from "../storage.ts";

const { chunks, documents, documentVersions, exchanges, exchangeVersions, fileDeletions, jobs } = schema;
export type Document = typeof documents.$inferSelect;
export type Version = typeof documentVersions.$inferSelect;

/**
 * Locks documents before their versions change. The order is always jobs, then documents,
 * the same as in the worker (see whileClaimed), so the two can't block each other forever.
 */
export async function lockDocuments(tx: Tx, userId: string, ids: string[]): Promise<Document[]> {
  await tx
    .select({ id: jobs.id })
    .from(jobs)
    .innerJoin(documentVersions, eq(documentVersions.id, jobs.versionId))
    .where(inArray(documentVersions.documentId, ids))
    .orderBy(asc(jobs.id))
    .for("update", { of: jobs });
  const locked = await tx
    .select()
    .from(documents)
    .where(and(inArray(documents.id, ids), eq(documents.userId, userId)))
    .orderBy(asc(documents.id))
    .for("update");
  if (locked.length !== new Set(ids).size) throw notFound();
  return ids.map((id) => locked.find((d) => d.id === id)!);
}

export const versionsOf = (tx: Tx | typeof db, documentId: string): Promise<Version[]> =>
  tx.select().from(documentVersions).where(eq(documentVersions.documentId, documentId)).orderBy(desc(documentVersions.number));

/** Takes back every answer that was given any text of these versions. The question stays. */
async function removeAnswers(tx: Tx, versionIds: string[]): Promise<void> {
  await tx
    .update(exchanges)
    .set({ answer: null })
    .where(
      inArray(
        exchanges.id,
        tx.select({ id: exchangeVersions.exchangeId }).from(exchangeVersions).where(inArray(exchangeVersions.versionId, versionIds)),
      ),
    );
}

/** Files can't be part of a transaction. Writing them down here can, and then they are never forgotten. */
async function queueFiles(tx: Tx, versionIds: string[]): Promise<void> {
  const files = await tx
    .select({ storageKey: documentVersions.storageKey })
    .from(documentVersions)
    .where(and(inArray(documentVersions.id, versionIds), isNotNull(documentVersions.storageKey)));
  if (files.length) {
    await tx.insert(fileDeletions).values(files.map((f) => ({ storageKey: f.storageKey! }))).onConflictDoNothing();
  }
}

/** A replaced version: everything that came from the file goes. Its number and date stay. */
async function retire(tx: Tx, versionId: string): Promise<void> {
  await removeAnswers(tx, [versionId]);
  await queueFiles(tx, [versionId]);
  await tx.delete(chunks).where(eq(chunks.versionId, versionId));
  await tx
    .update(documentVersions)
    .set({ status: "superseded", storageKey: null, fileName: "", sha256: "", pageReport: [], stage: null })
    .where(eq(documentVersions.id, versionId));
}

/** Versions that never became active, or whose document is being deleted. Nothing of them stays. */
export async function discard(tx: Tx, versionIds: string[]): Promise<void> {
  if (versionIds.length === 0) return;
  await removeAnswers(tx, versionIds);
  await queueFiles(tx, versionIds);
  await tx.delete(documentVersions).where(inArray(documentVersions.id, versionIds));
}

/**
 * Makes the newest version the searchable one, if it is ready and nothing is left to decide.
 * The old version goes in the same transaction: there is no moment with two, or with none.
 */
export async function activateNewest(tx: Tx, documentId: string): Promise<void> {
  const [document] = await tx.select().from(documents).where(eq(documents.id, documentId)).for("update");
  if (!document || document.similarTo) return;
  const [newest] = await versionsOf(tx, documentId);
  if (!newest || newest.status !== "ready" || newest.id === document.activeVersionId) return;
  const old = document.activeVersionId;
  await tx.update(documents).set({ activeVersionId: newest.id }).where(eq(documents.id, documentId));
  if (old) await retire(tx, old);
}

export async function deleteDocuments(tx: Tx, userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await lockDocuments(tx, userId, ids);
  const versions = await tx
    .select({ id: documentVersions.id })
    .from(documentVersions)
    .where(inArray(documentVersions.documentId, ids));
  await discardAll(tx, ids, versions.map((v) => v.id));
  // Uploads that waited for "is this a newer version of ...?" have nothing to wait for now.
  const waiting = await tx
    .update(documents)
    .set({ similarTo: null })
    .where(inArray(documents.similarTo, ids))
    .returning({ id: documents.id });
  await tx.delete(documents).where(inArray(documents.id, ids));
  for (const { id } of waiting) await activateNewest(tx, id);
}

async function discardAll(tx: Tx, documentIds: string[], versionIds: string[]): Promise<void> {
  await tx.update(documents).set({ activeVersionId: null }).where(inArray(documents.id, documentIds));
  await discard(tx, versionIds);
}

/** Removes queued files from the disk. Returns false if one couldn't be removed yet. */
export async function removeQueuedFiles(): Promise<boolean> {
  const due = await db
    .select()
    .from(fileDeletions)
    .where(sql`${fileDeletions.runAfter} <= now()`)
    .limit(200);
  let clean = true;
  for (const { storageKey, attempts } of due) {
    try {
      await removeFile(storageKey);
      await db.delete(fileDeletions).where(eq(fileDeletions.storageKey, storageKey));
    } catch (err) {
      clean = false;
      log.error({ err, attempts }, "a file couldn't be removed, will try again");
      await db
        .update(fileDeletions)
        .set({ attempts: attempts + 1, runAfter: sql`now() + ${Math.min(3600, 30 * 2 ** attempts)} * interval '1 second'` })
        .where(eq(fileDeletions.storageKey, storageKey));
    }
  }
  return clean;
}
