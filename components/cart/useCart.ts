"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type CartLine = {
  kind: "item" | "combo";
  /** menu_item.id or menu_combo.id */
  id: string;
  label: string;
  /** emoji icon for items; combos fall back to a box emoji */
  icon: string | null;
  unit_price: number;
  quantity: number;
};

export type CartState = {
  menu_id: string | null;
  menu_title: string | null;
  /** "HH:MM" — when pickup orders for this campaign can be collected. */
  pickup_ready_at: string | null;
  /** "HH:MM" — when pickup window closes. */
  pickup_until: string | null;
  lines: CartLine[];
  /** True when the cart was loaded from the customer's existing order to edit
   *  it — drives the "Update order" button instead of "Place order". */
  editing: boolean;
  setMenu: (
    menuId: string,
    title: string,
    pickup?: { pickup_ready_at?: string | null; pickup_until?: string | null },
  ) => void;
  /** Pre-fill the cart from an existing order so the customer can edit it. */
  loadForEdit: (
    menuId: string,
    title: string,
    pickup: { pickup_ready_at?: string | null; pickup_until?: string | null },
    lines: CartLine[],
  ) => void;
  add: (line: Omit<CartLine, "quantity">) => void;
  dec: (id: string) => void;
  setQty: (id: string, qty: number) => void;
  clear: () => void;
  totalQuantity: () => number;
  subtotal: () => number;
};

export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      menu_id: null,
      menu_title: null,
      pickup_ready_at: null,
      pickup_until: null,
      lines: [],
      editing: false,

      setMenu: (menuId, title, pickup) => {
        const cur = get();
        const pickupFields = {
          pickup_ready_at: pickup?.pickup_ready_at ?? null,
          pickup_until: pickup?.pickup_until ?? null,
        };
        if (cur.menu_id && cur.menu_id !== menuId) {
          // switching menus resets the cart (and any edit-in-progress)
          set({ menu_id: menuId, menu_title: title, lines: [], editing: false, ...pickupFields });
        } else {
          set({ menu_id: menuId, menu_title: title, ...pickupFields });
        }
      },

      loadForEdit: (menuId, title, pickup, lines) =>
        set({
          menu_id: menuId,
          menu_title: title,
          pickup_ready_at: pickup?.pickup_ready_at ?? null,
          pickup_until: pickup?.pickup_until ?? null,
          lines,
          editing: true,
        }),

      add: (line) =>
        set((s) => {
          const existing = s.lines.find((l) => l.id === line.id);
          if (existing) {
            return {
              lines: s.lines.map((l) =>
                l.id === line.id ? { ...l, quantity: l.quantity + 1 } : l,
              ),
            };
          }
          return { lines: [...s.lines, { ...line, quantity: 1 }] };
        }),

      dec: (id) =>
        set((s) => {
          const next = s.lines
            .map((l) => (l.id === id ? { ...l, quantity: l.quantity - 1 } : l))
            .filter((l) => l.quantity > 0);
          return { lines: next };
        }),

      setQty: (id, qty) =>
        set((s) => ({
          lines: s.lines
            .map((l) => (l.id === id ? { ...l, quantity: Math.max(0, Math.floor(qty)) } : l))
            .filter((l) => l.quantity > 0),
        })),

      clear: () =>
        set({
          lines: [],
          menu_id: null,
          menu_title: null,
          pickup_ready_at: null,
          pickup_until: null,
          editing: false,
        }),

      totalQuantity: () => get().lines.reduce((n, l) => n + l.quantity, 0),
      subtotal: () => get().lines.reduce((n, l) => n + l.unit_price * l.quantity, 0),
    }),
    {
      name: "foodx-cart",
      version: 1,
    },
  ),
);
