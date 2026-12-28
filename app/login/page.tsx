import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  const session = await getSession();
  const next = searchParams.next ?? "/";

  /**
   * Only send an already-signed-in visitor onward if their role can actually
   * open `next`. Bouncing a customer session at /login?next=/admin used to
   * ping-pong against the admin layout's own redirect — the browser gave up
   * with "too many redirects" and the person had no way to type a different
   * number. When the role doesn't fit, show the form so they can sign in as
   * someone else (POST /api/auth/login overwrites the session).
   */
  const roleFitsNext =
    next.startsWith("/admin") ? session?.role === "admin"
      : next.startsWith("/rider") ? session?.role === "rider"
      : true;
  if (session && roleFitsNext) redirect(next);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col px-6 pb-10 pt-12">
      <div className="rounded-3xl bg-gradient-to-br from-red-50 via-red-50 to-red-50 p-7 text-center ring-1 ring-red-100">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-white shadow-sm ring-1 ring-border">
          <img src="/logo.png" alt="Food X" className="h-10 w-10 object-contain" />
        </div>
        <div className="mt-4 text-3xl font-bold tracking-tight text-foreground">Food X</div>
        <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-brand-gold">
          Pre-order food
        </div>
        <p className="mx-auto mt-3 max-w-[18rem] text-sm text-muted-foreground">
          Pre-order your favourite meals and get them delivered fresh, right on time. Sign in to start ordering.
        </p>
      </div>

      {session && (
        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          You&apos;re signed in as <span className="font-semibold">{session.phone}</span>, which
          doesn&apos;t have access to that page. Enter the number that does.
        </div>
      )}

      <div className="mt-8">
        <LoginForm nextUrl={next} />
      </div>
    </main>
  );
}
