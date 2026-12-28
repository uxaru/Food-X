"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { rupee } from "@/lib/format";
import type { OrderRow } from "@/lib/db/ops";
import type { MenuDetail } from "@/lib/db/menus";
import type { PaymentStatus } from "@/lib/db/types";
import { ScreenshotViewer } from "./ScreenshotViewer";

// "paid" always meant "paid via UPI" here, so a cash settlement got mis-recorded
// as UPI. Split it into an explicit method: paid_cash / paid_upi both resolve to
// payment_status "paid" but carry the real method, which the API records as a
// payment row so revenue reports classify cash vs UPI correctly.
type PayChoice =
  | "pending"
  | "paid"
  | "paid_cash"
  | "paid_upi"
  | "cod"
  | "weekly"
  | "monthly"
  | "received"
  | "handover";

const PAYMENT_OPTIONS: { value: PayChoice; label: string }[] = [
  { value: "pending", label: "Pending — awaiting UPI" },
  { value: "paid_cash", label: "Paid — Cash (COD)" },
  { value: "paid_upi", label: "Paid — UPI" },
  { value: "cod", label: "Cash on delivery (unpaid)" },
  { value: "weekly", label: "Weekly billing" },
  { value: "monthly", label: "Monthly billing" },
  { value: "received", label: "Received (cash with rider)" },
  { value: "handover", label: "Handover (with rider)" },
];

function resolvePay(choice: PayChoice): {
  payment_status: PaymentStatus;
  paid_method?: "cash" | "upi";
} {
  if (choice === "paid_cash") return { payment_status: "paid", paid_method: "cash" };
  if (choice === "paid_upi") return { payment_status: "paid", paid_method: "upi" };
  return { payment_status: choice as PaymentStatus };
}

type LineDraft = {
  /** Stable client-side key for React reconciliation */
  key: string;
  dish_id: string | null;
  combo_id: string | null;
  label: string;
  quantity: number;
  unit_price: number;
};

type AddOption = {
  key: string;
  dish_id: string | null;
  combo_id: string | null;
  label: string;
  unit_price: number;
};

let lineKeySeed = 0;
const nextKey = () => `l-${++lineKeySeed}`;

