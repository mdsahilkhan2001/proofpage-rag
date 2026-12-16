"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { Button } from "./ui";

export function LogoutButton() {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      look="plain"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        // A full page load also clears everything this tab still holds in memory.
        api("/auth/logout", { method: "POST" }).then(
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- on purpose, see above
          () => window.location.assign("/"),
          () => setBusy(false),
        );
      }}
    >
      Log out
    </Button>
  );
}
