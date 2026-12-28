import { UPI_NAME, UPI_VPA } from "@/lib/constants";
import { formatMealLabel } from "@/lib/format";
import type { MealType, PaymentStatus } from "@/lib/db/types";

/**
 * Everything a bill needs, and nothing else.
 *
 * Deliberately structural rather than `OrderRow`: the same bill is printed from
 * the admin roster (which has full order rows) and from a rider's own day
 * screen (which has `RiderStop`s). Both satisfy this, so one encoder and one
 * on-screen bill serve both instead of drifting apart.
 */
export type ReceiptOrder = {
  id: string;
  order_no: string | null;
  meal_date: string;
  meal_type: MealType;
  created_at: string;
  delivery_address: string;
  pincode: string | null;
  delivery_note: string | null;
  subtotal: number;
  delivery_fee: number;
  total: number;
  payment_status: PaymentStatus;
  vpa: string | null;
  customer: { name: string | null; phone: string };
  rider: { name: string; phone: string } | null;
  items: { label: string; quantity: number; unit_price: number }[];
};

const enc = new TextEncoder();
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const WIDTH = 32;

type Bytes = number[] | Uint8Array;

function concat(parts: Bytes[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let i = 0;
  for (const p of parts) {
    out.set(p instanceof Uint8Array ? p : new Uint8Array(p), i);
    i += p.length;
  }
  return out;
}

const init = () => [ESC, 0x40];
const align = (a: "L" | "C" | "R") => [ESC, 0x61, a === "L" ? 0 : a === "C" ? 1 : 2];
const bold = (on: boolean) => [ESC, 0x45, on ? 1 : 0];
const size = (n: number) => [GS, 0x21, n];
const feed = (n = 1) => [ESC, 0x64, n];
const cut = () => [GS, 0x56, 0x42, 0x00];

const SIZE_NORMAL = 0x00;
const SIZE_DOUBLE = 0x11;

function asciify(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/₹/g, "Rs ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/[^\x20-\x7E\n]/g, "");
}

function text(s: string): number[] {
  return Array.from(enc.encode(asciify(s)));
}

function line(s = ""): number[] {
  return [...text(s), LF];
}

function wrap(s: string, w = WIDTH): string[] {
  const out: string[] = [];
  for (const para of s.split(/\n+/)) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!cur) cur = word;
      else if (cur.length + 1 + word.length <= w) cur += " " + word;
      else {
        out.push(cur);
        cur = word;
      }
    }
    if (cur) out.push(cur);
  }
  return out.length ? out : [""];
}

/**
 * Centre a line by padding it, rather than with `ESC a 1`.
 *
 * The printer centres over ITS print area, not over ours. That is 384 dots on a
 * 58mm head and matched the bill exactly, but 576 dots on an 80mm one — so on
 * the wider printer every centred line drifted about 12mm right of the
 * left-aligned body. Padding inside our own 32 columns keeps the header and
 * footer centred on the bill itself, identically on any paper width.
 *
 * Measured after `asciify`, since that is what actually reaches the head.
 */
export function center(s: string, w = WIDTH): string {
  const len = asciify(s).length;
  if (len >= w) return s;
  return " ".repeat(Math.floor((w - len) / 2)) + s;
}

function lineLR(left: string, right: string, w = WIDTH): string {
  const space = w - right.length - left.length;
  if (space >= 1) return left + " ".repeat(space) + right;
  return left.slice(0, Math.max(0, w - right.length - 1)) + " " + right;
}

function rule(): string {
  return "-".repeat(WIDTH);
}

function paymentLines(o: ReceiptOrder): string[] {
  if (o.payment_status === "paid") return ["PAID"];
  if (o.payment_status === "cod") return [`COLLECT Rs ${Math.round(Number(o.total))}`];
  if (o.payment_status === "weekly") return ["WEEKLY TAB"];
  if (o.payment_status === "monthly") return ["MONTHLY TAB"];
  return ["UPI PENDING", `${o.vpa ?? UPI_VPA}`, `(${UPI_NAME})`];
}

export function encodeReceipt(o: ReceiptOrder): Uint8Array {
  const parts: Bytes[] = [];
  parts.push(init());

  // Everything is left-aligned at dot 0 and centred by padding, so the bill
  // occupies the same 32-column block whatever the head is physically capable
  // of. See center().
  parts.push(align("L"));

  parts.push(size(SIZE_DOUBLE));
  // Double-width glyphs are two columns each, so this line centres in half the
  // width — and its padding spaces are double-width too, which is what makes it
  // land square over the normal-size lines below.
  parts.push(line(center("Food X", WIDTH / 2)));
  parts.push(size(SIZE_NORMAL));
  parts.push(line(center("Positive Vibes")));
  parts.push(line(center(`${formatMealLabel(o.meal_type)} . ${o.meal_date}`)));
  parts.push(line(center(new Date(o.created_at).toLocaleString("en-IN"))));
  parts.push(line(center(o.order_no ?? `#${o.id.slice(0, 8)}`)));
  if (o.rider) {
    parts.push(bold(true));
    parts.push(line(center(`Rider: ${o.rider.name} - ${o.rider.phone}`)));
    parts.push(bold(false));
  }

  parts.push(line(rule()));
  parts.push(bold(true));
  parts.push(line(o.customer.name ?? "Customer"));
  parts.push(bold(false));
  parts.push(line(o.customer.phone));
  for (const w of wrap(o.delivery_address)) parts.push(line(w));
  if (o.pincode) parts.push(line(`PIN ${o.pincode}`));
  if (o.delivery_note) {
    parts.push(bold(true));
    for (const w of wrap(`Note: ${o.delivery_note}`)) parts.push(line(w));
    parts.push(bold(false));
  }
  parts.push(line(rule()));

  for (const it of o.items) {
    const total = Math.round(Number(it.unit_price) * it.quantity);
    const left = `${it.quantity}x ${it.label}`;
    const right = `${total}`;
    const wrapped = wrap(left, WIDTH - right.length - 1);
    wrapped.forEach((piece, idx) => {
      parts.push(line(idx === wrapped.length - 1 ? lineLR(piece, right) : piece));
    });
  }
  parts.push(line(rule()));

  parts.push(line(lineLR("Subtotal", String(Math.round(Number(o.subtotal))))));
  parts.push(line(lineLR("Delivery", String(Math.round(Number(o.delivery_fee))))));
  parts.push(bold(true));
  parts.push(line(lineLR("Total", `Rs ${Math.round(Number(o.total))}`)));
  parts.push(bold(false));
  parts.push(line(rule()));

  parts.push(bold(true));
  for (const l of paymentLines(o)) parts.push(line(center(l)));
  parts.push(bold(false));
  parts.push(line(""));
  parts.push(line(center("Thank you!")));

  parts.push(feed(3));
  parts.push(cut());

  return concat(parts);
}

export function encodeReceipts(orders: ReceiptOrder[]): Uint8Array {
  const all = orders.map(encodeReceipt);
  return concat(all);
}
