import { randomUUID } from "node:crypto";
import { renameSchema, similarSchema } from "@proofpage/shared";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { currentUser } from "../auth/session.ts";
import { config } from "../config.ts";
import { HttpError } from "../http/errors.ts";
import { limit } from "../http/limits.ts";
import { filePath, uploadDir } from "../storage.ts";
import {
  createDocument,
  deleteDocument,
  getDocument,
  getExtractedText,
  getFile,
  keepCurrent,
  listDocuments,
  renameDocument,
  replaceDocument,
  retry,
  settleSimilar,
} from "./service.ts";

export const documentRoutes = Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, _file, done) => done(null, randomUUID()),
  }),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 0 },
  defParamCharset: "utf8",
});

/** Control characters and path parts have no place in a name we show or send to the model. */
const cleanName = (name: string) =>
  (name.split(/[\\/]/).at(-1) ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 200) || "document.pdf";

documentRoutes.get("/", async (_req, res) => {
  res.json({ documents: await listDocuments(currentUser(res).id) });
});

documentRoutes.post("/", limit({ perMinute: 30 }), upload.single("file"), async (req, res) => {
  res.status(201).json({ document: await createDocument(currentUser(res).id, uploaded(req.file)) });
});

function uploaded(file: Express.Multer.File | undefined) {
  if (!file) throw new HttpError(400, "no_file", "Choose a PDF to upload.");
  return { tempPath: file.path, fileName: cleanName(file.originalname), size: file.size };
}

documentRoutes.post("/:id/versions", limit({ perMinute: 30 }), upload.single("file"), async (req, res) => {
  const id = String(req.params["id"]);
  res.status(201).json({ document: await replaceDocument(currentUser(res).id, id, uploaded(req.file)) });
});

documentRoutes.post("/:id/keep-current", async (req, res) => {
  res.json({ document: await keepCurrent(currentUser(res).id, req.params.id) });
});

documentRoutes.post("/:id/similar", async (req, res) => {
  const { isNewerVersion } = similarSchema.parse(req.body);
  res.json({ document: await settleSimilar(currentUser(res).id, req.params.id, isNewerVersion) });
});

documentRoutes.patch("/:id", async (req, res) => {
  const { title } = renameSchema.parse(req.body);
  res.json({ document: await renameDocument(currentUser(res).id, req.params.id, title) });
});

documentRoutes.delete("/:id", async (req, res) => {
  // 202: the document is gone from the app, and its file will follow as soon as the disk allows.
  res.status((await deleteDocument(currentUser(res).id, req.params.id)) ? 204 : 202).end();
});

documentRoutes.get("/:id", async (req, res) => {
  res.json({ document: await getDocument(currentUser(res).id, req.params.id) });
});

const pageRange = z
  .object({ from: z.coerce.number().int().min(1), to: z.coerce.number().int().min(1) })
  .refine((r) => r.to >= r.from && r.to - r.from < 20, "Ask for at most 20 pages at a time.");

documentRoutes.get("/:id/text", async (req, res) => {
  const pages = pageRange.parse(req.query);
  res.json({ chunks: await getExtractedText(currentUser(res).id, req.params.id, pages) });
});

documentRoutes.get("/:id/file", async (req, res) => {
  const { storageKey, fileName } = await getFile(
    currentUser(res).id,
    req.params.id,
    typeof req.query["version"] === "string" ? req.query["version"] : undefined,
  );
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  res.sendFile(filePath(storageKey), { cacheControl: false, lastModified: false, etag: false });
});

documentRoutes.post("/:id/retry", limit({ perMinute: 30 }), async (req, res) => {
  res.json({ document: await retry(currentUser(res).id, req.params.id) });
});
