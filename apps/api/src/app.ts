import type { AppConfigView } from "@proofpage/shared";
import { sql } from "drizzle-orm";
import express from "express";
import helmet from "helmet";
import { authRoutes } from "./auth/routes.ts";
import { requireUser } from "./auth/session.ts";
import { config } from "./config.ts";
import { db } from "./db/index.ts";
import { conversationRoutes, questionRoutes } from "./ask/routes.ts";
import { documentRoutes } from "./documents/routes.ts";
import { errorHandler, notFound } from "./http/errors.ts";
import { sameOriginOnly } from "./http/limits.ts";

export const app = express();

// The web app in front of us is the one proxy whose client address we trust.
app.set("trust proxy", 1);
app.use(helmet());
app.use((_req, res, next) => {
  // Private data must not stay in a browser or proxy cache after logout or deletion.
  res.set("Cache-Control", "no-store");
  next();
});

app.get("/api/health", async (_req, res) => {
  await db.execute(sql`select 1`);
  res.json({ ok: true });
});

app.use(sameOriginOnly);
app.use(express.json({ limit: "50kb" }));

app.get("/api/config", (_req, res) => {
  res.json({
    aiReady: config.aiReady,
    maxUploadMb: config.MAX_UPLOAD_MB,
    maxPdfPages: config.MAX_PDF_PAGES,
    maxDocuments: config.MAX_DOCUMENTS_PER_USER,
  } satisfies AppConfigView);
});

app.use("/api/auth", authRoutes);
app.use("/api/documents", requireUser, documentRoutes);
app.use("/api/questions", requireUser, questionRoutes);
app.use("/api/conversations", requireUser, conversationRoutes);

app.use((_req, _res, next) => next(notFound()));
app.use(errorHandler);
