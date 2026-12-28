import type { SettlementStage } from "@/lib/settlement";

/**
 * The three hands a day's cash passes through, shown the same way on the rider
 * screen, the delivery manager's Payment tab and the admin Payments page.
 *
 *   Collected  the rider took it at the door
 *   Handed     the delivery manager took it off the rider
 *   Confirmed  an admin checked it against the books
 *
 * A stage is filled only when it is completely done — "Handed" means all of the
 * day's cash, not the first instalment — so the row cannot claim more progress
 * than the money has actually made. Reached stages are green and labelled in
 * full colour; the rest stay grey, which makes the stalled step obvious at a
 * glance without needing to read the amounts.
 */
export function SettlementStages({
  stage,
  counts,
  className = "",
}: {
  stage: SettlementStage;
  /**
   * Per-day tallies, for a card that aggregates many rounds. A stage then lights
   * when ANY day has reached it and shows how many — because over a month a
   * driver is rarely square on every day at once, and an all-or-nothing chain
   * there reads "nothing handed over" while a dozen rounds sit signed off.
   * Omit it wherever the chain describes a single round.
   */
  counts?: { collected: number; handed: number; confirmed: number };
  className?: string;
}) {
  const steps: { key: keyof SettlementStage; label: string }[] = [
    { key: "collected", label: "Collected" },
    { key: "handed", label: "Handed" },
    { key: "confirmed", label: "Confirmed" },
  ];
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 ${className}`}>
      {steps.map((s) => {
        const n = counts?.[s.key];
        const on = counts ? n! > 0 : stage[s.key];
        return (
          <span key={s.key} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-[7px] w-[7px] shrink-0 rounded-full"
              style={{ background: on ? "#2E7D5B" : "#DDE4E0" }}
            />
            <span
              className="text-[12px] font-semibold"
              style={{ color: on ? "#141A17" : "#9AA8A1" }}
            >
              {s.label}
              {counts ? ` ${n}` : ""}
            </span>
          </span>
        );
      })}
    </div>
  );
}
