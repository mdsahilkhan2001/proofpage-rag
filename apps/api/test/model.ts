import type { AnswerEvent, AnswerView } from "@proofpage/shared";
import { vi } from "vitest";
import { ai, type AiRequest } from "../src/ai/index.ts";
import type { ModelAnswer } from "../src/ask/prompts.ts";
import type { TestUser } from "./helpers.ts";

type Prompt = { name: string; system: string; user: string };
export type Draft = Partial<ModelAnswer>;
/** Runs between writing and checking, for tests about things that happen meanwhile. */
export const during: { verify: () => Promise<unknown> } = { verify: () => Promise.resolve() };

/** Plays the model: gives the drafts one after the other and records what it was sent. */
export function model(drafts: Draft[], verdict: (claim: number) => boolean = () => true) {
  const prompts: Prompt[] = [];
  during.verify = () => Promise.resolve();
  vi.spyOn(ai, "generate").mockImplementation((async (request: AiRequest<never>) => {
    if (request.name === "verify") await during.verify();
    prompts.push({ name: request.name, system: request.system, user: request.user });
    if (request.name === "rewrite") return { question: "What is the notice period in the policy?" };
    if (request.name === "verify") {
      const count = request.user.match(/^CLAIM \d+/gm)!.length;
      return { results: Array.from({ length: count }, (_, i) => ({ claim: i + 1, supported: verdict(i + 1), reason: "wrong year" })) };
    }
    const draft = drafts.length > 1 ? drafts.shift()! : drafts[0]!;
    return { status: "answered", claims: [], missing: null, asks_for_everything: false, ...draft };
  }) as never);
  return prompts;
}
export const claim = (text: string, quote: string, source = "S1", calculation: ModelAnswer["claims"][number]["calculation"] = null) => ({
  text,
  support: [{ source, quote }],
  calculation,
});

export async function ask(user: TestUser, question: string, more: { documentIds?: string[]; conversationId?: string } = {}) {
  const res = await user.agent
    .post("/api/questions")
    .send({ question, conversationId: more.conversationId ?? null, documentIds: more.documentIds ?? [] })
    .buffer(true)
    .parse((r, done) => {
      let body = "";
      r.on("data", (d: Buffer) => (body += d.toString()));
      r.on("end", () => done(null, body));
    });
  const events = (res.body as string).trim().split("\n").map((l) => JSON.parse(l) as AnswerEvent);
  const last = events.at(-1)!;
  return {
    status: res.status,
    steps: events.flatMap((e) => ("step" in e ? [e.step] : [])),
    error: "error" in last ? last.error : null,
    conversationId: "conversationId" in last ? last.conversationId : "",
    answer: ("exchange" in last ? last.exchange.answer : null) as AnswerView,
  };
}
