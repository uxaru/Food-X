export type AssignOrder = {
  id: string;
  customerId: string;
  pincode: string | null;
  currentRiderId: string | null;
  overrideSticky: boolean; // ops manually set this one — don't touch
};

export type AssignInputs = {
  orders: AssignOrder[];
  availableRiderIds: string[];
  customerPreferredRider: Record<string, string | null>;
  pincodeDefaultRider: Record<string, string | null>;
  /** Existing per-rider order counts used to seed the round-robin load, so a
   *  single new order goes to the genuinely least-busy rider rather than always
   *  the lowest-id one (which is all a fresh, all-zero load can pick). */
  initialLoad?: Record<string, number>;
};

export type Assignment = { orderId: string; riderId: string | null };

/** Deterministic auto-assign. Skips orders with sticky manual overrides. */
export function assignRiders(input: AssignInputs): Assignment[] {
  const { orders, availableRiderIds, customerPreferredRider, pincodeDefaultRider } = input;
  const load: Record<string, number> = Object.fromEntries(
    availableRiderIds.map((id) => [id, input.initialLoad?.[id] ?? 0]),
  );
  const available = new Set(availableRiderIds);
  const out: Assignment[] = [];
  // Sort orders by pincode so same-pincode orders tend to land on the same rider.
  const sorted = [...orders].sort((a, b) => (a.pincode ?? "").localeCompare(b.pincode ?? ""));

  for (const o of sorted) {
    if (o.overrideSticky && o.currentRiderId) {
      out.push({ orderId: o.id, riderId: o.currentRiderId });
      if (load[o.currentRiderId] != null) load[o.currentRiderId]++;
      continue;
    }
    const pref = customerPreferredRider[o.customerId];
    const pin = o.pincode ? pincodeDefaultRider[o.pincode] : null;
    let chosen: string | null = null;
    if (pref && available.has(pref)) chosen = pref;
    else if (pin && available.has(pin)) chosen = pin;
    else if (availableRiderIds.length > 0) {
      // Round-robin: lowest load wins; tie-break by rider id.
      chosen = [...availableRiderIds].sort((a, b) => {
        const d = (load[a] ?? 0) - (load[b] ?? 0);
        return d !== 0 ? d : a.localeCompare(b);
      })[0]!;
    }
    if (chosen) load[chosen] = (load[chosen] ?? 0) + 1;
    out.push({ orderId: o.id, riderId: chosen });
  }
  return out;
}
