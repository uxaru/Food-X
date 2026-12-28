import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { listLiveMenuDetailsForToday } from "@/lib/db/menus";
import { getActiveOrderForCustomer } from "@/lib/db/orders";
import { listAddresses } from "@/lib/db/addresses";
import { CONTACT_PHONE } from "@/lib/constants";
import { BottomNav } from "@/components/BottomNav";
import { BottomBars } from "@/components/BottomBars";
import { HomeView } from "./HomeView";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await getSession();
  if (session?.role === "admin") redirect("/admin");
  if (session?.role === "rider") redirect("/rider");

  const isCustomer = session?.role === "customer";

  const [menus, activeOrder, addresses] = await Promise.all([
    listLiveMenuDetailsForToday(),
    isCustomer ? getActiveOrderForCustomer(session.customerId) : Promise.resolve(null),
    isCustomer ? listAddresses(session.customerId) : Promise.resolve([]),
  ]);

  return (
    <main className="mx-auto max-w-md pb-32 sm:max-w-2xl md:max-w-3xl">
      <HomeView
        menus={menus}
        signedIn={Boolean(session)}
        contactPhone={CONTACT_PHONE}
        addresses={addresses}
      />

      <BottomBars activeOrder={activeOrder} />
      <BottomNav />
    </main>
  );
}
