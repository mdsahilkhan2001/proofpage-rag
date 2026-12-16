"use client";

import type { AppConfigView, DocumentView } from "@proofpage/shared";
import { FileText, Upload } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import useSWR from "swr";
import { api, errorMessage, uploadFile } from "@/lib/api";
import { DocumentRow, isBusy, Progress } from "./document-row";
import { Button, Notice } from "./ui";

type Pending = { id: string; name: string; percent: number; error: string | null };

export function DocumentList() {
  const { data, error, mutate } = useSWR<{ documents: DocumentView[] }, Error>("/documents", api, {
    // Only asks again while something is being read.
    refreshInterval: (latest) => (latest?.documents.some(isBusy) ? 1500 : 0),
  });
  const { data: settings } = useSWR<AppConfigView, Error>("/config", api, {
    revalidateOnFocus: false,
  });
  const [pending, setPending] = useState<Pending[]>([]);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  async function add(files: File[]) {
    const items = files.map((file) => ({ file, id: crypto.randomUUID() }));
    setPending((old) => [...old, ...items.map(({ id, file }) => ({ id, name: file.name, percent: 0, error: null }))]);
    const change = (id: string, part: Partial<Pending>) =>
      setPending((old) => old.map((p) => (p.id === id ? { ...p, ...part } : p)));
    // One after the other: a phone on a slow connection would otherwise stall on all of them.
    for (const { id, file } of items) {
      try {
        if (settings && file.size > settings.maxUploadMb * 1024 * 1024) {
          change(id, { error: `This file is larger than ${settings.maxUploadMb} MB.` });
          continue;
        }
        await uploadFile("/documents", file, (percent) => change(id, { percent }));
        setPending((old) => old.filter((p) => p.id !== id));
        await mutate();
      } catch (err) {
        change(id, { error: errorMessage(err) });
      }
    }
  }

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    void add([...event.dataTransfer.files]);
  };

  return (
    <>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`mt-6 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
          over ? "border-ink bg-mark-soft" : "border-line bg-paper"
        }`}
      >
        <p className="font-medium">Drop PDF files here</p>
        <p className="mt-1 text-sm text-soft">
          {settings ? `Up to ${settings.maxUploadMb} MB and ${settings.maxPdfPages} pages each` : " "}
        </p>
        <Button look="primary" className="mt-4" onClick={() => picker.current?.click()}>
          <Upload className="size-4" aria-hidden /> Choose files
        </Button>
        <input
          ref={picker}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </div>

      {settings && !settings.aiReady && (
        <div className="mt-4">
          <Notice tone="warn">
            The AI service isn’t set up on this server. Documents can be uploaded and read, but not searched yet.
          </Notice>
        </div>
      )}

      <ul className="mt-6 space-y-2" aria-live="polite">
        {pending.map((p) => (
          <li key={p.id} className="rounded-xl border border-line bg-paper px-4 py-3">
            <div className="flex items-center gap-3">
              <FileText className="size-5 shrink-0 text-faint" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
              {p.error ? (
                <Button look="plain" onClick={() => setPending((old) => old.filter((x) => x.id !== p.id))}>
                  Dismiss
                </Button>
              ) : (
                <span className="text-sm text-soft">Uploading {p.percent}%</span>
              )}
            </div>
            {p.error ? <p className="mt-1 pl-8 text-sm text-bad">{p.error}</p> : <div className="pl-8"><Progress percent={p.percent} /></div>}
          </li>
        ))}
        {data?.documents.map((d) => <DocumentRow key={d.id} document={d} onChange={mutate} />)}
      </ul>

      {error && !data && <Notice tone="bad">{errorMessage(error)}</Notice>}
      {!data && !error && <div className="mt-2 h-16 animate-pulse rounded-xl bg-line/60" aria-label="Loading" />}
      {data?.documents.length === 0 && pending.length === 0 && (
        <p className="mt-10 text-center text-soft">Nothing here yet. Your documents are only visible to you.</p>
      )}
    </>
  );
}
