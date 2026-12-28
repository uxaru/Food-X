"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import { ArrowLeft, Clock, Minus, Plus } from "lucide-react";
import { useCart } from "@/components/cart/useCart";
import { CutoffCountdown } from "@/components/CutoffCountdown";
import { rupee, formatMealLabel } from "@/lib/format";
import type { MenuDetail } from "@/lib/db/menus";

export function MenuView({ menu, closed }: { menu: MenuDetail; closed: boolean }) {
  const { lines, setMenu, add, dec, setQty, totalQuantity, subtotal } = useCart();
  const combosRef = useRef<HTMLElement | null>(null);
  const itemsRef = useRef<HTMLElement | null>(null);
  const specialsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMenu(menu.id, menu.title, {
      pickup_ready_at: menu.pickup_ready_at,
      pickup_until: menu.pickup_until,
    });
  }, [menu.id, menu.title, menu.pickup_ready_at, menu.pickup_until, setMenu]);

  const qtyFor = (id: string) => lines.find((l) => l.id === id)?.quantity ?? 0;
  const cartCount = totalQuantity();
  const cartTotal = subtotal();

  const specialCount = useMemo(
    () => menu.items.filter((i) => i.is_chef_special).length,
    [menu.items],
  );

  return (
    <main className="mx-auto max-w-md pb-32 sm:max-w-2xl md:max-w-3xl md:pb-12">
      <div className="px-5 pt-4 sm:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 -ml-1 px-1 py-1.5 text-base font-semibold text-foreground"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.5} /> Today&rsquo;s menu
        </Link>
      </div>

      <section className="px-5 pt-3 sm:px-8">
        <div className="rounded-3xl bg-accent-ink p-5 text-white shadow-lg shadow-accent-ink/15 md:p-7">
          <div className="flex items-center gap-2">
            <span aria-hidden className="text-base">🌿</span>
            <span className="text-sm font-semibold tracking-tight">Food X</span>
            <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              <VegDot size={10} dark />
              Pure Veg
            </span>
          </div>
          <h1 className="mt-3 text-2xl font-bold leading-tight tracking-tight md:text-3xl">
            {menu.title}
          </h1>
          <div className="mt-1 text-sm text-white/70">
            {formatMealLabel(menu.meal_type)} · {menu.meal_date}
          </div>

          <div className="mt-4 flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-xs">
            <Clock className="h-4 w-4 text-white/70" />
            <span className="text-white/70">Order before</span>
            <span className="ml-auto text-right text-sm font-semibold tabular-nums">
              <CutoffCountdown
                mealDate={menu.meal_date}
                cutoffTime={menu.cutoff_time}
                tone="dark"
              />
            </span>
          </div>

        </div>
      </section>

      {menu.combos.length > 0 && (
        <section ref={combosRef} id="combos" className="px-5 pt-7 scroll-mt-4 sm:px-8">
          <h2 className="mb-3 text-xl font-bold tracking-tight">
            Combos <span className="text-base font-medium text-muted-foreground">({menu.combos.length})</span>
          </h2>
          <ul className="divide-y divide-border sm:grid sm:grid-cols-2 sm:gap-x-6 sm:divide-y-0">
            {menu.combos.map((c) => {
              const q = qtyFor(c.id);
              return (
                <li
                  key={c.id}
                  className="flex items-start justify-between gap-4 px-1 py-4 sm:py-5"
                >
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <VegDot size={16} />
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-brand-gold">
                        Combo
                      </span>
                    </div>
                    <div className="mt-1.5 text-[18px] font-bold leading-tight tracking-tight">
                      {c.label}
                    </div>
                    <div className="mt-1 text-[15px] font-semibold text-foreground">
                      {rupee(Number(c.price))}
                    </div>
                  </div>
                  <div className="shrink-0 pt-1">
                    {q > 0 ? (
                      <Stepper
                        value={q}
                        onDec={() => dec(c.id)}
                        onInc={() =>
                          !closed &&
                          add({
                            kind: "combo",
                            id: c.id,
                            label: c.label,
                            icon: "📦",
                            unit_price: Number(c.price),
                          })
                        }
                        onChange={(v) => setQty(c.id, v)}
                      />
                    ) : (
                      <AddButton
                        disabled={closed}
                        onClick={() =>
                          add({
                            kind: "combo",
                            id: c.id,
                            label: c.label,
                            icon: "📦",
                            unit_price: Number(c.price),
                          })
                        }
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {specialCount > 0 && (
        <div ref={specialsRef} id="specials" className="scroll-mt-4" />
      )}

      <section ref={itemsRef} id="items" className="px-5 pt-7 scroll-mt-4 sm:px-8">
        <h2 className="mb-3 text-xl font-bold tracking-tight">
          All items <span className="text-base font-medium text-muted-foreground">({menu.items.length})</span>
        </h2>
        <ul className="divide-y divide-border sm:grid sm:grid-cols-2 sm:gap-x-6 sm:divide-y-0">
          {menu.items.map((it) => {
            const q = qtyFor(it.id);
            const price = Number(it.price_override ?? it.dish.default_price);
            const remaining = it.remaining ?? null; // null = unlimited
            // Sold out = admin manually closed this dish, OR stock ran out.
            const soldOut = it.sold_out === true || (remaining != null && remaining <= 0);
            const atMax = remaining != null && q >= remaining;
            return (
              <li
                key={it.id}
                className="flex items-start justify-between gap-4 px-1 py-4 sm:py-5"
              >
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <VegDot size={16} />
                    {it.is_chef_special && <ChefSpecialBadge />}
                    {soldOut ? (
                      <SoldOutBadge />
                    ) : (
                      remaining != null && remaining <= 5 && <LeftBadge n={remaining} />
                    )}
                  </div>
                  <div className="mt-1.5 text-[18px] font-bold leading-tight tracking-tight">
                    {it.dish.name}
                  </div>
                  <div className="mt-1 text-[15px] font-semibold text-foreground">
                    {rupee(price)}
                  </div>
                  {it.dish.description && (
                    <p className="mt-1.5 text-xs leading-snug text-muted-foreground">
                      {it.dish.description}
                    </p>
                  )}
                </div>
                <div className="shrink-0 pt-1">
                  {soldOut ? (
                    <SoldOutButton />
                  ) : q > 0 ? (
                    <Stepper
                      value={q}
                      onDec={() => dec(it.id)}
                      onInc={() =>
                        !closed &&
                        !atMax &&
                        add({
                          kind: "item",
                          id: it.id,
                          label: it.dish.name,
                          icon: it.dish.icon ?? "🍽️",
                          unit_price: price,
                        })
                      }
                      onChange={(v) =>
                        setQty(it.id, remaining != null ? Math.min(v, remaining) : v)
                      }
                    />
                  ) : (
                    <AddButton
                      disabled={closed}
                      onClick={() =>
                        add({
                          kind: "item",
                          id: it.id,
                          label: it.dish.name,
                          icon: it.dish.icon ?? "🍽️",
                          unit_price: price,
                        })
                      }
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {cartCount > 0 && !closed && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-white via-white/95 to-transparent pt-10">
          <div className="mx-auto max-w-md px-4 sm:max-w-2xl md:max-w-3xl md:px-8">
            <Link
              href="/cart"
              className="flex items-center justify-between rounded-2xl bg-emerald-600 px-5 py-4 text-white shadow-xl shadow-emerald-900/30 ring-1 ring-white/10 transition hover:bg-emerald-700"
            >
              <span className="text-sm font-semibold sm:text-base">
                {cartCount} {cartCount === 1 ? "item" : "items"} · {rupee(cartTotal)}
              </span>
              <span className="text-sm font-bold uppercase tracking-wide sm:text-base">
                View Cart →
              </span>
            </Link>
          </div>
        </div>
      )}
    </main>
  );
}

function VegDot({ size = 14, dark = false }: { size?: number; dark?: boolean }) {
  return (
    <span
      role="img"
      aria-label="Pure veg"
      className={`inline-flex shrink-0 items-center justify-center border-2 ${
        dark ? "border-emerald-300" : "border-emerald-600"
      } bg-white`}
      style={{ width: size, height: size }}
    >
      <span
        className={`rounded-full ${dark ? "bg-emerald-300" : "bg-emerald-600"}`}
        style={{ width: size * 0.45, height: size * 0.45 }}
      />
    </span>
  );
}

function ChefSpecialBadge() {
  return (
    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-600">
      <span aria-hidden>★</span> Chef&rsquo;s special
    </span>
  );
}

function LeftBadge({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700">
      {n} left
    </span>
  );
}

function SoldOutBadge() {
  return (
    <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
      Sold out
    </span>
  );
}

function SoldOutButton() {
  return (
    <button
      type="button"
      disabled
      className="h-10 min-w-[88px] cursor-not-allowed rounded-lg border border-border bg-muted px-4 text-sm font-bold uppercase tracking-wide text-muted-foreground"
    >
      Sold out
    </button>
  );
}

function AddButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="h-10 min-w-[88px] rounded-lg border border-emerald-600/40 bg-white px-4 text-sm font-bold uppercase tracking-wide text-emerald-700 shadow-sm transition hover:bg-emerald-50 disabled:opacity-50"
    >
      ADD
    </button>
  );
}

function Stepper({
  value,
  onInc,
  onDec,
  onChange,
}: {
  value: number;
  onInc: () => void;
  onDec: () => void;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex h-10 min-w-[88px] items-center overflow-hidden rounded-lg border border-emerald-600/40 bg-white text-emerald-700 shadow-sm">
      <button
        type="button"
        onClick={onDec}
        className="grid h-full w-10 place-items-center hover:bg-emerald-50"
        aria-label="Decrease"
      >
        <Minus className="h-4 w-4" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "") || 0))}
        className="h-full w-8 bg-transparent text-center text-sm font-bold outline-none"
      />
      <button
        type="button"
        onClick={onInc}
        className="grid h-full w-10 place-items-center hover:bg-emerald-50"
        aria-label="Increase"
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}
