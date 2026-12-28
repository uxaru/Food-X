import { supabaseAdmin } from "../supabase/server";
import { getMenuDetailById, effectiveItemPrice, getMenuConsumption } from "./menus";
import { getCustomerById, updateCustomerProfile } from "./customers";
import { listPincodeFees, logUnknownPincode } from "./pincodes";
import { resolveDeliveryFeeWithGeo } from "../deliveryFee";
import { isPastCutoff } from "../cutoff";
import { STORE_LAT, STORE_LNG } from "../constants";
import { formatTime12 } from "../format";
import { pickUpiVpa } from "../upiVpa";
import type {
  DeliveryMethod,
  DeliveryStatus,
  OrderSource,
  PaymentStatus,
  PaymentTerm,
} from "./types";

export type CartLine =
  | { kind: "item"; menu_item_id: string; quantity: number }
  | { kind: "combo"; menu_combo_id: string; quantity: number };

export type CreateOrderInput = {
  customerId: string;
  menuId: string;
  lines: CartLine[];
  delivery_address: string;
  /**
   * Customer's pincode. Required for `home` orders, optional for
   * `pickup` (we ignore it for fee math but still persist it for
   * the bill).
   */
  pincode: string | null;
  /**
   * Customer's address coordinates when known (set by cart from the
   * selected CustomerAddress row). Used by the distance-based fee
   * resolver. Falls back to default fee when missing.
   */
  addressLatLng?: { lat: number; lng: number } | null;
  /**
   * Customer-facing delivery choice. Server resolves 'home' to either
   * 'home_inhouse' (within MAX_INHOUSE_KM) or 'home_partner' (beyond).
   * Defaults to 'home' for backward compatibility with older clients.
   */
  deliveryChoice?: "pickup" | "home" | "partner";
  saveAsDefault?: boolean;
  source: OrderSource;
  createdBy?: string;
  // When admin places on-behalf and wants to set payment state directly
  paymentStatusOverride?: PaymentStatus;
  /**
   * Customer-side payment method override at checkout. Only honored for
   * customers whose `payment_term` is `weekly` or `monthly` — they can
   * choose to pay UPI prepaid or COD for an individual order instead of
   * adding to their tab. Ignored for prepaid/cod customers.
   */
  paymentMethodOverride?: PaymentTerm;
  upiUtr?: string | null;
  /** Admin can place orders past cutoff. Customers cannot. */
  bypassCutoff?: boolean;
  /**
   * Customer has confirmed they want this order to go into their existing one
   * for this menu. Without it, createOrder returns `needsConfirm` so the UI can
   * ask first (one-order-per-campaign).
   */
  confirmEdit?: boolean;
  /**
   * What to do with the customer's existing order for this menu.
   *
   * `merge` — the cart holds only what they are ADDING, so its lines go on top
   *   of what is already on the order. This is a customer ordering a second
   *   time for the same campaign.
   * `replace` — the cart already holds the whole order (the order page loaded
   *   it in via `loadForEdit`), so its lines become the order.
   *
   * Defaults to `replace`, which is what every caller did before merging
   * existed — an older client that omits the field keeps its old behaviour
   * rather than silently doubling an order.
   */
  onExisting?: "replace" | "merge";
  /** Free-text delivery instruction the customer typed at checkout (optional). */
  delivery_note?: string | null;
};

export type CreateOrderResult =
  | {
      ok: true;
      order_id: string;
      total: number;
      payment_status: PaymentStatus;
      /** True when this updated the customer's existing order for the menu
       *  rather than creating a new one (one-order-per-campaign). */
      edited: boolean;
    }
  | {
      ok: false;
      /** The customer already has a live order for this menu and hasn't yet
       *  confirmed they want to overwrite it — the UI should ask first. */
      needsConfirm: true;
      existingOrderNo: string | null;
    }
  | { ok: false; error: string };

/**
 * Build the caller-facing error for a failed insert. The raw Postgres detail
 * ({ code, message, details, hint } — e.g. 42703 undefined column, 23xxx
 * constraint violation) is invaluable for diagnosis but must NOT leak to end
 * customers, so detail is shown only when `showDetail` is true (admin call-in
 * orders, or the ORDER_DEBUG_ERRORS=1 escape hatch). Customers always get the
 * generic line; the full error is logged server-side regardless.
 */
