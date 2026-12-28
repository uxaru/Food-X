"use client";

import { useEffect, useState } from "react";
import { normalizeIndianMobile, phoneInputValue } from "@/lib/phone";
import { useRouter } from "next/navigation";
import { Minus, Plus, Search, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { rupee, formatMealLabel } from "@/lib/format";
import { resolveDeliveryFee } from "@/lib/deliveryFee";
import type { Customer, PaymentStatus, PaymentTerm } from "@/lib/db/types";
import type { MenuDetail } from "@/lib/db/menus";

type Line = { kind: "item" | "combo"; id: string; label: string; unit_price: number; quantity: number };

export function NewOrderView({
  customers,
  menus,
  pincodeFees,
  initialMenuId,
}: {
  customers: Customer[];
  menus: MenuDetail[];
  pincodeFees: Record<string, number>;
  /** Pre-selected campaign — usually `?menu=…` from the live dashboard. */
  initialMenuId?: string | null;
}) {
  const router = useRouter();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [newCustomer, setNewCustomer] = useState(false);
  const [query, setQuery] = useState("");
  const [menuId, setMenuId] = useState<string | null>(
    initialMenuId ?? menus[0]?.id ?? null,
  );
  const [lines, setLines] = useState<Line[]>([]);
  const [address, setAddress] = useState("");
  const [pincode, setPincode] = useState("");
  const [deliveryChoice, setDeliveryChoice] = useState<"home" | "pickup" | "partner">("home");
  const [paymentChoice, setPaymentChoice] = useState<PaymentStatus>("pending");
  const [utr, setUtr] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const menu = menus.find((m) => m.id === menuId) ?? null;

  const SEARCH_MIN = 3;
  const searching = query.trim().length >= SEARCH_MIN;
  const [results, setResults] = useState<Customer[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  // Server-side search: query the DB as the admin types (debounced) instead of
  // shipping the whole ~2.5k-customer directory to the browser. Keeps the page
  // light and returns only matching rows.
  useEffect(() => {
    const q = query.trim();
    if (q.length < SEARCH_MIN) {
      setResults([]);
      setSearchLoading(false);
      return;
    }
    let active = true;
    setSearchLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/customers?q=${encodeURIComponent(q)}`);
        const body = await res.json().catch(() => ({}));
        if (active) setResults(Array.isArray(body.customers) ? (body.customers as Customer[]) : []);
      } catch {
        if (active) setResults([]);
      } finally {
        if (active) setSearchLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query]);

  const matches = searching ? results : customers;

  function pickCustomer(c: Customer) {
    setCustomer(c);
    setQuery("");
    setAddress(c.default_address ?? "");
    setPincode(c.default_pincode ?? "");
    setPaymentChoice(derivePaymentDefault(c.payment_term));
    setNewCustomer(false);
  }

  function add(line: Omit<Line, "quantity">) {
    setLines((ls) => {
      const existing = ls.find((l) => l.id === line.id);
      if (existing) return ls.map((l) => (l.id === line.id ? { ...l, quantity: l.quantity + 1 } : l));
      return [...ls, { ...line, quantity: 1 }];
    });
  }
  function dec(id: string) {
    setLines((ls) =>
      ls.map((l) => (l.id === id ? { ...l, quantity: l.quantity - 1 } : l)).filter((l) => l.quantity > 0),
    );
  }

  const subtotal = lines.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  const deliveryFee =
    customer && deliveryChoice !== "pickup"
      ? resolveDeliveryFee({
          customerOverride:
            customer.delivery_fee_override != null ? Number(customer.delivery_fee_override) : null,
          pincodeFees,
          pincode,
        })
      : 0;
  const total = subtotal + deliveryFee;

  async function createOrder() {
    setError(null);
    if (!customer) return setError("Pick or create a customer.");
    if (!menuId) return setError("Pick a menu.");
    if (lines.length === 0) return setError("Add at least one item.");
    if (deliveryChoice !== "pickup") {
      if (!address.trim()) return setError("Address is required for home / partner delivery.");
      if (!/^\d{6}$/.test(pincode)) return setError("Pincode must be 6 digits.");
    }
    // UTR is optional when an admin marks an order paid (e.g. cash/manual UPI
    // with no reference). Only validate the format if one was actually entered.
    const utrClean = utr.replace(/\s/g, "");
    if (paymentChoice === "paid" && utrClean && !/^\d{10,22}$/.test(utrClean)) {
      return setError("UTR should be 10–22 digits.");
    }

    setSaving(true);
    const res = await fetch("/api/admin/new-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: customer.id,
        menu_id: menuId,
        lines: lines.map((l) => ({ kind: l.kind, id: l.id, quantity: l.quantity })),
        delivery_choice: deliveryChoice,
        delivery_address: deliveryChoice !== "pickup" ? address.trim() : undefined,
        pincode: deliveryChoice !== "pickup" ? pincode : null,
        payment_status: paymentChoice,
        upi_utr: paymentChoice === "paid" && utrClean ? utrClean : null,
      }),
    });
    setSaving(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? "Could not create order.");
      return;
    }
    router.push(`/admin/orders?date=${menu?.meal_date}`);
    router.refresh();
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
      <aside className="space-y-4">
        <div className="rounded-xl border border-border bg-white p-4">
          <h2 className="text-sm font-semibold">1. Customer</h2>
          {customer ? (
            <div className="mt-3 rounded-md border border-brand-green/40 bg-brand-green/5 p-3 text-sm">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-semibold">{customer.name ?? "—"}</div>
                  <div className="text-xs text-muted-foreground">{customer.phone}</div>
                  <div className="mt-1 text-xs capitalize text-muted-foreground">
                    {customer.payment_term} ·{" "}
                    {customer.default_pincode ? `PIN ${customer.default_pincode}` : "no pincode"}
                  </div>
                </div>
                <button
                  onClick={() => setCustomer(null)}
                  className="text-muted-foreground hover:text-danger"
                  aria-label="Clear"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : newCustomer ? (
            <NewCustomerForm
              onCreated={(c) => pickCustomer(c)}
              onCancel={() => setNewCustomer(false)}
            />
          ) : (
            <div className="mt-3 space-y-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, phone, pincode"
                  className="pl-9"
                />
              </div>
              <div className="text-[11px] text-muted-foreground">
                {searching ? (
                  searchLoading ? (
                    <>Searching…</>
                  ) : (
                    <>
                      {matches.length} {matches.length === 1 ? "customer" : "customers"} matched
                    </>
                  )
                ) : query.trim().length > 0 ? (
                  <>Keep typing — search starts at {SEARCH_MIN} characters</>
                ) : (
                  <>Type a name, phone, or pincode to search</>
                )}
              </div>
              <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
                {matches.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => pickCustomer(c)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                    >
                      <span>
                        <span className="font-medium">{c.name ?? "—"}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{c.phone}</span>
                      </span>
                      <span className="text-xs capitalize text-muted-foreground">
                        {c.payment_term}
                      </span>
                    </button>
                  </li>
                ))}
                {searching && !searchLoading && matches.length === 0 && (
                  <li className="px-3 py-4 text-center text-xs text-muted-foreground">
                    No matches.
                  </li>
                )}
              </ul>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => setNewCustomer(true)}
              >
                <UserPlus className="h-4 w-4" /> New customer
              </Button>
            </div>
          )}
        </div>

        {customer && (
          <div className="rounded-xl border border-border bg-white p-4">
            <h2 className="text-sm font-semibold">2. Delivery</h2>
            <div className="mt-3 space-y-3">
              <div className="space-y-1.5">
                <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Delivery type
                </span>
                <div className="space-y-2">
                  <DeliveryTypeButton
                    label="Home delivery (our rider)"
                    active={deliveryChoice === "home"}
                    onClick={() => setDeliveryChoice("home")}
                  />
                  <DeliveryTypeButton
                    label="Partner pickup (Porter / Uber / Dunzo)"
                    active={deliveryChoice === "partner"}
                    onClick={() => setDeliveryChoice("partner")}
                  />
                  <DeliveryTypeButton
                    label="Pickup at store"
                    active={deliveryChoice === "pickup"}
                    onClick={() => setDeliveryChoice("pickup")}
                  />
                </div>
              </div>
              {deliveryChoice !== "pickup" ? (
                <>
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Address
                    </span>
                    <textarea
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      rows={3}
                      className="w-full resize-none rounded-md border border-input bg-white px-3 py-2 text-sm shadow-sm focus-visible:border-brand-green focus-visible:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Pincode
                    </span>
                    <Input
                      value={pincode}
                      onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      inputMode="numeric"
                    />
                    <div className="text-xs text-muted-foreground">
                      {pincode.length === 6
                        ? pincode in pincodeFees
                          ? `Delivery fee: ${rupee(deliveryFee)}${
                              customer.delivery_fee_override != null ? " (customer override)" : ""
                            }`
                          : "⚠ This pincode isn't in the fee table — add it first."
                        : "Enter 6 digits."}
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-md border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  Customer picks up at the store — no delivery address or fee.
                </div>
              )}
            </div>
          </div>
        )}

        {customer && (
          <div className="rounded-xl border border-border bg-white p-4">
            <h2 className="text-sm font-semibold">3. Payment</h2>
            <div className="mt-3 space-y-2">
              <Choice
                label="Pending UPI — customer will pay"
                value="pending"
                current={paymentChoice}
                onChange={setPaymentChoice}
              />
              <Choice
                label="Already paid via UPI"
                value="paid"
                current={paymentChoice}
                onChange={setPaymentChoice}
              />
              <Choice
                label="Cash on delivery"
                value="cod"
                current={paymentChoice}
                onChange={setPaymentChoice}
              />
              <Choice
                label="Weekly billing"
                value="weekly"
                current={paymentChoice}
                onChange={setPaymentChoice}
              />
              <Choice
                label="Monthly billing"
                value="monthly"
                current={paymentChoice}
                onChange={setPaymentChoice}
              />
              {paymentChoice === "paid" && (
                <Input
                  className="mt-2"
                  placeholder="UTR from UPI (optional)"
                  inputMode="numeric"
                  value={utr}
                  onChange={(e) => setUtr(e.target.value.replace(/\D/g, ""))}
                />
              )}
            </div>
          </div>
        )}
      </aside>

      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">4. Menu</h2>
            <select
              value={menuId ?? ""}
              onChange={(e) => {
                setMenuId(e.target.value || null);
                setLines([]);
              }}
              className="h-9 rounded-md border border-input bg-white px-3 text-sm"
            >
              {menus.length === 0 && <option value="">No live menus</option>}
              {menus.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatMealLabel(m.meal_type)} · {m.title} · {m.meal_date}
                </option>
              ))}
            </select>
          </div>

          {menu ? (
            <div className="mt-4 space-y-4">
              {menu.combos.length > 0 && (
                <div>
                  <div className="mb-2 text-xs font-medium uppercase tracking-wider text-brand-gold">
                    Combos
                  </div>
                  <ul className="space-y-2">
                    {menu.combos.map((c) => {
                      const q = lines.find((l) => l.id === c.id)?.quantity ?? 0;
                      return (
                        <li
                          key={c.id}
                          className="flex items-center justify-between rounded-md border border-border bg-white p-3"
                        >
                          <div>
                            <div className="text-sm font-medium">{c.label}</div>
                            <div className="text-xs text-brand-green">
                              {rupee(Number(c.price))}
                            </div>
                          </div>
                          <Stepper
                            q={q}
                            onInc={() =>
                              add({
                                kind: "combo",
                                id: c.id,
                                label: c.label,
                                unit_price: Number(c.price),
                              })
                            }
                            onDec={() => dec(c.id)}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div>
                <div className="mb-2 text-xs font-medium uppercase tracking-wider text-brand-gold">
                  Items
                </div>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {menu.items.map((it) => {
                    const q = lines.find((l) => l.id === it.id)?.quantity ?? 0;
                    const price = Number(it.price_override ?? it.dish.default_price);
                    const remaining = it.remaining ?? null; // null = unlimited
                    const soldOut = remaining != null && remaining <= 0;
                    const atMax = remaining != null && q >= remaining;
                    return (
                      <li
                        key={it.id}
                        className="flex items-center justify-between gap-3 p-3"
                      >
                        <div className="flex-1">
                          <div className="flex items-center gap-2 text-sm">
                            <span>{it.dish.icon ?? "🍽️"}</span>
                            <span className="font-medium">{it.dish.name}</span>
                            {soldOut ? (
                              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                Sold out
                              </span>
                            ) : (
                              remaining != null && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700">
                                  {remaining} left
                                </span>
                              )
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {rupee(price)}
                          </div>
                        </div>
                        {soldOut ? (
                          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Sold out
                          </span>
                        ) : (
                          <Stepper
                            q={q}
                            onInc={() =>
                              !atMax &&
                              add({
                                kind: "item",
                                id: it.id,
                                label: it.dish.name,
                                unit_price: price,
                              })
                            }
                            onDec={() => dec(it.id)}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              No live menus. Publish one from Menus first.
            </p>
          )}
        </div>

        <div className="rounded-xl border border-border bg-white p-4">
          <h2 className="text-sm font-semibold">5. Summary</h2>
          {lines.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Add items to see totals.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border text-sm">
              {lines.map((l) => (
                <li key={l.id} className="flex items-center justify-between py-2">
                  <span>
                    {l.quantity}× {l.label}
                  </span>
                  <span>{rupee(l.unit_price * l.quantity)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 space-y-1 border-t border-border pt-3 text-sm">
            <Row label="Subtotal" value={rupee(subtotal)} />
            <Row label="Delivery" value={rupee(deliveryFee)} />
            <Row label="Total" value={rupee(total)} strong />
          </div>

          {error && (
            <div className="mt-3 rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
              {error}
            </div>
          )}

          <Button
            onClick={createOrder}
            disabled={saving || !customer || !menuId || lines.length === 0}
            className="mt-4 w-full"
          >
            {saving ? "Creating…" : `Create order · ${rupee(total)}`}
          </Button>
        </div>
      </div>
    </div>
  );
}

function DeliveryTypeButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full rounded-md border px-3 py-2 text-left text-sm font-medium transition ${
        active
          ? "border-brand-green bg-brand-green/5 text-brand-green"
          : "border-border bg-white text-foreground hover:border-brand-green/60"
      }`}
    >
      {label}
    </button>
  );
}

function derivePaymentDefault(term: PaymentTerm): PaymentStatus {
  if (term === "cod") return "cod";
  if (term === "weekly") return "weekly";
  if (term === "monthly") return "monthly";
  return "pending";
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={strong ? "font-semibold" : "text-muted-foreground"}>{label}</span>
      <span className={strong ? "font-semibold" : ""}>{value}</span>
    </div>
  );
}

function Choice({
  label,
  value,
  current,
  onChange,
}: {
  label: string;
  value: PaymentStatus;
  current: PaymentStatus;
  onChange: (v: PaymentStatus) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-white px-3 py-2 text-sm hover:border-brand-green/60">
      <input
        type="radio"
        checked={current === value}
        onChange={() => onChange(value)}
        className="accent-brand-green"
      />
      {label}
    </label>
  );
}

function Stepper({ q, onInc, onDec }: { q: number; onInc: () => void; onDec: () => void }) {
  if (q === 0) {
    return (
      <Button variant="outline" size="sm" onClick={onInc}>
        ADD
      </Button>
    );
  }
  return (
    <div className="flex h-9 items-center overflow-hidden rounded-md border border-brand-green text-brand-green">
      <button onClick={onDec} className="grid h-full w-9 place-items-center hover:bg-brand-green/5">
        <Minus className="h-4 w-4" />
      </button>
      <span className="w-8 text-center text-sm font-semibold">{q}</span>
      <button onClick={onInc} className="grid h-full w-9 place-items-center hover:bg-brand-green/5">
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

function NewCustomerForm({
  onCreated,
  onCancel,
}: {
  onCreated: (c: Customer) => void;
  onCancel: () => void;
}) {
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [pin, setPin] = useState("");
  const [term, setTerm] = useState<PaymentTerm>("prepaid");
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const ph = normalizeIndianMobile(phone);
    if (!ph) return setErr("Enter a 10-digit mobile number (+91 is fine).");
    if (!name.trim()) return setErr("Name is required.");
    if (pin && !/^\d{6}$/.test(pin)) return setErr("Pincode must be 6 digits.");
    setPending(true);
    const res = await fetch("/api/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: ph,
        name: name.trim(),
        default_address: address.trim() || null,
        default_pincode: pin || null,
        payment_term: term,
      }),
    });
    setPending(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(body.error ?? "Could not create customer.");
      return;
    }
    onCreated(body.customer as Customer);
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2">
      <Input
        placeholder="10-digit phone"
        inputMode="numeric"
        value={phone}
        onChange={(e) => setPhone(phoneInputValue(e.target.value))}
      />
      <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <textarea
        placeholder="Address"
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        rows={2}
        className="w-full resize-none rounded-md border border-input bg-white px-3 py-2 text-sm focus-visible:border-brand-green focus-visible:outline-none"
      />
      <div className="grid grid-cols-2 gap-2">
        <Input
          placeholder="Pincode"
          inputMode="numeric"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
        <select
          value={term}
          onChange={(e) => setTerm(e.target.value as PaymentTerm)}
          className="h-11 rounded-md border border-input bg-white px-3 text-sm capitalize"
        >
          <option value="prepaid">Prepaid</option>
          <option value="cod">COD</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </select>
      </div>
      {err && <div className="text-xs text-danger">{err}</div>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={onCancel} className="flex-1">
          Cancel
        </Button>
        <Button type="submit" disabled={pending} className="flex-1">
          {pending ? "…" : "Create"}
        </Button>
      </div>
    </form>
  );
}
