"use client";

import type { AnswerView, Citation, ExchangeView } from "@proofpage/shared";
import { Info, RotateCcw } from "lucide-react";
import { Button } from "./ui";

export type OpenSource = Omit<Citation, "boxes"> & { boxes?: Citation["boxes"] };

const samePlace = (a: Citation, b: Citation) => a.versionId === b.versionId && a.page === b.page && a.quote === b.quote;

/** Everything here is plain text from the API. Nothing is rendered as HTML, links or images. */
export function Answer({
  exchange,
  open,
  onOpen,
  onAskAgain,
}: {
  exchange: ExchangeView;
  open: OpenSource | null;
  onOpen: (source: OpenSource) => void;
  onAskAgain: (question: string) => void;
}) {
  const { answer } = exchange;
  if (!answer) {
    return (
      <div className="rounded-xl border border-dashed border-line px-5 py-4 text-soft">
        <p>This answer used a document that was replaced or deleted, so it was removed.</p>
        <Button className="mt-3" onClick={() => onAskAgain(exchange.question)}>
          <RotateCcw className="size-4" aria-hidden /> Ask again
        </Button>
      </div>
    );
  }

  const citations: Citation[] = [];
  for (const c of answer.claims.flatMap((claim) => claim.citations)) {
    if (!citations.some((other) => samePlace(other, c))) citations.push(c);
  }
  const numberOf = (c: Citation) => citations.findIndex((other) => samePlace(other, c)) + 1;
  const isOpen = (c: Citation) => open !== null && open.versionId === c.versionId && open.page === c.page && open.quote === c.quote;

  return (
    <div className="rounded-xl border border-line bg-paper px-5 py-4">
      {answer.searchedFor && <p className="mb-3 text-sm text-soft">Searched for: {answer.searchedFor}</p>}
      <Lead status={answer.status} />

      {answer.claims.length > 0 && (
        <ul className={`space-y-2.5 ${answer.claims.length > 1 ? "list-disc pl-5 marker:text-faint" : ""}`}>
          {answer.claims.map((claim, i) => (
            <li key={i} className="leading-relaxed text-pretty">
              {claim.text}{" "}
              {claim.citations.map((c, k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => onOpen(c)}
                  aria-label={`Source ${numberOf(c)}: ${c.title}, page ${c.page}`}
                  className={`mr-1 inline-flex h-5 min-w-5 items-center justify-center rounded px-1 align-text-top text-xs font-semibold ${
                    isOpen(c) ? "bg-ink text-mark" : "bg-mark hover:brightness-95"
                  }`}
                >
                  {numberOf(c)}
                </button>
              ))}
              {claim.working && <span className="mt-1 block text-sm text-soft">Worked out: {claim.working}</span>}
            </li>
          ))}
        </ul>
      )}

      {answer.missing && <p className={`text-pretty text-soft ${answer.claims.length ? "mt-3" : "mt-1"}`}>{answer.missing}</p>}

      {citations.length > 0 && (
        <ol className="mt-4 space-y-1 border-t border-line pt-3 text-sm">
          {citations.map((c, i) => (
            <li key={i}>
              <SourceLine source={c} number={i + 1} onOpen={() => onOpen(c)} />
            </li>
          ))}
        </ol>
      )}

      {answer.related.length > 0 && (
        <div className="mt-4 border-t border-line pt-3 text-sm">
          <p className="text-soft">These passages may be related, but they don’t answer the question:</p>
          <ul className="mt-1 space-y-1">
            {answer.related.map((r, i) => (
              <li key={i}>
                <SourceLine source={r} onOpen={() => onOpen(r)} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <Notes answer={answer} />
    </div>
  );
}

function Lead({ status }: { status: AnswerView["status"] }) {
  const text = {
    answered: null,
    partial: null,
    conflict: "Your documents disagree on this. Both sides:",
    not_found: "I couldn’t find this in your documents.",
    not_a_question: "Ask me something about your documents, and I’ll show you where the answer is written.",
  }[status];
  return text && <p className="mb-2 font-medium">{text}</p>;
}

function SourceLine({ source, number, onOpen }: { source: OpenSource; number?: number; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full min-w-0 gap-2 rounded px-1 py-0.5 text-left hover:bg-desk">
      {number && <span className="shrink-0 font-medium">{number}</span>}
      <span className="shrink-0 text-soft">
        {source.title.length > 32 ? `${source.title.slice(0, 31)}…` : source.title}, page {source.page}
      </span>
      <span className="truncate font-doc text-faint">{source.quote}</span>
    </button>
  );
}

function Notes({ answer }: { answer: AnswerView }) {
  const notes = [
    answer.mayBeIncomplete,
    answer.notSearched.length > 0 && `Not searched: ${answer.notSearched.join("; ")}.`,
  ].filter(Boolean);
  if (notes.length === 0) return null;
  return (
    <div className="mt-4 flex gap-2 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div>{notes.map((note, i) => <p key={i}>{note}</p>)}</div>
    </div>
  );
}
