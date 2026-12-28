import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { rupee } from "@/lib/format";

/**
 * PAYMENT card — Variant A (subscription tab). Weekly / monthly customers see
 * what this order added to their running bill + the new outstanding total. No
 * payment is taken here; they settle on a cycle from the bills screen.
 */
export function TabPaymentCard({
  term,
  amountAdded,
  outstanding,
  orderCount,
  settleBy,
}: {
  term: "weekly" | "monthly";
  amountAdded: number;
  outstanding: number;
  orderCount: number;
  settleBy: string;
}) {
  return (
    <div className="rounded-[20px] bg-white p-5 shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
      <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">
        Payment
      </div>

      {/* Row 1 — what was added */}
      <div className="mt-3.5 flex items-center gap-2.5 pb-3.5">
        <Check className="h-4 w-4 shrink-0 text-[#DC2626]" strokeWidth={3} />
        <div className="text-[15px] leading-[1.35] text-[#141A17]">
          <span className="font-bold">{rupee(amountAdded)}</span> added to your {term} bill
        </div>
      </div>

      <div className="h-px bg-[#EEF1EF]" />

      {/* Row 2 — outstanding (hero) */}
      <div className="flex items-baseline justify-between gap-3 pt-3.5">
        <div className="text-[15px] text-[#7A8A82]">Total outstanding</div>
        <div className="text-[26px] font-extrabold leading-none tracking-[-0.03em] text-[#141A17]">
          {rupee(outstanding)}
        </div>
      </div>

      {/* Row 3 — cycle */}
      <div className="mt-1.5 text-[13px] text-[#7A8A82]">
        {orderCount} {orderCount === 1 ? "order" : "orders"} · settle by{" "}
        <span className="font-bold text-[#B4601C]">{settleBy}</span>
      </div>

      {/* Primary action */}
      <Link
        href="/bills"
        className="mt-[18px] flex h-[52px] items-center justify-center gap-2.5 rounded-[14px] bg-[#DC2626] text-[16px] font-bold tracking-[0.01em] text-white transition hover:bg-[#B91C1C]"
      >
        View &amp; pay bills
        <ArrowRight className="h-[19px] w-[19px]" strokeWidth={2.4} />
      </Link>
    </div>
  );
}
