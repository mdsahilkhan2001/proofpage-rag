"use client";

import type { AnswerStep, ConversationSummary, ConversationView, DocumentView, ExchangeView } from "@proofpage/shared";
import { ArrowUp, MessageSquarePlus, Trash2 } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { askQuestion } from "@/lib/ask";
import { Answer, type OpenSource } from "./answer";
import { SourcePanel } from "./source-panel";
import { Button, buttonClass, Notice } from "./ui";

const stepText: Record<AnswerStep, string> = {
  searching: "Searching your documents…",
  writing: "Writing an answer…",
  checking: "Checking every statement against the source…",
};

export function Chat() {
  const { data: docs } = useSWR<{ documents: DocumentView[] }, Error>("/documents", api, {
    refreshInterval: (d) => (d?.documents.some((x) => !x.activeVersion && !x.latestVersion.error) ? 3000 : 0),
  });
  const list = useSWR<{ conversations: ConversationSummary[] }, Error>("/conversations", api);

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [exchanges, setExchanges] = useState<ExchangeView[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<{ question: string; step: AnswerStep } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [source, setSource] = useState<OpenSource | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const closeSource = useCallback(() => setSource(null), []);

  const ready = docs?.documents.filter((d) => d.activeVersion) ?? [];

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [exchanges.length, pending, problem]);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || pending) return;
    setDraft("");
    setProblem(null);
    setPending({ question: text, step: "searching" });
    try {
      const result = await askQuestion({ question: text, conversationId, documentIds: selected }, (step) =>
        setPending({ question: text, step }),
      );
      setConversationId(result.conversationId);
      setExchanges((old) => [...old, result.exchange]);
      const first = result.exchange.answer?.claims[0]?.citations[0];
      // On a wide screen the proof appears by itself. On a phone it would cover the answer.
      if (first && window.matchMedia("(min-width: 64rem)").matches) setSource(first);
      void list.mutate();
    } catch (err) {
      setProblem(errorMessage(err));
      setDraft(text); // nothing typed is ever lost
    } finally {
      setPending(null);
    }
  }

  function startNew() {
    setConversationId(null);
    setExchanges([]);
    setSource(null);
    setProblem(null);
  }

  async function open(id: string) {
    startNew();
    try {
      const { conversation } = await api<{ conversation: ConversationView }>(`/conversations/${id}`);
      setConversationId(conversation.id);
      setExchanges(conversation.exchanges);
    } catch (err) {
      setProblem(errorMessage(err));
    }
  }

  async function remove(id: string) {
    try {
      await api(`/conversations/${id}`, { method: "DELETE" });
      if (id === conversationId) startNew();
    } catch (err) {
      setProblem(errorMessage(err));
    }
    void list.mutate();
  }

  const empty = exchanges.length === 0 && !pending;
  return (
    <div className="flex h-[calc(100dvh-3.5rem-1px)] overflow-hidden">
      <nav aria-label="Earlier questions" className="hidden w-60 shrink-0 flex-col border-r border-line md:flex">
        <div className="p-3">
          <Button className="w-full" onClick={startNew} disabled={pending !== null}>
            <MessageSquarePlus className="size-4" aria-hidden /> New question
          </Button>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {list.data?.conversations.map((c) => (
            <li key={c.id} className={`group flex items-center rounded-lg ${c.id === conversationId ? "bg-line/70" : "hover:bg-line/40"}`}>
              <button
                type="button"
                disabled={pending !== null}
                onClick={() => void open(c.id)}
                className="min-w-0 flex-1 truncate px-2.5 py-2 text-left text-sm"
              >
                {c.title}
              </button>
              <button
                type="button"
                aria-label={`Delete “${c.title}”`}
                onClick={() => void remove(c.id)}
                className="p-2 text-faint opacity-0 group-hover:opacity-100 hover:text-bad focus-visible:opacity-100"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-2xl px-4 py-6" aria-live="polite">
            {empty && <Welcome documents={docs?.documents} readyCount={ready.length} />}
            {exchanges.map((e) => (
              <section key={e.id} className="mb-8">
                <h2 className="mb-3 text-lg font-medium text-pretty">{e.question}</h2>
                <Answer exchange={e} open={source} onOpen={setSource} onAskAgain={(q) => void ask(q)} />
              </section>
            ))}
            {pending && (
              <section className="mb-8">
                <h2 className="mb-3 text-lg font-medium text-pretty">{pending.question}</h2>
                <p className="flex items-center gap-3 text-soft">
                  <span className="size-2 animate-pulse rounded-full bg-ink" aria-hidden />
                  {stepText[pending.step]}
                </p>
              </section>
            )}
            {problem && <Notice tone="bad">{problem}</Notice>}
            <div ref={end} />
          </div>
        </div>

        <form
          className="border-t border-line bg-paper px-4 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(draft);
          }}
        >
          <div className="mx-auto max-w-2xl">
            <div className="flex items-end gap-2 rounded-xl border border-line bg-paper p-1.5 focus-within:border-ink">
              <label htmlFor="question" className="sr-only">
                Your question
              </label>
              <textarea
                id="question"
                rows={1}
                value={draft}
                maxLength={1000}
                disabled={ready.length === 0}
                placeholder={ready.length ? "Type your question here" : "Upload a document first"}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e: KeyboardEvent) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void ask(draft);
                  }
                }}
                className="field-sizing-content max-h-40 min-h-9 flex-1 resize-none px-2.5 py-1.5 text-base outline-none"
              />
              <Button type="submit" look="primary" disabled={!draft.trim() || pending !== null} aria-label="Ask" className="px-2.5">
                <ArrowUp className="size-4" aria-hidden />
              </Button>
            </div>
            <div className="mt-2 flex items-center justify-between gap-3">
              <Scope documents={ready} selected={selected} onChange={setSelected} />
              {exchanges.length > 0 && (
                <button type="button" onClick={startNew} className="text-sm text-soft hover:text-ink md:hidden">
                  New question
                </button>
              )}
            </div>
          </div>
        </form>
      </main>

      {source && <SourcePanel source={source} onClose={closeSource} />}
    </div>
  );
}

