import { listRidersWithAvailability, todayInTz } from "@/lib/db/riders";
import { pageGuardGrant } from "../_guards";
import { RidersManager } from "./RidersManager";

export const dynamic = "force-dynamic";

export default async function RidersPage() {
  await pageGuardGrant("delivery_partners");
  const today = todayInTz();
  const riders = await listRidersWithAvailability(today);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Riders</h1>
        <p className="text-sm text-muted-foreground">
          Add, edit, or remove delivery riders. Daily availability toggles also live here so
          you can mark today's roster from the same screen.
        </p>
      </div>
      <RidersManager date={today} riders={riders} />
    </div>
  );
}
