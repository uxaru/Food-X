import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { PrinterClient } from "@/components/printer/PrinterClient";

export const dynamic = "force-dynamic";

/**
 * Pairing lives on the phone, not on the account: the saved printer is in this
 * device's localStorage, so a rider pairs their own handheld once and it is
 * remembered for every run afterwards. Same store the admin page writes, so a
 * shared phone only ever pairs once.
 */
export default async function RiderPrinterSettingsPage() {
  const session = await getSession();
  if (!session) redirect("/login?next=/rider/settings/printer");
  if (session.role !== "rider") redirect("/rider");

  return (
    <div className="space-y-4 px-[18px] py-5">
      <Link
        href="/rider"
        className="inline-flex items-center gap-1 text-[13px] font-bold text-[#DC2626]"
      >
        <ArrowLeft className="h-4 w-4" /> Back to my day
      </Link>
      <div>
        <h1 className="text-[22px] font-extrabold tracking-[-0.02em] text-[#141A17]">Printer</h1>
        <p className="mt-0.5 text-[13px] font-semibold text-[#7A8A82]">
          Pair your Bluetooth bill printer once on this phone. After that, printing your day&apos;s
          bills is one tap — no chooser, no print dialog. Chrome on Android only; iPhone
          can still use Browser print.
        </p>
      </div>
      <PrinterClient />
    </div>
  );
}
