"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fromZonedTime } from "date-fns-tz";
import { TZ } from "@/lib/constants";
import { formatTime12 } from "@/lib/format";
import type { CutoffOverride } from "@/lib/db/types";

type EffectiveState =
  | { kind: "open"; minutesLeft: number }
  | { kind: "closingSoon"; minutesLeft: number }
  | { kind: "auto-closed" }
  | { kind: "force-closed" }
  | { kind: "force-open" };

function computeState(
  mealDate: string,
  cutoffTime: string,
  override: CutoffOverride,
  now: Date,
): EffectiveState {
  if (override === "closed") return { kind: "force-closed" };
  if (override === "open") return { kind: "force-open" };
  // auto: time-based
  const hm = cutoffTime.slice(0, 5);
  const wall = `${mealDate}T${hm}:00`;
  const cutoffUtc = fromZonedTime(wall, TZ);
  const diffMs = cutoffUtc.getTime() - now.getTime();
  if (diffMs <= 0) return { kind: "auto-closed" };
  const minutesLeft = Math.ceil(diffMs / 60_000);
  if (minutesLeft <= 30) return { kind: "closingSoon", minutesLeft };
  return { kind: "open", minutesLeft };
}

function formatRemaining(min: number): string {
  if (min < 60) return `${min}m left`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h left` : `${h}h ${m}m left`;
}

export function CutoffStatus({
  menuId,
  mealDate,
  cutoffTime,
  cutoffOverride,
}: {
  menuId: string;
  mealDate: string;
  cutoffTime: string;
  cutoffOverride: CutoffOverride;
}) {
  const router = useRouter();
  const [now, setNow] = useState<Date>(() => new Date());
  const [override, setOverride] = useState<CutoffOverride>(cutoffOverride);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Sync local override when server prop changes (e.g., after router.refresh).
  useEffect(() => {
    setOverride(cutoffOverride);
  }, [cutoffOverride]);

  // Tick every 30s so the countdown stays roughly fresh.
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const state = computeState(mealDate, cutoffTime, override, now);
  const cutoffShort = formatTime12(cutoffTime);
  const isOpen =
    state.kind === "open" || state.kind === "closingSoon" || state.kind === "force-open";

  async function toggle(target: CutoffOverride) {
    setError(null);
    const previous = override;
    setOverride(target); // optimistic
    const res = await fetch(`/api/menus/${menuId}/cutoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ override: target }),
    });
    if (!res.ok) {
      setOverride(previous);
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not update.");
      return;
    }
    startTransition(() => router.refresh());
  }

  let label = "";
  let pillBg = "";
  let pillFg = "";
  switch (state.kind) {
    case "open":
      label = `LIVE · ${formatRemaining(state.minutesLeft)}`;
      pillBg = "bg-accent-lime";
      pillFg = "text-accent-ink";
      break;
    case "closingSoon":
      label = `CLOSING SOON · ${formatRemaining(state.minutesLeft)}`;
      pillBg = "bg-amber-400";
      pillFg = "text-accent-ink";
      break;
    case "auto-closed":
      label = `CLOSED · cutoff was ${cutoffShort}`;
      pillBg = "bg-rose-500";
      pillFg = "text-white";
      break;
    case "force-closed":
      label = `CLOSED EARLY · admin held`;
      pillBg = "bg-rose-500";
      pillFg = "text-white";
      break;
    case "force-open":
      label = `REOPENED · accepting orders`;
      pillBg = "bg-amber-400";
      pillFg = "text-accent-ink";
      break;
  }

  return (
    <div className="space-y-2">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider ${pillBg} ${pillFg}`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${isOpen ? "bg-accent-ink" : "bg-white"}`} />
        {label}
      </span>
      <div className="flex items-center gap-2">
        {isOpen ? (
          <button
            type="button"
            onClick={() => toggle("closed")}
            disabled={pending}
            className="rounded-full border border-rose-400/60 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
          >
            Close orders now
          </button>
        ) : (
          <button
            type="button"
            onClick={() => toggle("open")}
            disabled={pending}
            className="rounded-full bg-accent-lime px-3 py-1 text-xs font-bold uppercase tracking-wider text-accent-ink transition hover:bg-accent-lime-dark disabled:opacity-50"
          >
            Reopen orders
          </button>
        )}
        {override !== "auto" && (
          <button
            type="button"
            onClick={() => toggle("auto")}
            disabled={pending}
            className="text-[11px] text-muted-foreground underline-offset-2 hover:underline"
          >
            reset to natural cutoff
          </button>
        )}
      </div>
      {error && <div className="text-xs text-rose-700">{error}</div>}
    </div>
  );
}