function dbErrorMessage(prefix: string, err: unknown, showDetail: boolean): string {
  if (!showDetail) return `${prefix} Please try again.`;
  const e = err as { code?: string; message?: string; details?: string; hint?: string } | null;
  const parts = [e?.code, e?.message, e?.details, e?.hint].filter(Boolean);
  return parts.length ? `${prefix} [db] ${parts.join(" · ")}` : `${prefix} Please try again.`;
}

/** A priced order line, as it is written to `order_items`. */
type ResolvedLine = {
  dish_id: string | null;
  combo_id: string | null;
  label: string;
  quantity: number;
  unit_price: number;
};

/** Identity of a line by what it actually is, so the same dish ordered twice
 *  bumps one row's quantity instead of landing as two rows on the bill. */
function lineKey(l: { dish_id: string | null; combo_id: string | null }): string {
  return l.dish_id ? `d:${l.dish_id}` : `c:${l.combo_id}`;
}

/**
 * Fold a second cart into the lines already on the order.
 *
 * A customer who orders again for the same campaign is adding to what they
 * have, so the incoming lines must not replace the existing ones — that is the
 * whole point of `onExisting: "merge"`.
 *
 * Where both carts contain the same dish the quantities add and the price from
 * the incoming cart wins, so one dish is charged one price on one bill — and it
 * is the price the customer was just shown.
 */
export function mergeOrderLines(
  existing: ResolvedLine[],
  incoming: ResolvedLine[],
): ResolvedLine[] {
  const out = existing.map((l) => ({ ...l }));
  const byKey = new Map(out.map((l) => [lineKey(l), l]));
  for (const line of incoming) {
    const hit = byKey.get(lineKey(line));
    if (hit) {
      hit.quantity += line.quantity;
      hit.unit_price = line.unit_price;
      hit.label = line.label;
    } else {
      const copy = { ...line };
      out.push(copy);
      byKey.set(lineKey(copy), copy);
    }
  }
  return out;
}

