import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Account } from "@/components/account";
import { getUser } from "@/lib/session";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const user = await getUser();
  if (!user) redirect("/login");
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-5 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
      <Account email={user.email} />
    </main>
  );
}
