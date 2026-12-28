"use client";

import { useRouter } from "next/navigation";
import { normalizeIndianMobile, phoneInputValue } from "@/lib/phone";
import { useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { Rider } from "@/lib/db/riders";

type RiderAvail = Rider & { available_today: boolean };

export function RidersManager({
  date,
  riders,
}: {
  date: string;
  riders: RiderAvail[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<RiderAvail | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Local mirror so the switch/label flips instantly — router.refresh() alone is
  // unreliable in Next 14.2 and made marking look like it didn't stick.
  const [list, setList] = useState<RiderAvail[]>(riders);
  useEffect(() => setList(riders), [riders]);

  async function toggleAvailable(riderId: string, available: boolean) {
    setBusyId(riderId);
    setError(null);
    // Optimistic: reflect the new state immediately.
    setList((prev) =>
      prev.map((r) => (r.id === riderId ? { ...r, available_today: available } : r)),
    );
    const res = await fetch(`/api/admin/riders/${riderId}/availability`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, available }),
    });
    setBusyId(null);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not update availability.");
      // Revert the optimistic change on failure.
      setList((prev) =>
        prev.map((r) => (r.id === riderId ? { ...r, available_today: !available } : r)),
      );
      return;
    }
    router.refresh();
  }

  async function remove(rider: RiderAvail) {
    if (
      !window.confirm(
        `Remove rider "${rider.name}"? Past order assignments stay; future ones won't reach them.`,
      )
    )
      return;
    setBusyId(rider.id);
    setError(null);
    const res = await fetch(`/api/admin/riders/${rider.id}`, { method: "DELETE" });
    setBusyId(null);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not delete rider.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">
          {list.length} {list.length === 1 ? "rider" : "riders"} ·{" "}
          <span className="font-semibold text-foreground">
            {list.filter((r) => r.available_today).length} available today
          </span>
        </div>
        <Button onClick={() => setCreating(true)} size="sm">
          <Plus className="mr-1 h-4 w-4" /> Add rider
        </Button>
      </div>

      {error && (
        <div className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-white md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Name</th>
              <th className="px-4 py-3 font-semibold">Phone</th>
              <th className="px-4 py-3 font-semibold">Available today</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {list.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-3 align-middle">
                  <div className="font-medium">{r.name}</div>
                  <AccessBadges rider={r} />
                  {!r.active && (
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      inactive
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 align-middle font-mono text-xs">{r.phone}</td>
                <td className="px-4 py-3 align-middle">
                  <div className="flex items-center gap-2 text-xs">
                    <Switch
                      checked={r.available_today}
                      onCheckedChange={(next) => toggleAvailable(r.id, next)}
                      disabled={busyId === r.id}
                      size="sm"
                      aria-label={`Toggle ${r.name}`}
                    />
                    <span
                      className={
                        r.available_today
                          ? "font-semibold text-brand-green"
                          : "text-muted-foreground"
                      }
                    >
                      {r.available_today ? "On" : "Off"}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3 align-middle text-right">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setEditing(r)}
                      className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label="Edit rider"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(r)}
                      disabled={busyId === r.id}
                      className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                      aria-label="Delete rider"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-sm text-muted-foreground">
                  No riders yet. Click <strong>Add rider</strong> to get started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <ul className="space-y-2 md:hidden">
        {list.map((r) => (
          <li key={r.id} className="rounded-xl border border-border bg-white p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{r.name}</div>
                <div className="mt-0.5 font-mono text-xs text-muted-foreground">{r.phone}</div>
                <AccessBadges rider={r} />
                {!r.active && (
                  <div className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                    inactive
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditing(r)}
                  className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Edit rider"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(r)}
                  disabled={busyId === r.id}
                  className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                  aria-label="Delete rider"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between rounded-lg bg-muted/30 px-3 py-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Available today
              </span>
              <div className="flex items-center gap-2 text-xs">
                <Switch
                  checked={r.available_today}
                  onCheckedChange={(next) => toggleAvailable(r.id, next)}
                  disabled={busyId === r.id}
                  size="sm"
                  aria-label={`Toggle ${r.name}`}
                />
                <span
                  className={
                    r.available_today
                      ? "font-semibold text-brand-green"
                      : "text-muted-foreground"
                  }
                >
                  {r.available_today ? "On" : "Off"}
                </span>
              </div>
            </div>
          </li>
        ))}
        {list.length === 0 && (
          <li className="rounded-xl border border-dashed border-border bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
            No riders yet. Click <strong>Add rider</strong> to get started.
          </li>
        )}
      </ul>

      {creating && (
        <RiderEditor
          mode="create"
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            router.refresh();
          }}
        />
      )}
      {editing && (
        <RiderEditor
          mode="edit"
          rider={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function RiderEditor({
  mode,
  rider,
  onClose,
  onSaved,
}: {
  mode: "create" | "edit";
  rider?: Rider;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(rider?.name ?? "");
  const [phone, setPhone] = useState(rider?.phone ?? "");
  const [active, setActive] = useState(rider?.active ?? true);
  const [canPickup, setCanPickup] = useState(rider?.can_pickup ?? false);
  const [canPartner, setCanPartner] = useState(rider?.can_partner ?? false);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const trimmedName = name.trim();
    const cleanPhone = normalizeIndianMobile(phone);
    if (!trimmedName) return setErr("Name is required.");
    if (!cleanPhone) return setErr("Enter a 10-digit mobile number (+91 is fine).");

    setPending(true);
    const url = mode === "edit" ? `/api/admin/riders/${rider!.id}` : "/api/admin/riders";
    const method = mode === "edit" ? "PATCH" : "POST";
    const body: Record<string, unknown> = { name: trimmedName, phone: cleanPhone };
    if (mode === "edit") {
      body.active = active;
      body.can_pickup = canPickup;
      body.can_partner = canPartner;
    }

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setErr(body.error ?? "Could not save rider.");
      return;
    }
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-4 rounded-xl border border-border bg-white p-6 shadow-xl"
      >
        <div>
          <h2 className="text-lg font-semibold">
            {mode === "edit" ? "Edit rider" : "Add rider"}
          </h2>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Name
          </span>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Arumugam"
            autoFocus
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Phone (10 digits)
          </span>
          <Input
            value={phone}
            inputMode="numeric"
            onChange={(e) => setPhone(phoneInputValue(e.target.value))}
            placeholder="9876543210"
          />
        </label>

        {mode === "edit" && (
          <label className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2">
            <span className="text-sm font-medium">Active</span>
            <Switch checked={active} onCheckedChange={setActive} size="sm" />
          </label>
        )}

        {mode === "edit" && (
          <div className="space-y-2">
            <label className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/30 px-3 py-2">
              <span>
                <span className="block text-sm font-medium">Pickup orders</span>
                <span className="block text-xs text-muted-foreground">
                  Sees the day&rsquo;s pickup orders in the rider app
                </span>
              </span>
              <Switch checked={canPickup} onCheckedChange={setCanPickup} size="sm" />
            </label>
            <label className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/30 px-3 py-2">
              <span>
                <span className="block text-sm font-medium">Partner orders</span>
                <span className="block text-xs text-muted-foreground">
                  Sees the day&rsquo;s partner (Porter) orders in the rider app
                </span>
              </span>
              <Switch checked={canPartner} onCheckedChange={setCanPartner} size="sm" />
            </label>
          </div>
        )}

        {err && <div className="text-xs text-rose-700">{err}</div>}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : mode === "edit" ? "Save" : "Add rider"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function AccessBadges({ rider }: { rider: Rider }) {
  if (!rider.can_pickup && !rider.can_partner) return null;
  return (
    <div className="mt-1 flex gap-1">
      {rider.can_pickup && (
        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-800">
          Pickup
        </span>
      )}
      {rider.can_partner && (
        <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-800">
          Partner
        </span>
      )}
    </div>
  );
}
