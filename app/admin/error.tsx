"use client";

import { useEffect } from "react";

/**
 * Admin-area error boundary. Without this, any server/render error in an admin
 * page surfaces as the browser's raw "This page couldn't load" with no retry
 * and no logging. This catches it, shows a clean retry, and logs the real
 * cause so we can diagnose instead of guessing.
 */
export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("admin page error:", error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-6 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-full bg-amber-100 text-amber-700">
        <span className="text-2xl">!</span>
      </div>
      <h1 className="mt-4 text-lg font-semibold">This section couldn’t load</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Something went wrong loading this page. Try again — if it keeps happening, reload the app.
      </p>
      {error?.digest && (
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">ref: {error.digest}</p>
      )}
      <div className="mt-5 flex gap-2">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex h-10 items-center rounded-md bg-foreground px-4 text-sm font-semibold text-white hover:opacity-90"
        >
          Try again
        </button>
        <a
          href="/admin"
          className="inline-flex h-10 items-center rounded-md border border-border bg-white px-4 text-sm font-semibold hover:bg-muted"
        >
          Back to admin
        </a>
      </div>
    </div>
  );
}
