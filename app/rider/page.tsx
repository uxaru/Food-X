import { getSession } from "@/lib/session";
import { listRiderFestivalStops, listRiderStops, riderDayTotals } from "@/lib/db/rider";
import { riderDayStage } from "@/lib/db/handovers";
import {
  listRidersWithAvailability,
  todayInTz,
} from "@/lib/db/riders";
import { listUpiAccounts } from "@/lib/upiVpa";
import { RiderView } from "./RiderView";

export const dynamic = "force-dynamic";

export default async function RiderHomePage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  const session = await getSession();
  if (!session || session.role !== "rider") return null; // layout already redirects
  const date = searchParams.date || todayInTz();
  const [stops, festivalStops, totals, riders, upiAccounts, settlement] = await Promise.all([
    listRiderStops(session.riderId, date),
    listRiderFestivalStops(session.riderId),
    riderDayTotals(session.riderId, date),
    listRidersWithAvailability(date),
    listUpiAccounts({ activeOnly: true }),
    riderDayStage(session.riderId, date),
  ]);
  const self = riders.find((r) => r.id === session.riderId);
  return (
    <RiderView
      date={date}
      today={todayInTz()}
      available={self?.available_today ?? false}
      stops={stops}
      festivalStops={festivalStops}
      totals={totals}
      stage={settlement.stage}
      upiAccounts={upiAccounts.map((a) => ({ label: a.name ?? a.vpa, vpa: a.vpa }))}
    />
  );
}
