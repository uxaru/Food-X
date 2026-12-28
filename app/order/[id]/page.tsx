import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, Download, Phone, X } from "lucide-react";
import { getSession } from "@/lib/session";
import {
  getCustomerTab,
  getOrderTrackingForCustomer,
  getOrderScreenshotUrl,
  type CustomerTab,
  type OrderTrackingDetail,
} from "@/lib/db/orders";
import { getMenuDetailById, effectiveItemPrice } from "@/lib/db/menus";
import { formatMealLabel, formatTime12, rupee } from "@/lib/format";
import { isPastCutoff } from "@/lib/cutoff";
// Shared with the admin settlement cutoff: the date a customer is told to settle
// by and the date an admin's Mark-all-paid reaches must come from one rule.
import { cycleEndLabel } from "@/lib/billing/cycle";
import { resolveOrderVpa } from "@/lib/upiVpa";
import { CONTACT_PHONE } from "@/lib/constants";
import type { BuildUpiOpts } from "@/lib/upi";
import type { CartLine } from "@/components/cart/useCart";
import { BottomNav } from "@/components/BottomNav";
import { OrderPlacedOverlay } from "@/components/OrderPlacedOverlay";
import { StageAutoAdvance } from "@/components/order/StageAutoAdvance";
import { TabPaymentCard } from "./TabPaymentCard";
import { PayPerOrderCard, type PayStatus } from "./PayPerOrderCard";
import { EditOrderButton } from "./EditOrderButton";

export const dynamic = "force-dynamic";

type Stage = "placed" | "accepted" | "cooking" | "out" | "delivered" | "canceled";

function currentStage(order: OrderTrackingDetail, now: Date): Stage {
  if (order.delivery_status === "canceled") return "canceled";
  if (order.delivery_status === "delivered") return "delivered";
  if (order.delivery_status === "out") return "out";
  if (order.menu) {
    const past = isPastCutoff(
      { meal_date: order.meal_date, cutoff_time: order.menu.cutoff_time },
      now,
    );
    if (past) return "cooking";
    return "accepted";
  }
  return "placed";
}

/** Header title — friendly, stage-aware (kitchen states read "Order confirmed",
 *  a rider on the job flips it to "Out for delivery"). */
function headerTitle(stage: Stage, riderOnJob: boolean): string {
  if (stage === "canceled") return "Order cancelled";
  if (stage === "delivered") return "Delivered";
  if (stage === "out" || riderOnJob) return "Out for delivery";
  return "Order confirmed";
}

