import type { RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { config } from "../config.ts";
import { HttpError } from "./errors.ts";

/**
 * Counts per user when signed in, otherwise per address. Counters live in memory:
 * fine for one API process, and they need a shared store if there is ever more than one.
 */
export const limit = ({ perMinute }: { perMinute: number }): RequestHandler =>
  rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => config.NODE_ENV === "test",
    keyGenerator: (req, res) =>
      (res.locals["user"] as { id: string } | undefined)?.id ?? ipKeyGenerator(req.ip ?? ""),
    handler: (_req, _res, next) =>
      next(new HttpError(429, "too_many_requests", "That was a lot of tries. Please wait a minute.")),
  });

/** Blocks other websites from sending requests with the user's cookie. */
export const sameOriginOnly: RequestHandler = (req, _res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.headers.origin === config.appOrigin) return next();
  next(new HttpError(403, "wrong_origin", "This request didn't come from ProofPage."));
};
