import Link from "next/link";
import { Search } from "lucide-react";

export function Header() {
  return (
    <header className="flex items-start justify-between gap-3">
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          Command center
        </div>
        <h1 className="mt-1 text-3xl font-bold tracking-tight md:text-4xl">Live</h1>
      </div>
      <Link
        href="/admin/orders"
        aria-label="Search orders"
        className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-white text-foreground shadow-sm transition hover:bg-muted"
      >
        <Search className="h-4 w-4" />
      </Link>
    </header>
  );
}
