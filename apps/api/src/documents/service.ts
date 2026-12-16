import type { DocumentVersionView, DocumentView, ExtractedChunkView } from "@proofpage/shared";
import { and, asc, count, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { config } from "../config.ts";
import { db, schema, type Tx } from "../db/index.ts";
import { HttpError, notFound } from "../http/errors.ts";
import { looksLikePdf, removeFile, removeUpload, sha256, storeUpload } from "../storage.ts";
import { describeFailure } from "./messages.ts";
import { similarByName } from "./similar.ts";
import {
  activateNewest,
  deleteDocuments,
  discard,
  type Document,
  lockDocuments,
  removeQueuedFiles,
  type Version,
  versionsOf,
} from "./versions.ts";

const { chunks, documents, documentVersions, jobs, users } = schema;

const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** The one way to load a document. Someone else's id gives the same answer as a made-up one. */
export async function findDocument(userId: string, id: string, tx: Tx | typeof db = db): Promise<Document> {
  if (!UUID.test(id)) throw notFound();
  const [document] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.userId, userId)));
  if (!document) throw notFound();
  return document;
}

async function latestVersion(documentId: string): Promise<Version> {
  const [version] = await versionsOf(db, documentId);
  if (!version) throw notFound();
  return version;
}

async function findVersion(documentId: string, versionId: string): Promise<Version> {
  if (!UUID.test(versionId)) throw notFound();
  const [version] = await db
    .select()
    .from(documentVersions)
    .where(and(eq(documentVersions.documentId, documentId), eq(documentVersions.id, versionId)));
  if (!version) throw notFound();
  return version;
}

export type Upload = { tempPath: string; fileName: string; size: number };

export async function createDocument(userId: string, upload: Upload): Promise<DocumentView> {
  const { storageKey, hash } = await acceptFile(upload);
  try {
    const id = await db.transaction(async (tx) => {
      // Holding the user row makes two uploads at once count correctly.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
      const [{ total } = { total: 0 }] = await tx
        .select({ total: count() })
        .from(documents)
        .where(eq(documents.userId, userId));
      if (total >= config.MAX_DOCUMENTS_PER_USER) {
        throw new HttpError(
          409,
          "too_many_documents",
          `You have reached the limit of ${config.MAX_DOCUMENTS_PER_USER} documents. Delete one to add another.`,
        );
      }
      const [same] = await tx
        .select({ title: documents.title })
        .from(documentVersions)
        .innerJoin(documents, eq(documents.id, documentVersions.documentId))
        .where(
          and(
            eq(documents.userId, userId),
            eq(documentVersions.sha256, hash),
            inArray(documentVersions.status, ["queued", "processing", "ready"]),
          ),
        );
      if (same) {
        throw new HttpError(409, "already_uploaded", `You already have this exact file as "${same.title}".`);
      }

      const title = upload.fileName.replace(/\.pdf$/i, "").trim() || "Untitled";
      const [document] = await tx
        .insert(documents)
        .values({ userId, title, similarTo: await similarByName(tx, userId, title) })
        .returning({ id: documents.id });
      const [version] = await tx
        .insert(documentVersions)
        .values({
          documentId: document!.id,
          number: 1,
          fileName: upload.fileName,
          fileSize: upload.size,
          sha256: hash,
          storageKey,
        })
        .returning({ id: documentVersions.id });
      await tx.insert(jobs).values({ versionId: version!.id });
      return document!.id;
    });
    return await getDocument(userId, id);
  } catch (err) {
    await removeFile(storageKey);
    throw err;
  }
}

