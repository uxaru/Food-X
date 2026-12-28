import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/session";

const CUSTOMER_PROTECTED = [/^\/cart/, /^\/checkout/, /^\/orders/, /^\/order\//];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const session = await getSession();

  // Admin gate
  if (pathname.startsWith("/admin")) {
    if (!session) return redirectToLogin(req);
    if (session.role !== "admin") return NextResponse.redirect(new URL("/", req.url));
  }

  // Rider gate
  if (pathname.startsWith("/rider")) {
    if (!session) return redirectToLogin(req);
    if (session.role !== "rider") return NextResponse.redirect(new URL("/", req.url));
  }

  // Customer gated pages
  if (CUSTOMER_PROTECTED.some((re) => re.test(pathname))) {
    if (!session) return redirectToLogin(req);
  }

  // Server components can't see their own URL, so forward it. The admin layout
  // reads this to label its per-render query-timing line (lib/db/timing.ts).
  const forwarded = new Headers(req.headers);
  forwarded.set("x-pathname", pathname + req.nextUrl.search);

  const res = NextResponse.next({ request: { headers: forwarded } });
  // Admin/rider screens are live operational dashboards — never let a CDN or
  // browser serve a stale HTML shell, which pins old JS chunks and makes fresh
  // deploys look like they didn't land. Always revalidate. (Hashed _next/static
  // assets stay cached, so this only refetches the lightweight HTML.)
  if (pathname.startsWith("/admin") || pathname.startsWith("/rider")) {
    res.headers.set("Cache-Control", "no-store, must-revalidate");
  }
  return res;
}

function redirectToLogin(req: NextRequest) {
  const url = new URL("/login", req.url);
  url.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/admin/:path*", "/rider/:path*", "/cart", "/checkout", "/orders/:path*", "/order/:path*"],
};
