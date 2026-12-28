"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  isBluetoothSupported,
  pairPrinter,
  sendBytes,
  type PairedPrinter,
} from "@/lib/printer/bluetooth";
import { clearPrinter, loadPrinter, savePrinter } from "@/lib/printer/store";
import { center } from "@/lib/printer/escpos";

/**
 * Doubles as an alignment check.
 *
 * Left-aligned and centred by padding, exactly as a real bill is — using
 * ESC a 1 here would centre over the printer's own area (576 dots on an 80mm
 * head) and so would not reflect where bills actually land. The ruler line
 * marks both edges of the 32-column block, which is what tells you whether the
 * roll is sitting square under the head.
 */
const TEST_BYTES = (() => {
  const ESC = 0x1b;
  const GS = 0x1d;
  const enc = new TextEncoder();
  const text = (s: string) => enc.encode(s);
  const parts: Uint8Array[] = [
    new Uint8Array([ESC, 0x40]),
    new Uint8Array([ESC, 0x61, 0x00]),
    new Uint8Array([GS, 0x21, 0x11]),
    // Double-width glyphs are two columns each, so centre in half the width.
    text(center("Food X", 16) + "\n"),
    new Uint8Array([GS, 0x21, 0x00]),
    text(center("Printer test OK") + "\n"),
    text(center(new Date().toLocaleString("en-IN")) + "\n"),
    text("|" + "-".repeat(30) + "|\n"),
    text("Both | marks must be on paper.\n"),
    text("If one is missing the roll is\n"),
    text("not square under the head.\n"),
    new Uint8Array([ESC, 0x64, 0x03]),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ];
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
})();

export function PrinterClient() {
  const [printer, setPrinter] = useState<PairedPrinter | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<"pair" | "test" | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    setSupported(isBluetoothSupported());
    setPrinter(loadPrinter());
  }, []);

  async function handlePair() {
    setBusy("pair");
    setMsg(null);
    try {
      const p = await pairPrinter();
      savePrinter(p);
      setPrinter(p);
      setMsg({ kind: "ok", text: `Paired with ${p.name}.` });
    } catch (e: any) {
      setMsg({ kind: "err", text: e?.message ?? "Pairing failed." });
    } finally {
      setBusy(null);
    }
  }

  async function handleTest() {
    if (!printer) return;
    setBusy("test");
    setMsg(null);
    try {
      await sendBytes(printer, TEST_BYTES);
      setMsg({ kind: "ok", text: "Test sent. Check your printer." });
    } catch (e: any) {
      setMsg({ kind: "err", text: e?.message ?? "Send failed." });
    } finally {
      setBusy(null);
    }
  }

  function handleUnpair() {
    clearPrinter();
    setPrinter(null);
    setMsg({ kind: "ok", text: "Printer removed." });
  }

  if (supported === null) return null;

  return (
    <div className="space-y-4">
      {!supported && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Web Bluetooth isn't available in this browser. Open this page in Chrome on Android or
          desktop Chrome over HTTPS. iOS Safari is not supported.
        </div>
      )}

      <div className="rounded-lg border border-border bg-white p-4">
        <div className="text-sm uppercase tracking-wide text-muted-foreground">Paired printer</div>
        {printer ? (
          <div className="mt-2 space-y-1">
            <div className="text-lg font-semibold">{printer.name}</div>
            <div className="font-mono text-xs text-muted-foreground">{printer.id}</div>
            <div className="font-mono text-xs text-muted-foreground">
              service {printer.serviceUuid.slice(0, 8)}…
            </div>

            {/* Printing speed. A printer that drops the bottom of later bills in
                a long run is being fed faster than its head can print; slowing
                the gap between bills fixes it without touching code. */}
            <div className="pt-3">
              <div className="text-xs font-semibold text-foreground">Printing speed</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                If bills past the first dozen come out missing their items or total, choose a
                slower setting and print again.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[
                  { label: "Normal", pace: 1 },
                  { label: "Slow", pace: 1.8 },
                  { label: "Very slow", pace: 3 },
                ].map((opt) => {
                  const active = (printer.pace ?? 1) === opt.pace;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        const next = { ...printer, pace: opt.pace };
                        savePrinter(next);
                        setPrinter(next);
                      }}
                      className={`rounded-md border px-3 py-1.5 text-xs font-semibold ${
                        active
                          ? "border-brand-green bg-brand-green/10 text-brand-green"
                          : "border-border bg-white text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-2 text-sm text-muted-foreground">No printer paired yet.</div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={handlePair} disabled={!supported || busy !== null}>
          {busy === "pair" ? "Pairing…" : printer ? "Pair different printer" : "Pair printer"}
        </Button>
        {printer && (
          <>
            <Button variant="outline" onClick={handleTest} disabled={busy !== null}>
              {busy === "test" ? "Sending…" : "Print test"}
            </Button>
            <Button variant="outline" onClick={handleUnpair} disabled={busy !== null}>
              Remove
            </Button>
          </>
        )}
      </div>

      {msg && (
        <div
          className={
            msg.kind === "ok"
              ? "rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900"
              : "rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
          }
        >
          {msg.text}
        </div>
      )}

      <div className="rounded-lg border border-dashed border-border bg-muted/30 p-4 text-xs text-muted-foreground">
        <div className="mb-1 font-semibold uppercase tracking-wide">Notes</div>
        <ul className="list-disc space-y-1 pl-4">
          <li>Pairing requires HTTPS. The Netlify deploy + your custom domain (once SSL is live) will work; localhost also works for testing.</li>
          <li>Web Bluetooth only sees BLE printers. If your EC-58B doesn't appear in the picker, it's Bluetooth Classic only and we'll need to ship a native APK for store staff.</li>
          <li>Once paired, the device ID is saved on this device only. Each phone/laptop has to pair once.</li>
        </ul>
      </div>
    </div>
  );
}
