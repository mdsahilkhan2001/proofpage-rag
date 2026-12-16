import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

const server = process.env["TEST_DATABASE_SERVER"] ?? "postgres://proofpage:proofpage@localhost:5434";

export default defineConfig({
  test: {
    globalSetup: "./test/global-setup.ts",
    // One database, so files that write to it take turns.
    fileParallelism: false,
    testTimeout: 30_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: `${server}/proofpage_test`,
      STORAGE_DIR: path.join(os.tmpdir(), "proofpage-test"),
      APP_URL: "http://localhost:3000",
      AI_PROVIDER: "fake",
      MAX_UPLOAD_MB: "2",
      MAX_PDF_PAGES: "20",
      MAX_DOCUMENTS_PER_USER: "5",
    },
  },
});
