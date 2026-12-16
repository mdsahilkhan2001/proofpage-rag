"use client";

import { X } from "lucide-react";
import { useEffect } from "react";
import type { OpenSource } from "./answer";
import { PdfPage } from "./pdf-page";
import { Button } from "./ui";

/** The original page with the quoted lines marked. Beside the chat on wide screens, over it on phones. */
export function SourcePanel({ source, onClose }: { source: OpenSource; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      aria-label="Source"
      className="fixed inset-0 z-20 flex flex-col border-line bg-desk lg:static lg:z-auto lg:w-[46%] lg:shrink-0 lg:border-l"
    >
      <div className="flex items-start gap-3 border-b border-line bg-paper px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{source.title}</p>
          <p className="text-sm text-soft">
            Page {source.page}, version {source.versionNumber}
          </p>
        </div>
        <Button look="plain" onClick={onClose} aria-label="Close source" className="px-2">
          <X className="size-5" aria-hidden />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {source.boxes && (
          <blockquote className="mb-4 border-l-2 border-mark pl-3 font-doc text-[15px] leading-relaxed break-words whitespace-pre-wrap">
            {source.quote}
          </blockquote>
        )}
        <PdfPage
          src={`/api/documents/${source.documentId}/file?version=${source.versionId}`}
          page={source.page}
          marks={source.boxes}
        />
      </div>
    </aside>
  );
}
