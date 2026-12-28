"use client";

import { useRouter } from "next/navigation";
import { Pencil, ArrowRight } from "lucide-react";
import { useCart, type CartLine } from "@/components/cart/useCart";

/**
 * Loads the customer's existing order back into the cart and sends them to
 * /cart in "edit" mode (the cart shows "Update order" and submitting overwrites
 * this order). Server still enforces the campaign cutoff on the actual update.
 */
export function EditOrderButton({
  menuId,
  menuTitle,
  pickupReadyAt,
  pickupUntil,
  lines,
}: {
  menuId: string;
  menuTitle: string;
  pickupReadyAt: string | null;
  pickupUntil: string | null;
  lines: CartLine[];
}) {
  const router = useRouter();

  function edit() {
    useCart
      .getState()
      .loadForEdit(
        menuId,
        menuTitle,
        { pickup_ready_at: pickupReadyAt, pickup_until: pickupUntil },
        lines,
      );
    router.push("/cart");
  }

  return (
    <button
      type="button"
      onClick={edit}
      className="flex w-full items-center justify-between gap-3 rounded-2xl border border-brand-green/30 bg-brand-green/5 px-4 py-3 text-left transition hover:border-brand-green/50"
    >
      <div className="flex items-center gap-2.5">
        <Pencil className="h-4 w-4 text-brand-green" strokeWidth={2.5} />
        <div>
          <div className="text-sm font-semibold text-foreground">Need to change something?</div>
          <div className="text-xs text-muted-foreground">
            Edit your items — it updates this order, no new one.
          </div>
        </div>
      </div>
      <ArrowRight className="h-4 w-4 shrink-0 text-brand-green" strokeWidth={2.5} />
    </button>
  );
}
