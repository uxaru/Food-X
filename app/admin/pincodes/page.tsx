import { listPincodeFees } from "@/lib/db/pincodes";
import { pageGuardGrant } from "../_guards";
import { PincodesManager } from "./PincodesManager";

export const dynamic = "force-dynamic";

export default async function PincodesPage() {
  await pageGuardGrant("delivery_partners");
  const fees = await listPincodeFees();
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Pincodes</h1>
        <p className="text-sm text-muted-foreground">
          Where you deliver and how much you charge. Pincodes not listed here are blocked at
          checkout.
        </p>
      </div>
      <PincodesManager initial={fees} />
    </div>
  );
}
