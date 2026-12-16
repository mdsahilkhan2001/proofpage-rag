"use client";

import { loginSchema, registerSchema } from "@proofpage/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { api, RequestError } from "@/lib/api";
import { Logo } from "./logo";
import { Button, Notice } from "./ui";

const copy = {
  signup: {
    title: "Create your account",
    button: "Sign up",
    path: "/auth/register",
    other: { text: "Already have an account?", link: "Log in", href: "/login" },
  },
  login: {
    title: "Welcome back",
    button: "Log in",
    path: "/auth/login",
    other: { text: "New here?", link: "Create an account", href: "/signup" },
  },
};

export function AuthForm({ mode }: { mode: keyof typeof copy }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const text = copy[mode];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    const input = Object.fromEntries(new FormData(event.currentTarget));
    const parsed = (mode === "signup" ? registerSchema : loginSchema).safeParse(input);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((i): [string, string] => [String(i.path[0]), i.message]);
      setFields(Object.fromEntries(problems.reverse()));
      return;
    }
    setFields({});
    setBusy(true);
    try {
      await api(text.path, { method: "POST", json: parsed.data });
      router.replace(mode === "signup" ? "/documents" : "/ask");
      router.refresh();
    } catch (err) {
      setBusy(false);
      if (err instanceof RequestError) {
        setFields(err.fields);
        if (Object.keys(err.fields).length === 0) setProblem(err.message);
      }
    }
  }

  const input = "h-11 w-full rounded-lg border border-line bg-paper px-3 text-base aria-invalid:border-bad";
  const fieldProps = (name: string) => ({
    id: name,
    name,
    "aria-invalid": fields[name] ? true : undefined,
    "aria-describedby": fields[name] ? `${name}-error` : undefined,
    className: input,
  });
  const fieldError = (name: string) =>
    fields[name] && (
      <p id={`${name}-error`} className="mt-1.5 text-sm text-bad">
        {fields[name]}
      </p>
    );

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <Logo />
      <h1 className="mt-10 text-2xl font-semibold tracking-tight">{text.title}</h1>
      <form onSubmit={(e) => void submit(e)} noValidate className="mt-6 space-y-5">
        {problem && <Notice tone="bad">{problem}</Notice>}
        <div>
          <label htmlFor="email" className="mb-1.5 block text-sm font-medium">
            Email
          </label>
          <input type="email" autoComplete="email" {...fieldProps("email")} />
          {fieldError("email")}
        </div>
        <div>
          <div className="mb-1.5 flex justify-between text-sm">
            <label htmlFor="password" className="font-medium">
              Password
            </label>
            <button type="button" onClick={() => setShow(!show)} className="text-soft underline-offset-2 hover:underline">
              {show ? "Hide" : "Show"}
            </button>
          </div>
          <input
            type={show ? "text" : "password"}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            {...fieldProps("password")}
          />
          {fieldError("password") || (mode === "signup" && <p className="mt-1.5 text-sm text-soft">At least 8 characters.</p>)}
        </div>
        <Button type="submit" look="primary" disabled={busy} className="h-11 w-full">
          {busy ? "One moment…" : text.button}
        </Button>
        {mode === "signup" && (
          <p className="text-sm text-pretty text-soft">
            To answer your questions, text from your documents is sent to our AI provider. Other users never see it.
          </p>
        )}
      </form>
      <p className="mt-8 text-sm text-soft">
        {text.other.text}{" "}
        <Link href={text.other.href} className="font-medium text-ink underline underline-offset-2">
          {text.other.link}
        </Link>
      </p>
    </main>
  );
}
