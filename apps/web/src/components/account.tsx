"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { Dialog } from "./dialog";
import { Button } from "./ui";

export function Account({ email }: { email: string }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <dl className="mt-6 rounded-xl border border-line bg-paper px-5 py-4">
        <dt className="text-sm text-soft">Email</dt>
        <dd className="mt-0.5 font-medium break-all">{email}</dd>
      </dl>

      <section className="mt-8">
        <h2 className="font-semibold">Where your documents go</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-pretty text-soft">
          <li>Files and their text are stored on this server. Only you can open them.</li>
          <li>To search and to answer, text from your documents is sent to our AI provider.</li>
          <li>
            Deleting removes everything from the app at once. Copies in server backups and in the provider’s own logs
            are kept for a limited time that we don’t control.
          </li>
        </ul>
      </section>

      <section className="mt-8">
        <h2 className="font-semibold">Delete your account</h2>
        <p className="mt-2 text-pretty text-soft">Removes your documents, questions, answers and login. This can’t be undone.</p>
        <Button look="danger" className="mt-3" onClick={() => setAsking(true)}>
          Delete account
        </Button>
      </section>

      {asking && (
        <Dialog
          title="Delete your account?"
          action="Delete everything"
          danger
          onClose={() => setAsking(false)}
          onSubmit={async (form) => {
            await api("/auth/me", { method: "DELETE", json: { password: form.get("password") } });
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- clears what this tab still holds
            window.location.assign("/");
          }}
        >
          <p>All your documents and answers are removed for good.</p>
          <label className="block text-sm font-medium text-ink">
            Your password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="mt-1.5 h-11 w-full rounded-lg border border-line px-3 text-base font-normal"
            />
          </label>
        </Dialog>
      )}
    </>
  );
}
