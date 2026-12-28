"use client";

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PendingAnnouncer } from "./PendingOverlay";

export type Range = "day" | "week" | "month" | "all";

const OPTS: { key: Range; label: string }[] = [
  { key: "day", label: "Today" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "all", label: "All time" },
];

/**
 * The day/week/month/all switch shared by the Collections and Revenue tabs.
 *
 * Both tabs had their own byte-identical copy of this, neither of which showed
 * any pending state — and since changing `?range=` is a SAME-route navigation,
 * `app/admin/loading.tsx` never fires for it. On Payments that meant clicking
 * "All time" looked like nothing happened for the entire load.
 */
export function RangeFilter({ active, tab }: { active: Range; tab: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [isPending, startTransition] = useTransition();
  // The range the user CLICKED. `active` still holds the old value until the
  // server responds, so keying the spinner off it would light up the button they
  // just left rather than the one they picked.
  const [target, setTarget] = useState<Range | null>(null);

  function go(r: Range) {
    const next = new URLSearchParams(sp.toString());
    next.set("tab", tab);
    next.set("range", r);
    setTarget(r);
    startTransition(() => router.push(`/admin/payments?${next.toString()}`));
  }

  return (
    <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-white p-1">
      {OPTS.map((o) => {
        const isActive = active === o.key;
        const loading = isPending && target === o.key;
        return (
          <button
            key={o.key}
            type="button"
            onClick={() => go(o.key)}
            disabled={isPending}
            aria-busy={loading}
            className={[
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition",
              isActive
                ? "bg-foreground text-white"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
              isPending && !loading ? "opacity-50" : "",
            ].join(" ")}
          >
            {loading && (
              <span
                className={`inline-block h-3 w-3 animate-spin rounded-full border-2 ${
                  isActive
                    ? "border-white/30 border-t-white"
                    : "border-brand-green/30 border-t-brand-green"
                }`}
              />
            )}
            {o.label}
          </button>
        );
      })}
      <PendingAnnouncer show={isPending} />
    </div>
  );
}