function headerBlurb(order: OrderTrackingDetail, stage: Stage, riderOnJob: boolean): string {
  const meal = formatMealLabel(order.meal_type as "lunch" | "dinner" | "festival").toLowerCase();
  if (stage === "canceled") return "This order was cancelled.";
  if (stage === "delivered") return "Enjoy your meal — thank you for ordering.";
  if (stage === "out" || riderOnJob) return "Your order is on the way to you.";
  return `We have your ${meal} order.\nNothing more to do now.`;
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ placed?: string; edited?: string }>;
}) {
  const { id } = await params;
  const { placed, edited } = await searchParams;
  const session = await getSession();
  if (!session || session.role !== "customer") return notFound();
  const order = await getOrderTrackingForCustomer(id, session.customerId);
  if (!order) return notFound();

  const now = new Date();
  const stage = currentStage(order, now);
  const riderOnJob = Boolean(order.rider?.name) && stage !== "delivered" && stage !== "canceled";

  // Build a cart draft from this order's items so the customer can edit it.
  // Only while still queued and before cutoff; the server re-checks the cutoff.
  let editLines: CartLine[] = [];
  /**
   * Lines that can no longer be re-ordered because the dish or combo was pulled
   * from the campaign after this order was placed. They used to be filtered out
   * in silence, so opening Edit quietly shortened the customer's order and the
   * item disappeared from the bill and the invoice. Now they are named.
   */
  let unavailableLines: string[] = [];
  const beforeCutoff =
    !!order.menu &&
    !isPastCutoff({ meal_date: order.meal_date, cutoff_time: order.menu.cutoff_time }, now);
  if (order.delivery_status === "queued" && beforeCutoff) {
    const menu = await getMenuDetailById(order.menu_id);
    if (menu) {
      const mapped = order.items.map((it): { line: CartLine | null; label: string } => {
        const line = ((): CartLine | null => {
          if (it.combo_id) {
            const combo = menu.combos.find((c) => c.id === it.combo_id);
            if (!combo) return null;
            return {
              kind: "combo",
              id: combo.id,
              label: combo.label,
              icon: "📦",
              unit_price: Number(combo.price),
              quantity: it.quantity,
            };
          }
          if (it.dish_id) {
            const mi = menu.items.find((m) => m.dish_id === it.dish_id);
            if (!mi) return null;
            return {
              kind: "item",
              id: mi.id,
              label: mi.dish.name,
              icon: mi.dish.icon,
              unit_price: effectiveItemPrice(mi),
              quantity: it.quantity,
            };
          }
          return null;
        })();
        return { line, label: it.label };
      });
      editLines = mapped.map((m) => m.line).filter((l): l is CartLine => l !== null);
      unavailableLines = mapped.filter((m) => !m.line).map((m) => m.label);
    }
  }
  const canEdit = editLines.length > 0;

  const screenshotUrl = await getOrderScreenshotUrl(order.upi_screenshot_path);
  const proofSubmitted = !!order.upi_screenshot_path || !!order.upi_utr;
  const orderUpi = resolveOrderVpa(order);
  const payUpiOpts: BuildUpiOpts = {
    vpa: orderUpi.vpa,
    payeeName: orderUpi.name,
    amount: Number(order.total),
    note: `Food X ${order.order_no ?? "#" + order.id.slice(0, 8)}`,
    txnRef: order.id,
  };
  // Pay-per-order status for the Variant B card.
  const payStatus: PayStatus =
    order.payment_status === "paid" ||
    order.payment_status === "received" ||
    order.payment_status === "handover"
      ? "paid"
      : order.payment_status === "cod"
        ? "cod"
        : proofSubmitted
          ? "verifying"
          : "unpaid";

  // Weekly / monthly customers get the subscription-tab card (Variant A);
  // everyone else gets the pay-per-order card (Variant B).
  //
  // Keyed off the durable `payment_term_snapshot`, not the live payment_status.
  // The status moves the moment anything settles the order, which used to swap
  // the tab card (showing the real balance) for a green "PAID" panel and hide
  // the "View & pay bills" link while the rest of the tab was still owing.
  const term =
    order.payment_term_snapshot === "weekly" || order.payment_term_snapshot === "monthly"
      ? order.payment_term_snapshot
      : order.payment_status === "weekly" || order.payment_status === "monthly"
        ? order.payment_status
        : null;
  const tab: CustomerTab | null = term ? await getCustomerTab(session.customerId) : null;

  const showOverlay = placed === "1";
  const orderNo = order.order_no ?? `#${order.id.slice(0, 8)}`;
  const readyAt = order.menu?.pickup_ready_at ?? null;

  return (
    <main className="mx-auto min-h-screen max-w-md bg-neutral-50 pb-24">
      {showOverlay && <OrderPlacedOverlay orderId={order.id} edited={edited === "1"} />}
      {stage === "accepted" && order.menu && (
        <StageAutoAdvance mealDate={order.meal_date} cutoffTime={order.menu.cutoff_time} />
      )}

      {/* ── Status header — green while the order is alive, red once cancelled ── */}
      <header
        className={`px-6 pb-9 pt-6 text-center text-white ${
          stage === "canceled" ? "bg-rose-700" : "bg-emerald-800"
        }`}
      >
        <div className="flex items-center justify-between">
          <Link href="/orders" className="inline-flex items-center gap-1.5 text-sm font-semibold text-white/80">
            <ArrowLeft className="h-4 w-4" strokeWidth={2.5} /> My orders
          </Link>
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/60">
            {formatMealLabel(order.meal_type as "lunch" | "dinner" | "festival")} · {order.meal_date}
          </div>
        </div>

        <div className="relative mx-auto mt-7 grid h-[88px] w-[88px] place-items-center">
          {stage !== "canceled" && (
            <span className="absolute inset-0 animate-ping rounded-full border-2 border-white/40" />
          )}
          <span className="grid h-[88px] w-[88px] place-items-center rounded-full bg-white">
            {stage === "canceled" ? (
              <X className="h-11 w-11 text-rose-600" strokeWidth={3} />
            ) : (
              <Check className="h-11 w-11 text-emerald-800" strokeWidth={3} />
            )}
          </span>
        </div>

        <h1 className="mt-6 text-3xl font-extrabold tracking-tight">
          {headerTitle(stage, riderOnJob)}
        </h1>
        <p className="mx-auto mt-3 max-w-[15rem] whitespace-pre-line text-[15px] font-medium leading-snug text-white/80">
          {headerBlurb(order, stage, riderOnJob)}
        </p>

        <div className="mt-5 inline-flex items-center gap-2.5 rounded-full bg-white/15 px-4 py-2 text-sm font-semibold tracking-wide">
          <span className="text-white/70">ORDER</span>
          <span className="font-extrabold">{orderNo}</span>
        </div>
      </header>

      {/* ── Rounded sheet ── */}
      <div className="-mt-4 flex flex-col gap-4 rounded-t-3xl bg-neutral-50 px-4 pb-6 pt-6">
        {/* PAYMENT card — Variant A (subscription tab) or Variant B (pay per order) */}
        {tab && term ? (
          <TabPaymentCard
            term={tab.term ?? term}
            amountAdded={Number(order.total)}
            outstanding={tab.remaining}
            orderCount={tab.outstanding.length}
            settleBy={cycleEndLabel(tab.term ?? term, now)}
          />
        ) : (
          <PayPerOrderCard
            orderId={order.id}
            amount={Number(order.total)}
            status={payStatus}
            riderName={order.rider?.name ?? null}
            upiOpts={payUpiOpts}
            initialUtr={order.upi_utr ?? ""}
            screenshotUrl={screenshotUrl}
          />
        )}

        {/* Status: kitchen or delivery partner */}
        {stage === "canceled" ? (
          <Card>
            <Kicker className="text-rose-600">Cancelled</Kicker>
            <p className="mt-2 text-sm text-neutral-600">This order was cancelled.</p>
          </Card>
        ) : riderOnJob && order.rider ? (
          <DeliveryPartnerCard name={order.rider.name ?? "Your rider"} phone={order.rider.phone} />
        ) : stage === "delivered" ? (
          <Card className="flex items-center gap-4">
            <div className="flex-1">
              <Kicker className="text-emerald-700">Delivered</Kicker>
              <p className="mt-2 text-[15px] font-medium text-neutral-900">
                Your order has been delivered. Enjoy!
              </p>
            </div>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-50 text-2xl ring-1 ring-emerald-100">
              🍱
            </span>
          </Card>
        ) : (
          <KitchenCard
            cooking={stage === "cooking"}
            cutoffTime={order.menu?.cutoff_time ?? null}
            readyAt={readyAt}
          />
        )}

        {/* Delivery instructions (customer's note) */}
        {order.delivery_note && (
          <Card>
            <Kicker>Delivery instructions</Kicker>
            <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed text-neutral-800">
              {order.delivery_note}
            </p>
          </Card>
        )}

        {/* Order summary */}
        <Card>
          <Kicker>Order summary</Kicker>
          <div className="mt-4 flex flex-col gap-4">
            {order.items.map((it, i) => (
              <div key={i}>
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-neutral-900">{it.label}</div>
                    <div className="mt-0.5 text-[13px] text-neutral-500">
                      {rupee(Number(it.unit_price))} × {it.quantity}
                    </div>
                  </div>
                  <div className="text-[15px] font-bold tabular-nums text-neutral-900">
                    {rupee(Number(it.unit_price) * it.quantity)}
                  </div>
                </div>
                {i < order.items.length - 1 && <div className="mt-4 h-px bg-neutral-100" />}
              </div>
            ))}
            <div className="mt-1 flex flex-col gap-2 border-t border-neutral-100 pt-4">
              <Row label="Subtotal" value={rupee(Number(order.subtotal))} />
              <Row label="Delivery" value={rupee(Number(order.delivery_fee))} />
              <Row label="Total" value={rupee(Number(order.total))} strong />
            </div>
          </div>
        </Card>

        {/* Deliver to */}
        <Card>
          <Kicker>Deliver to</Kicker>
          <div className="mt-3 text-[15px] leading-relaxed text-neutral-900">
            {order.delivery_address}
            {order.pincode ? ` · ${order.pincode}` : ""}
          </div>
        </Card>

        {unavailableLines.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] leading-snug text-amber-900">
            <span className="font-semibold">
              {unavailableLines.length === 1 ? "One item is" : `${unavailableLines.length} items are`}{" "}
              no longer on this menu:
            </span>{" "}
            {unavailableLines.join(", ")}. {unavailableLines.length === 1 ? "It" : "They"} will drop
            off your order if you edit it — call the kitchen if you need{" "}
            {unavailableLines.length === 1 ? "it" : "them"} kept.
          </div>
        )}

        {/* Edit (queued + before cutoff) */}
        {canEdit && (
          <EditOrderButton
            menuId={order.menu_id}
            menuTitle={order.menu?.title ?? ""}
            pickupReadyAt={order.menu?.pickup_ready_at ?? null}
            pickupUntil={order.menu?.pickup_until ?? null}
            lines={editLines}
          />
        )}

        {/* Actions */}
        <div className="flex gap-3">
          <a
            href={`tel:${CONTACT_PHONE}`}
            className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-2xl border border-neutral-200 bg-white text-[15px] font-semibold text-neutral-900 transition hover:bg-neutral-50"
          >
            <Phone className="h-4 w-4 text-emerald-700" strokeWidth={2.2} /> Call kitchen
          </a>
          <Link
            href={`/order/${order.id}/invoice`}
            className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-2xl border border-neutral-200 bg-white text-[15px] font-semibold text-neutral-900 transition hover:bg-neutral-50"
          >
            <Download className="h-4 w-4 text-emerald-700" strokeWidth={2.2} /> Invoice
          </Link>
        </div>
      </div>

      <BottomNav />
    </main>
  );
}

