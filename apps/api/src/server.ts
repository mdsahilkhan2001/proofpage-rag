import { app } from "./app.ts";
import { config } from "./config.ts";
import { pool } from "./db/index.ts";
import { log } from "./log.ts";

const server = app.listen(config.PORT, () => log.info({ port: config.PORT }, "api listening"));

if (!config.aiReady) {
  log.warn("AI_API_KEY is not set: documents can be uploaded and read, but not indexed or asked about");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => void pool.end().then(() => process.exit(0)));
    // Open keep-alive connections would hold the server up.
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
