"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { rupee } from "@/lib/format";
import type { PincodeFee } from "@/lib/db/pincodes";

export function PincodesManager({ initial }: { initial: PincodeFee[] }) {
  const router = useRouter();
  const [pincode, setPincode] = useState("");
  const [fee, setFee] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addOrUpdate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(pincode)) return setError("Pincode must be 6 digits.");
    const f = Number(fee);
    if (!Number.isFinite(f) || f < 0) return setError("Fee must be a non-negative number.");
    setPending(true);
    const res = await fetch("/api/pincodes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pincode, fee: f }),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not save.");
      return;
    }
    setPincode("");
    setFee("");
    router.refresh();
  }

  async function remove(pc: string) {
    if (!confirm(`Remove pincode ${pc}? Customers at that pincode will be blocked at checkout.`))
      return;
    const res = await fetch(`/api/pincodes/${pc}`, { method: "DELETE" });
    if (res.ok) router.refresh();
  }

  return (
    <div className="space-y-6">
      <form onSubmit={addOrUpdate} className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-white p-4">
        <label className="block w-full space-y-1.5 sm:w-auto">
          <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Pincode
          </span>
          <Input
            value={pincode}
            onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="600042"
            inputMode="numeric"
            className="w-full sm:w-36"
          />
        </label>
        <label className="block w-full space-y-1.5 sm:w-auto">
          <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Fee (₹)
          </span>
          <Input
            value={fee}
            onChange={(e) => setFee(e.target.value.replace(/[^\d.]/g, ""))}
            placeholder="40"
            inputMode="decimal"
            className="w-full sm:w-28"
          />
        </label>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Saving…" : "Add / update"}
        </Button>
        {error && <div className="w-full text-sm text-danger">{error}</div>}
      </form>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-xl border border-border bg-white md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3">Pincode</th>
              <th className="px-4 py-3">Delivery fee</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {initial.map((p) => (
              <tr key={p.pincode}>
                <td className="px-4 py-3 font-mono">{p.pincode}</td>
                <td className="px-4 py-3">{rupee(Number(p.fee))}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() => remove(p.pincode)}
                    className="text-muted-foreground hover:text-danger"
                    aria-label="Remove"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
            {initial.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-8 text-center text-muted-foreground">
                  No pincodes yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <ul className="space-y-2 md:hidden">
        {initial.map((p) => (
          <li
            key={p.pincode}
            className="flex items-center justify-between gap-3 rounded-xl border border-border bg-white p-3"
          >
            <div className="min-w-0">
              <div className="font-mono text-sm font-semibold">{p.pincode}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Delivery fee{" "}
                <span className="font-semibold text-foreground">{rupee(Number(p.fee))}</span>
              </div>
            </div>
            <button
              onClick={() => remove(p.pincode)}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-rose-50 hover:text-danger"
              aria-label="Remove"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
        {initial.length === 0 && (
          <li className="rounded-xl border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
            No pincodes yet.
          </li>
        )}
      </ul>
    </div>
  );
}
