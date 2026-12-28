"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ThermalBill } from "@/components/print/ThermalBill";
import type { OrderRow } from "@/lib/db/ops";
import { encodeReceipt } from "@/lib/printer/escpos";
import { connectPrinter, sendReceipts, type PairedPrinter } from "@/lib/printer/bluetooth";
import { loadPrinter } from "@/lib/printer/store";

export function ThermalPrintView({
  orders,
  date,
  backHref,
  printedIds,
}: {
  orders: OrderRow[];
  date: string;
  backHref: string;
  /** Ids whose bill has already come off the printer. */
  printedIds: string[];
}) {
  const router = useRouter();
  const [printer, setPrinter] = useState<PairedPrinter | null>(null);
  const [conn, setConn] = useState<"idle" | "connecting" | "connected">("idle");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  // How many bills of the current run the printer has acknowledged.
  const [sent, setSent] = useState(0);
  // Set after a run so staff can say where the paper actually ran out.
  const [lastRun, setLastRun] = useState<string[] | null>(null);
  const [rollFrom, setRollFrom] = useState("");

  const printedSet = new Set(printedIds);
  const unprinted = orders.filter((o) => !printedSet.has(o.id));

  // Warm up the Bluetooth link as soon as the page opens, so the printer is
  // already connected by the time the user taps Print — no chooser, no wait.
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

  async function markPrinted(ids: string[], printed: boolean) {
    if (!ids.length) return;
    await fetch("/api/admin/orders/mark-printed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order_ids: ids, printed }),
    }).catch(() => {});
  }

  async function print(list: OrderRow[]) {
    if (!printer || list.length === 0) return;
    setBusy(true);
    setMsg(null);
    setSent(0);
    setLastRun(null);
    const done: string[] = [];
    try {
      // One bill per write, stamped as it lands. If the run dies partway the
      // stamps still record exactly how far it got — nothing has to be guessed.
      await sendReceipts(
        printer,
        list.map(encodeReceipt),
        async (n) => {
          setSent(n);
          const o = list[n - 1];
          done.push(o.id);
          await markPrinted([o.id], true);
        },
        printer.pace ?? 1,
      );
      setConn("connected");
      setLastRun(list.map((o) => o.id));
      setMsg({
        kind: "ok",
        text: `Sent ${list.length} bill${list.length === 1 ? "" : "s"} to ${printer.name}. Check the paper — if the roll ran out, tell us where below.`,
      });
    } catch (e: any) {
      setLastRun(done);
      setMsg({
        kind: "err",
        text: `Stopped after ${done.length} of ${list.length} bills: ${e?.message ?? "send failed"}. The rest are still queued as unprinted.`,
      });
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  /** Roll ran out: everything from bill #n onwards never came out. */
  async function rollRanOutFrom(n: number) {
    if (!lastRun || n < 1 || n > lastRun.length) return;
    setBusy(true);
    await markPrinted(lastRun.slice(n - 1), false);
    setBusy(false);
    setLastRun(null);
    setRollFrom("");
    setMsg({
      kind: "ok",
      text: `${lastRun.length - n + 1} bill${lastRun.length - n + 1 === 1 ? "" : "s"} put back in the unprinted queue. Load a new roll and print the remaining ones.`,
    });
    router.refresh();
  }

  return (
    <div className="bg-white">
      <div className="no-print mx-auto max-w-lg space-y-3 p-5 text-sm">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1 text-sm font-medium text-brand-green hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Back to orders
        </Link>
        <h1 className="text-xl font-semibold">Print preview — {orders.length} bills</h1>
        <p className="text-muted-foreground">{date}.</p>

        {printer ? (
          <div
            className={
              conn === "connected"
                ? "rounded-md border border-emerald-300 bg-emerald-50 p-3 text-emerald-900"
                : "rounded-md border border-sky-300 bg-sky-50 p-3 text-sky-900"
            }
          >
            <div className="font-semibold">
              {conn === "connected"
                ? `Connected: ${printer.name}`
                : conn === "connecting"
                  ? `Connecting to ${printer.name}…`
                  : `${printer.name} — paired`}
            </div>
            <div className="text-xs">
              {conn === "connected"
                ? "Ready — tap Bluetooth print. The link stays connected for the next print."
                : conn === "connecting"
                  ? "Reusing the saved pairing — no need to pick the printer again."
                  : "Tap Bluetooth print to connect (no chooser — it reuses the saved pairing)."}
            </div>
          </div>
        ) : (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <div className="font-semibold">No Bluetooth printer paired</div>
            <div className="text-xs">
              <Link href="/admin/settings/printer" className="underline">
                Pair one in Settings
              </Link>{" "}
              for one-tap printing, or use the browser dialog below.
            </div>
          </div>
        )}

        {unprinted.length > 0 && unprinted.length !== orders.length && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <div className="font-semibold">
              {unprinted.length} of {orders.length} bills have never printed
            </div>
            <div className="text-xs">
              Print just those to finish the run without wasting a roll on reprints.
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {printer && (
            <>
              <Button onClick={() => print(orders)} disabled={busy || orders.length === 0}>
                {busy
                  ? `Printing ${sent}/${orders.length}…`
                  : conn === "connecting"
                    ? `Connecting… · print (${orders.length})`
                    : `Bluetooth print all (${orders.length})`}
              </Button>
              {unprinted.length > 0 && unprinted.length !== orders.length && (
                <Button variant="outline" onClick={() => print(unprinted)} disabled={busy}>
                  Print remaining ({unprinted.length})
                </Button>
              )}
            </>
          )}
          <Button variant="outline" onClick={() => window.print()}>
            Browser print
          </Button>
        </div>

        {lastRun && lastRun.length > 0 && (
          <div className="rounded-md border border-border bg-muted/30 p-3">
            <div className="text-sm font-semibold">Did the roll run out?</div>
            <p className="mt-1 text-xs text-muted-foreground">
              The printer confirms bytes, not paper — it acknowledges bills even with an empty
              roll. If the paper stopped partway, enter the position of the first bill that did
              NOT come out and those will go back in the queue.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={lastRun.length}
                value={rollFrom}
                onChange={(e) => setRollFrom(e.target.value)}
                placeholder={`1–${lastRun.length}`}
                className="h-9 w-28 rounded-md border border-input px-2 text-sm"
              />
              <Button
                variant="outline"
                disabled={busy || !rollFrom}
                onClick={() => rollRanOutFrom(Number(rollFrom))}
              >
                Mark from here as not printed
              </Button>
            </div>
          </div>
        )}

        {msg && (
          <div
            className={
              msg.kind === "ok"
                ? "rounded-md border border-emerald-300 bg-emerald-50 p-3 text-emerald-900"
                : "rounded-md border border-rose-300 bg-rose-50 p-3 text-rose-900"
            }
          >
            {msg.text}
          </div>
        )}
      </div>

      <div>
        {orders.map((o) => (
          <ThermalBill key={o.id} order={o} />
        ))}
      </div>

      {orders.length === 0 && (
        <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground">
          No orders to print for these filters.
        </div>
      )}
    </div>
  );
}
