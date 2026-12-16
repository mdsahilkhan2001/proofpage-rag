import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { ai, AiBusyError, AiDailyLimitError, AiSetupError } from "../ai/index.ts";
import { config } from "../config.ts";
import { db, schema } from "../db/index.ts";
import type { FailureCode } from "../documents/messages.ts";
import { similarByContent } from "../documents/similar.ts";
import { activateNewest, removeQueuedFiles } from "../documents/versions.ts";
import { log } from "../log.ts";
import { ExtractError } from "../pdf/extract.ts";
import { ExtractCrash, runExtract } from "../pdf/run-extract.ts";
import { filePath } from "../storage.ts";
import { type Claim, ClaimLost, finishJob, keepAlive, MAX_ATTEMPTS, retryLater, waitFor, whileClaimed } from "./jobs.ts";

const { chunks, documents, documentVersions } = schema;
const EMBED_BATCH = 64;

/** Runs one job from start to end. Safe to run again after a crash: finished steps are kept. */
export async function ingest(claim: Claim): Promise<void> {
  const stop = new AbortController();
  const heartbeat = setInterval(() => {
    keepAlive(claim).then(
      (held) => held || stop.abort(),
      () => undefined, // the database is away for a moment; the next beat tries again
    );
  }, 15_000);
  try {
    await run(claim, stop.signal);
  } catch (err) {
    if (err instanceof ClaimLost || stop.signal.aborted) {
      log.info({ version: claim.versionId }, "job dropped: document gone or taken over");
      return;
    }
    await handleFailure(claim, err);
  } finally {
    clearInterval(heartbeat);
  }
}

async function run(claim: Claim, signal: AbortSignal): Promise<void> {
  const version = await whileClaimed(claim, async (tx) => {
    const [row] = await tx
      .select({
        storageKey: documentVersions.storageKey,
        documentId: documentVersions.documentId,
        number: documentVersions.number,
        pageCount: documentVersions.pageCount,
        title: documents.title,
        userId: documents.userId,
      })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(eq(documentVersions.id, claim.versionId));
    await tx
      .update(documentVersions)
      .set({ status: "processing", errorCode: null })
      .where(eq(documentVersions.id, claim.versionId));
    return row!;
  });

  // pageCount is written together with the chunks, so it marks the reading step as done.
  if (version.pageCount === null) {
    let reported = 0;
    const result = await runExtract(filePath(version.storageKey!), {
      maxPages: config.MAX_PDF_PAGES,
      signal,
      onPage: (page, of) => {
        const percent = Math.floor((page / of) * 60);
        if (percent < reported + 5) return;
        reported = percent;
        showProgress(claim, "Reading", percent);
      },
    });
    await whileClaimed(claim, async (tx) => {
      await tx.delete(chunks).where(eq(chunks.versionId, claim.versionId));
      for (let i = 0; i < result.chunks.length; i += 100) {
        await tx.insert(chunks).values(
          result.chunks.slice(i, i + 100).map((c, k) => ({
            ...c,
            userId: version.userId,
            versionId: claim.versionId,
            position: i + k,
          })),
        );
      }
      await tx
        .update(documentVersions)
        .set({ pageCount: result.pageCount, pageReport: result.pages, stage: "Indexing", progress: 60 })
        .where(eq(documentVersions.id, claim.versionId));
    });
  }

  const waiting = await db
    .select({ id: chunks.id, section: chunks.section, text: chunks.text })
    .from(chunks)
    .where(and(eq(chunks.versionId, claim.versionId), isNull(chunks.embedding)))
    .orderBy(asc(chunks.position));
  const total = await db.$count(chunks, eq(chunks.versionId, claim.versionId));
  for (let i = 0; i < waiting.length; i += EMBED_BATCH) {
    if (signal.aborted) throw new ClaimLost();
    const batch = waiting.slice(i, i + EMBED_BATCH);
    // The title and section say what a bare table row is about.
    const vectors = await ai.embed(batch.map((c) => [version.title, c.section, c.text].filter(Boolean).join("\n")));
    await whileClaimed(claim, async (tx) => {
      const values = sql.join(
        batch.map((c, k) => sql`(${c.id}::uuid, ${JSON.stringify(vectors[k])}::vector)`),
        sql`, `,
      );
      await tx.execute(sql`update chunks set embedding = v.embedding from (values ${values}) as v(id, embedding) where chunks.id = v.id`);
      await tx
        .update(documentVersions)
        .set({ stage: "Indexing", progress: 60 + Math.floor(((total - waiting.length + i + batch.length) / total) * 39) })
        .where(eq(documentVersions.id, claim.versionId));
    });
  }

  const lookalike = version.number === 1 ? await similarByContent(version.userId, version.documentId, claim.versionId) : null;
  await whileClaimed(claim, async (tx) => {
    const [file] = await tx
      .update(documentVersions)
      .set({ status: "ready", stage: null, progress: 100, readyAt: new Date() })
      .where(eq(documentVersions.id, claim.versionId))
      // Read again: the user may have moved this file to another document in the meantime.
      .returning({ documentId: documentVersions.documentId });
    if (lookalike) {
      await tx
        .update(documents)
        .set({ similarTo: lookalike })
        .where(
          and(
            eq(documents.id, file!.documentId),
            eq(documents.id, version.documentId),
            isNull(documents.similarTo),
            eq(documents.keptSeparate, false),
            // It may have been deleted a moment ago.
            sql`exists (select 1 from documents other where other.id = ${lookalike})`,
          ),
        );
    }
    // Switches to this version and retires the old one, together or not at all.
    await activateNewest(tx, file!.documentId);
    await finishJob(tx, claim);
  });
  await removeQueuedFiles();
  log.info({ version: claim.versionId }, "document ready");
}

function showProgress(claim: Claim, stage: string, progress: number): void {
  // Only for the screen. A lost update doesn't matter, and the next write checks the claim.
  db.update(documentVersions)
    .set({ stage, progress })
    .where(and(eq(documentVersions.id, claim.versionId), eq(documentVersions.status, "processing")))
    .catch(() => undefined);
}

async function handleFailure(claim: Claim, err: unknown): Promise<void> {
  if (err instanceof AiBusyError) {
    log.info({ version: claim.versionId, wait: err.waitSeconds }, "waiting for the AI provider");
    await ignoreLostClaim(whileClaimed(claim, (tx) => waitFor(tx, claim, err.waitSeconds)));
    return;
  }
  const final: FailureCode | null =
    err instanceof ExtractError
      ? err.problem
      : err instanceof AiSetupError
        ? "ai_setup"
        : err instanceof AiDailyLimitError
          ? "ai_daily_limit"
        : claim.attempt >= MAX_ATTEMPTS
          ? err instanceof ExtractCrash
            ? "too_heavy"
            : "temporary"
          : null;
  if (!(err instanceof ExtractError)) log.warn({ err, version: claim.versionId, attempt: claim.attempt }, "job failed");
  await ignoreLostClaim(
    whileClaimed(claim, async (tx) => {
      if (final === null) {
        await retryLater(tx, claim);
        return;
      }
      await tx
        .update(documentVersions)
        .set({ status: "failed", errorCode: final, stage: null })
        .where(eq(documentVersions.id, claim.versionId));
      await finishJob(tx, claim);
    }),
  );
}

const ignoreLostClaim = (work: Promise<unknown>) =>
  work.catch((err: unknown) => {
    if (!(err instanceof ClaimLost)) throw err;
  });