export async function createOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
  const sb = supabaseAdmin();
  // Show raw DB detail only to internal admin call-in flow, or when explicitly
  // toggled on for debugging. Customer-facing failures stay generic.
  const showDbDetail = process.env.ORDER_DEBUG_ERRORS === "1" || input.source === "admin";
  const menu = await getMenuDetailById(input.menuId);
  if (!menu) return { ok: false, error: "Menu not found" };
  if (menu.status !== "published") return { ok: false, error: "Menu is not live" };
  if (!input.bypassCutoff && isPastCutoff(menu)) {
    return {
      ok: false,
      error: `Orders for this menu closed at ${formatTime12(menu.cutoff_time)}. Please order tomorrow's menu.`,
    };
  }

  const customer = await getCustomerById(input.customerId);
  if (!customer) return { ok: false, error: "Customer not found" };

  // Build authoritative line items from DB — never trust client prices.
  const itemById = new Map(menu.items.map((i) => [i.id, i]));
  const comboById = new Map(menu.combos.map((c) => [c.id, c]));
  const resolvedLines: ResolvedLine[] = [];
  for (const line of input.lines) {
    if (line.quantity <= 0) continue;
    if (line.kind === "item") {
      const mi = itemById.get(line.menu_item_id);
      if (!mi) return { ok: false, error: "Unknown menu item" };
      // Admin manually marked this dish sold-out for the campaign. Checked here
      // (not the stock block) so it fires even for unlimited-stock items.
      if (mi.sold_out) return { ok: false, error: `${mi.dish.name} is sold out.` };
      resolvedLines.push({
        dish_id: mi.dish_id,
        combo_id: null,
        label: mi.dish.name,
        quantity: line.quantity,
        unit_price: effectiveItemPrice(mi),
      });
    } else {
      const co = comboById.get(line.menu_combo_id);
      if (!co) return { ok: false, error: "Unknown combo" };
      resolvedLines.push({
        dish_id: null,
        combo_id: co.id,
        label: co.label,
        quantity: line.quantity,
        unit_price: Number(co.price),
      });
    }
  }
  if (!resolvedLines.length) return { ok: false, error: "Cart is empty" };

  // Stock enforcement. Items with a stock_quantity cap can't be oversold:
  // remaining = cap − already-ordered (non-cancelled). Combos are exempt
  // (they carry combo_id, not dish_id, so they don't draw down item stock).
  // Note: this is a read-then-write check, so a burst of truly simultaneous
  // orders could still slip past the cap by a hair — acceptable at this scale.
  const cappedItems = menu.items.filter((mi) => mi.stock_quantity != null);
  if (cappedItems.length) {
    const consumed = await getMenuConsumption(input.menuId);
    for (const line of input.lines) {
      if (line.kind !== "item") continue;
      const mi = itemById.get(line.menu_item_id);
      if (!mi || mi.stock_quantity == null) continue;
      const remaining = mi.stock_quantity - (consumed[mi.dish_id] ?? 0);
      if (line.quantity > remaining) {
        return {
          ok: false,
          error:
            remaining <= 0
              ? `${mi.dish.name} is sold out.`
              : `Only ${remaining} ${mi.dish.name} left — please reduce the quantity.`,
        };
      }
    }
  }

  // One order per customer per published campaign. Resolved HERE, before any
  // pricing, because a merge changes the lines the subtotal, total and UPI VPA
  // pick are all derived from. It also means a request that only needs
  // confirming returns before consuming a VPA slot.
  const onExisting = input.onExisting ?? "replace";
  let existingOrder: { id: string; order_no: string | null; delivery_note: string | null } | null =
    null;
  /**
   * Item rows an edit is replacing. Captured but NOT deleted yet: the old rows
   * are only retired once the new ones are safely inserted. Deleting first meant
   * a failed insert left the order with no items at all, and it still showed on
   * the invoice, the bill and the orders list — an order for ₹x with nothing in it.
   */
  let staleItemIds: string[] = [];
  /** Lines actually written to the order: the cart, or the cart folded into
   *  what was already there. */
  let effectiveLines: ResolvedLine[] = resolvedLines;
  {
    const { data: existing } = await sb
      .from("orders")
      .select("id, order_no, delivery_note")
      .eq("customer_id", input.customerId)
      .eq("menu_id", menu.id)
      .neq("delivery_status", "canceled")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (existing) {
      const row = existing as { id: string; order_no: string | null; delivery_note: string | null };
      if (input.source !== "customer") {
        // Admin call-in: don't silently touch it — surface a clear message so
        // the admin edits the existing order instead of duplicating it.
        return {
          ok: false,
          error: `This customer already has an order for this menu${
            row.order_no ? ` (${row.order_no})` : ""
          }. Edit it from the orders list instead of creating a new one.`,
        };
      }
      // Ask the customer before touching an order they already placed (the UI
      // shows an "add to your existing order?" dialog on this response).
      if (!input.confirmEdit) {
        return { ok: false, needsConfirm: true, existingOrderNo: row.order_no };
      }
      existingOrder = row;

      const { data: oldItems, error: oldErr } = await sb
        .from("order_items")
        .select("id, dish_id, combo_id, label, quantity, unit_price")
        .eq("order_id", row.id);
      if (oldErr) {
        return {
          ok: false,
          error: dbErrorMessage("Could not read your current items.", oldErr, showDbDetail),
        };
      }
      const priorRows = (oldItems as ({ id: string } & ResolvedLine)[] | null) ?? [];
      // Every prior row is retired either way: on a merge the combined lines are
      // re-inserted in full, so leaving the originals would double the bill.
      staleItemIds = priorRows.map((r) => r.id);
      if (onExisting === "merge") {
        effectiveLines = mergeOrderLines(
          priorRows.map((r) => ({
            dish_id: r.dish_id,
            combo_id: r.combo_id,
            label: r.label,
            quantity: Number(r.quantity),
            unit_price: Number(r.unit_price),
          })),
          resolvedLines,
        );
      }
    }
  }

  // Resolve effective delivery method (pickup short-circuits the fee math).
  const deliveryChoice = input.deliveryChoice ?? "home";
  let deliveryMethod: "pickup" | "home_inhouse" | "home_partner" = "home_inhouse";
  let deliveryFee = 0;

  // Pincode fees drive the delivery-fee math below.
  const pincodeRows = await listPincodeFees();
  const pincodeFeeMap = Object.fromEntries(pincodeRows.map((r) => [r.pincode, Number(r.fee)]));

  if (deliveryChoice === "pickup") {
    deliveryMethod = "pickup";
    deliveryFee = 0;
  } else {
    // Home delivery — resolve fee + decide in-house vs partner via geo.
    const resolved = resolveDeliveryFeeWithGeo({
      customerOverride:
        customer.delivery_fee_override != null ? Number(customer.delivery_fee_override) : null,
      pincodeFees: pincodeFeeMap,
      pincode: input.pincode,
      destination: input.addressLatLng ?? null,
      store: { lat: STORE_LAT, lng: STORE_LNG },
    });
    deliveryFee = resolved.amount;
    // 'partner' is an explicit admin choice (Porter/Uber/Dunzo etc.) — force
    // the partner method so the order lands in the Delivery board's Partner
    // column. Otherwise the geo resolver decides in-house vs partner.
    deliveryMethod =
      deliveryChoice === "partner"
        ? "home_partner"
        : resolved.handledByInhouseRider
          ? "home_inhouse"
          : "home_partner";

    // If the pincode isn't in the fee table, log it so admin sees the demand
    // (and can add a fee for it). The order is accepted with free delivery (₹0)
    // until a fee is configured for that pincode.
    if (
      input.pincode &&
      !(input.pincode in pincodeFeeMap) &&
      !input.addressLatLng
    ) {
      await logUnknownPincode(input.pincode, input.customerId);
    }
  }

  const subtotal = effectiveLines.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  const total = subtotal + deliveryFee;

  // Payment status derivation
  // Trusted (weekly/monthly) customers can override the method per order at
  // checkout — they may choose to pay UPI prepaid or COD instead of adding
  // to their tab. Prepaid/cod customers don't get to switch.
  const term = customer.payment_term as PaymentTerm;
  let effectiveMethod: PaymentTerm = term;
  const override = input.paymentMethodOverride;
  if (override && (term === "weekly" || term === "monthly")) {
    if (override === "prepaid" || override === "cod" || override === term) {
      effectiveMethod = override;
    }
  }
  const derivedStatus: PaymentStatus =
    effectiveMethod === "cod"
      ? "cod"
      : effectiveMethod === "weekly"
        ? "weekly"
        : effectiveMethod === "monthly"
          ? "monthly"
          : "pending";
  let payment_status: PaymentStatus = input.paymentStatusOverride ?? derivedStatus;

  // Snapshot the term from THIS order's actual payment arrangement, not the
  // customer's stored default. Admin call-in orders set the status directly
  // (cod/weekly/monthly/paid/pending); snapshotting the customer's default
  // ("prepaid") instead made COD/weekly/monthly orders invisible to every
  // outstanding total. UPI (pending/paid) maps to "prepaid".
  const payment_term_snapshot: PaymentTerm =
    payment_status === "cod"
      ? "cod"
      : payment_status === "weekly"
        ? "weekly"
        : payment_status === "monthly"
          ? "monthly"
          : "prepaid";

  // New orders are NOT auto-assigned a rider — they land in the "Unassigned"
  // basket so the admin stays in control. The admin assigns them manually, or
  // runs the Auto-assign button (runAutoAssign) which sweeps every unassigned
  // order for the menu. This keeps a steady trickle of new orders from silently
  // being handed to drivers after the round has already been planned.

  // For UPI-bound orders, pick a VPA so daily volume distributes across the
  // configured ₹50k/day-capped IDs. Stamp it on the order row so the customer
  // sees a stable VPA on /order/[id]. cod/weekly/monthly skip the picker since
  // they don't consume the live UPI receive quota.
  // Only customer self-orders get a rotating VPA — they need to know which UPI
  // to pay and we balance the per-account daily cap. Admin (call-in/WhatsApp)
  // orders are handled and confirmed manually, so we can't know which UPI the
  // customer will use; those surface under "Admin ordered" instead of being
  // falsely attributed to a rotated account.
  let pickedVpa: string | null = null;
  if (payment_status === "pending" && input.source !== "admin") {
    const picked = await pickUpiVpa({ amount: total });
    pickedVpa = picked?.vpa ?? null;
  }

  // Fields shared by insert + edit.
  const orderFields = {
    delivery_address: input.delivery_address,
    pincode: input.pincode ?? null,
    subtotal,
    delivery_fee: deliveryFee,
    total,
    payment_status,
    payment_term_snapshot,
    delivery_method: deliveryMethod,
    upi_utr: input.upiUtr ?? null,
    vpa: pickedVpa,
    // A second cart that carries no instruction must not erase the one the
    // customer gave with the first — same reasoning as the lines themselves.
    delivery_note: input.delivery_note?.trim()
      ? input.delivery_note.trim()
      : onExisting === "merge"
        ? (existingOrder?.delivery_note ?? null)
        : null,
  };

  // The customer already has a live order for this campaign (resolved above):
  // update it in place rather than creating a duplicate, with `effectiveLines`
  // already holding either the merged set or the replacement set.
  let orderRow: { id: string; total: number; payment_status: string } | null = null;
  let edited = false;

  if (existingOrder) {
    const { data: updated, error: updErr } = await sb
      .from("orders")
      .update(orderFields)
      .eq("id", existingOrder.id)
      .select("id, total, payment_status")
      .single();
    if (updErr || !updated) {
      return {
        ok: false,
        error: dbErrorMessage("Could not update your order.", updErr, showDbDetail),
      };
    }
    orderRow = updated as { id: string; total: number; payment_status: string };
    edited = true;
  }

  if (!orderRow) {
    const { data: inserted, error: orderErr } = await sb
      .from("orders")
      .insert({
        customer_id: input.customerId,
        menu_id: menu.id,
        meal_date: menu.meal_date,
        meal_type: menu.meal_type,
        rider_id: null,
        rider_override: false,
        source: input.source,
        created_by: input.createdBy ?? null,
        ...orderFields,
      })
      .select("id, total, payment_status")
      .single();
    if (orderErr || !inserted) {
      console.error("createOrder insert", orderErr);
      return { ok: false, error: dbErrorMessage("Could not place order.", orderErr, showDbDetail) };
    }
    orderRow = inserted as { id: string; total: number; payment_status: string };
  }

  const itemsRows = effectiveLines.map((l) => ({
    order_id: orderRow.id,
    dish_id: l.dish_id,
    combo_id: l.combo_id,
    label: l.label,
    quantity: l.quantity,
    unit_price: l.unit_price,
  }));
  const { error: itemsErr } = await sb.from("order_items").insert(itemsRows);
  if (itemsErr) {
    console.error("createOrder items", itemsErr);
    // Only roll back the order row if we just created it — never delete the
    // customer's pre-existing order on an edit failure. On an edit the previous
    // items are still present because they have not been retired yet, so the
    // order survives intact rather than going out with an empty bill.
    if (!edited) await sb.from("orders").delete().eq("id", orderRow.id);
    return { ok: false, error: dbErrorMessage("Could not save order items.", itemsErr, showDbDetail) };
  }

  // New lines are in — now retire the ones they replaced. If this fails the
  // order shows duplicated lines, which is visible and fixable; the previous
  // ordering could leave it with none, which is neither.
  if (staleItemIds.length > 0) {
    const { error: retireErr } = await sb.from("order_items").delete().in("id", staleItemIds);
    if (retireErr) {
      console.error("createOrder: could not retire replaced items", {
        order_id: orderRow.id,
        stale: staleItemIds.length,
        message: retireErr.message,
      });
    }
  }

  // Save address/pincode as default if requested or if profile is empty.
  // Only auto-save the pincode when we actually have one (pickup orders may
  // skip pincode entirely).
  if ((input.saveAsDefault || !customer.default_address) && input.pincode) {
    await updateCustomerProfile(input.customerId, {
      default_address: input.delivery_address,
      default_pincode: input.pincode,
    });
  }

  return {
    ok: true,
    order_id: orderRow.id,
    total: Number(orderRow.total),
    payment_status: orderRow.payment_status as PaymentStatus,
    edited,
  };
}

