import { inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { log } from "../log.ts";
import { oldFiles, removeFile, removeUpload } from "../storage.ts";

/** Removes files that no row points at, left behind if the process died during an upload. */
export async function removeOrphans(): Promise<void> {
  const { stored, uploads } = await oldFiles();
  await Promise.all(uploads.map(removeUpload));
  if (stored.length === 0) return;
  const known = await db
    .select({ key: schema.documentVersions.storageKey })
    .from(schema.documentVersions)
    .where(inArray(schema.documentVersions.storageKey, stored));
  // Queued ones are removed by removeQueuedFiles, which also keeps count of the tries.
  const queued = await db.select({ key: schema.fileDeletions.storageKey }).from(schema.fileDeletions);
  const keep = new Set([...known, ...queued].map((k) => k.key));
  const orphans = stored.filter((key) => !keep.has(key));
  await Promise.all(orphans.map(removeFile));
  if (orphans.length) log.info({ count: orphans.length }, "removed files without a document");
}
