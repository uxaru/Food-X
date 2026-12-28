import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { SignOutButton } from "@/components/SignOutButton";

export const dynamic = "force-dynamic";

export default async function RiderLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?next=/rider");

  if (session.role !== "rider") {
    return (
      <div className="min-h-screen bg-muted/20">
        <main className="mx-auto max-w-lg px-5 py-12">
          <div className="text-2xl font-semibold tracking-tight text-brand-green">Food X</div>
          <div className="text-[10px] uppercase tracking-[0.2em] text-brand-gold">Rider</div>
          <h1 className="mt-8 text-2xl font-semibold">This is the rider portal</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            You&apos;re signed in as <strong className="capitalize">{session.role}</strong> (
            {session.phone}) — the rider portal is only for delivery staff. Sign out and sign in
            again with a phone number in <code>RIDER_PHONES</code>.
          </p>
          <div className="mt-6 flex gap-3">
            {session.role === "admin" && (
              <Link
                href="/admin"
                className="rounded-md bg-brand-green px-5 py-2.5 text-sm font-medium text-white"
              >
                Back to admin
              </Link>
            )}
            {session.role === "customer" && (
              <Link
                href="/"
                className="rounded-md bg-brand-green px-5 py-2.5 text-sm font-medium text-white"
              >
                Back to home
              </Link>
            )}
            <SignOutButton className="rounded-md border border-border px-5 py-2.5 text-sm font-medium" />
          </div>
          <p className="mt-6 text-xs text-muted-foreground">
            Tip: if you just added your phone to <code>RIDER_PHONES</code>, your previous session
            still says &quot;{session.role}&quot;. Sign out and back in to refresh your role.
          </p>
        </main>
      </div>
    );
  }

  // The day screen (RiderView) owns the single sticky header (brand + availability
  // toggle + sign out), so the layout is just the width-capped shell.
  return (
    <div className="min-h-screen bg-[#F4F6F4]">
      <main className="mx-auto max-w-md">{children}</main>
    </div>
  );
}
