"use client";

import { useState } from "react";

export function SignOutButton({
  className,
  children,
}: {
  className?: string;
  children?: React.ReactNode;
}) {
  const [pending, setPending] = useState(false);
  async function handle() {
    setPending(true);
    // Wait for the server to clear the session cookie, then hard-navigate so
    // every cached server-rendered admin view is dropped. Soft-nav via
    // router.replace was leaving stale layout state on some browsers.
    await fetch("/api/auth/logout", {
      method: "POST",
      cache: "no-store",
    }).catch(() => {});
    if (typeof window !== "undefined") {
      window.location.replace("/login");
    }
  }
  return (
    <button type="button" onClick={handle} disabled={pending} className={className}>
      {children ?? (pending ? "Signing out…" : "Sign out")}
    </button>
  );
}
