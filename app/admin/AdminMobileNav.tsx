"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu, X } from "lucide-react";
import { SignOutButton } from "@/components/SignOutButton";
import { InstallApp } from "@/components/pwa/InstallApp";
import { LinkIcon } from "./_nav/LinkSpinner";
import { isGroup, type NavEntry, type NavLeaf } from "./nav";

function isActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(href + "/");
}

export function AdminMobileNav({ nav }: { nav: NavEntry[] }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // Close on route change.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Lock body scroll + Esc-to-close while drawer is open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <header className="no-print flex items-center justify-between border-b border-border bg-white px-4 py-3 md:hidden">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" className="h-7 w-7 shrink-0 object-contain" />
          <div className="text-base font-semibold tracking-tight text-brand-green">
            Food X <span className="text-xs text-brand-gold">Admin</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open menu"
          className="-mr-2 inline-flex h-10 w-10 items-center justify-center rounded-md text-foreground hover:bg-muted"
        >
          <Menu className="h-5 w-5" />
        </button>
      </header>

      <div
        className={`fixed inset-0 z-50 md:hidden ${open ? "" : "pointer-events-none"}`}
        aria-hidden={!open}
      >
        <div
          onClick={() => setOpen(false)}
          className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ${
            open ? "opacity-100" : "opacity-0"
          }`}
        />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Admin navigation"
          className={`absolute inset-y-0 right-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-2xl transition-transform duration-200 ${
            open ? "translate-x-0" : "translate-x-full"
          }`}
        >
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="" className="h-9 w-9 shrink-0 object-contain" />
              <div>
                <div className="text-lg font-semibold tracking-tight text-brand-green">
                  Food X
                </div>
                <div className="text-[10px] uppercase tracking-[0.2em] text-brand-gold">Admin</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close menu"
              className="-mr-2 inline-flex h-10 w-10 items-center justify-center rounded-md text-foreground hover:bg-muted"
            >
              <X className="h-5 w-5" />
            </button>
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
            <InstallApp variant="drawer" />
            <SignOutButton className="w-full rounded-md px-3 py-3 text-left text-sm text-muted-foreground hover:bg-muted" />
          </div>
        </aside>
      </div>
    </>
  );
}

function Leaf({ item, active }: { item: NavLeaf; active: boolean }) {
  return (
    <Link
      href={item.href}
      className={
        active
          ? "flex items-center gap-3 rounded-md bg-brand-green/10 px-3 py-3 text-sm font-semibold text-brand-green"
          : "flex items-center gap-3 rounded-md px-3 py-3 text-sm font-medium text-foreground transition hover:bg-brand-green/5 hover:text-brand-green"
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
            ? "flex w-full items-center justify-between rounded-md px-3 py-3 text-sm font-semibold text-brand-green"
            : "flex w-full items-center justify-between rounded-md px-3 py-3 text-sm font-medium text-foreground transition hover:bg-brand-green/5 hover:text-brand-green"
        }
      >
        <span className="flex items-center gap-3">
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
