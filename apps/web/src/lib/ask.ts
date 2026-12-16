import type { AnswerEvent, AnswerStep, ApiError, ExchangeView, QuestionInput } from "@proofpage/shared";
import { RequestError } from "./api";

const interrupted = () => new RequestError(0, "offline", "The connection was interrupted. Please ask again.");
const toError = (status: number, { error }: ApiError) => new RequestError(status, error.code, error.message, error.fields);

/** Sends a question and reports each step until the checked answer arrives. */
export async function askQuestion(
  input: QuestionInput,
  onStep: (step: AnswerStep) => void,
): Promise<{ conversationId: string; exchange: ExchangeView }> {
  const res = await fetch("/api/questions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => {
    throw interrupted();
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw body?.error ? toError(res.status, body) : interrupted();
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read().catch(() => {
      throw interrupted();
    });
    if (done) throw interrupted();
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      if (!line) continue; // an empty line only says "still working"
      const event = JSON.parse(line) as AnswerEvent;
      if ("step" in event) onStep(event.step);
      else if ("error" in event) throw toError(200, event);
      else return event;
    }
  }
}
