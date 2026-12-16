"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const pages = [
  { href: "/ask", label: "Ask" },
  { href: "/documents", label: "Documents" },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-1">
      {pages.map(({ href, label }) => {
        const here = path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={here ? "page" : undefined}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${here ? "bg-desk" : "text-soft hover:text-ink"}`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
