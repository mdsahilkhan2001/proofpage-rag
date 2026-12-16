import { type AnswerEvent, questionSchema } from "@proofpage/shared";
import { Router } from "express";
import { AiBusyError, AiDailyLimitError, AiSetupError } from "../ai/index.ts";
import { currentUser } from "../auth/session.ts";
import { HttpError } from "../http/errors.ts";
import { limit } from "../http/limits.ts";
import { log } from "../log.ts";
import { ask, deleteConversation, getConversation, listConversations } from "./service.ts";

export const questionRoutes = Router();
export const conversationRoutes = Router();

questionRoutes.post("/", limit({ perMinute: 10 }), async (req, res) => {
  const input = questionSchema.parse(req.body);
  const send = (event: AnswerEvent) => void res.write(`${JSON.stringify(event)}\n`);
  // Steps are sent as they happen. The answer itself is sent once, after all checks.
  res.set({ "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
  // An empty line now and then, so that no proxy on the way takes the silence for a dead connection.
  const alive = setInterval(() => res.headersSent && res.write("\n"), 10_000);
  try {
    send(await ask(currentUser(res).id, input, (step) => send({ step })));
  } catch (err) {
    const problem = explain(err);
    // Before the first step nothing was sent yet, so a normal error response is still possible.
    if (!res.headersSent) throw problem;
    send({ error: { code: problem.code, message: problem.message } });
  } finally {
    clearInterval(alive);
  }
  res.end();
});

function explain(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  log.error({ err }, "question failed");
  if (err instanceof AiBusyError) {
    return new HttpError(503, "ai_busy", `The AI service is busy. Please try again in ${err.waitSeconds} seconds.`);
  }
  if (err instanceof AiDailyLimitError) {
    return new HttpError(503, "ai_daily_limit", "Today's limit of the AI service is used up. Please try again tomorrow.");
  }
  if (err instanceof AiSetupError) {
    return new HttpError(503, "ai_setup", "The AI service isn't set up correctly on this server.");
  }
  return new HttpError(502, "answer_failed", "We couldn't finish this answer. Please ask again.");
}

conversationRoutes.get("/", async (_req, res) => {
  res.json({ conversations: await listConversations(currentUser(res).id) });
});

conversationRoutes.get("/:id", async (req, res) => {
  res.json({ conversation: await getConversation(currentUser(res).id, req.params.id) });
});

conversationRoutes.delete("/:id", async (req, res) => {
  await deleteConversation(currentUser(res).id, req.params.id);
  res.status(204).end();
});
