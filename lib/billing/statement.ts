import { rupee } from "../format";

/**
 * What goes into the WhatsApp statement a manager sends a customer.
 *
 * A statement asks the customer for money, so it lists only bills still due.
 * It used to list every order in the range, settled campaigns included ("₹X
 * settled"), and customers read the paid lines as being asked to pay again.
 */

export type StatementOrder = {
  campaign: string;
  amount: number;
  /** Money already recorded against the order. */
  cash_paid?: number | null;
  upi_paid?: number | null;
};

/**
 * What the customer still owes on one order. Zero once it is marked settled;
 * otherwise the bill less what has been recorded, so a part-paid order asks
 * only for the rest.
 */
export function orderDue(o: StatementOrder, settled: boolean): number {
  if (settled) return 0;
  const paid = Number(o.cash_paid ?? 0) + Number(o.upi_paid ?? 0);
  return Math.max(0, Math.round((Number(o.amount) - paid) * 100) / 100);
}

export function buildStatement<T extends StatementOrder>(
  orders: readonly T[],
  isSettled: (o: T) => boolean,
): {
  /** Total still due across the statement. */
  due: number;
  /** One line per campaign with money due — the body of a statement or reminder. */
  dueLines: string;
  /** One line per campaign, whatever its state — for the "thank you" note. */
  allLines: string;
} {
  const byCampaign = new Map<string, { due: number; total: number }>();
  let due = 0;
  for (const o of orders) {
    const d = orderDue(o, isSettled(o));
    due += d;
    const c = byCampaign.get(o.campaign) ?? { due: 0, total: 0 };
    c.due += d;
    c.total += Number(o.amount);
    byCampaign.set(o.campaign, c);
  }
  const entries = [...byCampaign.entries()];
  return {
    due,
    dueLines: entries
      .filter(([, v]) => v.due > 0)
      .map(([k, v]) => `• ${k} — ${rupee(v.due)} due`)
      .join("\n"),
    allLines: entries.map(([k, v]) => `• ${k} — ${rupee(v.total)}`).join("\n"),
  };
}
