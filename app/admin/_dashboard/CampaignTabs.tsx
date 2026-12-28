import Link from "next/link";
import { formatMealLabel } from "@/lib/format";
import type { MenuOption } from "@/lib/db/ops";

function dayCaption(iso: string, today: string, tomorrow: string): string {
  if (iso === today) return "TODAY";
  if (iso === tomorrow) return "TOMORROW";
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }).toUpperCase();
}

export function CampaignTabs({
  campaigns,
  selectedId,
  today,
  tomorrow,
  hrefBase = "/admin",
  activeBg,
}: {
  campaigns: MenuOption[];
  selectedId: string | null;
  today: string;
  tomorrow: string;
  /** Base path for tab links. Defaults to `/admin`; pass `/admin/kitchen`
   *  when reusing this strip on the kitchen page. */
  hrefBase?: string;
  /** Override the active-pill background. Inline color (e.g. `#0F1929`)
   *  used when the consumer needs a custom hue; falls back to the
   *  `bg-accent-ink` Tailwind class so `/admin` keeps its current look. */
  activeBg?: string;
}) {
  if (campaigns.length === 0) return null;

  return (
    <div className="-mx-4 overflow-x-auto px-4 no-scrollbar">
      <div className="flex gap-2">
        {campaigns.map((c) => {
          const active = c.id === selectedId;
          const caption = dayCaption(c.meal_date, today, tomorrow);
          const activeClass = activeBg
            ? "shrink-0 rounded-2xl px-4 py-2 text-left shadow-md transition"
            : "shrink-0 rounded-2xl bg-accent-ink px-4 py-2 text-left shadow-md transition";
          return (
            <Link
              key={c.id}
              href={`${hrefBase}?menu=${c.id}`}
              prefetch={false}
              scroll={false}
              className={
                active
                  ? activeClass
                  : "shrink-0 rounded-2xl border border-border bg-white px-4 py-2 text-left transition hover:border-accent-ink/30"
              }
              style={active && activeBg ? { backgroundColor: activeBg } : undefined}
            >
              <div
                className={
                  active
                    ? "text-[10px] font-bold uppercase tracking-[0.18em] text-accent-lime"
                    : "text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground"
                }
              >
                {caption}
              </div>
              <div
                className={
                  active
                    ? "text-sm font-semibold text-white"
                    : "text-sm font-semibold text-foreground"
                }
              >
                {formatMealLabel(c.meal_type)}
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
