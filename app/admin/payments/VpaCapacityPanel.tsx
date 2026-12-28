import { rupee } from "@/lib/format";
import type { UpiAccount } from "@/lib/upiVpa";

/**
 * Shows today's billed total per active UPI VPA against the configured cap.
 * Helps the admin spot when a VPA is approaching the daily ceiling so we
 * don't bounce incoming payments. The empty-state nudges them to the VPA
 * management table that sits below this panel inside the Settings tab.
 */
export function VpaCapacityPanel({
  accounts,
  totals,
  limit,
}: {
  accounts: UpiAccount[];
  totals: Record<string, number>;
  limit: number;
}) {
  return (
    <section className="rounded-2xl border border-border bg-white p-4">
      <header className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">UPI capacity today</h2>
          <p className="text-xs text-muted-foreground">
            ₹{limit.toLocaleString("en-IN")} per VPA · resets at midnight
          </p>
        </div>
      </header>
      {accounts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/40 p-4 text-center text-xs text-muted-foreground">
          No UPI IDs configured yet. Add one in the table below to start rotating
          incoming payments.
        </div>
      ) : (
        <ul className="space-y-3">
          {accounts.map((account) => (
            <VpaRow
              key={account.id}
              account={account}
              used={totals[account.vpa] ?? 0}
              limit={limit}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function VpaRow({
  account,
  used,
  limit,
}: {
  account: UpiAccount;
  used: number;
  limit: number;
}) {
  const ratio = limit > 0 ? Math.min(used / limit, 1.5) : 0;
  const overCap = used > limit;
  const nearCap = !overCap && ratio >= 0.95;

  const barColor = overCap ? "bg-rose-500" : nearCap ? "bg-amber-500" : "bg-emerald-600";
  const pill = overCap
    ? { text: "Over cap", tone: "bg-rose-100 text-rose-700" }
    : nearCap
      ? { text: "Near cap", tone: "bg-amber-100 text-amber-800" }
      : null;

  return (
    <li>
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-foreground">{account.vpa}</div>
          {account.name && (
            <div className="text-[11px] text-muted-foreground">{account.name}</div>
          )}
        </div>
        <div className="flex items-center gap-2 text-sm tabular-nums">
          {pill && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${pill.tone}`}
            >
              {pill.text}
            </span>
          )}
          <span className="font-semibold text-foreground">{rupee(used)}</span>
          <span className="text-xs text-muted-foreground">/ {rupee(limit)}</span>
        </div>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full ${barColor} transition-all`}
          style={{ width: `${Math.min(ratio, 1) * 100}%` }}
        />
      </div>
    </li>
  );
}
