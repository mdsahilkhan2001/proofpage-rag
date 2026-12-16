import type { AnswerStep, AnswerView, Citation, Claim } from "@proofpage/shared";
import { ai } from "../ai/index.ts";
import { calculate, findQuote, locate, placeOf, unbackedNumbers } from "./check.ts";
import {
  ANSWER_SYSTEM,
  answerPrompt,
  answerSchema,
  type ClaimToVerify,
  type ModelAnswer,
  REWRITE_SYSTEM,
  rewritePrompt,
  rewriteSchema,
  VERIFY_SYSTEM,
  verifyPrompt,
  verifySchema,
} from "./prompts.ts";
import { collectEvidence, type Evidence, resolveScope, type Scope, type Source } from "./retrieve.ts";

export type History = { question: string; answer: string }[];
export type Answered = {
  answer: AnswerView;
  /** Every version the model saw text from. */
  versionIds: string[];
  /** Claims that were thrown out, with the reason. For the evaluation, never shown or logged. */
  rejected: string[];
};

const MAX_QUOTE = 1200;

/** Nothing this function returns was taken from the model without a check. */
export async function answerQuestion(
  input: { userId: string; question: string; documentIds: string[]; history: History },
  onStep: (step: AnswerStep) => void = () => undefined,
): Promise<Answered> {
  onStep("searching");
  const scope = await resolveScope(input.userId, input.documentIds);
  const question = await standalone(input.question, input.history);
  const evidence = await collectEvidence(input.userId, scope, question);

  let feedback: string | null = null;
  const allRejected: string[] = [];
  let result: { draft: ModelAnswer; claims: Claim[]; rejected: string[] } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    onStep("writing");
    const draft: ModelAnswer = await ai.generate({
      name: "answer",
      system: ANSWER_SYSTEM,
      user: answerPrompt(question, evidence.sources, scope.ready, feedback),
      schema: answerSchema,
    });
    onStep("checking");
    result = { draft, ...(await check(question, draft, evidence, scope)) };
    allRejected.push(...result.rejected);
    if (result.claims.length > 0 || result.rejected.length === 0) break;
    feedback = result.rejected.join("\n");
  }

  return {
    answer: toView(result!, input.question, question, evidence, scope),
    versionIds: [...new Set(evidence.sources.map((s) => s.versionId))],
    rejected: allRejected,
  };
}

/** Makes "and in 2022?" searchable. Costs a call, so only when there is a conversation to refer to. */
async function standalone(question: string, history: History): Promise<string> {
  if (history.length === 0) return question;
  const { question: rewritten } = await ai.generate({
    name: "rewrite",
    system: REWRITE_SYSTEM,
    user: rewritePrompt(history, question),
    schema: rewriteSchema,
  });
  return rewritten.trim().slice(0, 1000) || question;
}

type Checked = { claim: Claim; toVerify: ClaimToVerify };

async function check(
  question: string,
  draft: ModelAnswer,
  evidence: Evidence,
  scope: Scope,
): Promise<{ claims: Claim[]; rejected: string[] }> {
  if (draft.status === "not_found" || draft.status === "not_a_question") return { claims: [], rejected: [] };

  const rejected: string[] = [];
  const passed: Checked[] = [];
  for (const claim of draft.claims.slice(0, 20)) {
    const result = checkByCode(claim, evidence.sources, scope);
    if (typeof result === "string") rejected.push(`"${claim.text}": ${result}`);
    else passed.push(result);
  }
  if (passed.length === 0) return { claims: [], rejected };

  const { results } = await ai.generate({
    name: "verify",
    system: VERIFY_SYSTEM,
    user: verifyPrompt(question, passed.map((p) => p.toVerify)),
    schema: verifySchema,
  });
  const claims = passed.flatMap(({ claim }, i) => {
    // Exactly one verdict, and it must be yes. A claim the checker skipped isn't verified.
    const verdicts = results.filter((r) => r.claim === i + 1);
    if (verdicts.length === 1 && verdicts[0]!.supported) return [claim];
    rejected.push(`"${claim.text}": ${verdicts[0]?.reason ?? "it wasn't confirmed"}`);
    return [];
  });
  // One side of a contradiction alone would look like a settled answer.
  if (draft.status === "conflict" && claims.length < 2) return { claims: [], rejected };
  return { claims, rejected };
}