export function OrderEditor({
  order,
  menu,
  open,
  onClose,
}: {
  order: OrderRow;
  menu: MenuDetail | null;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [lines, setLines] = useState<LineDraft[]>(() =>
    order.items.map((it) => ({
      key: nextKey(),
      dish_id: it.dish_id,
      combo_id: it.combo_id,
      label: it.label,
      quantity: it.quantity,
      unit_price: Number(it.unit_price),
    })),
  );
  const [address, setAddress] = useState(order.delivery_address ?? "");
  const [pincode, setPincode] = useState(order.pincode ?? "");
  const [deliveryFee, setDeliveryFee] = useState(String(Number(order.delivery_fee)));
  const [payChoice, setPayChoice] = useState<PayChoice>(order.payment_status as PayChoice);

  // Reset draft state when admin opens the editor on a different order.
  useEffect(() => {
    if (!open) return;
    setLines(
      order.items.map((it) => ({
        key: nextKey(),
        dish_id: it.dish_id,
        combo_id: it.combo_id,
        label: it.label,
        quantity: it.quantity,
        unit_price: Number(it.unit_price),
      })),
    );
    setAddress(order.delivery_address ?? "");
    setPincode(order.pincode ?? "");
    setDeliveryFee(String(Number(order.delivery_fee)));
    setPayChoice(order.payment_status as PayChoice);
    setError(null);
  }, [open, order]);

  // Lock body scroll while open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const subtotal =
    Math.round(
      lines.reduce((sum, l) => sum + l.quantity * l.unit_price, 0) * 100,
    ) / 100;
  const feeNumber = Number(deliveryFee);
  const total =
    Number.isFinite(feeNumber) && feeNumber >= 0
      ? Math.round((subtotal + feeNumber) * 100) / 100
      : null;

  const addOptions: AddOption[] = menu
    ? [
        ...menu.combos.map((c) => ({
          key: `combo-${c.id}`,
          dish_id: null,
          combo_id: c.id,
          label: c.label,
          unit_price: Number(c.price),
        })),
        ...menu.items.map((it) => ({
          key: `dish-${it.id}`,
          dish_id: it.dish.id,
          combo_id: null,
          label: it.dish.name,
          unit_price: Number(it.price_override ?? it.dish.default_price),
        })),
      ]
    : [];

  function addLineFromOption(key: string) {
    const opt = addOptions.find((o) => o.key === key);
    if (!opt) return;
    setLines((prev) => {
      // If this dish/combo is already in the order, bump its quantity instead
      // of adding a duplicate line.
      const idx = prev.findIndex(
        (l) =>
          (opt.dish_id != null && l.dish_id === opt.dish_id) ||
          (opt.combo_id != null && l.combo_id === opt.combo_id),
      );
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, quantity: Math.min(99, l.quantity + 1) } : l,
        );
      }
      return [
        ...prev,
        {
          key: nextKey(),
          dish_id: opt.dish_id,
          combo_id: opt.combo_id,
          label: opt.label,
          quantity: 1,
          unit_price: opt.unit_price,
        },
      ];
    });
  }

  function patchLine(key: string, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (lines.length === 0) {
      setError("An order must have at least one item.");
      return;
    }
    if (!Number.isFinite(feeNumber) || feeNumber < 0) {
      setError("Enter a valid delivery fee.");
      return;
    }
    if (address.trim().length < 3) {
      setError("Enter a valid delivery address.");
      return;
    }
    const cleanedPincode = pincode.trim();
    if (cleanedPincode && !/^\d{6}$/.test(cleanedPincode)) {
      setError("Pincode should be 6 digits.");
      return;
    }
    setPending(true);
    const pay = resolvePay(payChoice);
    const res = await fetch(`/api/admin/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        payment_status: pay.payment_status,
        ...(pay.paid_method ? { paid_method: pay.paid_method } : {}),
        delivery_fee: Math.round(feeNumber * 100) / 100,
        delivery_address: address.trim(),
        pincode: cleanedPincode || null,
        items: lines.map((l) => ({
          dish_id: l.dish_id,
          combo_id: l.combo_id,
          label: l.label,
          quantity: l.quantity,
          unit_price: Math.round(l.unit_price * 100) / 100,
        })),
      }),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not save order.");
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <>
      <div
        aria-hidden
        onClick={onClose}
        className={[
          "fixed inset-0 z-40 bg-black/50 transition-opacity duration-200",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
        ].join(" ")}
      />
      <div
        role="dialog"
        aria-modal={open}
        aria-label={`Edit order ${order.order_no ?? "#" + order.id.slice(0, 8)}`}
        className={[
          "fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[90vh] max-w-2xl overflow-y-auto rounded-t-3xl bg-white shadow-2xl transition-transform duration-300 ease-out",
          open ? "translate-y-0" : "translate-y-full",
        ].join(" ")}
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border bg-white px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Edit order · {order.order_no ?? `#${order.id.slice(0, 8)}`}
            </div>
            <div className="mt-0.5 truncate text-base font-bold">
              {order.customer.name ?? "Customer"}
            </div>
            <div className="text-xs text-muted-foreground">{order.customer.phone}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <form onSubmit={save} className="space-y-6 px-5 py-5 sm:px-6">
          <section>
            <h3 className="mb-2 text-sm font-semibold">Items</h3>
            <ul className="space-y-2">
              {lines.map((l) => (
                <li
                  key={l.key}
                  className="grid grid-cols-[minmax(0,1fr)_72px_84px_36px] items-center gap-2 rounded-xl border border-border bg-white p-2"
                >
                  <Input
                    value={l.label}
                    onChange={(e) => patchLine(l.key, { label: e.target.value })}
                    className="h-9 text-sm"
                    aria-label="Item label"
                  />
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={99}
                    value={l.quantity}
                    onChange={(e) =>
                      patchLine(l.key, {
                        quantity: Math.max(1, Math.min(99, Number(e.target.value) || 1)),
                      })
                    }
                    className="h-9 text-right text-sm tabular-nums"
                    aria-label="Quantity"
                  />
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    value={l.unit_price}
                    onChange={(e) =>
                      patchLine(l.key, {
                        unit_price: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="h-9 text-right text-sm tabular-nums"
                    aria-label="Unit price"
                  />
                  <button
                    type="button"
                    onClick={() => removeLine(l.key)}
                    aria-label="Remove item"
                    className="grid h-9 w-9 place-items-center rounded-md text-muted-foreground hover:bg-rose-50 hover:text-rose-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>

            {addOptions.length > 0 ? (
              <div className="mt-3">
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      addLineFromOption(e.target.value);
                      e.target.value = "";
                    }
                  }}
                  className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm"
                >
                  <option value="">+ Add item from menu…</option>
                  {addOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label} — {rupee(opt.unit_price)}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="mt-3 text-xs text-muted-foreground">
                Menu detail unavailable — only existing items can be edited.
              </div>
            )}
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Delivery</h3>
            <div className="space-y-2">
              <textarea
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                rows={3}
                placeholder="Delivery address"
                className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Pincode
                  </label>
                  <Input
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    placeholder="600001"
                    className="mt-1 h-9 text-sm"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Delivery fee (₹)
                  </label>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    value={deliveryFee}
                    onChange={(e) => setDeliveryFee(e.target.value)}
                    className="mt-1 h-9 text-sm tabular-nums"
                  />
                </div>
              </div>
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Payment method</h3>
            <select
              value={payChoice}
              onChange={(e) => setPayChoice(e.target.value as PayChoice)}
              className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
              aria-label="Payment method"
            >
              {/* Already-paid orders show a neutral "settled" option so re-saving
                  doesn't re-stamp a method; pick Cash/UPI to (re)record one. */}
              {order.payment_status === "paid" && (
                <option value="paid">Paid (settled)</option>
              )}
              {PAYMENT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {order.upi_utr && (
              <p className="mt-2 text-xs text-muted-foreground">
                UTR: <span className="font-medium text-foreground">{order.upi_utr}</span>
              </p>
            )}
            {order.upi_screenshot_path && (
              <div className="mt-2">
                <ScreenshotViewer orderId={order.id} label="View payment screenshot" />
              </div>
            )}
          </section>

          <section className="rounded-xl bg-muted/40 p-3 text-sm tabular-nums">
            <div className="flex items-center justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span>{rupee(subtotal)}</span>
            </div>
            <div className="flex items-center justify-between text-muted-foreground">
              <span>Delivery</span>
              <span>{Number.isFinite(feeNumber) ? rupee(feeNumber) : "—"}</span>
            </div>
            <div className="mt-1 flex items-center justify-between border-t border-border pt-2 font-semibold">
              <span>Total</span>
              <span>{total != null ? rupee(total) : "—"}</span>
            </div>
          </section>

          {error && (
            <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}
