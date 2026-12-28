"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Minus,
  Plus,
  ArrowLeft,
  Home,
  Briefcase,
  MapPin,
  ShoppingBag,
  ChevronRight,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { useCart, type CartLine } from "@/components/cart/useCart";
import { useFulfillment } from "@/components/cart/useFulfillment";
import { rupee } from "@/lib/format";
import { resolveDeliveryFeeWithGeo, type ResolvedFee } from "@/lib/deliveryFee";
import type { CustomerAddress } from "@/lib/db/addresses";
import type { PaymentTerm } from "@/lib/db/types";

type CustomerStub = {
  id: string;
  name: string | null;
  default_address: string | null;
  default_pincode: string | null;
  delivery_fee_override: number | null;
  payment_term: PaymentTerm;
};

type StoreConfig = {
  lat: number;
  lng: number;
  address: string;
  perKmFee: number;
  defaultFee: number;
};

export function CartView({
  customer,
  addresses,
  pincodeFees,
  defaultDeliveryFee,
  store,
}: {
  customer: CustomerStub;
  addresses: CustomerAddress[];
  pincodeFees: Record<string, number>;
  defaultDeliveryFee: number;
  store: StoreConfig;
}) {
  const router = useRouter();
  const {
    menu_id,
    menu_title,
    lines,
    editing,
    add,
    dec,
    setQty,
    clear,
    subtotal,
  } = useCart();
  const { choice, addressId } = useFulfillment();

  const [name, setName] = useState(customer.name ?? "");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the server reports the customer already has an order for this menu
  // — we ask them to confirm overwriting it before re-submitting.
  const [confirmExisting, setConfirmExisting] = useState<{ orderNo: string | null } | null>(null);

  const sub = useMemo(() => subtotal(), [lines, subtotal]);

  const selectedAddress = addresses.find((a) => a.id === addressId) ?? null;
  const deliveryChoice = choice ?? "home";
  // Both home (our rider) and partner (Porter/Uber/Dunzo) deliver to a saved
  // address with a fee; only store pickup skips the address + fee.
  const isPickup = deliveryChoice === "pickup";

  // Live fee preview based on the choice persisted from the home sheet.
  const feePreview = useMemo<ResolvedFee | null>(() => {
    if (deliveryChoice === "pickup") {
      return { amount: 0, source: "override", handledByInhouseRider: false };
    }
    if (!selectedAddress) return null;
    return resolveDeliveryFeeWithGeo({
      customerOverride: customer.delivery_fee_override,
      pincodeFees,
      pincode: selectedAddress.pincode,
      destination:
        selectedAddress.lat != null && selectedAddress.lng != null
          ? { lat: Number(selectedAddress.lat), lng: Number(selectedAddress.lng) }
          : null,
      store: { lat: store.lat, lng: store.lng },
    });
  }, [deliveryChoice, selectedAddress, customer.delivery_fee_override, pincodeFees, store]);

  const deliveryFee = feePreview?.amount ?? null;
  // Pincode has no configured fee — shipping isn't decided yet; admin adds it
  // after the order. We hint at this instead of showing a misleading ₹0.
  const shippingUnset =
    deliveryChoice !== "pickup" && !!selectedAddress && feePreview?.source === "unset";
  const total =
    deliveryFee != null && (deliveryChoice === "pickup" || selectedAddress)
      ? sub + deliveryFee
      : null;

  if (!menu_id || lines.length === 0) {
    return (
      <main className="mx-auto max-w-md px-5 py-12 sm:max-w-2xl sm:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 -ml-1 px-1 py-1.5 text-base font-semibold text-foreground"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.5} /> Back to menus
        </Link>
        <h1 className="mt-6 text-2xl font-semibold sm:text-3xl">Your cart is empty</h1>
        <p className="mt-2 text-sm text-muted-foreground sm:text-base">
          Pick today's menu from the home page to get started.
        </p>
      </main>
    );
  }

  /**
   * `editing` decides what this cart MEANS if an order already exists:
   * loaded from that order via the order page, it is the whole order and
   * replaces it; otherwise it holds only what the customer is adding, and the
   * server folds it into what is already there.
   */
  async function submitOrder(confirmEdit: boolean) {
    setPending(true);
    setError(null);
    const payload: Record<string, unknown> = {
      menu_id,
      lines: lines.map((l: CartLine) => ({
        kind: l.kind,
        id: l.id,
        quantity: l.quantity,
      })),
      name: name.trim(),
      delivery_choice: deliveryChoice,
      on_existing: editing ? "replace" : "merge",
    };
    if (note.trim()) payload.delivery_note = note.trim();
    if (confirmEdit) payload.confirm_edit = true;
    if (!isPickup && selectedAddress) {
      payload.delivery_address = selectedAddress.address;
      payload.pincode = selectedAddress.pincode;
      if (selectedAddress.lat != null && selectedAddress.lng != null) {
        payload.address_lat = Number(selectedAddress.lat);
        payload.address_lng = Number(selectedAddress.lng);
      }
    }

    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    setPending(false);

    // Server says this customer already has an order for the menu — ask first.
    if (body.needsConfirm) {
      setConfirmExisting({ orderNo: body.existingOrderNo ?? null });
      return;
    }

    if (!res.ok || !body.order_id) {
      setError(body.error ?? "Could not place order. Please try again.");
      return;
    }

    clear();
    router.replace(`/order/${body.order_id}?placed=1${body.edited ? "&edited=1" : ""}`);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!choice) {
      router.push("/?edit=mode");
      return;
    }
    if (!isPickup && !selectedAddress) {
      router.push("/?edit=mode");
      return;
    }
    if (!name.trim()) return setError("Please tell us your name.");
    // Editing an existing order: the customer already chose to update it via the
    // order page, so go straight through (confirm_edit) — no extra dialog.
    await submitOrder(editing);
  }

  return (
    <main className="mx-auto max-w-md pb-32 sm:max-w-2xl lg:max-w-5xl">
      <header className="sticky top-0 z-10 border-b border-border bg-white/90 px-5 py-4 backdrop-blur sm:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 -ml-1 px-1 py-1.5 text-base font-semibold text-foreground"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.5} /> Back
        </Link>
        <h1 className="mt-3 text-2xl font-semibold sm:text-3xl">Your cart</h1>
        {menu_title && <p className="text-xs text-muted-foreground sm:text-sm">{menu_title}</p>}
      </header>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-8 lg:px-8 lg:pt-6">
        <div className="lg:space-y-6">
          {/* Fulfillment summary — tap to edit on home. */}
          <section className="px-5 pt-5 lg:px-0 lg:pt-0">
            <Link
              href="/?edit=mode"
              className="flex items-center gap-3 rounded-2xl border border-border bg-white p-4 transition hover:border-emerald-500/40"
            >
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                {deliveryChoice === "pickup" ? (
                  <ShoppingBag className="h-5 w-5" />
                ) : (
                  <LabelIconInner label={selectedAddress?.label ?? "Home"} />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                  {deliveryChoice === "pickup" ? "Pickup" : "Delivery to"}
                </div>
                <div className="mt-0.5 truncate text-sm font-bold text-foreground">
                  {deliveryChoice === "pickup"
                    ? "Pickup from store"
                    : (selectedAddress?.label ?? "Choose an address")}
                </div>
                {!isPickup && selectedAddress && (
                  <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                    {selectedAddress.address} · PIN {selectedAddress.pincode}
                  </div>
                )}
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            </Link>
          </section>

          {/* Cart items */}
          <section className="px-5 pt-6 lg:px-0 lg:pt-0">
            <ul className="divide-y divide-border rounded-xl border border-border bg-white">
              {lines.map((l) => (
                <li key={l.id} className="flex items-start justify-between gap-3 p-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-lg leading-none">{l.icon ?? "🍽️"}</span>
                      <span className="text-base font-semibold leading-tight">{l.label}</span>
                    </div>
                    <div className="mt-1 text-sm text-muted-foreground">
                      {rupee(l.unit_price)} × {l.quantity} = {rupee(l.unit_price * l.quantity)}
                    </div>
                  </div>
                  <div className="flex h-9 items-center overflow-hidden rounded-md border border-brand-green text-brand-green">
                    <button
                      type="button"
                      onClick={() => dec(l.id)}
                      className="grid h-full w-9 place-items-center hover:bg-brand-green/5"
                      aria-label="Decrease"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={l.quantity}
                      onChange={(e) => setQty(l.id, Number(e.target.value.replace(/\D/g, "") || 0))}
                      className="h-full w-10 bg-transparent text-center text-sm font-semibold outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        add({
                          kind: l.kind,
                          id: l.id,
                          label: l.label,
                          icon: l.icon,
                          unit_price: l.unit_price,
                        })
                      }
                      className="grid h-full w-9 place-items-center hover:bg-brand-green/5"
                      aria-label="Increase"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="lg:sticky lg:top-24 lg:space-y-6">
          {/* Order summary */}
          <section className="px-5 pt-6 lg:px-0 lg:pt-0">
            <h2 className="mb-2 text-base font-semibold">Bill summary</h2>
            <div className="space-y-2 rounded-xl border border-border bg-white p-4 text-sm">
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Item subtotal</span>
                <span className="font-medium text-foreground">{rupee(sub)}</span>
              </div>
              <div className="flex items-center justify-between text-muted-foreground">
                <span>{deliveryChoice === "pickup" ? "Pickup" : "Delivery"}</span>
                <span className="font-medium text-foreground">
                  {deliveryChoice === "pickup" ? (
                    <span className="text-brand-green">FREE</span>
                  ) : !selectedAddress ? (
                    <span className="text-xs">Pick an address</span>
                  ) : shippingUnset ? (
                    <span className="text-xs text-muted-foreground">To be added</span>
                  ) : deliveryFee != null ? (
                    rupee(deliveryFee)
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </span>
              </div>
              {shippingUnset && (
                <p className="text-xs text-muted-foreground">
                  Shipping charged after order confirmation.
                </p>
              )}
              <div className="flex items-center justify-between border-t border-border pt-2 text-base">
                <span className="font-semibold">Total</span>
                <span className="font-semibold">{total != null ? rupee(total) : "—"}</span>
              </div>
            </div>
          </section>

          <form
            id="cart-checkout-form"
            onSubmit={handleSubmit}
            className="space-y-4 px-5 pt-6 lg:px-0 lg:pt-0"
          >
            <div className="space-y-1.5">
              <label htmlFor="name" className="text-sm font-medium">
                Your name
              </label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="delivery_note" className="text-sm font-medium">
                Delivery instructions{" "}
                <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <textarea
                id="delivery_note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
                rows={2}
                placeholder="e.g. Ring the bell, leave at the door, no spice…"
                className="w-full resize-y rounded-md border border-input bg-white px-3 py-2 text-sm placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-brand-green/40"
              />
            </div>

            {error && (
              <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
                {error}
              </div>
            )}
          </form>
        </div>
      </div>

      {/* Sticky Place-order CTA pinned to the viewport bottom so the user can
          tap it from anywhere on the cart without scrolling. */}
      <div
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-white/95 px-4 pb-[max(env(safe-area-inset-bottom),0.5rem)] pt-3 backdrop-blur sm:px-8"
      >
        <div className="mx-auto max-w-md sm:max-w-2xl lg:max-w-4xl">
          <button
            type="submit"
            form="cart-checkout-form"
            disabled={pending || total == null}
            className="flex w-full items-center justify-center rounded-2xl bg-emerald-600 px-5 py-3.5 text-sm font-bold uppercase tracking-wide text-white shadow-lg shadow-emerald-900/20 ring-1 ring-white/10 transition hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed sm:text-base"
          >
            {pending
              ? editing
                ? "Updating order…"
                : "Placing order…"
              : !choice
                ? "Choose pickup or delivery"
                : !isPickup && !selectedAddress
                  ? "Pick a delivery address"
                  : total == null
                    ? "We don't deliver here yet"
                    : editing
                      ? `Update order · ${rupee(total)}`
                      : `Place order · ${rupee(total)}`}
          </button>
        </div>
      </div>

      {confirmExisting && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add to existing order"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
            <h2 className="text-lg font-bold tracking-tight">Add to your existing order</h2>
            <p className="mt-2 text-sm text-foreground">
              You have already placed an order
              {confirmExisting.orderNo ? ` (${confirmExisting.orderNo})` : ""} for this menu.
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Shall we add these items to it? Everything comes on one bill.
            </p>
            <ul className="mt-3 space-y-1.5 text-xs text-muted-foreground">
              <li>
                • <strong className="text-foreground">Add to order</strong> to keep what you already
                ordered and add the items in your cart to it.
              </li>
              <li>
                • <strong className="text-foreground">Discard</strong> to cancel and keep your
                current order unchanged.
              </li>
            </ul>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmExisting(null)}
                disabled={pending}
                className="inline-flex h-10 items-center rounded-lg border border-border bg-white px-4 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExisting(null);
                  submitOrder(true);
                }}
                disabled={pending}
                className="inline-flex h-10 items-center rounded-lg bg-brand-green px-4 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                {pending ? "Adding…" : "Add to order"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function LabelIconInner({ label }: { label: string }) {
  const lower = label.toLowerCase();
  const Icon = lower.includes("home")
    ? Home
    : lower.includes("work") || lower.includes("office")
      ? Briefcase
      : MapPin;
  return <Icon className="h-5 w-5" />;
}