function Welcome({ documents, readyCount }: { documents: DocumentView[] | undefined; readyCount: number }) {
  if (!documents) return <div className="h-24 animate-pulse rounded-xl bg-line/60" aria-label="Loading" />;
  if (readyCount === 0) {
    return (
      <div className="py-16 text-center">
        <h1 className="text-xl font-semibold">{documents.length ? "Your documents are being read" : "Start with a document"}</h1>
        <p className="mx-auto mt-2 max-w-sm text-pretty text-soft">
          {documents.length
            ? "You can ask questions as soon as one of them is ready."
            : "Upload a PDF, then ask about it in your own words."}
        </p>
        <Link href="/documents" className={`${buttonClass("primary")} mt-5`}>
          Go to documents
        </Link>
      </div>
    );
  }
  return (
    <div className="py-12">
      <h1 className="text-2xl font-semibold tracking-tight">What do you want to know?</h1>
      <p className="mt-2 max-w-lg text-pretty text-soft">
        Ask about your documents in your own words. Every statement links to the line it came from. If the answer isn’t
        in them, I’ll say so.
      </p>
    </div>
  );
}

function Scope({
  documents,
  selected,
  onChange,
}: {
  documents: DocumentView[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  if (documents.length < 2) return <p className="truncate text-sm text-soft">{documents[0] && `Searching ${documents[0].title}`}</p>;
  const label =
    selected.length === 0
      ? `Searching all ${documents.length} documents`
      : selected.length === 1
        ? `Searching ${documents.find((d) => d.id === selected[0])?.title ?? "1 document"}`
        : `Searching ${selected.length} documents`;
  return (
    <details className="relative min-w-0 text-sm">
      <summary className="cursor-pointer truncate text-soft hover:text-ink">{label}</summary>
      <div className="absolute bottom-7 left-0 z-10 max-h-64 w-72 overflow-y-auto rounded-lg border border-line bg-paper p-2 shadow-md">
        <label className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-desk">
          <input type="checkbox" checked={selected.length === 0} onChange={() => onChange([])} /> All documents
        </label>
        {documents.map((d) => (
          <label key={d.id} className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-desk">
            <input
              type="checkbox"
              checked={selected.includes(d.id)}
              onChange={(e) => onChange(e.target.checked ? [...selected, d.id] : selected.filter((id) => id !== d.id))}
            />
            <span className="truncate">{d.title}</span>
          </label>
        ))}
      </div>
    </details>
  );
}
