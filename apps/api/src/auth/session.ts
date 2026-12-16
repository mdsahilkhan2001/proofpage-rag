import { createHash, randomBytes } from "node:crypto";
import type { User } from "@proofpage/shared";
import { and, eq, gt, lt } from "drizzle-orm";
import type { CookieOptions, Request, RequestHandler, Response } from "express";
import { config } from "../config.ts";
import { db, schema } from "../db/index.ts";
import { HttpError } from "../http/errors.ts";

const COOKIE = "proofpage_session";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: config.secureCookies,
  sameSite: "lax",
  path: "/",
};

function readToken(req: Request): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=", 2);
    if (name === COOKIE && value) return value;
  }
  return null;
}

export async function startSession(res: Response, userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const maxAge = config.SESSION_DAYS * 24 * 60 * 60 * 1000;
  await db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, new Date()));
  await db
    .insert(schema.sessions)
    .values({ tokenHash: hash(token), userId, expiresAt: new Date(Date.now() + maxAge) });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge });
}

export async function endSession(req: Request, res: Response): Promise<void> {
  const token = readToken(req);
  if (token) await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hash(token)));
  res.clearCookie(COOKIE, cookieOptions);
}

/** Every private route runs behind this. It is the only place a user id comes from. */
export const requireUser: RequestHandler = async (req, res, next) => {
  const token = readToken(req);
  const [user] = token
    ? await db
        .select({ id: schema.users.id, email: schema.users.email })
        .from(schema.sessions)
        .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
        .where(
          and(eq(schema.sessions.tokenHash, hash(token)), gt(schema.sessions.expiresAt, new Date())),
        )
    : [];
  if (!user) throw new HttpError(401, "not_signed_in", "Please log in to continue.");
  res.locals["user"] = user;
  next();
};

export const currentUser = (res: Response): User => res.locals["user"] as User;
