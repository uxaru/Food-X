"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { rupee, formatMealLabel } from "@/lib/format";
import { buildAppUpiUri, type UpiApp } from "@/lib/upi";
import type { OrderSummary } from "@/lib/db/orders";

type AppRow = { id: UpiApp; name: string; logo: string; note?: string };

const APPS: AppRow[] = [
  { id: "gpay", name: "Google Pay", logo: "/UPI_logo/googlepay-square.svg" },
  { id: "phonepe", name: "PhonePe", logo: "/UPI_logo/phonepe-square.svg" },
  { id: "paytm", name: "Paytm UPI", logo: "/UPI_logo/paytm-square.svg" },
  { id: "amazonpay", name: "Amazon Pay UPI", logo: "/UPI_logo/amazonpay-square.svg" },
  {
    id: "any",
    name: "Any UPI App",
    logo: "/UPI_logo/UPI-square.svg",
    note: "Opens whichever UPI app is installed",
  },
];

export function BillsView({
  term,
  orders,
  total,
  customerId,
  vpa,
  payeeName,
}: {
  term: "weekly" | "monthly";
  orders: OrderSummary[];
  total: number;
  customerId: string;
  vpa: string;
  payeeName: string;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <>
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <Link
          href="/profile"
          className="inline-flex items-center gap-2 -ml-1 px-1 py-1.5 text-base font-semibold text-foreground"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.5} /> Profile
        </Link>
        <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">My bills</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {term === "weekly"
            ? "Settle on Sundays. Pay everything outstanding in one tap."
            : "Settle at month-end. Pay everything outstanding in one tap."}
        </p>
      </header>

      <section className="px-5 pt-2 sm:px-8">
        {/* Total card */}
        <div className="rounded-2xl bg-emerald-700 p-5 text-white shadow-md shadow-emerald-900/20">
          <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-emerald-100/90">
            Total outstanding
          </div>
          <div className="mt-1 flex items-baseline gap-1 leading-none">
            <span className="text-2xl font-bold">₹</span>
            <span className="text-5xl font-black tracking-tight">
              {Math.round(total).toLocaleString("en-IN")}
            </span>
          </div>
          <div className="mt-2 text-xs text-white/80">
            {orders.length} {orders.length === 1 ? "order" : "orders"} on your{" "}
            {term === "weekly" ? "weekly" : "monthly"} tab
          </div>
        </div>

        {/* Order list */}
        {orders.length === 0 ? (
          <div className="mt-5 rounded-2xl border border-dashed border-border bg-muted p-8 text-center text-sm text-muted-foreground">
            Nothing outstanding right now. You&rsquo;re all settled.
          </div>
        ) : (
          <ul className="mt-5 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
            {orders.map((o) => (
              <li key={o.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-brand-gold">
                    {formatMealLabel(o.meal_type as "lunch" | "dinner" | "festival")} ·{" "}
                    {o.meal_date}
                  </div>
                  <div className="mt-1 text-sm font-bold leading-tight">
                    {o.items.length} {o.items.length === 1 ? "item" : "items"}
                  </div>
                  <Link
                    href={`/order/${o.id}`}
                    className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-semibold text-brand-gold"
                  >
                    View order
                    <ArrowRight className="h-3 w-3" strokeWidth={2.5} />
                  </Link>
                </div>
                <div className="text-sm font-bold tabular-nums">{rupee(Number(o.total))}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Sticky pay CTA above the bottom nav */}
      {orders.length > 0 && (
        <div
          className="fixed inset-x-0 z-30 px-4 sm:px-8"
          style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 64px)" }}
        >
          <div className="mx-auto max-w-md sm:max-w-2xl">
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="flex w-full items-center justify-between rounded-2xl bg-emerald-600 px-5 py-3.5 text-white shadow-2xl shadow-emerald-900/30 ring-1 ring-white/10 transition hover:bg-emerald-700"
            >
              <span className="text-sm font-bold">Make payment</span>
              <span className="text-base font-black tabular-nums">{rupee(total)}</span>
            </button>
          </div>
        </div>
      )}

      <PaymentSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        amount={total}
        vpa={vpa}
        payeeName={payeeName}
        customerId={customerId}
      />
    </>
  );
}

function PaymentSheet({
  open,
  onClose,
  amount,
  vpa,
  payeeName,
  customerId,
}: {
  open: boolean;
  onClose: () => void;
  amount: number;
  vpa: string;
  payeeName: string;
  customerId: string;
}) {
  const [selected, setSelected] = useState<UpiApp>("gpay");
  const selectedApp = APPS.find((a) => a.id === selected) ?? APPS[0];

  // Lock body scroll while the sheet is open so the page behind doesn't
  // jiggle when the customer scrolls the option list.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const deepLink = buildAppUpiUri(selected, {
    vpa,
    payeeName: payeeName || "Food X",
    amount,
    note: `Food X bill ${customerId.slice(0, 6)}`,
    txnRef: `bill-${customerId.slice(0, 8)}-${Date.now()}`,
  });

  return (
    <>
      {/* Backdrop */}
      <div
        aria-hidden
        onClick={onClose}
        className={[
          "fixed inset-0 z-40 bg-black/50 transition-opacity duration-200",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
        ].join(" ")}
      />

      {/* Sheet — slides up from the bottom */}
      <div
        role="dialog"
        aria-modal={open}
        aria-label="Choose a UPI app"
        className={[
          "fixed inset-x-0 bottom-0 z-50 mx-auto max-w-md rounded-t-3xl bg-white shadow-2xl transition-transform duration-300 ease-out sm:max-w-2xl",
          open ? "translate-y-0" : "translate-y-full",
        ].join(" ")}
      >
        <div className="relative">
          <div className="mx-auto mt-3 h-1.5 w-12 rounded-full bg-zinc-200" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 pb-2 pt-3 sm:px-7">
          <div className="text-sm font-semibold text-foreground">Pay your bill</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Total to pay <span className="font-semibold text-foreground">{rupee(amount)}</span>
          </div>
        </div>

        <ul className="divide-y divide-border">
          {APPS.map((app) => (
            <Fragment key={app.id}>
              <li>
                <button
                  type="button"
                  onClick={() => setSelected(app.id)}
                  className="flex w-full items-center gap-3 px-5 py-3 text-left transition hover:bg-muted/40 sm:px-7"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={app.logo}
                    alt=""
                    className="h-9 w-9 shrink-0 rounded-md border border-zinc-200 bg-white object-contain"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {app.name}
                    </span>
                    {app.note && (
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {app.note}
                      </span>
                    )}
                  </span>
                  <span
                    className={
                      selected === app.id
                        ? "grid h-5 w-5 place-items-center rounded-full bg-brand-gold text-white"
                        : "h-5 w-5 rounded-full border border-border"
                    }
                  >
                    {selected === app.id && <Check className="h-3.5 w-3.5" />}
                  </span>
                </button>
              </li>
              {selected === app.id && (
                <li className="px-5 pb-4 pt-2 sm:px-7">
                  <a
                    href={deepLink}
                    onClick={onClose}
                    className="block w-full rounded-xl bg-brand-green px-5 py-3 text-center text-sm font-bold uppercase tracking-wide text-white shadow-md transition hover:bg-brand-green-dark"
                  >
                    Pay via {selectedApp.name}
                  </a>
                </li>
              )}
            </Fragment>
          ))}
        </ul>

        <div className="px-5 pb-6 pt-2 text-[11px] leading-snug text-muted-foreground sm:px-7">
          Once you pay, an admin will verify and clear your tab. UPI ID:{" "}
          <span className="font-mono text-foreground">{vpa}</span>
        </div>
      </div>
    </>
  );
}
