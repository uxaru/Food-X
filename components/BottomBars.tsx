"use client";

import { useCart } from "@/components/cart/useCart";
import { LiveOrderBar } from "@/components/LiveOrderBar";
import { CartFloater } from "@/app/HomeView";
import type { OrderTrackingDetail } from "@/lib/db/orders";

/**
 * Priority sticky bar above the bottom nav: a non-empty cart always wins so
 * the customer can finish checkout without the live-order banner getting in
 * the way. Falls back to the live-order tracker, then nothing.
 */
export function BottomBars({ activeOrder }: { activeOrder: OrderTrackingDetail | null }) {
  const lines = useCart((s) => s.lines);
  if (lines.length > 0) return <CartFloater />;
  if (activeOrder) return <LiveOrderBar order={activeOrder} />;
  return null;
}