export type OrderSummary = {
  id: string;
  /** Human-readable order number, e.g. "FX26001". Null only for legacy rows. */
  order_no: string | null;
  meal_date: string;
  meal_type: string;
  total: number;
  delivery_fee: number;
  subtotal: number;
  payment_status: PaymentStatus;
  delivery_status: DeliveryStatus;
  delivery_method: DeliveryMethod;
  delivery_address: string;
  pincode: string | null;
  /** Customer's free-text delivery instruction, if any. */
  delivery_note: string | null;
  upi_utr: string | null;
  /** Storage object path of the customer-uploaded UPI payment screenshot. */
  upi_screenshot_path: string | null;
  vpa: string | null;
  created_at: string;
  items: {
    label: string;
    quantity: number;
    unit_price: number;
    /** Present on tracking queries — used to rebuild the cart for editing. */
    dish_id?: string | null;
    combo_id?: string | null;
  }[];
  customer?: { name: string | null; phone: string };
};

/** Private Supabase Storage bucket holding customer UPI payment screenshots. */
export const SCREENSHOT_BUCKET = "payment-screenshots";

/** Persist the storage path of an uploaded payment screenshot. */
export async function setOrderUpiScreenshot(orderId: string, path: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("orders")
    .update({ upi_screenshot_path: path })
    .eq("id", orderId);
  if (error) throw error;
}

