import Link from "next/link";
import { Bike, ChefHat, Package, ChevronRight } from "lucide-react";
import { isPastCutoff } from "@/lib/cutoff";
import type { OrderTrackingDetail } from "@/lib/db/orders";
import { formatMealLabel, formatTime12 } from "@/lib/format";

export function LiveOrderBar({ order }: { order: OrderTrackingDetail }) {
  const now = new Date();
  const cooking =
    order.delivery_status === "queued" &&
    order.menu &&
    isPastCutoff({ meal_date: order.meal_date, cutoff_time: order.menu.cutoff_time }, now);
  const out = order.delivery_status === "out";

  const tone = out
    ? { bg: "bg-emerald-600", icon: Bike, label: "Out for delivery" }
    : cooking
      ? { bg: "bg-emerald-600", icon: ChefHat, label: "Cooking now" }
      : { bg: "bg-emerald-700", icon: Package, label: "Order confirmed" };
  const Icon = tone.icon;

  const eta = formatTime12(order.menu?.pickup_ready_at ?? order.menu?.cutoff_time ?? "");
  const subline = `${formatMealLabel(order.meal_type as "lunch" | "dinner" | "festival")}${
    eta ? ` · ready by ${eta}` : ""
  }`;

  return (
    <div
      className="fixed inset-x-0 z-30 px-4 sm:px-8"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 64px)" }}
    >
      <div className="mx-auto max-w-md sm:max-w-2xl md:max-w-3xl">
        <Link
          href={`/order/${order.id}`}
          className={`flex items-center gap-3 rounded-2xl ${tone.bg} px-4 py-3 text-white shadow-2xl shadow-black/30 ring-1 ring-white/10 transition active:scale-[0.99]`}
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15">
            <Icon className="h-4 w-4" strokeWidth={2.5} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold leading-tight">{tone.label}</span>
            <span className="block truncate text-[11px] font-medium text-white/80">{subline}</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0" strokeWidth={2.5} />
        </Link>
      </div>
    </div>
  );
}
