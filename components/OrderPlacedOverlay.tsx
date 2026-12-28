"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

export function OrderPlacedOverlay({
  orderId,
  edited = false,
}: {
  orderId: string;
  edited?: boolean;
}) {
  const router = useRouter();
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => {
      setVisible(false);
      // Strip the ?placed=1 query so a back/forward nav doesn't re-trigger.
      router.replace(`/order/${orderId}`, { scroll: false });
    }, 1800);
    return () => clearTimeout(t);
  }, [orderId, router]);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[100] grid place-items-center bg-emerald-600 text-white animate-[fadeIn_0.18s_ease-out]"
    >
      <style jsx global>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes tickPop {
          0% { transform: scale(0.4); opacity: 0; }
          55% { transform: scale(1.08); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes ringExpand {
          0% { transform: scale(0.6); opacity: 0.5; }
          100% { transform: scale(1.6); opacity: 0; }
        }
      `}</style>
      <div className="flex flex-col items-center">
        <div className="relative grid h-32 w-32 place-items-center">
          <span
            aria-hidden
            className="absolute inset-0 rounded-full bg-white/30 animate-[ringExpand_1.2s_ease-out_forwards]"
          />
          <div className="relative grid h-28 w-28 place-items-center rounded-full bg-white shadow-2xl shadow-emerald-900/30 animate-[tickPop_0.55s_cubic-bezier(0.34,1.56,0.64,1)_forwards]">
            <Check
              className="h-14 w-14 text-emerald-600"
              strokeWidth={3}
            />
          </div>
        </div>
        <div className="mt-8 text-center">
          <div className="text-3xl font-black tracking-tight">
            {edited ? "Order updated" : "Order placed"}
          </div>
          <div className="mt-1.5 text-sm font-medium text-white/85">
            {edited
              ? "Your changes are saved — same order, no duplicate."
              : "Hold tight — we're getting things ready."}
          </div>
        </div>
      </div>
    </div>
  );
}
