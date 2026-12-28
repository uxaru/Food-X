"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Receipt, User, type LucideIcon } from "lucide-react";

export function BottomNav() {
  const path = usePathname();

  const ordersActive = path === "/orders" || path.startsWith("/order/");
  const profileActive = path.startsWith("/profile") || path.startsWith("/addresses");
  const homeActive = !ordersActive && !profileActive && path === "/";

  return (
    <nav
      aria-label="Primary"
      className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-border bg-white/95 shadow-[0_-4px_20px_-12px_rgba(0,0,0,0.12)] backdrop-blur"
    >
      <div className="mx-auto flex max-w-md items-stretch sm:max-w-2xl md:max-w-3xl">
        <Tab href="/" label="Home" icon={Home} active={homeActive} />
        <Tab href="/orders" label="Orders" icon={Receipt} active={ordersActive} />
        <Tab href="/profile" label="Profile" icon={User} active={profileActive} />
      </div>
    </nav>
  );
}

function Tab({
  href,
  label,
  icon: Icon,
  active,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      className={
        active
          ? "relative flex flex-1 items-center justify-center gap-2 py-2.5 text-brand-gold"
          : "relative flex flex-1 items-center justify-center gap-2 py-2.5 text-muted-foreground hover:text-foreground"
      }
    >
      {active && (
        <span aria-hidden className="absolute top-0 h-0.5 w-12 rounded-full bg-brand-gold" />
      )}
      <Icon
        className="h-[18px] w-[18px]"
        strokeWidth={active ? 2.5 : 2}
        aria-hidden
        fill={active ? "currentColor" : "none"}
        fillOpacity={active ? 0.15 : 0}
      />
      <span className={active ? "text-sm font-bold" : "text-sm font-medium"}>{label}</span>
    </Link>
  );
}
