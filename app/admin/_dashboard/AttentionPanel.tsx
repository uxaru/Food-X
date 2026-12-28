import Link from "next/link";
import { AlertTriangle, ArrowUpRight } from "lucide-react";

type Alert = {
  label: string;
  count: number;
  href: string;
  tone: "warn" | "alert";
};

export function AttentionPanel({
  date,
  unassigned,
  pendingUtr,
  ridersOnDuty,
  ridersTotal,
}: {
  date: string;
  unassigned: number;
  pendingUtr: number;
  ridersOnDuty: number;
  ridersTotal: number;
}) {
  const alerts: Alert[] = [];
  if (unassigned > 0) {
    alerts.push({
      label: `Unassigned orders`,
      count: unassigned,
      href: `/admin/orders?date=${date}&rider=unassigned`,
      tone: "alert",
    });
  }
  if (pendingUtr > 0) {
    alerts.push({
      label: `UPI awaiting verification`,
      count: pendingUtr,
      href: `/admin/payments?from=${date}&to=${date}`,
      tone: "warn",
    });
  }
  if (ridersTotal > 0 && ridersOnDuty < ridersTotal) {
    alerts.push({
      label: `Riders signed in (${ridersOnDuty}/${ridersTotal})`,
      count: ridersTotal - ridersOnDuty,
      href: `/admin/delivery?date=${date}`,
      tone: "warn",
    });
  }

  if (alerts.length === 0) return null;

  return (
    <section className="rounded-3xl border border-amber-200 bg-amber-50/60 p-4 md:p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
        <AlertTriangle className="h-4 w-4" />
        Needs attention
      </div>
      <ul className="mt-3 space-y-2">
        {alerts.map((a) => (
          <li key={a.label}>
            <Link
              href={a.href}
              className="flex items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 transition hover:-translate-y-0.5 hover:shadow-sm"
            >
              <div className="flex items-center gap-3">
                <span
                  className={
                    a.tone === "alert"
                      ? "inline-flex h-9 w-9 items-center justify-center rounded-xl bg-rose-100 text-sm font-bold text-rose-700"
                      : "inline-flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-sm font-bold text-amber-700"
                  }
                >
                  {a.count}
                </span>
                <span className="text-sm font-medium">{a.label}</span>
              </div>
              <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
