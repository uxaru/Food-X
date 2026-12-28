"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Switch } from "@/components/ui/switch";

type Item = { id: string; name: string; sold_out: boolean };

/**
 * Per-dish sold-out toggle for the live campaign — stop customers ordering one
 * item without closing the whole campaign. Sits under CutoffStatus on Today.
 * Optimistic local state because router.refresh() is unreliable in this stack
 * (same pattern as RidersManager).
 */
export function ItemAvailability({ menuId, items }: { menuId: string; items: Item[] }) {
  const router = useRouter();
  const [list, setList] = useState<Item[]>(items);
  useEffect(() => setList(items), [items]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(itemId: string, available: boolean) {
    const soldOut = !available;
    setBusyId(itemId);
    setError(null);
    // Optimistic flip.
    setList((prev) => prev.map((it) => (it.id === itemId ? { ...it, sold_out: soldOut } : it)));
    const res = await fetch(`/api/menus/${menuId}/items/${itemId}/sold-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ soldOut }),
    });
    setBusyId(null);
    if (!res.ok) {
      // Revert.
      setList((prev) => prev.map((it) => (it.id === itemId ? { ...it, sold_out: !soldOut } : it)));
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not update item.");
      return;
    }
    router.refresh();
  }

  const soldOutCount = list.filter((i) => i.sold_out).length;

  return (
    <div className="rounded-2xl border border-border bg-white p-4">
      <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
        Sold-out items
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Stop orders for one dish without closing the campaign.
        {soldOutCount > 0 ? ` · ${soldOutCount} sold out` : ""}
      </p>

      {error && (
        <div className="mt-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </div>
      )}

      <ul className="mt-3 divide-y divide-border">
        {list.map((it) => {
          const available = !it.sold_out;
          return (
            <li key={it.id} className="flex items-center justify-between gap-3 py-2.5">
              <span
                className={`min-w-0 flex-1 truncate text-sm ${available ? "text-foreground" : "text-muted-foreground line-through"}`}
              >
                {it.name}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span
                  className={`text-xs font-semibold ${available ? "text-emerald-700" : "text-amber-700"}`}
                >
                  {available ? "Available" : "Sold out"}
                </span>
                <Switch
                  checked={available}
                  onCheckedChange={(next) => toggle(it.id, next)}
                  disabled={busyId === it.id}
                  size="sm"
                  aria-label={`Toggle ${it.name}`}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