/** Short-lived signed URL for viewing a payment screenshot (bucket is private). */
export async function getOrderScreenshotUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data } = await supabaseAdmin()
    .storage.from(SCREENSHOT_BUCKET)
    .createSignedUrl(path, 60 * 60);
  return data?.signedUrl ?? null;
}

export async function getOrderForCustomer(
  orderId: string,
  customerId: string,
): Promise<OrderSummary | null> {
  try {
    const { data } = await supabaseAdmin()
      .from("orders")
      .select(
        "id, order_no, meal_date, meal_type, total, delivery_fee, subtotal, payment_status, delivery_status, delivery_method, delivery_address, pincode, delivery_note, upi_utr, upi_screenshot_path, vpa, created_at, items:order_items(label, quantity, unit_price)",
      )
      .eq("id", orderId)
      .eq("customer_id", customerId)
      .maybeSingle();
    return (data as OrderSummary | null) ?? null;
  } catch {
    return null;
  }
}

export type OrderTrackingDetail = OrderSummary & {
  menu_id: string;
  /**
   * The billing arrangement this order was placed under. Durable: unlike
   * `payment_status` it does not move when the order is settled, so it is what
   * decides whether the order page shows the subscription-tab card.
   */
  payment_term_snapshot: PaymentTerm | null;
  menu: {
    title: string;
    cutoff_time: string;
    pickup_ready_at: string | null;
    pickup_until: string | null;
  } | null;
  rider: { name: string | null; phone: string | null } | null;
};