/** Uploads a newer file for a document. Until it is read, questions about the document are paused. */
export async function replaceDocument(userId: string, id: string, upload: Upload): Promise<DocumentView> {
  // Checked first, so a stranger's id is refused before the file is stored.
  await findDocument(userId, id).catch(async (err: unknown) => {
    await removeUpload(upload.tempPath);
    throw err;
  });
  const { storageKey, hash } = await acceptFile(upload);
  try {
    await db.transaction(async (tx) => {
      const [document] = await lockDocuments(tx, userId, [id]);
      if (!document!.activeVersionId) {
        throw new HttpError(409, "not_ready", "This document has no finished version yet. Delete it and upload the new file instead.");
      }
      const versions = await versionsOf(tx, id);
      if (versions.some((v) => v.sha256 === hash)) {
        throw new HttpError(409, "same_file", "This is the same file as the one you already have.");
      }
      // Two replacements in a row: only the last one counts, whichever is read first.
      await discard(tx, versions.filter((v) => v.number > activeNumber(document!, versions)).map((v) => v.id));
      const [version] = await tx
        .insert(documentVersions)
        .values({ documentId: id, number: versions[0]!.number + 1, fileName: upload.fileName, fileSize: upload.size, sha256: hash, storageKey })
        .returning({ id: documentVersions.id });
      await tx.insert(jobs).values({ versionId: version!.id });
    });
  } catch (err) {
    await removeFile(storageKey);
    throw err;
  }
  await removeQueuedFiles();
  return getDocument(userId, id);
}

const activeNumber = (document: Document, versions: Version[]) =>
  versions.find((v) => v.id === document.activeVersionId)?.number ?? 0;

/** The new version can't be read and the user wants to go on with the old one. */
export async function keepCurrent(userId: string, id: string): Promise<DocumentView> {
  await findDocument(userId, id);
  await db.transaction(async (tx) => {
    const [document] = await lockDocuments(tx, userId, [id]);
    if (!document!.activeVersionId) throw new HttpError(409, "no_current", "There is no earlier version to go back to.");
    const versions = await versionsOf(tx, id);
    await discard(tx, versions.filter((v) => v.number > activeNumber(document!, versions)).map((v) => v.id));
  });
  await removeQueuedFiles();
  return getDocument(userId, id);
}

/** The answer to "Is this a newer version of ...?" Returns the document the file now belongs to. */
export async function settleSimilar(userId: string, id: string, isNewerVersion: boolean): Promise<DocumentView> {
  const { similarTo } = await findDocument(userId, id);
  if (!similarTo) throw new HttpError(409, "already_settled", "This has been decided already.");
  const target = await db.transaction(async (tx) => {
    const [upload, other] = await lockDocuments(tx, userId, [id, similarTo]);
    if (upload!.similarTo !== similarTo) throw new HttpError(409, "already_settled", "This has been decided already.");
    if (!isNewerVersion) {
      await tx.update(documents).set({ similarTo: null, keptSeparate: true }).where(eq(documents.id, id));
      await activateNewest(tx, id);
      return id;
    }
    // The file moves over with everything already read from it. Its own document disappears.
    const versions = await versionsOf(tx, other!.id);
    await discard(tx, versions.filter((v) => v.number > activeNumber(other!, versions)).map((v) => v.id));
    const [file] = await versionsOf(tx, id);
    await tx
      .update(documentVersions)
      .set({ documentId: other!.id, number: versions[0]!.number + 1 })
      .where(eq(documentVersions.id, file!.id));
    await tx.delete(documents).where(eq(documents.id, id));
    await activateNewest(tx, other!.id);
    return other!.id;
  });
  await removeQueuedFiles();
  return getDocument(userId, target);
}

export async function renameDocument(userId: string, id: string, title: string): Promise<DocumentView> {
  await findDocument(userId, id);
  await db.update(documents).set({ title }).where(and(eq(documents.id, id), eq(documents.userId, userId)));
  return getDocument(userId, id);
}

/** Returns whether the file is off the disk already. If not, the worker keeps trying. */
export async function deleteDocument(userId: string, id: string): Promise<boolean> {
  await findDocument(userId, id);
  await db.transaction((tx) => deleteDocuments(tx, userId, [id]));
  return removeQueuedFiles();
}

export async function deleteAccount(userId: string): Promise<boolean> {
  await db.transaction(async (tx) => {
    // No new uploads or answers while this runs: both need this row.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const mine = await tx.select({ id: documents.id }).from(documents).where(eq(documents.userId, userId));
    await deleteDocuments(tx, userId, mine.map((d) => d.id));
    await tx.delete(users).where(eq(users.id, userId));
  });
  return removeQueuedFiles();
}

