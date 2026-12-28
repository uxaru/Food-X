"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { SignOutButton } from "@/components/SignOutButton";
import { LinkIcon } from "./_nav/LinkSpinner";
import { isGroup, type NavEntry, type NavLeaf } from "./nav";

function isActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(href + "/");
}

export function AdminSidebar({ nav }: { nav: NavEntry[] }) {
  const pathname = usePathname();

  return (
    <aside className="no-print sticky top-0 hidden h-screen w-60 flex-col border-r border-border bg-white md:flex">
      <div className="flex items-center gap-3 border-b border-border px-5 py-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="" className="h-9 w-9 shrink-0 object-contain" />
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold tracking-tight text-brand-green">
            Food X
          </div>
          <div className="text-[10px] uppercase tracking-[0.2em] text-brand-gold">Admin</div>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {nav.map((n) => {
          if (isGroup(n)) {
            return <Group key={n.label} group={n} pathname={pathname} />;
          }
          return <Leaf key={n.href} item={n} active={isActive(pathname, n.href)} />;
        })}
      </nav>
      <div className="border-t border-border p-2">
        <SignOutButton className="w-full rounded-md px-3 py-2 text-left text-sm text-muted-foreground hover:bg-muted" />
      </div>
    </aside>
  );
}

function Leaf({ item, active }: { item: NavLeaf; active: boolean }) {
  return (
    <Link
      href={item.href}
      className={
        active
          ? "flex items-center gap-2 rounded-md bg-brand-green/10 px-3 py-2 text-sm font-semibold text-brand-green"
          : "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-foreground transition hover:bg-brand-green/5 hover:text-brand-green"
      }
    >
      {/* Inside the Link so `useLinkStatus` can report THIS item's navigation. */}
      <LinkIcon emoji={item.emoji} />
      {item.label}
    </Link>
  );
}

function Group({
  group,
  pathname,
}: {
  group: { label: string; emoji: string; children: NavLeaf[] };
  pathname: string;
}) {
  const childActive = group.children.some((c) => isActive(pathname, c.href));
  // Auto-expand when current page is one of the master pages, otherwise
  // remember the user's manual toggle for the session.
  const [open, setOpen] = useState(childActive);
  const expanded = open || childActive;

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={expanded}
        className={
          childActive
            ? "flex w-full items-center justify-between rounded-md px-3 py-2 text-sm font-semibold text-brand-green"
            : "flex w-full items-center justify-between rounded-md px-3 py-2 text-sm font-medium text-foreground transition hover:bg-brand-green/5 hover:text-brand-green"
        }
      >
        <span className="flex items-center gap-2">
          <span className="text-base leading-none">{group.emoji}</span>
          {group.label}
        </span>
        <ChevronDown
          className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded && (
        <div className="mt-0.5 ml-2 space-y-0.5 border-l border-border pl-3">
          {group.children.map((c) => (
            <Leaf key={c.href} item={c} active={isActive(pathname, c.href)} />
          ))}
        </div>
      )}
    </div>
  );
}
