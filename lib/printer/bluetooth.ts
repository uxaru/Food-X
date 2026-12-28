"use client";

export type PairedPrinter = {
  id: string;
  name: string;
  serviceUuid: string;
  charUuid: string;
  /** Multiplier on the wait between bills. Some printers need longer than the
   *  tuned default; raise this from Settings rather than editing code. */
  pace?: number;
};

const KNOWN_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
];

function bt(): any {
  const nav = navigator as any;
  if (!nav.bluetooth) {
    throw new Error(
      "Web Bluetooth not supported in this browser. Use Chrome on Android or desktop Chrome.",
    );
  }
  return nav.bluetooth;
}

export function isBluetoothSupported(): boolean {
  return typeof navigator !== "undefined" && Boolean((navigator as any).bluetooth);
}

export async function pairPrinter(): Promise<PairedPrinter> {
  const device = await bt().requestDevice({
    acceptAllDevices: true,
    optionalServices: KNOWN_SERVICES,
  });

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();

  for (const s of services) {
    let chars: any[];
    try {
      chars = await s.getCharacteristics();
    } catch {
      continue;
    }
    for (const c of chars) {
      if (c.properties.write || c.properties.writeWithoutResponse) {
        try {
          server.disconnect();
        } catch {}
        return {
          id: device.id,
          name: device.name ?? "Printer",
          serviceUuid: s.uuid,
          charUuid: c.uuid,
        };
      }
    }
  }

  try {
    server.disconnect();
  } catch {}
  throw new Error(
    "No writable BLE service found on this device. The EC-58B is likely Bluetooth Classic only — Web Bluetooth cannot reach it. Use the native APK fallback instead.",
  );
}

// ── Persistent connection ────────────────────────────────────────────────────
// Connect ONCE and keep the link open, so repeat prints are instant and we never
// re-prompt. The browser remembers the device permission for the origin
// indefinitely (no chooser after first pairing); if the printer sleeps or drops,
// we silently reconnect the next time we send.

type LiveConn = { id: string; device: any; characteristic: any };
let live: LiveConn | null = null;

function onDisconnect() {
  // Printer slept / went out of range. Drop the characteristic so the next send
  // re-establishes — but keep the device handle so we never have to re-prompt.
  if (live) live.characteristic = null;
}

/**
 * Resolve the paired device WITHOUT prompting where possible:
 *   1. a device we already hold (survives sleep),
 *   2. a previously-granted device from getDevices() (no chooser),
 *   3. (only when not silent) the chooser as a last resort.
 */
async function resolveDevice(printer: PairedPrinter, silent: boolean): Promise<any | null> {
  if (live?.device && live.id === printer.id) return live.device;
  const b = bt();
  if (b.getDevices) {
    try {
      const list = await b.getDevices();
      const found = list.find((d: any) => d.id === printer.id);
      if (found) return found;
    } catch {}
  }
  if (silent) return null;
  return await b.requestDevice({
    filters: [{ name: printer.name }],
    optionalServices: [printer.serviceUuid],
  });
}

async function getCharacteristic(printer: PairedPrinter, silent = false): Promise<any> {
  // Reuse a live, connected link.
  if (
    live &&
    live.id === printer.id &&
    live.characteristic &&
    live.device?.gatt?.connected
  ) {
    return live.characteristic;
  }

  const device = await resolveDevice(printer, silent);
  if (!device) throw new Error("Printer not connected yet — tap to connect.");

  device.removeEventListener?.("gattserverdisconnected", onDisconnect);
  device.addEventListener?.("gattserverdisconnected", onDisconnect);

  const server = device.gatt?.connected ? device.gatt : await device.gatt.connect();
  const service = await server.getPrimaryService(printer.serviceUuid);
  const characteristic = await service.getCharacteristic(printer.charUuid);
  live = { id: printer.id, device, characteristic };
  return characteristic;
}

/** Warm up the link ahead of time (no chooser). Returns whether it connected. */
export async function connectPrinter(printer: PairedPrinter): Promise<boolean> {
  try {
    await getCharacteristic(printer, true);
    return true;
  } catch {
    return false;
  }
}

export function isPrinterConnected(printer: PairedPrinter): boolean {
  return Boolean(
    live && live.id === printer.id && live.characteristic && live.device?.gatt?.connected,
  );
}

