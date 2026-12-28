import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { listLiveMenuDetailsForAdmin } from "@/lib/db/menus";
import { listPincodeFees } from "@/lib/db/pincodes";
import { pageGuardAnyGrant } from "../_guards";
import { NewOrderView } from "./NewOrderView";

export const dynamic = "force-dynamic";

export default async function NewOrderPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ menu?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  await pageGuardAnyGrant(["billing", "items"]);
  // Customers are searched server-side (GET /api/customers?q=) as the admin
  // types — we no longer ship the whole ~2.5k-row directory into this page,
  // which was bloating the payload and slowing the server.
  const [menusHydrated, pincodes] = await Promise.all([
    listLiveMenuDetailsForAdmin(),
    listPincodeFees(),
  ]);
  // Pre-select the campaign passed via ?menu=… (e.g. from the Today
  // dashboard's "+" button). Falls back to the soonest live campaign.
  const initialMenuId =
    (searchParams.menu && menusHydrated.find((m) => m.id === searchParams.menu)?.id) ??
    menusHydrated[0]?.id ??
    null;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <Link
          href="/admin/orders"
          className="inline-flex items-center gap-1 text-sm text-brand-green"
        >
          <ArrowLeft className="h-4 w-4" /> Back to orders
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">New order</h1>
        <p className="text-sm text-muted-foreground">
          For call-in and WhatsApp orders. Pick a customer (or create one), add items, confirm.
        </p>
      </div>
      <NewOrderView
        customers={[]}
        menus={menusHydrated}
        pincodeFees={Object.fromEntries(pincodes.map((p) => [p.pincode, Number(p.fee)]))}
        initialMenuId={initialMenuId}
      />
    </div>
  );
}
