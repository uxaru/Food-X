import { redirect } from "next/navigation";
import { after } from "next/server";
import { headers } from "next/headers";
import { getSession } from "@/lib/session";
import { logRequestSummary } from "@/lib/db/timing";
import { AdminMobileNav } from "./AdminMobileNav";
import { AdminSidebar } from "./AdminSidebar";
import { filterNav } from "./nav";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?next=/admin");
  if (session.role !== "admin") redirect("/");

  // One timing line per admin render. `after()` runs once the response is sent,
  // so the logging never adds to the very latency it is measuring — and because
  // the stats live in a React `cache()`, this sees every query the PAGE ran too,
  // not just the layout's.
  const path = (await headers()).get("x-pathname") ?? "/admin";
  after(() => logRequestSummary(path));

  const nav = filterNav(session.grants, session.isFullAdmin);

  return (
    <div className="flex min-h-screen bg-muted/30">
      <AdminSidebar nav={nav} />
      <div className="min-w-0 flex-1">
        <AdminMobileNav nav={nav} />
        {/* No max-width here so wide pages (Delivery kanban, etc.) can use the
         *  full right-pane. Pages that prefer a narrow column wrap their own
         *  content in `mx-auto max-w-5xl`. */}
        <main className="px-5 py-6">{children}</main>
      </div>
    </div>
  );
}
