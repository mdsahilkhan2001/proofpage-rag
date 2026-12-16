import type { AnswerStep, ConversationSummary, ConversationView, ExchangeView, QuestionInput } from "@proofpage/shared";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { config } from "../config.ts";
import { db, schema } from "../db/index.ts";
import { HttpError, notFound } from "../http/errors.ts";
import { answerQuestion, type History } from "./answer.ts";

const { conversations, documents, documentVersions, exchanges, exchangeVersions } = schema;
const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function findConversation(userId: string, id: string) {
  if (!UUID.test(id)) throw notFound();
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
  if (!conversation) throw notFound();
  return conversation;
}

export async function ask(
  userId: string,
  input: QuestionInput,
  onStep: (step: AnswerStep) => void,
): Promise<{ conversationId: string; exchange: ExchangeView }> {
  const conversation = input.conversationId ? await findConversation(userId, input.conversationId) : null;
  await checkDailyLimits(userId);
  const history = conversation ? await loadHistory(conversation.id) : [];

  const { answer, versionIds } = await answerQuestion(
    { userId, question: input.question, documentIds: input.documentIds, history },
    onStep,
  );

  return db.transaction(async (tx) => {
    // Writing the answer took a while. Replacing and deleting lock the document as well, so they
    // come either before this check, and stop us, or after it, and then remove this answer.
    const current = await tx
      .select({ id: documentVersions.id })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.activeVersionId, documentVersions.id))
      .where(and(inArray(documentVersions.id, versionIds), eq(documents.userId, userId)))
      .for("share", { of: documents });
    if (current.length !== versionIds.length) {
      throw new HttpError(
        409,
        "documents_changed",
        "A document was replaced or deleted while this was being answered. Please ask again.",
      );
    }
    let conversationId = conversation?.id;
    if (conversationId) {
      const updated = await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(eq(conversations.id, conversationId))
        .returning({ id: conversations.id });
      if (updated.length === 0) throw notFound();
    } else {
      const title = input.question.length > 80 ? `${input.question.slice(0, 79).trimEnd()}…` : input.question;
      const [created] = await tx.insert(conversations).values({ userId, title }).returning({ id: conversations.id });
      conversationId = created!.id;
    }
    const [exchange] = await tx.insert(exchanges).values({ conversationId, question: input.question, answer }).returning();
    await tx.insert(exchangeVersions).values(versionIds.map((versionId) => ({ exchangeId: exchange!.id, versionId })));
    return { conversationId, exchange: toView(exchange!) };
  });
}

async function checkDailyLimits(userId: string): Promise<void> {
  const [used] = await db
    .select({
      mine: sql<number>`count(*) filter (where ${conversations.userId} = ${userId})::int`,
      all: sql<number>`count(*)::int`,
    })
    .from(exchanges)
    .innerJoin(conversations, eq(conversations.id, exchanges.conversationId))
    .where(gte(exchanges.createdAt, sql`now() - interval '1 day'`));
  if (used!.mine >= config.MAX_QUESTIONS_PER_USER_PER_DAY) {
    throw new HttpError(429, "daily_limit", "You have asked the most questions allowed in a day. Please come back tomorrow.");
  }
  if (used!.all >= config.MAX_QUESTIONS_PER_DAY) {
    throw new HttpError(429, "service_limit", "ProofPage has reached its limit for today. Please come back tomorrow.");
  }
}

/** The last few turns. A removed answer is null here, so an outdated fact can't come back this way. */
async function loadHistory(conversationId: string): Promise<History> {
  const rows = await db
    .select({ question: exchanges.question, answer: exchanges.answer })
    .from(exchanges)
    .where(eq(exchanges.conversationId, conversationId))
    .orderBy(desc(exchanges.createdAt))
    .limit(4);
  return rows
    .reverse()
    .map((r) => ({ question: r.question, answer: r.answer?.claims.map((c) => c.text).join(" ").slice(0, 800) ?? "" }));
}

export async function listConversations(userId: string): Promise<ConversationSummary[]> {
  const rows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt))
    .limit(100);
  return rows.map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt.toISOString() }));
}

export async function getConversation(userId: string, id: string): Promise<ConversationView> {
  const conversation = await findConversation(userId, id);
  const rows = await db
    .select()
    .from(exchanges)
    .where(eq(exchanges.conversationId, conversation.id))
    .orderBy(asc(exchanges.createdAt));
  return {
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updatedAt.toISOString(),
    exchanges: rows.map(toView),
  };
}

export async function deleteConversation(userId: string, id: string): Promise<void> {
  const conversation = await findConversation(userId, id);
  await db.delete(conversations).where(eq(conversations.id, conversation.id));
}

const toView = (e: typeof exchanges.$inferSelect): ExchangeView => ({
  id: e.id,
  question: e.question,
  answer: e.answer,
  createdAt: e.createdAt.toISOString(),
});