export async function getOrderTrackingForCustomer(
  orderId: string,
  customerId: string,
): Promise<OrderTrackingDetail | null> {
  try {
    const { data } = await supabaseAdmin()
      .from("orders")
      .select(
        `id, order_no, menu_id, meal_date, meal_type, total, delivery_fee, subtotal, payment_status, payment_term_snapshot, delivery_status, delivery_method,
         delivery_address, pincode, delivery_note, upi_utr, upi_screenshot_path, vpa, created_at,
         items:order_items(label, quantity, unit_price, dish_id, combo_id),
         menu:menus(title, cutoff_time, pickup_ready_at, pickup_until),
         rider:riders(name, phone)`,
      )
      .eq("id", orderId)
      .eq("customer_id", customerId)
      .maybeSingle();
    if (!data) return null;
    return data as unknown as OrderTrackingDetail;
  } catch {
    return null;
  }
}

/**
 * Returns the customer's most recent in-flight order, or null when nothing
 * is queued / out / in-kitchen. Used for the home-page "live order" bar.
 */
export async function getActiveOrderForCustomer(
  customerId: string,
): Promise<OrderTrackingDetail | null> {
  try {
    const { data } = await supabaseAdmin()
      .from("orders")
      .select(
        `id, order_no, meal_date, meal_type, total, delivery_fee, subtotal, payment_status, payment_term_snapshot, delivery_status, delivery_method,
         delivery_address, pincode, upi_utr, upi_screenshot_path, vpa, created_at,
         items:order_items(label, quantity, unit_price),
         menu:menus(title, cutoff_time, pickup_ready_at, pickup_until),
         rider:riders(name, phone)`,
      )
      .eq("customer_id", customerId)
      .in("delivery_status", ["queued", "out"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data) return null;
    return data as unknown as OrderTrackingDetail;
  } catch {
    return null;
  }
}

/** One order on a customer's tab, with the money actually recorded against it. */
export type TabOrder = OrderSummary & {
  /** Sum of `payments.amount` recorded against this order. */
  paid_amount: number;
  /** Still owed on this order = total − paid_amount, floored at 0. */
  due: number;
};

export type CustomerTab = {
  /**
   * Billing term, derived from the orders themselves rather than from
   * `customers.payment_term` — see {@link getCustomerTab}. Null when the
   * customer has no tab orders at all.
   */
  term: "weekly" | "monthly" | null;
  /** Every tab order, settled or not, newest first. */
  orders: TabOrder[];
  /** The subset still owing money. */
  outstanding: TabOrder[];
  /** Sum of every tab order's total. */
  totalBilled: number;
  /** Money actually recorded against those orders. */
  alreadyPaid: number;
  /** Still owed = Σ per-order due. */
  remaining: number;
  /**
   * The read failed. Callers MUST distinguish this from a genuinely settled
   * tab: both used to render "you're all settled", so a transient DB error
   * told the customer they owed nothing.
   */
  loadError: boolean;
};

const EMPTY_TAB: CustomerTab = {
  term: null,
  orders: [],
  outstanding: [],
  totalBilled: 0,
  alreadyPaid: 0,
  remaining: 0,
  loadError: false,
};

/**
 * The single source of truth for a customer's weekly/monthly tab. Used by
 * /bills, /outstanding, /profile and the order page, which previously each
 * computed it differently and disagreed.
 *
 * Two deliberate choices, both of which fix ways the tab could silently read ₹0:
 *
 * 1. Membership comes from `payment_term_snapshot` (and `payment_status` as a
 *    belt-and-braces OR), never from `customers.payment_term`. That profile
 *    column is not maintained — it is 'prepaid' on virtually every row, while
 *    the order snapshot correctly records the weekly/monthly arrangement (see
 *    the note on `termToType` in lib/db/paymentsView.ts). Keying off the
 *    snapshot also means an order can never *leave* the tab when its status
 *    moves; it stays listed and shows as paid.
 *
 * 2. `due` is derived from money in the `payments` table, not from a
 *    `payment_status` flag. A status flip with no payment behind it therefore
 *    cannot zero a tab — the balance stays visible, which is the whole point.
 *    The trade-off is that a legacy order marked paid without a payment row
 *    reads as still owing; that is the safer direction to fail, and the
 *    diagnostic script surfaces exactly those rows.
 */
export async function getCustomerTab(customerId: string): Promise<CustomerTab> {
  try {
    const sb = supabaseAdmin();
    const { data, error } = await sb
      .from("orders")
      .select(
        "id, order_no, meal_date, meal_type, total, delivery_fee, subtotal, payment_status, payment_term_snapshot, delivery_status, delivery_method, delivery_address, pincode, delivery_note, upi_utr, upi_screenshot_path, vpa, created_at, items:order_items(label, quantity, unit_price)",
      )
      .eq("customer_id", customerId)
      .or(
        "payment_term_snapshot.in.(weekly,monthly),payment_status.in.(weekly,monthly)",
      )
      .neq("delivery_status", "canceled")
      .order("meal_date", { ascending: false })
      .limit(1000);
    // Previously the error was discarded, so any PostgREST failure produced
    // `data === null` → an empty tab → "you're all settled".
    if (error) {
      console.error("getCustomerTab query failed:", error.message);
      return { ...EMPTY_TAB, loadError: true };
    }
    const rows = (data ?? []) as unknown as Array<
      OrderSummary & { payment_term_snapshot: PaymentTerm | null }
    >;
    if (rows.length === 0) return EMPTY_TAB;

    const { data: pays, error: payErr } = await sb
      .from("payments")
      .select("order_id, amount")
      .in(
        "order_id",
        rows.map((r) => r.id),
      );
    if (payErr) {
      console.error("getCustomerTab payments failed:", payErr.message);
      return { ...EMPTY_TAB, loadError: true };
    }
    const paidByOrder = new Map<string, number>();
    for (const p of ((pays as { order_id: string | null; amount: number }[] | null) ?? [])) {
      if (!p.order_id) continue;
      paidByOrder.set(p.order_id, (paidByOrder.get(p.order_id) ?? 0) + Number(p.amount));
    }

    const orders: TabOrder[] = rows.map((r) => {
      const total = Number(r.total);
      const paid_amount = paidByOrder.get(r.id) ?? 0;
      return {
        ...r,
        total,
        items: r.items ?? [],
        paid_amount,
        due: Math.max(0, round2(total - paid_amount)),
      };
    });

    // Newest tab order wins — a customer who moved weekly → monthly should see
    // the arrangement they are on now.
    const termOf = (r: (typeof rows)[number]): "weekly" | "monthly" | null =>
      r.payment_term_snapshot === "weekly" || r.payment_term_snapshot === "monthly"
        ? r.payment_term_snapshot
        : r.payment_status === "weekly" || r.payment_status === "monthly"
          ? r.payment_status
          : null;
    const term = rows.map(termOf).find((t): t is "weekly" | "monthly" => t !== null) ?? null;

    const totalBilled = round2(orders.reduce((s, o) => s + o.total, 0));
    const remaining = round2(orders.reduce((s, o) => s + o.due, 0));
    return {
      term,
      orders,
      outstanding: orders.filter((o) => o.due > 0),
      totalBilled,
      alreadyPaid: round2(totalBilled - remaining),
      remaining,
      loadError: false,
    };
  } catch (err) {
    console.error("getCustomerTab failed:", (err as Error).message);
    return { ...EMPTY_TAB, loadError: true };
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function listOrdersForCustomer(customerId: string): Promise<OrderSummary[]> {
  try {
    const { data } = await supabaseAdmin()
      .from("orders")
      .select(
        "id, order_no, meal_date, meal_type, total, delivery_fee, subtotal, payment_status, delivery_status, delivery_method, delivery_address, pincode, delivery_note, upi_utr, upi_screenshot_path, vpa, created_at, items:order_items(label, quantity, unit_price)",
      )
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(50);
    return (data as OrderSummary[]) ?? [];
  } catch {
    return [];
  }
}

export async function setOrderUtr(orderId: string, customerId: string, utr: string) {
  const { error } = await supabaseAdmin()
    .from("orders")
    .update({ upi_utr: utr })
    .eq("id", orderId)
    .eq("customer_id", customerId);
  if (error) throw error;
}

/**
 * Flip a still-pending order to cash-on-delivery. Only works while
 * payment_status === "pending" — once a customer has paid or admin has
 * verified, this is a no-op (callers should surface the conflict).
 */
export async function setOrderPaymentMethodCod(
  orderId: string,
  customerId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sb = supabaseAdmin();
  const { data: existing } = await sb
    .from("orders")
    .select("payment_status")
    .eq("id", orderId)
    .eq("customer_id", customerId)
    .maybeSingle();
  if (!existing) return { ok: false, error: "Order not found." };
  const current = (existing as { payment_status: string }).payment_status;
  if (current !== "pending") {
    return { ok: false, error: "Payment method already set." };
  }
  const { error } = await sb
    .from("orders")
    .update({ payment_status: "cod" })
    .eq("id", orderId)
    .eq("customer_id", customerId);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Revert a customer's COD choice back to online (pending UPI) — powers the
 * "Change to online payment" link. Only allowed while still COD (never once
 * money has been received/settled).
 */
export async function setOrderPaymentMethodOnline(
  orderId: string,
  customerId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sb = supabaseAdmin();
  const { data: existing } = await sb
    .from("orders")
    .select("payment_status")
    .eq("id", orderId)
    .eq("customer_id", customerId)
    .maybeSingle();
  if (!existing) return { ok: false, error: "Order not found." };
  const current = (existing as { payment_status: string }).payment_status;
  if (current !== "cod") {
    return { ok: false, error: "This order can no longer switch to online payment." };
  }
  const { error } = await sb
    .from("orders")
    .update({ payment_status: "pending" })
    .eq("id", orderId)
    .eq("customer_id", customerId);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
