import { NextResponse } from "next/server";
import { z } from "zod";
import { requireGrant } from "@/lib/session";
import { readOrderPaymentStates, updateOrderAdmin } from "@/lib/db/ops";
import { isTabOrder } from "@/lib/db/types";
import { bustCaches } from "@/lib/revalidate";

const patchSchema = z
  .object({
    rider_id: z.string().uuid().nullable().optional(),
    rider_override: z.boolean().optional(),
    delivery_method: z.enum(["pickup", "home_inhouse", "home_partner"]).optional(),
    delivery_status: z.enum(["queued", "out", "delivered", "canceled"]).optional(),
    payment_status: z
      .enum(["pending", "paid", "cod", "weekly", "monthly", "received", "handover"])
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Empty patch");

const schema = z.object({
  order_ids: z.array(z.string().uuid()).min(1).max(200),
  patch: patchSchema,
});

export async function POST(req: Request) {
  try {
    await requireGrant("billing");
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Bad input" },
      { status: 400 },
    );
  }
  const { order_ids, patch } = parsed.data;

  /**
   * A weekly/monthly order is settled when its cycle closes, by the Payments
   * page, which bounds itself to delivered orders inside that cycle. This
   * endpoint takes 200 ids at a time with no such bound, and `updateOrderAdmin`
   * routes a 'paid' transition through `acknowledgeOrderPayment` — which records
   * a real payment row. So one bulk tap could settle 200 tab orders off-cycle,
   * with no record of which cycle they were meant to close.
   *
   * The rider paths have refused this for the same reason since they wiped
   * monthly tabs to zero (see RIDER_SETTLEABLE); this is the admin bulk path
   * saying the same thing. Single orders are unaffected — the per-order PATCH and
   * the Acknowledge button remain deliberate, one-at-a-time actions.
   */
  let skippedTabOrders: string[] = [];
  let ids = order_ids;
  if (patch.payment_status === "paid") {
    const states = await readOrderPaymentStates(order_ids);
    skippedTabOrders = order_ids.filter((id) => {
      const status = states.get(id);
      return status !== undefined && isTabOrder(status);
    });
    const blocked = new Set(skippedTabOrders);
    ids = order_ids.filter((id) => !blocked.has(id));
    if (ids.length === 0) {
      return NextResponse.json(
        {
          error:
            "These orders are on customers' weekly/monthly tabs. Settle them from the Payments page when the cycle closes.",
          updated: 0,
          failed: 0,
          skipped_tab_orders: skippedTabOrders,
        },
        { status: 409 },
      );
    }
  }

  // Apply per-order so each goes through the same admin update path that the
  // single-order PATCH uses (preserves any side-effects like rider_override,
  // payment_term clean-up, etc).
  const results = await Promise.allSettled(
    ids.map((id) =>
      updateOrderAdmin(id, {
        ...patch,
        // Manually overriding the rider should stick — same flag the single
        // RiderSelect uses when admin picks a non-auto rider.
        ...(patch.rider_id !== undefined ? { rider_override: true } : {}),
      }),
    ),
  );
  bustCaches();
  const failed = results.filter((r) => r.status === "rejected").length;
  return NextResponse.json({
    ok: failed === 0 && skippedTabOrders.length === 0,
    updated: ids.length - failed,
    failed,
    skipped_tab_orders: skippedTabOrders,
  });
}
