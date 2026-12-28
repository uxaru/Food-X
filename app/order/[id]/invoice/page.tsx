import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getSession } from "@/lib/session";
import { getOrderTrackingForCustomer } from "@/lib/db/orders";
import { getCustomerById } from "@/lib/db/customers";
import { formatMealLabel, rupee } from "@/lib/format";
import { STORE_ADDRESS } from "@/lib/constants";
import { resolveOrderVpa } from "@/lib/upiVpa";
import { PrintButton } from "./PrintButton";

export const dynamic = "force-dynamic";

function paymentStatusLabel(status: string, hasUtr: boolean): string {
  if (status === "paid") return "Paid";
  if (status === "cod") return "Pay on delivery";
  if (status === "weekly") return "Weekly billing";
  if (status === "monthly") return "Monthly billing";
  return hasUtr ? "Awaiting verification" : "Payment pending";
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!session || session.role !== "customer") return notFound();
  const [order, customer] = await Promise.all([
    getOrderTrackingForCustomer(id, session.customerId),
    getCustomerById(session.customerId),
  ]);
  if (!order) return notFound();

  const subtotal = Number(order.subtotal);
  const delivery = Number(order.delivery_fee);
  const total = Number(order.total);
  const orderUpi = resolveOrderVpa(order);

  return (
    <main className="mx-auto max-w-2xl px-5 pb-20 pt-6 sm:px-8">
      {/* Toolbar — hidden in print */}
      <div className="no-print mb-6 flex items-center justify-between">
        <Link
          href={`/order/${order.id}`}
          className="inline-flex items-center gap-2 -ml-1 px-1 py-1.5 text-base font-semibold text-foreground"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.5} /> Back
        </Link>
        <PrintButton />
      </div>

      {/* Invoice document */}
      <article className="rounded-2xl border border-border bg-white p-7 sm:p-9 print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt="Food X logo"
                className="h-12 w-12 shrink-0 rounded-md object-contain"
              />
              <div>
                <div className="text-2xl font-bold tracking-tight">Food X</div>
                <div className="mt-0.5 text-[10px] font-bold uppercase tracking-[0.22em] text-brand-gold">
                  Positive Vibes
                </div>
              </div>
            </div>
            {STORE_ADDRESS && (
              <p className="mt-2 max-w-[24rem] text-xs leading-relaxed text-muted-foreground">
                {STORE_ADDRESS}
              </p>
            )}
          </div>
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Tax Invoice
            </div>
            <div className="mt-1 font-mono text-sm font-bold">
              {order.order_no ?? `#${order.id.slice(0, 8)}`}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {formatDateTime(order.created_at)}
            </div>
          </div>
        </header>

        <section className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Bill to
            </div>
            <div className="mt-1.5 text-sm font-semibold">
              {customer?.name || "Customer"}
            </div>
            {customer?.phone && (
              <div className="text-xs text-muted-foreground">+91 {customer.phone}</div>
            )}
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Deliver to
            </div>
            <div className="mt-1.5 whitespace-pre-wrap text-sm text-foreground">
              {order.delivery_address}
              {order.pincode ? ` · ${order.pincode}` : ""}
            </div>
          </div>
        </section>

        <section className="mt-7 grid gap-4 rounded-xl bg-muted/40 p-4 text-xs sm:grid-cols-3 print:bg-transparent print:px-0">
          <Meta label="Meal" value={formatMealLabel(order.meal_type as "lunch" | "dinner" | "festival")} />
          <Meta label="Meal date" value={order.meal_date} />
          <Meta
            label="Payment"
            value={paymentStatusLabel(order.payment_status, !!order.upi_utr)}
          />
        </section>

        {order.rider?.name && (
          <section className="mt-3 rounded-xl border border-border p-4 text-xs print:border-0 print:px-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Delivery partner
            </div>
            <div className="mt-1 text-sm font-medium text-foreground">{order.rider.name}</div>
            {order.rider.phone && (
              <div className="text-xs text-muted-foreground">+91 {order.rider.phone}</div>
            )}
          </section>
        )}

        <section className="mt-7">
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Items
          </div>
          <table className="mt-2 w-full text-sm tabular-nums">
            <thead className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="py-2 pr-2 font-semibold">Item</th>
                <th className="py-2 px-2 text-right font-semibold">Qty</th>
                <th className="py-2 px-2 text-right font-semibold">Unit</th>
                <th className="py-2 pl-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {order.items.map((it, i) => (
                <tr key={i}>
                  <td className="py-3 pr-2 font-medium">{it.label}</td>
                  <td className="px-2 py-3 text-right">{it.quantity}</td>
                  <td className="px-2 py-3 text-right">{rupee(Number(it.unit_price))}</td>
                  <td className="pl-2 py-3 text-right font-semibold">
                    {rupee(Number(it.unit_price) * it.quantity)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="mt-4 ml-auto max-w-xs space-y-1 border-t border-border pt-4 text-sm tabular-nums">
          <Row label="Subtotal" value={rupee(subtotal)} />
          <Row label="Delivery" value={rupee(delivery)} />
          <Row label="Total" value={rupee(total)} strong />
        </section>

        <footer className="mt-10 border-t border-border pt-5 text-xs leading-relaxed text-muted-foreground">
          <p>
            UPI · <strong>{orderUpi.vpa}</strong> ({orderUpi.name})
          </p>
          {order.upi_utr && (
            <p className="mt-1">
              UPI reference: <strong className="font-mono">{order.upi_utr}</strong>
            </p>
          )}
          <p className="mt-3">Thank you for ordering with Food X.</p>
        </footer>
      </article>
    </main>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 text-sm font-semibold text-foreground">{value}</div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={strong ? "font-semibold" : "text-muted-foreground"}>{label}</span>
      <span className={strong ? "font-bold" : "font-medium"}>{value}</span>
    </div>
  );
}
