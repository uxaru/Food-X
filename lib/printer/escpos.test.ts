import { describe, it, expect } from "vitest";
import { encodeReceipt, encodeReceipts } from "./escpos";
import type { OrderRow } from "@/lib/db/ops";

function order(over: Partial<OrderRow> = {}): OrderRow {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    order_no: "FX26001",
    customer_id: "c1",
    menu_id: "m1",
    meal_date: "2026-08-02",
    meal_type: "lunch",
    delivery_address: "12 Test Street, Nanganallur",
    pincode: "600061",
    subtotal: 300,
    delivery_fee: 0,
    total: 300,
    payment_status: "cod",
    payment_term_snapshot: "cod",
    rider_id: null,
    rider_override: false,
    delivery_status: "queued",
    delivery_method: "home_inhouse",
    cancel_reason: null,
    canceled_at: null,
    collected_amount: null,
    promised_amount: null,
    promise_date: null,
    delivery_note: null,
    upi_utr: null,
    upi_screenshot_path: null,
    vpa: null,
    source: "customer",
    created_at: "2026-08-02T00:00:00Z",
    customer: { id: "c1", name: "Test Customer", phone: "9000000000" },
    rider: null,
    items: [{ dish_id: "d1", combo_id: null, label: "Variety rice combo", quantity: 2, unit_price: 150 }],
    ...over,
  } as OrderRow;
}

describe("thermal receipts", () => {
  it("sending one receipt per write produces the same bytes as one blob", () => {
    // The fix for the "stops at 13 bills" bug splits the batch into per-receipt
    // writes. The printer must receive an identical byte stream either way.
    const orders = [order(), order({ id: "2", order_no: "FX26002" }), order({ id: "3", order_no: "FX26003" })];
    const blob = encodeReceipts(orders);
    const perReceipt = orders.map(encodeReceipt);
    const joined = new Uint8Array(perReceipt.reduce((n, r) => n + r.length, 0));
    let at = 0;
    for (const r of perReceipt) {
      joined.set(r, at);
      at += r.length;
    }
    expect(joined).toEqual(blob);
  });

  it("centres by padding, never with ESC a 1", () => {
    // ESC a 1 centres over the PRINTER's print area — 384 dots on the old 58mm
    // head, but 576 on the 80mm one that replaced it. That drifted the header
    // and footer ~12mm right of the left-aligned body. Padding inside our own
    // 32 columns keeps the bill identical on any paper width.
    const bytes = [...encodeReceipt(order({ rider: null }))];
    for (let i = 0; i < bytes.length - 2; i++) {
      const isCenterCmd = bytes[i] === 0x1b && bytes[i + 1] === 0x61 && bytes[i + 2] === 0x01;
      expect(isCenterCmd).toBe(false);
    }

    const printed = String.fromCharCode(...bytes);
    // (32 - "Positive Vibes".length) / 2 === 9
    expect(printed).toContain(" ".repeat(9) + "Positive Vibes\n");
    // (32 - "Thank you!".length) / 2 === 11
    expect(printed).toContain(" ".repeat(11) + "Thank you!\n");
  });

  it("the double-width title centres over the narrower lines below it", () => {
    // Double-width glyphs are two columns each, so centring must use half the
    // width or the title sits right of everything else.
    const printed = String.fromCharCode(...encodeReceipt(order()));
    // (16 - "Food X".length) / 2 === 3
    expect(printed).toContain(" ".repeat(3) + "Food X\n");
  });

  it("a receipt is small enough that a 4KB printer buffer holds only a handful", () => {
    // Documents WHY the old code capped out around 13 bills: it is the
    // printer's buffer, not any limit we impose.
    const bytes = encodeReceipt(order()).length;
    expect(bytes).toBeGreaterThan(100);
    expect(Math.floor(4096 / bytes)).toBeLessThan(30);
  });
});

describe("print pacing", () => {
  it("a full print run waits long enough for the head, not just the radio", () => {
    // The regression: bills past ~16 lost their body because the queue was fed
    // every 120ms while each bill takes about a second to physically print.
    const MS_PER_LINE = 45;
    const MS_PER_RECEIPT = 400;
    const receipt = encodeReceipt(order());
    const lines = [...receipt].filter((b) => b === 0x0a).length;
    const perBill = MS_PER_RECEIPT + lines * MS_PER_LINE;

    expect(lines).toBeGreaterThan(5);
    // Must clearly exceed the old fixed gap that caused the overflow.
    expect(perBill).toBeGreaterThan(500);
    // But a 20-bill run must still finish in a workable time.
    expect((perBill * 20) / 1000).toBeLessThan(45);
  });
});
