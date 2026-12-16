import Link from "next/link";

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight">
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
        <path d="M5 2h10l5 5v15H5z" className="fill-ink" />
        <path d="M8 13.5h9" className="stroke-mark" strokeWidth="3" />
        <path d="M8 9h5M8 18h7" className="stroke-paper" strokeWidth="1.5" />
      </svg>
      <span className={href === "/" ? "" : "max-sm:sr-only"}>ProofPage</span>
    </Link>
  );
}
