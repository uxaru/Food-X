import Link from "next/link";
import { Printer } from "lucide-react";
import { rupee, formatMealLabel, formatTime12 } from "@/lib/format";
import type { MealType, MenuStatus } from "@/lib/db/types";
import type { CampaignPayments, MenuFunnel } from "@/lib/admin/lifecycle";
import { CampaignShareButton } from "./CampaignShareButton";

function shortDateLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", { month: "short", day: "2-digit", timeZone: "UTC" });
}

export function LiveCampaignCard({
  date,
  menuId,
  slug,
  title,
  mealType,
  cutoffTime,
  status,
  funnel,
  payments,
}: {
  date: string;
  menuId: string;
  slug: string | null;
  title: string;
  mealType: MealType;
  cutoffTime: string;
  status: MenuStatus;
  funnel: MenuFunnel;
  payments: CampaignPayments;
}) {
  const cutoffShort = formatTime12(cutoffTime);
  const total = funnel.received;
  const dateLabel = shortDateLabel(date);
  const grossFormatted = Math.round(payments.grossAmount).toLocaleString("en-IN");
  void status; // status is always 'published' here (filtered upstream); kept for prop stability.

  const stageRows: { label: string; value: string; sub: string; href: string }[] = [
    {
      label: "Orders received",
      value: String(funnel.received),
      sub: String(total),
      href: `/admin/orders?date=${date}&menu=${menuId}`,
    },
    {
      label: "In the kitchen",
      value: String(funnel.inKitchen),
      sub: String(total),
      href: `/admin/kitchen?date=${date}&menu=${menuId}`,
    },
    {
      label: "Rider assigned",
      value: String(funnel.riderAssigned),
      sub: String(total),
      href: `/admin/orders?date=${date}&menu=${menuId}`,
    },
    {
      label: "On the way",
      value: String(funnel.onTheWay),
      sub: String(total),
      href: `/admin/orders?date=${date}&menu=${menuId}&delivery=out`,
    },
    {
      label: "Delivered",
      value: String(funnel.delivered),
      sub: String(total),
      href: `/admin/orders?date=${date}&menu=${menuId}&delivery=delivered`,
    },
  ];
  if (funnel.pickupActive > 0) {
    stageRows.splice(2, 0, {
      label: "Pickup queue",
      value: String(funnel.pickupActive),
      sub: String(total),
      href: `/admin/orders?date=${date}&menu=${menuId}`,
    });
  }
  if (funnel.partnerActive > 0) {
    stageRows.splice(funnel.pickupActive > 0 ? 3 : 2, 0, {
      label: "Partner pending",
      value: String(funnel.partnerActive),
      sub: String(total),
      href: `/admin/orders?date=${date}&menu=${menuId}`,
    });
  }

  const paymentRows: {
    label: string;
    value: string;
    sub?: string;
    href: string;
    tone: "money" | "alert";
  }[] = [
    {
      label: "Cash collected",
      value: rupee(payments.cashCollected),
      sub: rupee(payments.grossAmount),
      href: `/admin/payments?from=${date}&to=${date}`,
      tone: "money",
    },
    {
      label: "UPI verified",
      value: rupee(payments.upiVerified),
      sub: rupee(payments.grossAmount),
      href: `/admin/orders?date=${date}&menu=${menuId}&payment=paid`,
      tone: "money",
    },
    {
      label: "Outstanding",
      value: rupee(payments.outstanding),
      href: `/admin/orders?date=${date}&menu=${menuId}&payment=pending`,
      tone: payments.outstanding > 0 ? "alert" : "money",
    },
  ];

  return (
    <article className="rounded-3xl bg-accent-ink p-5 text-white shadow-xl shadow-accent-ink/20 md:p-7">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xl font-bold leading-tight tracking-tight md:text-2xl">
            {formatMealLabel(mealType)} — {dateLabel}
          </h3>
          <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/50">
            Cutoff {cutoffShort}
          </div>
          {title && (
            <div className="mt-1 truncate text-sm text-white/60" title={title}>
              {title}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <CampaignShareButton slug={slug} />
          <Link
            href={`/admin/orders/print?date=${date}&menu=${menuId}`}
            target="_blank"
            className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
            aria-label="Print all bills for this campaign"
          >
            <Printer className="h-3.5 w-3.5" />
            Print bills
          </Link>
        </div>
      </header>

      <Link
        href={`/admin/orders?date=${date}&menu=${menuId}`}
        className="-mx-2 mt-5 block rounded-2xl px-2 py-3 transition hover:bg-white/5"
      >
        <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/50">
          Gross for this campaign
        </div>
        <div className="mt-1 flex items-baseline gap-1 leading-none">
          <span className="text-2xl font-bold md:text-3xl">₹</span>
          <span className="text-5xl font-bold tracking-tight md:text-6xl">{grossFormatted}</span>
        </div>
        <div className="mt-2 text-sm text-white/70">
          {funnel.received} {funnel.received === 1 ? "order" : "orders"}
        </div>
      </Link>

      <div className="mt-2 divide-y divide-white/10 border-t border-white/10">
        {stageRows.map((r) => (
          <Link
            key={r.label}
            href={r.href}
            className="-mx-2 flex items-center justify-between rounded-xl px-2 py-4 transition hover:bg-white/5"
          >
            <span className="text-base font-medium">{r.label}</span>
            <span className="text-lg font-bold tracking-tight">
              {r.value}
              <span className="font-normal text-white/40"> / {r.sub}</span>
            </span>
          </Link>
        ))}
      </div>

      <div className="mt-4 rounded-2xl bg-accent-ink-soft p-2">
        <div className="px-2 pb-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">
          Payments
        </div>
        <div className="divide-y divide-white/5">
          {paymentRows.map((r) => (
            <Link
              key={r.label}
              href={r.href}
              className="flex items-center justify-between rounded-xl px-2 py-3 transition hover:bg-white/5"
            >
              <span className="text-sm font-medium text-white/90">{r.label}</span>
              <span
                className={
                  r.tone === "alert"
                    ? "text-base font-bold tracking-tight text-rose-300"
                    : "text-base font-bold tracking-tight"
                }
              >
                {r.value}
                {r.sub && <span className="font-normal text-white/40"> / {r.sub}</span>}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </article>
  );
}
