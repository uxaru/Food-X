"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type FulfillmentChoice = "pickup" | "home" | "partner";

export type FulfillmentState = {
  choice: FulfillmentChoice | null;
  addressId: string | null;
  sheetSeen: boolean;
  setPickup: () => void;
  setHome: (addressId: string) => void;
  setPartner: (addressId: string) => void;
  markSheetSeen: () => void;
  reset: () => void;
};

export const useFulfillment = create<FulfillmentState>()(
  persist(
    (set) => ({
      choice: null,
      addressId: null,
      sheetSeen: false,
      setPickup: () => set({ choice: "pickup", addressId: null, sheetSeen: true }),
      setHome: (addressId) =>
        set({ choice: "home", addressId, sheetSeen: true }),
      setPartner: (addressId) =>
        set({ choice: "partner", addressId, sheetSeen: true }),
      markSheetSeen: () => set({ sheetSeen: true }),
      reset: () => set({ choice: null, addressId: null, sheetSeen: false }),
    }),
    {
      name: "foodx:fulfillment",
      version: 1,
    },
  ),
);