/** Returns the claim with its citations, or the reason it can't be shown. */
function checkByCode(claim: ModelAnswer["claims"][number], sources: Source[], scope: Scope): Checked | string {
  if (!claim.text.trim() || claim.support.length === 0) return "it has no source";
  const support: ClaimToVerify["support"] = [];
  const citations: Citation[] = [];
  for (const { source: id, quote } of claim.support) {
    const source = sources[Number(/^\[?S(\d+)\]?$/.exec(id.trim())?.[1]) - 1];
    if (!source) return `${id} is not one of the sources`;
    const range = quote.length <= MAX_QUOTE ? findQuote(source.text, quote) : null;
    if (!range) return `the quote "${quote.slice(0, 200)}" is not in ${id} word for word`;
    const document = scope.ready.find((d) => d.versionId === source.versionId)!;
    // From here on we use the text of the document, not the model's copy of it.
    const exact = source.text.slice(range.start, range.end);
    support.push({ source, title: document.title, quote: exact });
    citations.push({
      documentId: document.documentId,
      versionId: document.versionId,
      title: document.title,
      versionNumber: document.versionNumber,
      quote: exact,
      ...locate(source, range),
    });
  }

  const quotes = support.map((s) => s.quote);
  let text = claim.text.trim();
  let working: string | null = null;
  if (claim.calculation) {
    const unknown = claim.calculation.values.filter((v) => unbackedNumbers(v, quotes).length > 0);
    if (unknown.length) return `the calculation uses ${unknown.join(", ")}, which is not in the quotes`;
    const sum = calculate(claim.calculation);
    if (!sum || !text.includes("{result}")) return "the calculation can't be carried out";
    working = sum.working;
    text = text.replaceAll("{result}", sum.result);
  } else if (text.includes("{result}")) {
    return "it has {result} but no calculation";
  }

  // A section or table title counts, because that is where the year or unit is often written.
  const context = support.flatMap((s) => [s.quote, ...placeOf(s.source)]);
  const missing = unbackedNumbers(claim.text.replaceAll("{result}", ""), context);
  if (missing.length) return `${missing.join(", ")} is not in the quotes. Quote the words that contain it, or find the right passage`;

  return { claim: { text, citations, working }, toVerify: { text: claim.text, calculation: claim.calculation, support } };
}

function toView(
  { draft, claims, rejected }: { draft: ModelAnswer; claims: Claim[]; rejected: string[] },
  typed: string,
  question: string,
  evidence: Evidence,
  scope: Scope,
): AnswerView {
  const found = claims.length > 0;
  const status =
    draft.status === "not_a_question"
      ? "not_a_question"
      : !found
        ? "not_found"
        : draft.status === "conflict"
          ? "conflict"
          : draft.status === "partial" || rejected.length > 0
            ? "partial"
            : "answered";
  const readAll = evidence.sources.length === evidence.totalParts;
  return {
    status,
    claims,
    // The model's own words about what is missing are kept only when it names no numbers:
    // they have no source, so they must not bring in a fact.
    missing:
      status === "partial" && rejected.length > 0
        ? "Part of the answer was left out because it couldn't be proven from your documents."
        : (status === "partial" || status === "not_found") && draft.missing && unbackedNumbers(draft.missing, [question]).length === 0
          ? draft.missing.slice(0, 300)
          : null,
    searchedFor: question === typed ? null : question,
    related: status === "not_found" ? closest(evidence, scope) : [],
    notSearched: scope.notSearched,
    mayBeIncomplete:
      found && draft.asks_for_everything && !readAll
        ? `This may be incomplete: ${evidence.sources.length} of ${evidence.totalParts} parts of your documents were read for it.`
        : null,
  };
}

/** Shown under "not found" so people can judge for themselves. Only when a search ranked the passages. */
function closest(evidence: Evidence, scope: Scope): AnswerView["related"] {
  return evidence.best.slice(0, 3).map((s) => {
    const { documentId, versionId, title, versionNumber } = scope.ready.find((d) => d.versionId === s.versionId)!;
    return { documentId, versionId, title, versionNumber, page: s.pageStart, quote: `${s.text.slice(0, 220).trim()}…` };
  });
}
