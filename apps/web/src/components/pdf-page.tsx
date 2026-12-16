"use client";

import type { Box } from "@proofpage/shared";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { Notice } from "./ui";

/** Draws one page of a PDF. Scripts inside the file never run: pdf.js only paints it. */
export function PdfPage({ src, page, marks = [] }: { src: string; page: number; marks?: Box[] }) {
  const firstMark = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [task, setTask] = useState<PDFDocumentLoadingTask | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let loading: PDFDocumentLoadingTask | null = null;
    let gone = false;
    void import("pdfjs-dist").then((pdfjs) => {
      if (gone) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
      loading = pdfjs.getDocument({ url: src });
      setTask(loading);
      setFailed(false);
    });
    return () => {
      gone = true;
      void loading?.destroy();
    };
  }, [src]);

  useEffect(() => {
    if (!task) return;
    let render: RenderTask | null = null;
    let gone = false;
    const draw = async () => {
      const pdf = await task.promise;
      const sheet = await pdf.getPage(page);
      const target = canvas.current;
      if (gone || !target) return;
      const width = target.parentElement!.clientWidth;
      const scale = (width / sheet.getViewport({ scale: 1 }).width) * Math.min(2, window.devicePixelRatio);
      const viewport = sheet.getViewport({ scale });
      target.width = viewport.width;
      target.height = viewport.height;
      render = sheet.render({ canvas: target, viewport });
      await render.promise;
      if (!gone) setDrawn(`${src}#${page}`);
    };
    draw().catch(() => {
      if (!gone) setFailed(true);
    });
    return () => {
      gone = true;
      render?.cancel();
    };
  }, [task, page, src]);

  // Once the page has its height, bring the quoted line into view.
  const isDrawn = drawn === `${src}#${page}`;
  const first = marks[0]?.join();
  useEffect(() => {
    if (isDrawn && first) firstMark.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [isDrawn, first]);

  if (failed) return <Notice tone="warn">This page can’t be displayed.</Notice>;
  return (
    <div className="relative overflow-hidden rounded-lg border border-line bg-paper">
      <canvas ref={canvas} className="block h-auto w-full" aria-label={`Page ${page}`} role="img" />
      {isDrawn &&
        marks.map(([left, top, right, bottom], i) => (
          <div
            key={i}
            ref={i === 0 ? firstMark : undefined}
            aria-hidden
            // Multiply keeps the text under the mark readable, like a real highlighter.
            className="absolute rounded-xs bg-mark mix-blend-multiply"
            style={{
              left: `${left * 100 - 0.4}%`,
              top: `${top * 100 - 0.15}%`,
              width: `${(right - left) * 100 + 0.8}%`,
              height: `${(bottom - top) * 100 + 0.3}%`,
            }}
          />
        ))}
    </div>
  );
}
