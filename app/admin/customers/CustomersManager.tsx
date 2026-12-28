"use client";

import { useEffect, useState, useTransition } from "react";
import { normalizeIndianMobile, phoneInputValue } from "@/lib/phone";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { rupee } from "@/lib/format";
import { PendingAnnouncer, Spinner } from "../_nav/PendingOverlay";
import type { Customer, PaymentTerm } from "@/lib/db/types";
import type { Rider } from "@/lib/db/riders";

export function CustomersManager({
  initial,
  total,
  query: initialQuery,
  page,
  pageSize,
  riders,
}: {
  initial: Customer[];
  total: number;
  query: string;
  page: number;
  pageSize: number;
  riders: Rider[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [creating, setCreating] = useState(false);
  const [isPending, startTransition] = useTransition();

  // Search runs in Postgres now, so it has to reach the server. Debounced so a
  // burst of keystrokes is one query, and it always resets to page 1 — landing
  // on page 4 of a new, shorter result set would show an empty table.
  useEffect(() => {
    if (query === initialQuery) return;
    const t = setTimeout(() => {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      startTransition(() =>
        router.replace(params.toString() ? `/admin/customers?${params}` : "/admin/customers"),
      );
    }, 300);
    return () => clearTimeout(t);
  }, [query, initialQuery, router]);

  const filtered = initial;
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const firstShown = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastShown = Math.min(page * pageSize, total);

  function goToPage(next: number) {
    const params = new URLSearchParams();
    if (initialQuery) params.set("q", initialQuery);
    if (next > 1) params.set("page", String(next));
    startTransition(() =>
      router.push(params.toString() ? `/admin/customers?${params}` : "/admin/customers"),
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Input
            placeholder="Search by name, phone, or pincode…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {isPending && (
            <span className="absolute right-3 top-1/2 -translate-y-1/2">
              <Spinner className="h-4 w-4" />
            </span>
          )}
        </div>
        <Button onClick={() => setCreating(true)}>+ Add customer</Button>
        <PendingAnnouncer show={isPending} />
      </div>

      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>
          {total === 0
            ? initialQuery
              ? `No customers match “${initialQuery}”`
              : "No customers yet"
            : `Showing ${firstShown}–${lastShown} of ${total}`}
        </span>
        {lastPage > 1 && (
          <span className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1 || isPending}
              onClick={() => goToPage(page - 1)}
            >
              Previous
            </Button>
            <span className="tabular-nums">
              Page {page} of {lastPage}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= lastPage || isPending}
              onClick={() => goToPage(page + 1)}
            >
              Next
            </Button>
          </span>
        )}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-xl border border-border bg-white md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">Pincode</th>
              <th className="px-4 py-3">Payment</th>
              <th className="px-4 py-3">Fee override</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-3 font-medium">{c.name ?? "—"}</td>
                <td className="px-4 py-3 font-mono">{c.phone}</td>
                <td className="px-4 py-3 font-mono">{c.default_pincode ?? "—"}</td>
                <td className="px-4 py-3 capitalize">{c.payment_term}</td>
                <td className="px-4 py-3">
                  {c.delivery_fee_override != null ? rupee(Number(c.delivery_fee_override)) : "—"}
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() => setEditing(c)}
                    className="text-brand-green hover:underline"
                  >
                    Edit
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No customers match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <ul className="space-y-2 md:hidden">
        {filtered.map((c) => (
          <li key={c.id} className="rounded-xl border border-border bg-white p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{c.name ?? "—"}</div>
                <div className="mt-0.5 font-mono text-xs text-muted-foreground">{c.phone}</div>
              </div>
              <button
                onClick={() => setEditing(c)}
                className="shrink-0 rounded-md border border-border bg-white px-2 py-1 text-xs font-semibold text-brand-green hover:bg-brand-green/5"
              >
                Edit
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold capitalize text-foreground">
                {c.payment_term}
              </span>
              {c.default_pincode && (
                <span className="font-mono text-muted-foreground">PIN {c.default_pincode}</span>
              )}
              {c.delivery_fee_override != null && (
                <span className="text-muted-foreground">
                  Fee override <span className="font-semibold text-foreground">{rupee(Number(c.delivery_fee_override))}</span>
                </span>
              )}
            </div>
          </li>
        ))}
        {filtered.length === 0 && (
          <li className="rounded-xl border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
            No customers match.
          </li>
        )}
      </ul>

      {(creating || editing) && (
        <CustomerForm
          initial={editing}
          riders={riders}
          onClose={() => {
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
    </div>
  );
}

function CustomerForm({
  initial,
  riders,
  onClose,
  onSaved,
}: {
  initial: Customer | null;
  riders: Rider[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [address, setAddress] = useState(initial?.default_address ?? "");
  const [pincode, setPincode] = useState(initial?.default_pincode ?? "");
  const [paymentTerm, setPaymentTerm] = useState<PaymentTerm>(initial?.payment_term ?? "prepaid");
  const [feeOverride, setFeeOverride] = useState(
    initial?.delivery_fee_override != null ? String(initial.delivery_fee_override) : "",
  );
  const [preferredRiderId, setPreferredRiderId] = useState<string>(
    initial?.preferred_rider_id ?? "",
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const ph = normalizeIndianMobile(phone);
    if (!ph) return setError("Enter a 10-digit mobile number (+91 is fine).");
    if (!name.trim()) return setError("Name is required.");
    if (pincode && !/^\d{6}$/.test(pincode)) return setError("Pincode must be 6 digits.");
    const feeNum = feeOverride.trim() === "" ? null : Number(feeOverride);
    if (feeNum != null && (!Number.isFinite(feeNum) || feeNum < 0)) {
      return setError("Fee override must be a non-negative number or empty.");
    }

    setPending(true);
    const body = {
      phone: ph,
      name: name.trim(),
      default_address: address.trim() || null,
      default_pincode: pincode || null,
      payment_term: paymentTerm,
      delivery_fee_override: feeNum,
      preferred_rider_id: preferredRiderId || null,
      notes: notes.trim() || null,
    };
    const url = initial ? `/api/customers/${initial.id}` : "/api/customers";
    const method = initial ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not save customer.");
      return;
    }
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-12">
      <form
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-xl border border-border bg-white p-6 shadow-xl"
      >
        <h2 className="text-lg font-semibold">{initial ? "Edit customer" : "Add customer"}</h2>

        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Phone (10 digits)">
          <Input
            value={phone}
            onChange={(e) => setPhone(phoneInputValue(e.target.value))}
            disabled={!!initial}
            inputMode="numeric"
          />
        </Field>
        <Field label="Address">
          <textarea
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            rows={3}
            className="w-full resize-none rounded-md border border-input bg-white px-3 py-2 text-base shadow-sm focus-visible:border-brand-green focus-visible:outline-none"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Pincode">
            <Input
              value={pincode}
              onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
            />
          </Field>
          <Field label="Payment term">
            <select
              value={paymentTerm}
              onChange={(e) => setPaymentTerm(e.target.value as PaymentTerm)}
              className="h-11 w-full rounded-md border border-input bg-white px-3 capitalize"
            >
              <option value="prepaid">Prepaid (UPI)</option>
              <option value="cod">Cash on delivery</option>
              <option value="weekly">Weekly billing</option>
              <option value="monthly">Monthly billing</option>
            </select>
          </Field>
        </div>
        <Field label="Delivery fee override (₹, optional)">
          <Input
            value={feeOverride}
            onChange={(e) => setFeeOverride(e.target.value.replace(/[^\d.]/g, ""))}
            placeholder="Leave blank to use pincode fee"
            inputMode="decimal"
          />
        </Field>
        <Field label="Preferred rider (auto-assigned if on duty)">
          <select
            value={preferredRiderId}
            onChange={(e) => setPreferredRiderId(e.target.value)}
            className="h-11 w-full rounded-md border border-input bg-white px-3"
          >
            <option value="">— None —</option>
            {riders.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notes (optional)">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {error && (
          <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          {initial && (
            <button
              type="button"
              onClick={async () => {
                if (
                  !window.confirm(
                    `Delete ${initial.name ?? "this customer"}? Customers with past orders or payments cannot be deleted.`,
                  )
                )
                  return;
                setPending(true);
                const res = await fetch(`/api/customers/${initial.id}`, { method: "DELETE" });
                setPending(false);
                if (!res.ok) {
                  const body = await res.json().catch(() => ({}));
                  setError(body.error ?? "Could not delete customer.");
                  return;
                }
                onSaved();
              }}
              disabled={pending}
              className="mr-auto inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              Delete customer
            </button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}
