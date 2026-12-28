import { UPI_NAME, UPI_VPA } from "@/lib/constants";
import { rupee, formatMealLabel } from "@/lib/format";
import type { ReceiptOrder } from "@/lib/printer/escpos";

/**
 * One 58mm bill, on screen.
 *
 * The screen twin of `encodeReceipt` — same fields, same order, so what a
 * browser print puts on paper matches what the Bluetooth printer does. Shared
 * by the admin roster print and the rider's own day print; both feed it a
 * `ReceiptOrder`.
 *
 * `.bill` is what the print stylesheet in app/globals.css keys off to give each
 * one its own 58mm page.
 */
export function ThermalBill({ order: o }: { order: ReceiptOrder }) {
  return (
    <article className="bill mx-auto my-6 w-[58mm] border border-dashed border-neutral-300 bg-white p-3 text-[11px] leading-tight text-black">
      <header className="text-center">
        <div className="text-[13px] font-bold">Food X</div>
        <div className="text-[9px] uppercase tracking-[0.15em]">Positive Vibes</div>
        <div className="mt-1">
          {formatMealLabel(o.meal_type)} · {o.meal_date}
        </div>
        <div>{new Date(o.created_at).toLocaleString("en-IN")}</div>
        <div className="mt-1 font-mono">{o.order_no ?? `#${o.id.slice(0, 8)}`}</div>
        {o.rider && (
          <div className="mt-1 font-bold">
            Rider: {o.rider.name} · {o.rider.phone}
          </div>
        )}
      </header>
      <hr className="my-2 border-t border-dashed border-black" />
      <div>
        <div className="font-semibold">{o.customer.name ?? "Customer"}</div>
        <div>{o.customer.phone}</div>
        <div className="whitespace-pre-wrap">{o.delivery_address}</div>
        {o.pincode && <div>PIN {o.pincode}</div>}
        {o.delivery_note && (
          <div className="mt-1 whitespace-pre-wrap font-semibold">** {o.delivery_note}</div>
        )}
      </div>
      <hr className="my-2 border-t border-dashed border-black" />
      <table className="w-full">
        <tbody>
          {o.items.map((it, i) => (
            <tr key={i}>
              <td>{it.quantity}×</td>
              <td className="px-1">{it.label}</td>
              <td className="text-right">{Math.round(Number(it.unit_price) * it.quantity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr className="my-2 border-t border-dashed border-black" />
      <table className="w-full">
        <tbody>
          <tr>
            <td>Subtotal</td>
            <td className="text-right">{Math.round(Number(o.subtotal))}</td>
          </tr>
          <tr>
            <td>Delivery</td>
            <td className="text-right">{Math.round(Number(o.delivery_fee))}</td>
          </tr>
          <tr className="font-bold">
            <td>Total</td>
            <td className="text-right">{rupee(Number(o.total))}</td>
          </tr>
        </tbody>
      </table>
      <hr className="my-2 border-t border-dashed border-black" />
      <div>
        <div>
          <strong>Payment: </strong>
          {o.payment_status === "paid"
            ? "PAID"
            : o.payment_status === "cod"
              ? `COLLECT ${rupee(Number(o.total))}`
              : o.payment_status === "weekly"
                ? "WEEKLY TAB"
                : o.payment_status === "monthly"
                  ? "MONTHLY TAB"
                  : "UPI pending"}
        </div>
        {o.payment_status !== "paid" && o.payment_status !== "cod" && (
          <div className="mt-1">
            UPI: {o.vpa ?? UPI_VPA} ({UPI_NAME})
          </div>
        )}
      </div>
      <div className="mt-2 text-center text-[10px]">Thank you! 🙏</div>
    </article>
  );
}
