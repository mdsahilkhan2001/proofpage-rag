import "server-only";
import type { User } from "@proofpage/shared";
import { cookies } from "next/headers";

/** Asks the API who is logged in. The web app never decides this on its own. */
export async function getUser(): Promise<User | null> {
  const cookie = (await cookies()).toString();
  if (!cookie) return null;
  const res = await fetch(`${process.env["API_URL"] ?? "http://localhost:4000"}/api/auth/me`, {
    headers: { cookie },
    cache: "no-store",
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error("the API didn't answer");
  return ((await res.json()) as { user: User }).user;
}