// ── Presentational helpers ──────────────────────────────────────────────────

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-3xl bg-white p-5 shadow-sm ${className}`}>{children}</div>
  );
}

function Kicker({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`text-[11px] font-bold uppercase tracking-[0.16em] text-neutral-400 ${className}`}>
      {children}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${strong ? "text-[17px]" : "text-[15px]"}`}>
      <span className={strong ? "font-bold text-neutral-900" : "text-neutral-500"}>{label}</span>
      <span className={strong ? "font-bold text-neutral-900" : "text-neutral-600"}>{value}</span>
    </div>
  );
}


function KitchenCard({
  cooking,
  cutoffTime,
  readyAt,
}: {
  cooking: boolean;
  cutoffTime: string | null;
  readyAt: string | null;
}) {
  const ready = readyAt ? formatTime12(readyAt) : null; // "09:30 AM"
  const [rTime, rPeriod] = ready ? ready.split(" ") : [null, null];
  return (
    <Card className="flex items-center gap-4">
      <div className="flex-1">
        <Kicker className="text-emerald-700">In the kitchen</Kicker>
        <p className="mt-2 text-[17px] font-semibold leading-snug text-neutral-900">
          {cooking
            ? "Your meals are being cooked now."
            : cutoffTime
              ? `Cooking starts after ${formatTime12(cutoffTime)}.`
              : "Your order is confirmed."}
        </p>
      </div>
      {rTime && (
        <div className="shrink-0 rounded-2xl bg-emerald-800 px-4 py-3.5 text-center text-white">
          <div className="text-[23px] font-extrabold leading-none tracking-tight">{rTime}</div>
          <div className="mt-1 text-[11px] font-bold uppercase tracking-[0.1em] text-white/80">
            {rPeriod} ready
          </div>
        </div>
      )}
    </Card>
  );
}

