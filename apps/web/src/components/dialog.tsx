"use client";

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { errorMessage } from "@/lib/api";
import { Button, Notice } from "./ui";

/** A question that needs an answer. The browser's own dialog keeps the focus inside and closes on Escape. */
export function Dialog({
  title,
  children,
  action,
  danger = false,
  onSubmit,
  onClose,
}: {
  title: string;
  children: ReactNode;
  action: string;
  danger?: boolean;
  onSubmit: (form: FormData) => Promise<unknown>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await onSubmit(new FormData(event.currentTarget));
      onClose();
    } catch (err) {
      setProblem(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl bg-paper p-6 text-ink shadow-xl backdrop:bg-ink/40"
    >
      <form onSubmit={(e) => void submit(e)}>
        <h2 id={titleId} className="text-lg font-semibold text-balance">
          {title}
        </h2>
        <div className="mt-2 space-y-3 text-pretty text-soft">{children}</div>
        {problem && (
          <div className="mt-4">
            <Notice tone="bad">{problem}</Notice>
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" look={danger ? "danger" : "primary"} disabled={busy}>
            {busy ? "One moment…" : action}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
