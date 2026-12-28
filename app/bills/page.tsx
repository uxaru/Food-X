import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getCustomerById } from "@/lib/db/customers";
import { getCustomerTab } from "@/lib/db/orders";
import { pickUpiVpa, resolveOrderVpa } from "@/lib/upiVpa";
import { BottomNav } from "@/components/BottomNav";
import { BillsView } from "./BillsView";

export const dynamic = "force-dynamic";

export default async function BillsPage() {
  const session = await getSession();
  if (!session) redirect("/login?next=%2Fbills");
  if (session.role !== "customer") redirect("/");

  const customer = await getCustomerById(session.customerId);
  if (!customer) redirect("/");

  // Tab membership comes from the customer's ORDERS, not `customers.payment_term`
  // — that profile column is unmaintained, so gating on it hid real monthly
  // bills. See getCustomerTab().
  const tab = await getCustomerTab(customer.id);
  if (!tab.loadError && tab.orders.length === 0) redirect("/profile");

  const orders = tab.outstanding;
  const total = tab.remaining;

  // Pick a VPA for the bulk settlement: prefer the picker (rotation aware) but
  // fall back to whatever is on the most-recent outstanding order so the
  // customer keeps paying to the same ID across reopens until admin reconciles.
  let vpa = orders.find((o) => o.vpa)?.vpa ?? null;
  let payeeName: string | null = null;
  if (total > 0) {
    const picked = await pickUpiVpa({ amount: total });
    if (picked) {
      vpa = picked.vpa;
      payeeName = picked.name;
    }
  }
  if (!vpa) {
    const fallback = resolveOrderVpa({});
    vpa = fallback.vpa;
    payeeName = fallback.name;
  } else if (!payeeName) {
    payeeName = resolveOrderVpa({ vpa }).name;
  }

  return (
    <main className="mx-auto max-w-md pb-32 sm:max-w-2xl">
      <BillsView
        term={tab.term ?? "monthly"}
        orders={orders}
        total={total}
        customerId={customer.id}
        vpa={vpa}
        payeeName={payeeName ?? ""}
      />
      <BottomNav />
    </main>
  );
}
