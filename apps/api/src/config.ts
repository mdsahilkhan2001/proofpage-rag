import path from "node:path";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.url().default("postgres://proofpage:proofpage@localhost:5434/proofpage"),
  STORAGE_DIR: z.string().default("../../storage"),
  APP_URL: z.url().default("http://localhost:3000"),
  AI_API_KEY: z.string().trim().default(""),
  /** Any service that speaks the OpenAI API: OpenAI itself, or Gemini through its compatible address. */
  AI_BASE_URL: z.url().default("https://api.openai.com/v1"),
  EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  /**
   * Writes the answers and checks them. Chosen with `npm run eval`, see README.
   * More than one, separated by commas: the next is used when the one before is busy.
   */
  ANSWER_MODEL: z
    .string()
    .default("gpt-6-luna")
    .transform((s) => s.split(",").map((m) => m.trim()).filter(Boolean)),
  /** "fake" is for automated tests only, see ai/index.ts. */
  AI_PROVIDER: z.enum(["real", "fake"]).default("real"),
  /** At most 50: the web app in front passes on no more than 60 MB, see next.config.ts. */
  MAX_UPLOAD_MB: z.coerce.number().positive().max(50).default(25),
  MAX_PDF_PAGES: z.coerce.number().int().positive().default(500),
  MAX_DOCUMENTS_PER_USER: z.coerce.number().int().positive().default(50),
  SESSION_DAYS: z.coerce.number().positive().default(7),
  // Every question costs money on the owner's account, so a public address needs both limits.
  MAX_QUESTIONS_PER_USER_PER_DAY: z.coerce.number().int().positive().default(100),
  MAX_QUESTIONS_PER_DAY: z.coerce.number().int().positive().default(1000),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(2),
});

const env = schema.parse(process.env);

if (env.AI_PROVIDER === "fake" && env.NODE_ENV !== "test") {
  throw new Error("AI_PROVIDER=fake is only allowed when NODE_ENV=test");
}

export const config = {
  ...env,
  STORAGE_DIR: path.resolve(env.STORAGE_DIR),
  appOrigin: new URL(env.APP_URL).origin,
  // From the address people actually use, not NODE_ENV: the Docker build runs in
  // production mode on http://localhost, where a Secure cookie can be dropped.
  secureCookies: new URL(env.APP_URL).protocol === "https:",
  maxUploadBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
  aiReady: env.AI_PROVIDER === "fake" || env.AI_API_KEY !== "",
};

/** Must match the vector column in db/schema.ts. */
export const EMBEDDING_DIMENSIONS = 1536;
