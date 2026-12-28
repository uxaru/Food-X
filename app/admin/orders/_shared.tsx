/**
 * Shared shell pieces used by both /admin/orders (campaign roster) and
 * /admin/orders?menu=… (single-campaign drill-in). Keeps the two views in
 * lockstep — same segmented tab strip, same bordered white-surface table,
 * same header / cell typography.
 */

export function SegmentedTabs<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: { key: T; label: string; count: number }[];
  active: T;
  onChange: (key: T) => void;
}) {
  return (
    // Scrolls horizontally on narrow phones (4 tabs overflow); stays inline on
    // larger screens. Negative margin + padding keeps the active pill's shadow
    // from being clipped at the scroll edges. Scrollbar hidden for a clean strip.
    <div className="-mx-1 w-full overflow-x-auto px-1 sm:mx-0 sm:w-auto sm:overflow-visible sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="inline-flex items-center gap-1 rounded-xl bg-muted/70 p-1">
        {tabs.map((t) => {
          const isActive = active === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => onChange(t.key)}
              className={[
                "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition",
                isActive
                  ? "bg-foreground text-white shadow-sm"
                  : "text-foreground/65 hover:bg-white/60 hover:text-foreground",
              ].join(" ")}
            >
              <span>{t.label}</span>
              <span
                className={[
                  "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
                  isActive ? "bg-white/20 text-white" : "bg-foreground text-white",
                ].join(" ")}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function LightTable({
  children,
  minWidth,
}: {
  children: React.ReactNode;
  minWidth: number;
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-white">
      <table className="w-full text-sm tabular-nums" style={{ minWidth: `${minWidth}px` }}>
        {children}
      </table>
    </div>
  );
}

export function Th({
  children,
  align,
  className,
}: {
  children?: React.ReactNode;
  align?: "right";
  className?: string;
}) {
  return (
    <th
      className={`px-4 py-3 font-semibold ${align === "right" ? "text-right" : "text-left"} ${className ?? ""}`}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align,
  className,
}: {
  children: React.ReactNode;
  align?: "right";
  className?: string;
}) {
  return (
    <td
      className={`px-4 py-3 align-top ${align === "right" ? "text-right" : "text-left"} ${className ?? ""}`}
    >
      {children}
    </td>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-white p-8 text-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}
