"use client";

import Link from "next/link";

export type Tab = "collections" | "revenue";

export function PaymentsTabs({ active }: { active: Tab }) {
  const tabs: { key: Tab; href: string; label: string }[] = [
    { key: "collections", href: "/admin/payments?tab=collections", label: "Collections" },
    { key: "revenue", href: "/admin/payments?tab=revenue", label: "Revenue & Sales" },
  ];
  return (
    <div className="inline-flex items-center gap-1 rounded-xl bg-muted/70 p-1">
      {tabs.map((t) => {
        const isActive = active === t.key;
        return (
          <Link
            key={t.key}
            href={t.href}
            className={[
              "inline-flex items-center rounded-lg px-4 py-2 text-sm font-semibold transition",
              isActive
                ? "bg-foreground text-white shadow-sm"
                : "text-foreground/65 hover:bg-white/60 hover:text-foreground",
            ].join(" ")}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
