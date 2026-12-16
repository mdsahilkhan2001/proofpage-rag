import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { LogoutButton } from "@/components/logout-button";
import { Logo } from "@/components/logo";
import { Nav } from "@/components/nav";
import { getUser } from "@/lib/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await getUser();
  if (!user) redirect("/login");
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line bg-paper">
        <div className="flex h-14 items-center gap-3 px-4 sm:gap-6 sm:px-5">
          <Logo href="/ask" />
          <Nav />
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <Link href="/account" className="truncate text-sm text-soft hover:text-ink">
              <span className="hidden md:inline">{user.email}</span>
              <span className="md:hidden">Account</span>
            </Link>
            <LogoutButton />
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}