async function acceptFile(upload: Upload): Promise<{ storageKey: string; hash: string }> {
  try {
    if (upload.size === 0) throw new HttpError(400, "empty_file", "This file is empty.");
    // The name and type sent by the browser prove nothing, so look at the file itself.
    if (!(await looksLikePdf(upload.tempPath))) {
      throw new HttpError(415, "not_a_pdf", "This isn't a PDF. Only PDF files can be uploaded for now.");
    }
    const hash = await sha256(upload.tempPath);
    return { hash, storageKey: await storeUpload(upload.tempPath) };
  } catch (err) {
    await removeUpload(upload.tempPath);
    throw err;
  }
}

export async function listDocuments(userId: string): Promise<DocumentView[]> {
  const rows = await db
    .select()
    .from(documents)
    .where(eq(documents.userId, userId))
    .orderBy(desc(documents.createdAt));
  if (rows.length === 0) return [];
  const versions = await db
    .select()
    .from(documentVersions)
    .where(inArray(documentVersions.documentId, rows.map((d) => d.id)))
    .orderBy(desc(documentVersions.number));
  return rows.map((d) => toView(d, versions.filter((v) => v.documentId === d.id), rows));
}

export async function getDocument(userId: string, id: string): Promise<DocumentView> {
  const document = await findDocument(userId, id);
  const others = document.similarTo ? [await findDocument(userId, document.similarTo)] : [];
  return toView(document, await versionsOf(db, document.id), others);
}

/** What was read from the given pages of the newest version. Available before it is searchable. */
export async function getExtractedText(
  userId: string,
  id: string,
  pages: { from: number; to: number },
): Promise<ExtractedChunkView[]> {
  const document = await findDocument(userId, id);
  const version = await latestVersion(document.id);
  return db
    .select({
      id: chunks.id,
      kind: chunks.kind,
      section: chunks.section,
      pageStart: chunks.pageStart,
      pageEnd: chunks.pageEnd,
      text: chunks.text,
    })
    .from(chunks)
    .where(
      and(
        eq(chunks.userId, userId),
        eq(chunks.versionId, version.id),
        lte(chunks.pageStart, pages.to),
        gte(chunks.pageEnd, pages.from),
      ),
    )
    .orderBy(asc(chunks.position));
}

export async function getFile(
  userId: string,
  id: string,
  versionId?: string,
): Promise<{ storageKey: string; fileName: string }> {
  const document = await findDocument(userId, id);
  const { storageKey, fileName } = versionId ? await findVersion(document.id, versionId) : await latestVersion(document.id);
  if (!storageKey) throw notFound();
  return { storageKey, fileName };
}

export async function retry(userId: string, id: string): Promise<DocumentView> {
  const document = await findDocument(userId, id);
  const version = await latestVersion(document.id);
  if (version.status !== "failed" || !describeFailure(version.errorCode)?.canRetry) {
    throw new HttpError(409, "cannot_retry", "This document can't be tried again. Please upload it again.");
  }
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(documentVersions)
      .set({ status: "queued", errorCode: null, progress: 0, stage: null })
      .where(and(eq(documentVersions.id, version.id), eq(documentVersions.status, "failed")))
      .returning({ id: documentVersions.id });
    if (updated.length) await tx.insert(jobs).values({ versionId: version.id }).onConflictDoNothing();
  });
  return getDocument(userId, id);
}

function toView(document: Document, versions: Version[], others: Document[]): DocumentView {
  const similar = others.find((o) => o.id === document.similarTo);
  const active = versions.find((v) => v.id === document.activeVersionId);
  return {
    id: document.id,
    title: document.title,
    activeVersion: active ? versionView(active) : null,
    latestVersion: versionView(versions[0]!),
    similarTo: similar ? { id: similar.id, title: similar.title } : null,
    createdAt: document.createdAt.toISOString(),
  };
}

const versionView = (v: Version): DocumentVersionView => ({
  id: v.id,
  number: v.number,
  fileName: v.fileName,
  fileSize: v.fileSize,
  status: v.status,
  progress: v.progress,
  stage: v.stage,
  error: v.status === "failed" ? describeFailure(v.errorCode) : null,
  pageCount: v.pageCount,
  pageWarnings: v.pageReport.filter((p) => p.quality !== "good" && p.quality !== "blank"),
  createdAt: v.createdAt.toISOString(),
});
