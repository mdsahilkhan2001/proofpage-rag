import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../db/index.ts";

const { jobs } = schema;

// The queue is a table, so a job and the document it belongs to live and die together.
// Deleting a document deletes its job in the same transaction, and nothing is left running.

const LOCK_SECONDS = 60;
export const MAX_ATTEMPTS = 4;

/** Proof that this run holds the job. A new run gets a new lockId, so an old one can't write. */
export type Claim = { versionId: string; lockId: string; attempt: number };

/** The document was deleted, or another worker took the job over. The run must stop quietly. */
export class ClaimLost extends Error {}

export async function claimJob(): Promise<Claim | null> {
  const lockId = randomUUID();
  const { rows } = await db.execute<{ version_id: string; attempts: number }>(sql`
    update jobs set
      attempts = attempts + 1,
      locked_by = ${lockId},
      locked_until = now() + ${LOCK_SECONDS} * interval '1 second'
    where id = (
      select id from jobs
      where run_after <= now() and (locked_until is null or locked_until < now())
      order by run_after, id
      limit 1
      for update skip locked
    )
    returning version_id, attempts`);
  const row = rows[0];
  return row ? { versionId: row.version_id, lockId, attempt: row.attempts } : null;
}

export async function keepAlive(claim: Claim): Promise<boolean> {
  const { rowCount } = await db.execute(sql`
    update jobs set locked_until = now() + ${LOCK_SECONDS} * interval '1 second'
    where version_id = ${claim.versionId} and locked_by = ${claim.lockId}`);
  return rowCount === 1;
}

/**
 * Every write a job makes goes through here. The job row is locked first, so a delete
 * either happens before (and the write is refused) or after (and removes what was written).
 */
export function whileClaimed<T>(claim: Claim, write: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const held = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.versionId, claim.versionId), eq(jobs.lockedBy, claim.lockId)))
      .for("update");
    if (held.length === 0) throw new ClaimLost();
    return write(tx);
  });
}

export const finishJob = (tx: Tx, claim: Claim) => tx.delete(jobs).where(eq(jobs.versionId, claim.versionId));

/** Waiting for the AI provider isn't a failure, so the attempt is given back. */
export const waitFor = (tx: Tx, claim: Claim, seconds: number) =>
  tx
    .update(jobs)
    .set({
      attempts: sql`attempts - 1`,
      lockedBy: null,
      lockedUntil: null,
      runAfter: sql`now() + ${seconds} * interval '1 second'`,
    })
    .where(eq(jobs.versionId, claim.versionId));

export const retryLater = (tx: Tx, claim: Claim) =>
  tx
    .update(jobs)
    .set({
      lockedBy: null,
      lockedUntil: null,
      runAfter: sql`now() + ${5 * 3 ** (claim.attempt - 1)} * interval '1 second'`,
    })
    .where(eq(jobs.versionId, claim.versionId));
