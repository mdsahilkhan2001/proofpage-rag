"use client";

import type { DocumentView } from "@proofpage/shared";
import { FileText, FileUp, Pencil, Trash2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";
import { api, errorMessage, uploadFile } from "@/lib/api";
import { fileSize, pageList } from "@/lib/format";
import { Dialog } from "./dialog";
import { Button, buttonClass } from "./ui";

export const isBusy = (d: DocumentView) => ["queued", "processing"].includes(d.latestVersion.status);

export function DocumentRow({ document: d, onChange }: { document: DocumentView; onChange: () => Promise<unknown> }) {
  const version = d.latestVersion;
  const active = d.activeVersion;
  const replacing = active !== null && version.number > active.number;
  const [problem, setProblem] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  async function run(work: () => Promise<unknown>) {
    setProblem(null);
    try {
      await work();
    } catch (err) {
      setProblem(errorMessage(err));
    }
    await onChange();
  }
  const post = (action: string, json?: unknown) =>
    void run(() => api(`/documents/${d.id}/${action}`, { method: "POST", ...(json !== undefined && { json }) }));

  async function replace(file: File) {
    setSending(0);
    await run(() => uploadFile(`/documents/${d.id}/versions`, file, setSending));
    setSending(null);
  }

  const facts = [
    version.pageCount && `${version.pageCount} ${version.pageCount === 1 ? "page" : "pages"}`,
    fileSize(version.fileSize),
    version.number > 1 && `Version ${version.number}`,
  ].filter(Boolean);

  return (
    <li className="rounded-xl border border-line bg-paper px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FileText className="size-5 shrink-0 text-faint" aria-hidden />
        <div className="min-w-0 flex-1 basis-48">
          <Link href={`/documents/${d.id}`} className="block truncate font-medium hover:underline">
            {d.title}
          </Link>
          <p className="text-sm text-soft">
            {facts.join(" · ")}
            {version.status === "ready" && !d.similarTo && <span className="text-good"> · Ready</span>}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {active && !replacing && (
            <Link href="/ask" className={`${buttonClass("outline")} mr-1`}>
              Ask
            </Link>
          )}
          <IconButton label="Rename" onClick={() => setDialog("rename")} icon={<Pencil className="size-4" aria-hidden />} />
          {active && (
            <IconButton
              label="Replace with a newer version"
              disabled={sending !== null}
              onClick={() => picker.current?.click()}
              icon={<FileUp className="size-4" aria-hidden />}
            />
          )}
          <IconButton label="Delete" onClick={() => setDialog("delete")} icon={<Trash2 className="size-4" aria-hidden />} />
        </div>
      </div>
      <input
        ref={picker}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        aria-label={`New version of ${d.title}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void replace(file);
        }}
      />

      {sending !== null && <Status text={`Uploading the new version ${sending}%`} percent={sending} />}
      {isBusy(d) && sending === null && (
        <Status
          text={`${version.status === "queued" ? "Waiting" : `${version.stage ?? "Reading"} ${version.progress}%`}${
            replacing ? ". Questions about this document are paused until the new version is ready" : ""
          }`}
          percent={version.progress}
        />
      )}

      {d.similarTo && (
        <Box>
          <p className="font-medium">Is this a newer version of “{d.similarTo.title}”?</p>
          <p className="mt-0.5">If it is, the older file is removed and answers come only from this one.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button look="primary" onClick={() => post("similar", { isNewerVersion: true })}>
              Yes, replace it
            </Button>
            <Button onClick={() => post("similar", { isNewerVersion: false })}>No, keep both</Button>
          </div>
        </Box>
      )}

      {version.error && (
        <div className="mt-2 pl-8 text-sm">
          <p className="text-pretty text-bad">
            {replacing && "The new version couldn’t be used, so questions about this document are paused. "}
            {version.error.message}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {version.error.canRetry && <Button onClick={() => post("retry")}>Try again</Button>}
            {replacing && <Button onClick={() => post("keep-current")}>Go back to version {active.number}</Button>}
          </div>
        </div>
      )}
      {problem && <p className="mt-2 pl-8 text-sm text-bad">{problem}</p>}
      {version.pageWarnings.length > 0 && <PageWarnings pages={version.pageWarnings} />}

      {dialog === "rename" && (
        <Dialog
          title="Rename document"
          action="Save"
          onClose={() => setDialog(null)}
          onSubmit={async (form) => {
            await api(`/documents/${d.id}`, { method: "PATCH", json: { title: form.get("title") } });
            await onChange();
          }}
        >
          <label className="block text-sm font-medium text-ink">
            Name
            <input
              name="title"
              defaultValue={d.title}
              maxLength={200}
              required
              className="mt-1.5 h-11 w-full rounded-lg border border-line px-3 text-base font-normal"
            />
          </label>
        </Dialog>
      )}
      {dialog === "delete" && (
        <Dialog
          title={`Delete “${d.title}”?`}
          action="Delete"
          danger
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            await api(`/documents/${d.id}`, { method: "DELETE" });
            await onChange();
          }}
        >
          <p>The file, its text and every answer that used it are removed for good. This can’t be undone.</p>
          <p>The questions you typed stay in your list until you delete them there.</p>
        </Dialog>
      )}
    </li>
  );
}

function IconButton({ label, icon, ...props }: { label: string; icon: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <Button look="plain" title={label} aria-label={label} className="px-2.5 text-soft hover:text-ink" {...props}>
      {icon}
    </Button>
  );
}

function Box({ children }: { children: ReactNode }) {
  return <div className="mt-3 rounded-lg bg-mark-soft px-4 py-3 text-sm text-pretty sm:ml-8">{children}</div>;
}

function Status({ text, percent }: { text: string; percent: number }) {
  return (
    <div className="mt-2 pl-8">
      <p className="text-sm text-soft">{text}</p>
      <Progress percent={percent} />
    </div>
  );
}

export function Progress({ percent }: { percent: number }) {
  return (
    <div
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className="mt-1.5 h-1 overflow-hidden rounded bg-desk"
    >
      <div className="h-full bg-ink transition-[width] duration-500" style={{ width: `${percent}%` }} />
    </div>
  );
}

function PageWarnings({ pages }: { pages: DocumentView["latestVersion"]["pageWarnings"] }) {
  const doubtful = pages.filter((p) => p.quality === "doubtful").map((p) => p.page);
  const unread = pages.filter((p) => p.quality !== "doubtful").map((p) => p.page);
  return (
    <p className="mt-1.5 flex gap-1.5 pl-8 text-sm text-pretty text-warn">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {unread.length > 0 && `Not searchable: ${pageList(unread)}. `}
        {doubtful.length > 0 && `Unusual tables, check against the original: ${pageList(doubtful)}.`}
      </span>
    </p>
  );
}
