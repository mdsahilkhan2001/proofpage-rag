"use client";

import type { DocumentView, ExtractedChunkView } from "@proofpage/shared";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { PdfPage } from "./pdf-page";
import { Button, Notice } from "./ui";

/** The original next to what ProofPage read from it, so anyone can check the reading. */
export function DocumentReader({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const { data, error } = useSWR<{ document: DocumentView }, Error>(`/documents/${id}`, api);
  const version = data?.document.latestVersion;
  const total = version?.pageCount ?? null;
  const text = useSWR<{ chunks: ExtractedChunkView[] }, Error>(
    total ? `/documents/${id}/text?from=${page}&to=${page}` : null,
    api,
  );
  const warning = version?.pageWarnings.find((p) => p.page === page);

  if (error) {
    return (
      <main className="mx-auto w-full max-w-4xl px-5 py-8">
        <Notice tone="bad">{errorMessage(error)}</Notice>
      </main>
    );
  }
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-5 py-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Link href="/documents" className="flex items-center gap-1 text-sm text-soft hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Documents
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{data?.document.title ?? " "}</h1>
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const wanted = Number(new FormData(e.currentTarget).get("page"));
            if (total && wanted >= 1) setPage(Math.min(total, Math.floor(wanted)));
          }}
        >
          <Button look="plain" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <label className="text-sm text-soft">
            Page{" "}
            <input
              key={page}
              name="page"
              defaultValue={page}
              inputMode="numeric"
              className="h-8 w-14 rounded-md border border-line bg-paper text-center text-ink"
            />{" "}
            of {total ?? "…"}
          </label>
          <Button look="plain" aria-label="Next page" disabled={!total || page >= total} onClick={() => setPage(page + 1)}>
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </form>
      </div>

      <div className="mt-5 grid flex-1 gap-5 lg:grid-cols-2">
        <section aria-label="Original page">
          <h2 className="mb-2 text-sm font-medium text-soft">Original</h2>
          <PdfPage src={`/api/documents/${id}/file`} page={page} />
        </section>
        <section aria-label="What ProofPage read" className="min-w-0">
          <h2 className="mb-2 text-sm font-medium text-soft">What ProofPage read</h2>
          {warning && (
            <div className="mb-3">
              <Notice tone="warn">{warning.note}</Notice>
            </div>
          )}
          {version?.error && <Notice tone="bad">{version.error.message}</Notice>}
          <div className="mt-3 space-y-3">
            {text.data?.chunks.map((c) => (
              <article key={c.id} className="rounded-lg border border-line bg-paper p-4">
                {c.section && <p className="mb-2 text-xs text-faint">{c.section}</p>}
                <p className="font-doc text-[15px] leading-relaxed break-words whitespace-pre-wrap">{c.text}</p>
              </article>
            ))}
            {text.data?.chunks.length === 0 && <p className="text-soft">No text was found on this page.</p>}
          </div>
        </section>
      </div>
    </main>
  );
}