export async function disconnectPrinter(): Promise<void> {
  try {
    live?.device?.gatt?.disconnect();
  } catch {}
  live = null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * How long the head physically takes to print one line on a 58mm thermal, and
 * the fixed cost of finishing a bill (feed + cut + latch). Deliberately
 * conservative: printing 20 bills a few seconds slower is free, losing the
 * bottom half of every bill after the 16th is not.
 */
const MS_PER_LINE = 45;
const MS_PER_RECEIPT = 400;

/**
 * Estimated time for the printer to actually put this receipt on paper.
 *
 * Line feeds (0x0A) are the unit of work for a thermal head, so counting them
 * tracks print time far better than byte count does.
 */
function estimatePrintMs(payload: Uint8Array): number {
  let lines = 0;
  for (const b of payload) if (b === 0x0a) lines++;
  return MS_PER_RECEIPT + lines * MS_PER_LINE;
}

/**
 * Write a payload to the printer, paced so its receive buffer cannot overflow.
 *
 * The old version blasted the whole batch with `writeValueWithoutResponse`,
 * which returns without waiting for the printer. A thermal printer only has a
 * 4–8 KB buffer and a receipt is ~500 bytes, so past roughly a dozen bills the
 * buffer filled and every byte after it was silently dropped — which is why
 * large print runs appeared to "stop at 13". There was never a count limit in
 * the code.
 *
 * `writeValue` (write-with-response) waits for the printer to acknowledge each
 * chunk, which IS the flow control. We use it whenever the characteristic
 * offers it, and fall back to paced no-response writes otherwise.
 */
async function writeAll(ch: any, payload: Uint8Array): Promise<void> {
  const canAck = Boolean(ch.properties?.write);
  const chunkSize = 100;
  for (let i = 0; i < payload.length; i += chunkSize) {
    const slice = payload.slice(i, i + chunkSize);
    if (canAck) {
      await ch.writeValue(slice);
    } else {
      await ch.writeValueWithoutResponse(slice);
      // No acknowledgement available, so pace by hand. ~20ms per 100 bytes is
      // comfortably under the drain rate of a 58mm thermal head.
      await sleep(20);
    }
  }
}

export async function sendBytes(printer: PairedPrinter, payload: Uint8Array): Promise<void> {
  try {
    await writeAll(await getCharacteristic(printer), payload);
  } catch {
    // Stale link (printer slept mid-idle) — drop the characteristic and retry
    // once. resolveDevice still has the cached device handle, so no re-prompt.
    if (live) live.characteristic = null;
    await writeAll(await getCharacteristic(printer), payload);
  }
  // Intentionally NOT disconnecting — keep the link warm for the next print.
}

/**
 * Send many receipts one at a time, reporting progress after each is
 * acknowledged by the printer.
 *
 * Sending them as one blob gives no way to know where a run stopped. One
 * receipt per write means that when the paper runs out mid-run we know exactly
 * how far we got, and the caller can record it.
 *
 * NOTE: the resolve means the printer ACCEPTED the bytes, not that paper came
 * out — a printer with no roll left still acknowledges. The caller must offer a
 * way to correct the tail. See the "roll ran out" flow in ThermalPrintView.
 */
export async function sendReceipts(
  printer: PairedPrinter,
  receipts: Uint8Array[],
  onProgress?: (done: number) => void | Promise<void>,
  /** Multiplier for the wait between bills. Raise it if a printer still drops
   *  the tail of a long run; 1 is tuned for a 58mm handheld. */
  paceFactor = 1,
): Promise<void> {
  for (let i = 0; i < receipts.length; i++) {
    await sendBytes(printer, receipts[i]);
    // Wait for the head to catch up, not just for the BLE stack to ACK.
    //
    // write-with-response only confirms the module BUFFERED the bytes — it
    // returns in milliseconds while the bill takes about a second to print. At
    // a fixed 120ms gap the queue outran the head and the buffer overflowed
    // partway through a run: bills past roughly the 16th printed their header
    // and then lost the customer, items and total.
    await sleep(Math.round(estimatePrintMs(receipts[i]) * paceFactor));
    await onProgress?.(i + 1);
  }
}
