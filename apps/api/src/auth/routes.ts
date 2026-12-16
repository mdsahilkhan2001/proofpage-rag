import { hash, verify } from "@node-rs/argon2";
import { deleteAccountSchema, loginSchema, registerSchema } from "@proofpage/shared";
import { eq } from "drizzle-orm";
import { Router } from "express";
import { db, schema } from "../db/index.ts";
import { deleteAccount } from "../documents/service.ts";
import { HttpError } from "../http/errors.ts";
import { limit } from "../http/limits.ts";
import { currentUser, endSession, requireUser, startSession } from "./session.ts";

export const authRoutes = Router();

// Checked when the email is unknown, so a wrong email takes as long as a wrong password.
const decoyHash = await hash("not-a-real-password");

authRoutes.post("/register", limit({ perMinute: 5 }), async (req, res) => {
  const { email, password } = registerSchema.parse(req.body);
  const [user] = await db
    .insert(schema.users)
    .values({ email, passwordHash: await hash(password) })
    .onConflictDoNothing()
    .returning({ id: schema.users.id, email: schema.users.email });
  // This does tell a visitor that an address is registered. Hiding it needs email
  // verification, which this version doesn't have. The rate limit keeps probing slow.
  if (!user) {
    throw new HttpError(409, "email_taken", "There is already an account with this email. Try logging in.");
  }
  await startSession(res, user.id);
  res.status(201).json({ user });
});

authRoutes.post("/login", limit({ perMinute: 10 }), async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  const ok = await verify(user?.passwordHash ?? decoyHash, password);
  if (!user || !ok) {
    throw new HttpError(401, "wrong_login", "The email or password is incorrect.");
  }
  await startSession(res, user.id);
  res.json({ user: { id: user.id, email: user.email } });
});

authRoutes.post("/logout", async (req, res) => {
  await endSession(req, res);
  res.status(204).end();
});

authRoutes.get("/me", requireUser, (_req, res) => {
  res.json({ user: currentUser(res) });
});

/** Asks for the password again: a forgotten open tab must not be enough to erase everything. */
authRoutes.delete("/me", requireUser, limit({ perMinute: 5 }), async (req, res) => {
  const { password } = deleteAccountSchema.parse(req.body);
  const { id } = currentUser(res);
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));
  if (!user || !(await verify(user.passwordHash, password))) {
    throw new HttpError(403, "wrong_password", "This password is incorrect.");
  }
  const clean = await deleteAccount(id);
  await endSession(req, res);
  res.status(clean ? 204 : 202).end();
});
