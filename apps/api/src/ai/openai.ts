import OpenAI from "openai";
import { z } from "zod";
import { config, EMBEDDING_DIMENSIONS } from "../config.ts";
import { type Ai, AiBusyError, AiDailyLimitError, AiFormatError, AiSetupError } from "./index.ts";

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!config.AI_API_KEY) throw new AiSetupError("AI_API_KEY is not set");
  client ??= new OpenAI({ apiKey: config.AI_API_KEY, baseURL: config.AI_BASE_URL, timeout: 60_000, maxRetries: 2 });
  return client;
}

/** OpenAI sends the wait as a header, Gemini writes it into the message. */
function waitTime(err: InstanceType<typeof OpenAI.RateLimitError>): number {
  const header = Number(err.headers?.get("retry-after"));
  const written = Number(/retry in ([\d.]+)s/i.exec(err.message)?.[1]);
  return Math.min(300, Math.ceil(header || written || 30) + 1);
}

async function call<T>(run: (client: OpenAI) => Promise<T>): Promise<T> {
  try {
    return await run(getClient());
  } catch (err) {
    if (
      err instanceof OpenAI.AuthenticationError ||
      err instanceof OpenAI.PermissionDeniedError ||
      // Gemini answers 400 for a wrong key. A model name that doesn't exist is also ours to fix.
      (err instanceof OpenAI.BadRequestError && /api key/i.test(err.message)) ||
      err instanceof OpenAI.NotFoundError
    ) {
      throw new AiSetupError("the AI provider refused the key or the model name");
    }
    if (err instanceof OpenAI.RateLimitError && err.code === "insufficient_quota") {
      throw new AiSetupError("the AI account has no credit left");
    }
    if (err instanceof OpenAI.RateLimitError) {
      if (/per\s?day/i.test(err.message)) throw new AiDailyLimitError();
      throw new AiBusyError(waitTime(err));
    }
    // Overloaded or not answering: nothing is wrong on our side, and it passes.
    if (err instanceof OpenAI.InternalServerError || err instanceof OpenAI.APIConnectionError) throw new AiBusyError(30);
    throw err;
  }
}

/** Goes to the next model only when one is busy. Any other problem would be the same there. */
async function firstAvailable<T>(models: string[], run: (model: string) => Promise<T>): Promise<T> {
  let busy: unknown = new AiSetupError("ANSWER_MODEL is empty");
  for (const model of models) {
    try {
      return await run(model);
    } catch (err) {
      if (!(err instanceof AiBusyError)) throw err;
      busy = err;
    }
  }
  throw busy;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const openAi: Ai = {
  async embed(texts) {
    const { data } = await call((c) =>
      c.embeddings.create({ model: config.EMBEDDING_MODEL, input: texts, dimensions: EMBEDDING_DIMENSIONS }),
    );
    return data.toSorted((a, b) => a.index - b.index).map((d) => d.embedding);
  },

  async generate({ name, system, user, schema }) {
    const jsonSchema = z.toJSONSchema(schema);
    delete jsonSchema.$schema; // not every provider accepts it
    const ask = (model: string) =>
      call((c) =>
        c.chat.completions.create(
          {
            model,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            response_format: { type: "json_schema", json_schema: { name, schema: jsonSchema, strict: true } },
          },
          { timeout: 45_000, maxRetries: 1 }, // somebody is waiting for this one
        ),
      );
    // The shape is requested from the provider and still checked here. One more try, then stop.
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = (await firstAvailable(config.ANSWER_MODEL, ask)).choices[0]?.message.content ?? "";
      const parsed = schema.safeParse(parseJson(text));
      if (parsed.success) return parsed.data;
    }
    throw new AiFormatError(`the model's "${name}" reply didn't have the requested shape`);
  },
};
