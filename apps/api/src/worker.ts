import { setTimeout as sleep } from "node:timers/promises";
import { config } from "./config.ts";
import { pool } from "./db/index.ts";
import { removeQueuedFiles } from "./documents/versions.ts";
import { removeOrphans } from "./ingest/cleanup.ts";
import { ingest } from "./ingest/ingest.ts";
import { claimJob } from "./ingest/jobs.ts";
import { log } from "./log.ts";

let stopping = false;
const idle = new AbortController();

async function loop(): Promise<void> {
  while (!stopping) {
    try {
      const claim = await claimJob();
      if (claim) await ingest(claim);
      else await sleep(1000, undefined, { signal: idle.signal });
    } catch (err) {
      if (stopping) return;
      // Most likely the database is restarting. Jobs are safe in their table.
      log.error({ err }, "worker loop error");
      await sleep(3000);
    }
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopping = true;
    idle.abort();
    // A long job is cut off here. Its lock runs out and it continues after the restart.
    setTimeout(() => process.exit(0), 15_000).unref();
  });
}

const cleanup = () => removeOrphans().catch((err: unknown) => log.error({ err }, "cleanup failed"));
void cleanup();
setInterval(() => void cleanup(), 60 * 60_000).unref();
// Files whose rows are gone already but that the disk wouldn't let go of.
setInterval(() => void removeQueuedFiles().catch((err: unknown) => log.error({ err }, "file removal failed")), 30_000).unref();

log.info({ concurrency: config.WORKER_CONCURRENCY }, "worker started");
await Promise.all(Array.from({ length: config.WORKER_CONCURRENCY }, loop));
await pool.end();
