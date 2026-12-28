"use client";

import Link from "next/link";
import { ArrowLeft, Check, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { ThermalBill } from "@/components/print/ThermalBill";
import { encodeReceipt, type ReceiptOrder } from "@/lib/printer/escpos";
import { connectPrinter, sendReceipts, type PairedPrinter } from "@/lib/printer/bluetooth";
import { loadPrinter } from "@/lib/printer/store";

/**
 * The rider's own day, as a stack of bills.
 *
 * Intentionally does NOT stamp `printed_at`. That flag drives the kitchen's
 * "print the bills that never came out" queue on the admin roster; a rider
 * reprinting their round for their own use must not empty that queue for
 * everyone else. If the roll dies partway, the rider restarts from a bill
 * number here — no server state is involved.
 */
export type PrintCampaign = {
  /** menus.id — the campaign this run belongs to. */
  id: string;
  /** "Lunch", "Dinner", or the campaign's own title when a day has two of one meal. */
  label: string;
  orders: ReceiptOrder[];
};

export function RiderPrintView({
  campaigns,
  date,
  today,
  riderName,
}: {
  campaigns: PrintCampaign[];
  date: string;
  today: string;
  riderName: string | null;
}) {
  const [printer, setPrinter] = useState<PairedPrinter | null>(null);
  const [conn, setConn] = useState<"idle" | "connecting" | "connected">("idle");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [from, setFrom] = useState("");
  /**
   * Which campaign is being printed. Defaults to the first — a rider who has
   * finished lunch and opened this to print dinner should never be one tap away
   * from re-printing the whole day, so there is no "all campaigns" default. The
   * "All" chip exists but has to be chosen.
   */
  const [picked, setPicked] = useState<string>(campaigns[0]?.id ?? "all");
  /**
   * Individually ticked bills. Empty means "no selection" — the whole round —
   * rather than "nothing", so the common case stays a single tap and ticking is
   * only for the reprint-one-bill case.
   */
  const [ticked, setTicked] = useState<Set<string>>(new Set());

  const activeCampaign = campaigns.find((c) => c.id === picked);
  const orders = activeCampaign ? activeCampaign.orders : campaigns.flatMap((c) => c.orders);
  const scopeLabel = activeCampaign ? activeCampaign.label : "the whole day";

  // What a print actually sends: the ticked bills if any are ticked, else the
  // whole round. Filtered from `orders` so it keeps the round's running order.
  const printList = ticked.size > 0 ? orders.filter((o) => ticked.has(o.id)) : orders;
  const picking = ticked.size > 0;

  function toggle(id: string) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setMsg(null);
  }

  // Warm the Bluetooth link on open so the printer is already connected by the
  // time the rider taps print — no chooser, no wait at the doorstep.
  useEffect(() => {
    const p = loadPrinter();
    setPrinter(p);
    if (!p) return;
    let cancelled = false;
    setConn("connecting");
    connectPrinter(p)
      .then((ok) => {
        if (!cancelled) setConn(ok ? "connected" : "idle");
      })
      .catch(() => {
        if (!cancelled) setConn("idle");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function print(list: ReceiptOrder[], startedAt: number) {
    if (!printer || list.length === 0) return;
    setBusy(true);
    setMsg(null);
    setSent(0);
    // Counted locally as well as in state: the catch below needs how far the run
    // actually got, and `sent` there would still be the value from this render.
    let done = 0;
    try {
      await sendReceipts(
        printer,
        list.map(encodeReceipt),
        (n) => {
          done = n;
          setSent(n);
        },
        printer.pace ?? 1,
      );
      setConn("connected");
      const what = picking
        ? "selected "
        : scopeLabel === "the whole day"
          ? ""
          : `${scopeLabel} `;
      setMsg({
        kind: "ok",
        text:
          `Sent ${list.length} ${what}bill${list.length === 1 ? "" : "s"} to ${printer.name}.` +
          (picking ? "" : " If the roll ran out partway, restart from that bill number below."),
      });
    } catch (e: any) {
      setMsg({
        kind: "err",
        text:
          `Stopped after ${done} of ${list.length}: ${e?.message ?? "send failed"}.` +
          (picking
            ? " Load paper and print the selection again."
            : ` Load paper and restart from bill ${startedAt + done} below.`),
      });
    } finally {
      setBusy(false);
    }
  }

  const dayLabel = date === today ? "Today" : date;

  return (
    <div className="bg-white">
      <div className="no-print space-y-3.5 px-[18px] py-5 text-[14px]">
        <Link
          href={`/rider?date=${date}`}
          className="inline-flex items-center gap-1 text-[13px] font-bold text-[#DC2626]"
        >
          <ArrowLeft className="h-4 w-4" /> Back to my day
        </Link>

        <div>
          <h1 className="text-[22px] font-extrabold tracking-[-0.02em] text-[#141A17]">
            Print bills
          </h1>
          <p className="mt-0.5 text-[13px] font-semibold text-[#7A8A82]">
            {dayLabel} · {orders.length} stop{orders.length === 1 ? "" : "s"}
            {riderName ? ` · ${riderName}` : ""}
          </p>
        </div>

        {/* Campaign picker. Only earns its place when the day actually has more
            than one round — a single-campaign day shows no chips at all. */}
        {campaigns.length > 1 && (
          <div>
            <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">
              Which round
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {[...campaigns, { id: "all", label: "Whole day", orders: [] }].map((c) => {
                const count =
                  c.id === "all"
                    ? campaigns.reduce((n, x) => n + x.orders.length, 0)
                    : c.orders.length;
                const active = picked === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPicked(c.id);
                      // Bill numbers restart per round, so a "restart from 14"
                      // typed for lunch means nothing once dinner is selected.
                      // Ticks are dropped for the same reason — they point at
                      // bills that are no longer on screen.
                      setFrom("");
                      setTicked(new Set());
                      setMsg(null);
                    }}
                    className={`rounded-full px-4 py-2 text-[14px] font-bold disabled:opacity-60 ${
                      active
                        ? "bg-[#DC2626] text-white"
                        : "border border-[#D8E0DB] bg-white text-[#141A17]"
                    }`}
                  >
                    {c.label} · {count}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {printer ? (
          <div
            className={
              conn === "connected"
                ? "rounded-[14px] border border-[#B7DEC7] bg-[#FEF2F2] px-4 py-3 text-[#DC2626]"
                : "rounded-[14px] border border-[#C9DDEE] bg-[#EFF6FC] px-4 py-3 text-[#14506F]"
            }
          >
            <div className="text-[14px] font-bold">
              {conn === "connected"
                ? `Connected: ${printer.name}`
                : conn === "connecting"
                  ? `Connecting to ${printer.name}…`
                  : `${printer.name} — paired`}
            </div>
            <div className="mt-0.5 text-[12px] font-semibold">
              {conn === "connected"
                ? "Ready. Tap print — the link stays open for the next run."
                : conn === "connecting"
                  ? "Reusing the saved pairing — no need to pick the printer again."
                  : "Tap print to connect. It reuses the saved pairing, no chooser."}
            </div>
          </div>
        ) : (
          <div className="rounded-[14px] border border-[#F0D3BC] bg-[#FBEEE4] px-4 py-3 text-[#8A4713]">
            <div className="text-[14px] font-bold">No printer paired on this phone</div>
            <div className="mt-0.5 text-[12px] font-semibold">
              <Link href="/rider/settings/printer" className="underline">
                Pair one in Printer settings
              </Link>{" "}
              for one-tap printing, or use Browser print below.
            </div>
          </div>
        )}

        {/* Tick bar — how many bills the next print will actually send, and the
            way back out of a selection. Only shown once something is ticked, so
            the plain "print the round" path is untouched. */}
        {orders.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-[#7A8A82]">
              {picking
                ? `${ticked.size} of ${orders.length} bill${orders.length === 1 ? "" : "s"} selected`
                : `Tap a bill below to print just that one.`}
            </span>
            {picking && (
              <button
                type="button"
                onClick={() => setTicked(new Set())}
                disabled={busy}
                className="rounded-full border border-[#D8E0DB] bg-white px-3 py-1 text-[12px] font-bold text-[#141A17] disabled:opacity-60"
              >
                Clear
              </button>
            )}
            {!picking && orders.length > 1 && (
              <button
                type="button"
                onClick={() => setTicked(new Set(orders.map((o) => o.id)))}
                disabled={busy}
                className="rounded-full border border-[#D8E0DB] bg-white px-3 py-1 text-[12px] font-bold text-[#141A17] disabled:opacity-60"
              >
                Select all
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {printer && (
            <button
              type="button"
              onClick={() => print(printList, 1)}
              disabled={busy || printList.length === 0}
              className="inline-flex items-center gap-2 rounded-[12px] bg-[#DC2626] px-4 py-2.5 text-[14px] font-bold text-white disabled:opacity-60"
            >
              <Printer className="h-4 w-4" />
              {busy
                ? `Printing ${sent}/${printList.length}…`
                : picking
                  ? `Print selected · ${printList.length} bill${printList.length === 1 ? "" : "s"}`
                  : campaigns.length > 1 && activeCampaign
                    ? `Print ${activeCampaign.label} · ${orders.length} bill${orders.length === 1 ? "" : "s"}`
                    : `Print all ${orders.length} bill${orders.length === 1 ? "" : "s"}`}
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            disabled={printList.length === 0}
            className="rounded-[12px] border border-[#D8E0DB] bg-white px-4 py-2.5 text-[14px] font-bold text-[#141A17] disabled:opacity-60"
          >
            Browser print / PDF
          </button>
          <Link
            href="/rider/settings/printer"
            className="rounded-[12px] border border-[#D8E0DB] bg-white px-4 py-2.5 text-[14px] font-bold text-[#141A17]"
          >
            Printer settings
          </Link>
        </div>

        {/* Hidden while bills are ticked: "restart from 14" is a statement about
            the round's numbering, and a hand-picked selection has none. */}
        {printer && !picking && orders.length > 1 && (
          <div className="rounded-[14px] border border-[#E3E8E5] bg-[#F8FAF9] px-4 py-3">
            <div className="text-[13px] font-bold text-[#141A17]">Roll ran out?</div>
            <p className="mt-0.5 text-[12px] font-semibold text-[#7A8A82]">
              The printer confirms bytes, not paper — it keeps accepting bills on an empty
              roll. Load a new roll, then restart from the first bill that did not come out.
              The bills below are numbered in print order.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={orders.length}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                placeholder={`1–${orders.length}`}
                className="h-10 w-24 rounded-[10px] border border-[#D8E0DB] px-3 text-[14px] font-semibold"
              />
              <button
                type="button"
                disabled={busy || !from || Number(from) < 1 || Number(from) > orders.length}
                onClick={() => print(orders.slice(Number(from) - 1), Number(from))}
                className="rounded-[12px] border border-[#D8E0DB] bg-white px-4 py-2.5 text-[14px] font-bold text-[#141A17] disabled:opacity-60"
              >
                Print from here
              </button>
            </div>
          </div>
        )}

        {msg && (
          <div
            className={
              msg.kind === "ok"
                ? "rounded-[14px] border border-[#B7DEC7] bg-[#FEF2F2] px-4 py-3 text-[13px] font-semibold text-[#DC2626]"
                : "rounded-[14px] border border-[#EFC0C0] bg-[#FBEDED] px-4 py-3 text-[13px] font-semibold text-[#8A1F1F]"
            }
          >
            {msg.text}
          </div>
        )}

        {orders.length === 0 && (
          <div className="rounded-[14px] border border-[#E3E8E5] bg-[#F8FAF9] px-4 py-6 text-center text-[14px] font-semibold text-[#7A8A82]">
            {campaigns.length > 0
              ? `No stops in ${scopeLabel} for you.`
              : `No stops assigned to you for ${dayLabel.toLowerCase()}.`}
          </div>
        )}
      </div>

      <div>
        {orders.map((o, i) => {
          const on = ticked.has(o.id);
          return (
            <div
              key={o.id}
              /* While a selection is active the unticked bills are marked
                 no-print, so Browser print / Save as PDF honours the same
                 selection the Bluetooth button does. */
              className={picking && !on ? "no-print opacity-40" : undefined}
            >
              <div className="no-print mx-auto flex w-[58mm] items-center gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => toggle(o.id)}
                  aria-pressed={on}
                  aria-label={`Select bill ${i + 1}${o.order_no ? `, ${o.order_no}` : ""}`}
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-[7px] border-2 ${
                    on ? "border-[#DC2626] bg-[#DC2626]" : "border-[#C4CDC8] bg-white"
                  }`}
                >
                  {on && <Check className="h-4 w-4 text-white" strokeWidth={3} />}
                </button>
                {/* Print-order number, so "restart from bill 14" means
                    something on paper. */}
                <button
                  type="button"
                  onClick={() => toggle(o.id)}
                  className="flex-1 text-left text-[11px] font-bold text-[#7A8A82]"
                >
                  Bill {i + 1} of {orders.length}
                  {o.order_no ? ` · ${o.order_no}` : ""}
                </button>
              </div>
              <ThermalBill order={o} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