function DeliveryPartnerCard({ name, phone }: { name: string; phone: string | null }) {
  return (
    <Card>
      <Kicker className="text-emerald-700">Delivery partner</Kicker>
      <div className="mt-4 flex items-center gap-3.5">
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-emerald-800 text-lg font-bold tracking-wide text-white">
          {initials(name) || "🛵"}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[18px] font-bold leading-tight text-neutral-900">{name}</div>
          <div className="mt-0.5 text-[14px] text-neutral-500">Bringing your order</div>
        </div>
      </div>
      {phone && (
        <a
          href={`tel:${phone}`}
          className="mt-4 flex h-[52px] items-center justify-center gap-2.5 rounded-2xl bg-emerald-800 text-white transition hover:bg-emerald-900"
        >
          <Phone className="h-4 w-4" strokeWidth={2.2} />
          <span className="text-[17px] font-bold tracking-wide">{phone}</span>
        </a>
      )}
      <div className="mt-4 flex items-center gap-2.5 border-t border-neutral-100 pt-4">
        <Check className="h-4 w-4 shrink-0 text-emerald-700" strokeWidth={2.2} />
        <div className="text-[14px] leading-snug text-neutral-500">
          {name} will bring this order to your address.
        </div>
      </div>
    </Card>
  );
}
