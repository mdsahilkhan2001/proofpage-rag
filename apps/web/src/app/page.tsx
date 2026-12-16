import Link from "next/link";
import { Logo } from "@/components/logo";
import { buttonClass } from "@/components/ui";

const promises = [
  {
    title: "It shows the line",
    text: "Each statement links to the page it came from, with the sentence highlighted in your own PDF.",
  },
  {
    title: "It would rather say “not found”",
    text: "Quotes and numbers are checked against the document. What can't be proven isn't shown.",
  },
  {
    title: "Newest version only",
    text: "Replace a document and the old one stops being used, including in earlier answers.",
  },
  {
    title: "Delete means delete",
    text: "The file, its text and every answer that used it go together.",
  },
];

export default function Home() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-5">
      <header className="flex items-center justify-between py-5">
        <Logo />
        <nav className="flex items-center gap-2">
          <Link href="/login" className={buttonClass("plain")}>
            Log in
          </Link>
          <Link href="/signup" className={buttonClass("primary")}>
            Sign up
          </Link>
        </nav>
      </header>

      <main className="flex-1">
        <section className="grid items-center gap-12 py-14 md:grid-cols-[1.1fr_1fr] md:py-24">
          <div>
            <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
              Answers you can <span className="marked">point to</span>.
            </h1>
            <p className="mt-5 max-w-md text-lg text-pretty text-soft">
              Upload your contracts, policies and reports. Ask in plain words. Every answer opens the exact line it
              came from.
            </p>
            <Link href="/signup" className={`${buttonClass("primary")} mt-8 h-11 px-6`}>
              Start with a PDF
            </Link>
          </div>

          <figure
            aria-label="Example of an answer with its source"
            className="rounded-xl border border-line bg-paper p-6 shadow-sm"
          >
            <figcaption className="text-xs text-faint">Example</figcaption>
            <p className="mt-3 font-medium">How much notice do I have to give?</p>
            <p className="mt-3 text-soft">
              60 days, in writing. <sup className="rounded bg-mark px-1 font-medium text-ink">1</sup>
            </p>
            <div className="mt-5 border-l-2 border-line pl-4 font-doc text-[15px] leading-relaxed">
              <p className="text-faint">Employment Policy, version 2, page 14</p>
              <p className="mt-1">
                Either party may end the employment.{" "}
                <span className="marked">A written notice of 60 days is required</span> from both sides after the
                probation period.
              </p>
            </div>
          </figure>
        </section>

        <section className="grid gap-x-10 gap-y-8 border-t border-line py-12 sm:grid-cols-2">
          {promises.map((p) => (
            <div key={p.title}>
              <h2 className="font-semibold">{p.title}</h2>
              <p className="mt-1.5 max-w-sm text-pretty text-soft">{p.text}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="border-t border-line py-6 text-sm text-soft">
        To answer questions, text from your documents is sent to our AI provider. It is never shown to other users.
      </footer>
    </div>
  );
}
