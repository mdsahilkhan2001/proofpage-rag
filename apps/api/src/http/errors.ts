import type { ApiError } from "@proofpage/shared";
import type { ErrorRequestHandler } from "express";
import { MulterError } from "multer";
import { ZodError } from "zod";
import { config } from "../config.ts";
import { log } from "../log.ts";

/** An error the user should see. The message says what to do next. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

// Used for "doesn't exist" and for "belongs to someone else", so the two look the same.
export const notFound = () => new HttpError(404, "not_found", "We couldn't find that.");

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  const send = (status: number, error: ApiError["error"]) =>
    void res.status(status).json({ error } satisfies ApiError);

  if (err instanceof HttpError) return send(err.status, { code: err.code, message: err.message });
  if (err instanceof ZodError) {
    const fields = Object.fromEntries(
      err.issues.map((i) => [i.path.join("."), i.message] as const).reverse(),
    );
    return send(400, {
      code: "invalid_input",
      message: err.issues[0]?.message ?? "Please check your input.",
      fields,
    });
  }
  if (err instanceof MulterError) {
    return err.code === "LIMIT_FILE_SIZE"
      ? send(413, {
          code: "file_too_large",
          message: `This file is larger than ${config.MAX_UPLOAD_MB} MB. Try splitting it into smaller PDFs.`,
        })
      : send(400, { code: "invalid_upload", message: "Please upload one PDF file at a time." });
  }
  // The browser closed the connection in the middle of an upload. Nobody is listening.
  if (req.destroyed && !res.headersSent) return res.destroy();
  // Errors from the JSON body parser.
  if (err instanceof Error && "status" in err && typeof err.status === "number" && err.status < 500) {
    return send(err.status, { code: "invalid_request", message: "That request couldn't be read." });
  }

  // The address holds ids only, never a file name or a question.
  log.error({ err, path: req.path, method: req.method }, "request failed");
  return send(500, {
    code: "server_error",
    message: "Something went wrong on our side. Please try again.",
  });
};
