"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight, Clock, Navigation, ShoppingBag } from "lucide-react";
import { useCart } from "@/components/cart/useCart";
import { useFulfillment } from "@/components/cart/useFulfillment";
import { DeliveryModeSheet } from "@/components/DeliveryModeSheet";
import { CutoffCountdown } from "@/components/CutoffCountdown";
import { rupee, formatMealLabel } from "@/lib/format";
import type { MenuDetail } from "@/lib/db/menus";
import type { CustomerAddress } from "@/lib/db/addresses";

const MEAL_EMOJI: Record<string, string> = {
  lunch: "🍱",
  dinner: "🍛",
  festival: "✨",
};

export function HomeView({
  menus,
  signedIn,
  contactPhone,
  addresses,
}: {
  menus: MenuDetail[];
  signedIn: boolean;
  contactPhone: string;
  addresses: CustomerAddress[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { choice, addressId, sheetSeen } = useFulfillment();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  // Tracks whether zustand has hydrated from localStorage — avoids opening the
  // sheet on first render before the persisted state arrives.
  useEffect(() => {
    setHydrated(true);
  }, []);

  // Auto-open on first visit (no persisted choice yet). For signed-out users we
  // still let them browse menus first; the sheet appears once they sign in.
  useEffect(() => {
    if (!hydrated || !signedIn) return;
    if (!sheetSeen) setSheetOpen(true);
  }, [hydrated, signedIn, sheetSeen]);

  // ?edit=mode opens the sheet on demand (e.g. tapped from the cart summary).
  useEffect(() => {
    if (searchParams.get("edit") === "mode") {
      setSheetOpen(true);
      // strip the query so a back-nav doesn't reopen
      router.replace("/", { scroll: false });
    }
  }, [searchParams, router]);

  const selectedAddress = addresses.find((a) => a.id === addressId) ?? null;
  const isPickup = choice === "pickup";
  const display = isPickup
    ? { label: "Pickup from store", line: "You'll collect at the store" }
    : selectedAddress
      ? { label: selectedAddress.label, line: selectedAddress.address }
      : addresses[0]
        ? { label: addresses[0].label, line: addresses[0].address }
        : { label: "Add address", line: "Tell us where to deliver" };

  return (
    <section className="px-5 pb-2 pt-6 sm:px-8 sm:pt-10">
      {/* Location row — opens the bottom sheet. */}
      <button
        type="button"
        onClick={() => {
          if (!signedIn) {
            router.push("/login?next=%2F%3Fedit%3Dmode");
            return;
          }
          setSheetOpen(true);
        }}
        className="flex w-full min-w-0 items-start gap-2 text-left"
      >
        {isPickup ? (
          <ShoppingBag className="mt-1.5 h-5 w-5 shrink-0 text-foreground" strokeWidth={2.5} />
        ) : (
          <Navigation className="mt-1.5 h-5 w-5 shrink-0 text-foreground" strokeWidth={2.5} />
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xl font-bold leading-tight text-foreground">
            <span className="truncate">{display.label}</span>
            {isPickup && (
              <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-700">
                Pickup
              </span>
            )}
            <ChevronDown className="h-4 w-4 shrink-0 text-foreground/70" strokeWidth={2.5} />
          </div>
          <div className="mt-1 truncate text-[13px] font-medium text-muted-foreground">
            {display.line}
          </div>
        </div>
      </button>

      {menus.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-muted p-8 text-center text-sm text-muted-foreground">
          No menu is live right now. Check back soon — usually published by 8 PM the previous
          night.
        </div>
      ) : (
        <ul className="mt-6 space-y-3">
          {menus.map((menu) => (
            <li key={menu.id}>
              <MenuCard menu={menu} />
            </li>
          ))}
        </ul>
      )}

      <div className="mt-7">
        <BulkOrderBanner phone={contactPhone} />
      </div>

      <DeliveryModeSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        addresses={addresses}
        signedIn={signedIn}
      />
    </section>
  );
}


function MenuCard({ menu }: { menu: MenuDetail }) {
  const itemCount = menu.items.length + menu.combos.length;
  return (
    <Link
      href={`/menu/${menu.meal_type}/${menu.meal_date}`}
      className="block rounded-2xl border border-border bg-white p-4 transition hover:border-brand-gold/50 hover:shadow-md sm:p-5"
    >
      <div className="flex items-start gap-4">
        <span
          aria-hidden
          className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-3xl ring-1 ring-emerald-100"
        >
          {MEAL_EMOJI[menu.meal_type] ?? "🍽️"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-brand-gold">
            {formatMealLabel(menu.meal_type)}
          </div>
          <div className="mt-1 truncate text-lg font-bold leading-tight tracking-tight">
            {menu.title}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="text-muted-foreground">
              {itemCount} {itemCount === 1 ? "item" : "items"}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3 text-muted-foreground" />
              <CutoffCountdown mealDate={menu.meal_date} cutoffTime={menu.cutoff_time} />
            </span>
          </div>
        </div>
        <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-brand-gold" strokeWidth={2.5} />
      </div>
    </Link>
  );
}

function BulkOrderBanner({ phone }: { phone: string }) {
  const digits = phone.replace(/\D/g, "");
  return (
    <a
      href={`tel:+91${digits}`}
      className="group relative block overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-700 via-emerald-600 to-emerald-500 p-5 shadow-lg shadow-emerald-900/20 ring-1 ring-emerald-700/40 transition hover:shadow-emerald-900/30 active:scale-[0.99] sm:p-6"
    >
      {/* Decorative sparkles + thali in the background, behind the text */}
      <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <span className="absolute -right-6 -top-2 h-32 w-32 rounded-full bg-white/10 blur-2xl" />
        <span className="absolute right-10 top-3 h-2 w-2 rounded-full bg-white/40" />
        <span className="absolute right-20 top-10 h-1.5 w-1.5 rounded-full bg-white/30" />
        <span className="absolute right-4 bottom-4 h-1.5 w-1.5 rounded-full bg-white/30" />
      </span>

      {/* Big food collage on the right */}
      <span
        aria-hidden
        className="pointer-events-none absolute -right-2 top-1/2 -translate-y-1/2 select-none text-[80px] leading-none opacity-90 sm:-right-1 sm:text-[96px]"
      >
        <span className="block">🍱</span>
      </span>

      <div className="relative max-w-[60%]">
        <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-white/75">
          Catering &amp; events
        </div>
        <div className="mt-2 flex items-baseline gap-2 text-2xl font-black leading-[1.05] tracking-tight text-white sm:text-3xl">
          <span>BULK</span>
          <span className="text-amber-200">ORDERS</span>
        </div>
        <p className="mt-2 text-xs font-medium leading-snug text-white/80 sm:text-sm">
          Functions, parties, get-togethers — we cook for the crowd.
        </p>
        <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 shadow-sm transition group-hover:bg-amber-50">
          Contact us
          <ChevronRight className="h-3 w-3" strokeWidth={3} />
        </span>
      </div>
    </a>
  );
}

/**
 * Sticky cart bar shown above the bottom nav whenever there are items in the
 * cart. Lives in this file so it shares the same imports as HomeView. Used by
 * <BottomBars/> in components/BottomBars.tsx.
 */
export function CartFloater() {
  const { lines, totalQuantity, subtotal, menu_title } = useCart();
  if (lines.length === 0) return null;
  const cartCount = totalQuantity();
  const cartTotal = subtotal();
  return (
    <div
      className="fixed inset-x-0 z-30 px-4 sm:px-8"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 64px)" }}
    >
      <div className="mx-auto max-w-md sm:max-w-2xl md:max-w-3xl">
        <Link
          href="/cart"
          className="flex items-center justify-between rounded-2xl bg-emerald-600 px-5 py-3.5 text-white shadow-2xl shadow-emerald-900/30 ring-1 ring-white/10 transition hover:bg-emerald-700"
        >
          <span className="min-w-0">
            <span className="block text-sm font-bold">
              {cartCount} {cartCount === 1 ? "item" : "items"} · {rupee(cartTotal)}
            </span>
            {menu_title && (
              <span className="block truncate text-[11px] font-medium text-white/70">
                {menu_title}
              </span>
            )}
          </span>
          <span className="text-sm font-bold uppercase tracking-wide">View Cart →</span>
        </Link>
      </div>
    </div>
  );
}
