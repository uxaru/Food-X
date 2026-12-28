import { listCustomers } from "@/lib/db/customers";
import { listRiders } from "@/lib/db/riders";
import { pageGuardGrant } from "../_guards";
import { CustomersManager } from "./CustomersManager";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function CustomersPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  await pageGuardGrant("customers");
  const searchParams = await searchParamsPromise;

  const query = (searchParams.q ?? "").trim();
  // Clamp: a hand-edited ?page=-1 must not become a negative range.
  const page = Math.max(1, Number(searchParams.page) || 1);

  // Search and paging happen in SQL. This page used to load all 2,637 customers
  // and filter them in the browser (~2.4s, whole directory in the payload).
  const [customers, riders] = await Promise.all([
    listCustomers(query, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    listRiders(),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Customers</h1>
        <p className="text-sm text-muted-foreground">
          Add call-in / WhatsApp regulars. Set payment terms, delivery fee overrides, and a
          preferred rider for auto-assignment.
        </p>
      </div>
      <CustomersManager
        initial={customers.rows}
        total={customers.total}
        query={query}
        page={page}
        pageSize={PAGE_SIZE}
        riders={riders}
      />
    </div>
  );
}
