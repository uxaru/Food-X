"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Home, Briefcase, MapPin, Star, Pencil, Trash2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AddressForm } from "@/components/AddressForm";
import type { CustomerAddress } from "@/lib/db/addresses";

export function AddressManager({ initial }: { initial: CustomerAddress[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<CustomerAddress | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function setDefault(id: string) {
    setBusy(id);
    await fetch(`/api/me/addresses/${id}/default`, { method: "POST" });
    setBusy(null);
    router.refresh();
  }

  async function remove(id: string) {
    if (!confirm("Delete this address? This can't be undone.")) return;
    setBusy(id);
    await fetch(`/api/me/addresses/${id}`, { method: "DELETE" });
    setBusy(null);
    router.refresh();
  }

  const isEmpty = initial.length === 0 && !creating;

  return (
    <div className="space-y-4">
      {!creating && !editing && (
        <Button variant="outline" onClick={() => setCreating(true)} className="w-full">
          <Plus className="h-4 w-4" /> Add new address
        </Button>
      )}

      {(creating || editing) && (
        <AddressForm
          initial={editing}
          onCancel={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            setCreating(false);
            setEditing(null);
            router.refresh();
          }}
        />
      )}

      {isEmpty && (
        <div className="rounded-xl border border-dashed border-border bg-muted/30 p-8 text-center text-sm text-muted-foreground">
          No addresses yet. Add one above to get started.
        </div>
      )}

      {!editing && !creating && initial.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          {initial.map((a) => (
            <li
              key={a.id}
              className="rounded-xl border border-border bg-white p-4 transition hover:border-brand-green/40"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-1 items-start gap-3">
                  <LabelIcon label={a.label} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-base font-semibold">{a.label}</span>
                      {a.is_default && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-brand-green/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-brand-green">
                          <Star className="h-3 w-3" fill="currentColor" /> Default
                        </span>
                      )}
                    </div>
                    <div className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
                      {a.address}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      PIN {a.pincode}
                      {a.landmark ? ` · ${a.landmark}` : ""}
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3 text-xs">
                {!a.is_default && (
                  <button
                    onClick={() => setDefault(a.id)}
                    disabled={busy === a.id}
                    className="font-medium text-brand-green hover:underline"
                  >
                    Set as default
                  </button>
                )}
                <button
                  onClick={() => setEditing(a)}
                  disabled={busy === a.id}
                  className="inline-flex items-center gap-1 font-medium text-foreground hover:text-brand-green"
                >
                  <Pencil className="h-3 w-3" /> Edit
                </button>
                <button
                  onClick={() => remove(a.id)}
                  disabled={busy === a.id}
                  className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-danger"
                >
                  <Trash2 className="h-3 w-3" /> Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LabelIcon({ label }: { label: string }) {
  const lower = label.toLowerCase();
  const Icon = lower.includes("home")
    ? Home
    : lower.includes("work") || lower.includes("office")
      ? Briefcase
      : MapPin;
  return (
    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-brand-cream/60 text-brand-green">
      <Icon className="h-4 w-4" />
    </div>
  );
}
