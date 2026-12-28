"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { UpiAccount } from "@/lib/upiVpa";

export function PaymentSettingsView({
  initialAccounts,
  initialLimit,
}: {
  initialAccounts: UpiAccount[];
  initialLimit: number;
}) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<UpiAccount[]>(initialAccounts);
  const [limit, setLimit] = useState<string>(String(initialLimit));
  const [limitSavedAt, setLimitSavedAt] = useState<number | null>(null);
  const [limitSaving, setLimitSaving] = useState(false);
  const [limitError, setLimitError] = useState<string | null>(null);

  const [newVpa, setNewVpa] = useState("");
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  async function saveLimit(e: React.FormEvent) {
    e.preventDefault();
    setLimitError(null);
    const value = Number(limit);
    if (!Number.isFinite(value) || value <= 0) {
      setLimitError("Enter a positive number");
      return;
    }
    setLimitSaving(true);
    const res = await fetch("/api/admin/settings/upi-daily-limit", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: Math.round(value) }),
    });
    setLimitSaving(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setLimitError(body.error ?? "Could not save");
      return;
    }
    setLimitSavedAt(Date.now());
    router.refresh();
  }

  async function addAccount(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    setAdding(true);
    const res = await fetch("/api/admin/upi-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vpa: newVpa,
        name: newName.trim() || null,
        sort_order: accounts.length,
      }),
    });
    setAdding(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setAddError(body.error ?? "Could not add UPI ID");
      return;
    }
    const body = (await res.json()) as { account: UpiAccount };
    setAccounts((a) => [...a, body.account]);
    setNewVpa("");
    setNewName("");
    router.refresh();
  }

  async function patchAccount(id: string, patch: Partial<UpiAccount>) {
    const res = await fetch(`/api/admin/upi-accounts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      window.alert(body.error ?? "Could not update");
      return;
    }
    setAccounts((arr) =>
      arr.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    );
    router.refresh();
  }

  async function removeAccount(id: string) {
    if (!window.confirm("Remove this UPI ID? Past orders will keep their assigned VPA.")) return;
    const res = await fetch(`/api/admin/upi-accounts/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      window.alert(body.error ?? "Could not delete");
      return;
    }
    setAccounts((arr) => arr.filter((a) => a.id !== id));
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {/* Daily limit */}
      <section className="rounded-2xl border border-border bg-white p-5">
        <h2 className="text-base font-semibold text-foreground">Daily limit per UPI ID</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          NPCI / banks usually cap a personal VPA at ₹50,000 received per day. Once this
          much has been billed against an ID today, the next order auto-shifts to the
          next active VPA.
        </p>
        <form onSubmit={saveLimit} className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <span className="text-base font-semibold text-foreground">₹</span>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              className="w-32"
              required
            />
          </div>
          <Button type="submit" disabled={limitSaving}>
            <Save className="mr-1 h-4 w-4" />
            {limitSaving ? "Saving…" : "Save limit"}
          </Button>
          {limitSavedAt && !limitError && (
            <span className="text-xs font-medium text-emerald-700">Saved.</span>
          )}
          {limitError && <span className="text-xs font-medium text-rose-700">{limitError}</span>}
        </form>
      </section>

      {/* Account list */}
      <section className="rounded-2xl border border-border bg-white">
        <header className="border-b border-border p-5">
          <h2 className="text-base font-semibold text-foreground">UPI IDs</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Toggle off any ID to skip it without deleting. The picker rotates across the
            active ones in sort order, preferring the least-used today.
          </p>
        </header>
        {accounts.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-muted-foreground">
            No UPI IDs yet. Add your first one below.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-sm font-semibold text-foreground">
                    {account.vpa}
                  </div>
                  {account.name && (
                    <div className="mt-0.5 text-xs text-muted-foreground">{account.name}</div>
                  )}
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={account.active}
                    onChange={(e) => patchAccount(account.id, { active: e.target.checked })}
                    className="h-4 w-4 accent-brand-gold"
                  />
                  {account.active ? "Active" : "Inactive"}
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => removeAccount(account.id)}
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5" /> Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={addAccount} className="space-y-2 border-t border-border p-4">
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input
              placeholder="upi-id@bank"
              value={newVpa}
              onChange={(e) => setNewVpa(e.target.value)}
              required
            />
            <Input
              placeholder="Label (optional)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <Button type="submit" disabled={adding}>
              <Plus className="mr-1 h-4 w-4" />
              {adding ? "Adding…" : "Add UPI ID"}
            </Button>
          </div>
          {addError && <p className="text-xs font-medium text-rose-700">{addError}</p>}
          <p className="text-[11px] text-muted-foreground">
            Format: <code className="font-mono">name@bank</code>. Lowercase, no spaces.
          </p>
        </form>
      </section>
    </div>
  );
}
