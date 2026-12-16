import type { z } from "zod";
import { config, EMBEDDING_DIMENSIONS } from "../config.ts";
import { fakeAi } from "./fake.ts";
import { openAi } from "./openai.ts";

/** Everything this app asks of an AI provider. */
export interface Ai {
  /** One vector per text, in the same order. */
  embed(texts: string[]): Promise<number[][]>;
  /** Asks for an object of the given shape. The result has been checked against the schema. */
  generate<T extends z.ZodType>(request: AiRequest<T>): Promise<z.infer<T>>;
}

export type AiRequest<T extends z.ZodType> = {
  /** Names the kind of request, for logs and tests. */
  name: "rewrite" | "answer" | "verify";
  system: string;
  user: string;
  schema: T;
};

/** The model didn't follow the requested shape. */
export class AiFormatError extends Error {}

/** The key is missing, wrong or out of credit. Trying again without a person won't help. */
export class AiSetupError extends Error {}

/** The provider asks us to slow down. Nothing is broken: the same call works after the wait. */
export class AiBusyError extends Error {
  constructor(readonly waitSeconds: number) {
    super(`the AI provider asked to wait ${waitSeconds}s`);
  }
}

/** The account's allowance for the day is used up. */
export class AiDailyLimitError extends Error {}

const provider: Ai = config.AI_PROVIDER === "fake" ? fakeAi : openAi;

export const ai: Ai = {
  async embed(texts) {
    const vectors = await provider.embed(texts);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
      throw new AiSetupError(`embedding model doesn't return ${EMBEDDING_DIMENSIONS} numbers per text`);
    }
    return vectors;
  },
  generate: (request) => provider.generate(request),
};
